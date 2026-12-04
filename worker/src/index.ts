/**
* AI Discover Worker 入口：API 路由 + Cron 定时扫描。
* 数据形状与空间版 getRadar 对齐（deals/resets/news/vendors/follows/subscribed/
* keywords/total_points/scan_progress/reminders_dismissed_at），前端按同一契约渲染。
*
* API：
* - GET /api/radar 全部数据（精选服务端评分、积分汇总、扫描进度）
* - POST /api/deals/state {id, state} 福利状态（claimed/dismissed/snoozed/read/pending/cleared）
* - POST /api/news/state {id, state} 大事状态（read/pending/dismissed/cleared）
* - POST /api/favorite {item_type, item_id, favorite}
* - POST /api/follow {vendor, followed}
* - POST /api/subscribed {reset_key, subscribed}
* - POST /api/keywords {keyword} 添加；DELETE /api/keywords {keyword}
* - POST /api/mark-all {scope: deals|news} → {marked}
* - POST /api/undo-mark-all {scope} → {restored}（10 分钟内同批次）
* - POST /api/reminders/dismiss|show
* - POST /api/ask {item_type, item_id} → {question}（留痕 pending）
* - POST /api/scan 启动扫描（4 组链式）
* - POST /api/scan/cancel 取消扫描
* - POST /api/scan/retry 只重试未完成组
* - POST /api/scan/step 组链式推进（Worker 自调用）
*/

import {
cancelScan,
processScanGroup,
readSession,
repairStoredData,
sameResetProduct,
SCAN_GROUPS,
SELF_ORIGIN,
startScan,
type Env,
} from "./scan";
import { IMPORTED_DEALS } from "./imported-deals";
import { needsTranslation } from "./translate";
import { VENDORS} from "./sources";

/* ---------------- Schema（新版，与 db/schema.sql 一致） ---------------- */

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS vendors (id TEXT PRIMARY KEY, name TEXT NOT NULL, brand_color TEXT NOT NULL, homepage TEXT, created_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS deals (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'free_credit', description TEXT NOT NULL DEFAULT '', value_label TEXT NOT NULL DEFAULT '', eligibility TEXT NOT NULL DEFAULT '', original_title TEXT NOT NULL DEFAULT '', original_description TEXT NOT NULL DEFAULT '', original_eligibility TEXT NOT NULL DEFAULT '', claim_url TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '', deadline_ms INTEGER, points INTEGER NOT NULL DEFAULT 10, has_update INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'scan', dedupe_key TEXT NOT NULL UNIQUE, discovered_at INTEGER NOT NULL DEFAULT 0, verified_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS news_items (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', original_title TEXT NOT NULL DEFAULT '', original_summary TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'normal', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '', event_date TEXT NOT NULL DEFAULT '', has_update INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'scan', dedupe_key TEXT NOT NULL UNIQUE, discovered_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS reset_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, vendor_id TEXT NOT NULL, service TEXT NOT NULL, plan TEXT NOT NULL DEFAULT '', rule_text TEXT NOT NULL, cycle TEXT NOT NULL, tz TEXT NOT NULL DEFAULT 'Asia/Shanghai', check_url TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', verified_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS item_states (item_type TEXT NOT NULL, item_id INTEGER NOT NULL, state TEXT NOT NULL, state_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (item_type, item_id));
CREATE TABLE IF NOT EXISTS favorites (item_type TEXT NOT NULL, item_id INTEGER NOT NULL, PRIMARY KEY (item_type, item_id));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS asks (id INTEGER PRIMARY KEY AUTOINCREMENT, item_type TEXT NOT NULL, item_id INTEGER NOT NULL, question TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS scan_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, trigger TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', started_at INTEGER NOT NULL DEFAULT 0, finished_at INTEGER, error TEXT, step_claimed_at INTEGER, current_group TEXT);
`;

const VENDOR_ID_RENAMES: Record<string, string> = {
gemini: "google",
claude: "anthropic",
copilot: "github",
kimi: "moonshot",
glm: "zhipu",
ernie: "baidu",
hunyuan: "tencent",
grok: "xai",
};

/** 旧版 deals（score/status 列）→ 新版迁移；旧数据量小，直接映射搬运 */
async function migrateOldSchema(env: Env): Promise<void> {
const cols = await env.DB.prepare("PRAGMA table_info(deals)").all<{ name: string}>();
const names = new Set(cols.results.map((c) => c.name));
if (names.size && names.has("score")) {
const now = Date.now();
// 先留存旧 deadline（ISO 文本），迁移后换算成 deadline_ms，避免截止信息丢失
const oldDeadlines = names.has("deadline")
? (await env.DB.prepare("SELECT id, deadline FROM deals WHERE deadline IS NOT NULL AND deadline <> ''").all<{ id: number; deadline: string}>()).results
: [];
await env.DB.batch([
env.DB.prepare("DROP TABLE IF EXISTS deals_new"),
env.DB.prepare("CREATE TABLE deals_new (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'free_credit', description TEXT NOT NULL DEFAULT '', value_label TEXT NOT NULL DEFAULT '', eligibility TEXT NOT NULL DEFAULT '', claim_url TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '', deadline_ms INTEGER, points INTEGER NOT NULL DEFAULT 10, has_update INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'scan', dedupe_key TEXT NOT NULL UNIQUE, discovered_at INTEGER NOT NULL DEFAULT 0, verified_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)"),
env.DB.prepare(`INSERT INTO deals_new (id, vendor_id, title, description, value_label, claim_url, source_url, evidence, points, dedupe_key, discovered_at, verified_at, updated_at)
SELECT id, vendor_id, title, summary, COALESCE(value_label,''), COALESCE(claim_url,''), source_url, COALESCE(evidence,''),
CASE WHEN score>=80 THEN 40 WHEN score>=60 THEN 30 WHEN score>=45 THEN 20 ELSE 10 END,
dedupe_key, ${now}, ${now}, ${now} FROM deals`),
env.DB.prepare("DROP TABLE deals"),
env.DB.prepare("ALTER TABLE deals_new RENAME TO deals"),
]);
// 旧 deadline（ISO 日期）→ deadline_ms
const dlStmts = oldDeadlines
.map((r: { id: number; deadline: string}) => ({ id: r.id, ms: Date.parse(r.deadline) }))
.filter((r: { id: number; ms: number}) => Number.isFinite(r.ms))
.map((r: { id: number; ms: number}) => env.DB.prepare("UPDATE deals SET deadline_ms=? WHERE id=?").bind(r.ms, r.id));
if (dlStmts.length) await env.DB.batch(dlStmts);
}
const rcols = await env.DB.prepare("PRAGMA table_info(reset_rules)").all<{ name: string}>();
const rnames = new Set(rcols.results.map((c) => c.name));
if (rnames.size && rnames.has("product")) {
await env.DB.batch([
env.DB.prepare("DROP TABLE IF EXISTS reset_new"),
env.DB.prepare("CREATE TABLE reset_new (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, vendor_id TEXT NOT NULL, service TEXT NOT NULL, plan TEXT NOT NULL DEFAULT '', rule_text TEXT NOT NULL, cycle TEXT NOT NULL, tz TEXT NOT NULL DEFAULT 'Asia/Shanghai', check_url TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', verified_at INTEGER NOT NULL DEFAULT 0)"),
env.DB.prepare(`INSERT INTO reset_new (id, key, vendor_id, service, rule_text, cycle, source_url, verified_at)
SELECT id, vendor_id || '-' || lower(replace(product,' ','-')), vendor_id, product, rule_text, reset_cycle, source_url, 0 FROM reset_rules`),
env.DB.prepare("DROP TABLE reset_rules"),
env.DB.prepare("ALTER TABLE reset_new RENAME TO reset_rules"),
]);
}
const ncols = await env.DB.prepare("PRAGMA table_info(news_items)").all<{ name: string}>();
const nnames = new Set(ncols.results.map((c) => c.name));
if (nnames.size && nnames.has("importance")) {
const now = Date.now();
await env.DB.batch([
env.DB.prepare("DROP TABLE IF EXISTS news_new"),
env.DB.prepare("CREATE TABLE news_new (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'normal', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '', event_date TEXT NOT NULL DEFAULT '', has_update INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'scan', dedupe_key TEXT NOT NULL UNIQUE, discovered_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)"),
env.DB.prepare(`INSERT INTO news_new (id, vendor_id, title, summary, level, source_url, evidence, event_date, dedupe_key, discovered_at, updated_at)
SELECT id, vendor_id, title, summary, CASE WHEN importance='major' THEN 'major' ELSE 'normal' END, source_url, COALESCE(evidence,''), COALESCE(substr(published_at,1,10), substr(created_at,1,10), ''), dedupe_key, ${now}, ${now} FROM news_items`),
env.DB.prepare("DROP TABLE news_items"),
env.DB.prepare("ALTER TABLE news_new RENAME TO news_items"),
]);
}
// scan_runs 旧表补列（分组扫描的认领锁与当前组）
const scols = await env.DB.prepare("PRAGMA table_info(scan_runs)").all<{ name: string}>();
const snames = new Set(scols.results.map((c) => c.name));
if (snames.size) {
if (!snames.has("step_claimed_at")) await env.DB.exec("ALTER TABLE scan_runs ADD COLUMN step_claimed_at INTEGER;");
if (!snames.has("current_group")) await env.DB.exec("ALTER TABLE scan_runs ADD COLUMN current_group TEXT;");
if (!snames.has("trigger")) await env.DB.exec("ALTER TABLE scan_runs ADD COLUMN trigger TEXT NOT NULL DEFAULT 'manual';");
if (!snames.has("error")) await env.DB.exec("ALTER TABLE scan_runs ADD COLUMN error TEXT;");
if (!snames.has("finished_at")) await env.DB.exec("ALTER TABLE scan_runs ADD COLUMN finished_at INTEGER;");
}
// 中文展示改造：原文列（去重/清洗以原文为准，展示列存中文译文）
const dcols2 = await env.DB.prepare("PRAGMA table_info(deals)").all<{ name: string}>();
const dnames2 = new Set(dcols2.results.map((c) => c.name));
if (dnames2.size) {
for (const col of ["original_title", "original_description", "original_eligibility"]) {
if (!dnames2.has(col)) await env.DB.exec(`ALTER TABLE deals ADD COLUMN ${col} TEXT NOT NULL DEFAULT '';`);
}
await env.DB.batch([
env.DB.prepare("UPDATE deals SET original_title=title WHERE original_title=''"),
env.DB.prepare("UPDATE deals SET original_description=description WHERE original_description=''"),
env.DB.prepare("UPDATE deals SET original_eligibility=eligibility WHERE original_eligibility=''"),
]);
}
const ncols2 = await env.DB.prepare("PRAGMA table_info(news_items)").all<{ name: string}>();
const nnames2 = new Set(ncols2.results.map((c) => c.name));
if (nnames2.size) {
for (const col of ["original_title", "original_summary"]) {
if (!nnames2.has(col)) await env.DB.exec(`ALTER TABLE news_items ADD COLUMN ${col} TEXT NOT NULL DEFAULT '';`);
}
await env.DB.batch([
env.DB.prepare("UPDATE news_items SET original_title=title WHERE original_title=''"),
env.DB.prepare("UPDATE news_items SET original_summary=summary WHERE original_summary=''"),
]);
}
// 厂商 ID 改名（与空间版 key 对齐）
for (const [oldId, newId] of Object.entries(VENDOR_ID_RENAMES)) {
await env.DB.batch([
env.DB.prepare("UPDATE OR IGNORE deals SET vendor_id=? WHERE vendor_id=?").bind(newId, oldId),
env.DB.prepare("UPDATE OR IGNORE news_items SET vendor_id=? WHERE vendor_id=?").bind(newId, oldId),
env.DB.prepare("UPDATE OR IGNORE reset_rules SET vendor_id=? WHERE vendor_id=?").bind(newId, oldId),
env.DB.prepare("DELETE FROM vendors WHERE id=?").bind(oldId),
]);
}
// 旧版未用表清理（登录体系未接入）
await env.DB.exec("DROP TABLE IF EXISTS user_states; DROP TABLE IF EXISTS vendor_follows; DROP TABLE IF EXISTS users;");
}

/* ---------------- 种子数据（与空间版 SEED 一致，联网核实于 2026-12-02） ---------------- */

const VERIFIED_SEED_MS = Date.UTC(2026, 11, 2, 4, 0, 0);

const SEED_DEALS = [
{
dedupe_key: "seed:google-ai-pro-student-12m",
vendor_id: "google",
title: "Google AI Pro 学生免费一年",
kind: "student",
description:
"全球合资格大学生可免费领取 12 个月 Google AI 计划：更高的 Gemini 用量上限、Gmail/文档里的 AI 功能和大容量云存储，开学季羊毛里的重量级。",
value_label: "约 $240/年",
eligibility:
"需在校大学生身份验证；你已有 Google AI Pro / Google One，领取前先看官方页的叠加与续订规则，别重复开通付费。",
claim_url: "https://blog.google/innovation-and-ai/products/gemini-app/student-offer-google-ai/",
source_url: "https://blog.google/innovation-and-ai/products/gemini-app/student-offer-google-ai/",
source_name: "Google 官方博客（2026-08-19）",
points: 50,
},
{
dedupe_key: "seed:gemini-api-free-tier",
vendor_id: "google",
title: "Gemini API 免费层：每日额度免绑卡",
kind: "free_credit",
description:
"AI Studio 与 Gemini Developer API 提供长期免费层：无需绑卡，按模型分别计算每日免费额度，拿来练手、做小项目和跑原型完全够用。",
value_label: "每日免费额度",
eligibility: "Google 账号即可；各模型每日上限以 AI Studio 用量页实时显示为准。",
claim_url: "https://aistudio.google.com",
source_url: "https://discuss.ai.google.dev/t/question-regarding-rate-limits-for-the-build-with-gemini-in-ai-studio/111691/5",
source_name: "Google AI 开发者论坛",
points: 20,
},
{
dedupe_key: "seed:github-copilot-student",
vendor_id: "github",
title: "GitHub Copilot 学生免费",
kind: "student",
description:
"通过 GitHub Education 验证学生身份后，可免费使用 Copilot 的补全、聊天与智能体功能，并含一份 AI Credits 用量额度。",
value_label: "约 $10/月等值",
eligibility: "需学生验证（学校邮箱或学籍材料）；GitHub 每月复核资格，毕业后失效。",
claim_url: "https://education.github.com/pack",
source_url: "https://docs.github.com/en/copilot/how-tos/copilot-on-github/set-up-copilot/enable-copilot/set-up-for-students",
source_name: "GitHub 官方文档",
points: 40,
},
{
dedupe_key: "seed:perplexity-education-pro",
vendor_id: "perplexity",
title: "Perplexity Education Pro 学生半价",
kind: "discount",
description:
"Perplexity 对学生不是免费，但验证后 Education Pro 为 $10/月（原价 $20/月），按年付更便宜；SheerID 验证，每年续验一次。",
value_label: "省 $10/月",
eligibility: "需 SheerID 学生/教育者身份验证。",
claim_url: "https://www.perplexity.com",
source_url: "https://creditforstartups.com/students/perplexity-student-discount",
source_name: "Credit for Startups（2026-11 核查）",
points: 20,
},
{
dedupe_key: "seed:cursor-hobby-free",
vendor_id: "cursor",
title: "Cursor 免费层（Hobby）",
kind: "free_credit",
description:
"Cursor 免费层含每月 2000 次代码补全与 50 次慢速高级请求，轻度使用和试用新模型足够，额度按月重置。",
value_label: "免费层",
eligibility: "注册账号即可使用。",
claim_url: "https://cursor.com/pricing",
source_url: "https://aisaastoolkit.com/blog/cursor-pricing-explained-2026",
source_name: "AI SaaS Toolkit（2026-08 核查）",
points: 10,
},
];

/* 与空间版 reset_rules 逐条对齐（计划级粒度，2026-12-03 同步至 38 条） */
const SEED_RESETS = [
{
key: "chatgpt-codex-plus-window",
vendor_id: "openai",
service: "ChatGPT / Codex",
plan: "Plus / Pro / Business",
rule_text: "2026 年 12 月起 Plus/Pro/Business 的 Chat 高级推理、Work 与 Codex 合并为一份共享 token 额度（标准 Instant 聊天在池外），聊得多 Codex 就少。仍保留 5 小时窗口与每周上限双重限制。全球重置已于 2026-12-01 约 16:00 PST 回满（global 不等于每个账户/每项额度，以 Settings>Usage 实际回满为准；重置会顺延下次刷新时间）。到 设置 → 用量 或 Codex /status 查看剩余额度与重置时间。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://news.littlewolflabs.com/posts/2026-12-01-morning-digest",
source_name: "Littlewolf Labs（2026-12-01）",
},
{
key: "claude-session-weekly",
vendor_id: "anthropic",
service: "Claude",
plan: "Free / Pro / Max",
rule_text: "会话额度每 5 小时重置（从你开始用一段新会话起算），同时还有每周上限；Free、Pro、Max 都有，只是数值不同。5 小时窗口是滚动的，没有固定钟点，看 Claude 里提示的重置时间为准。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "https://claude.com/pricing?country=US",
source_url: "https://claude.com/pricing?country=US",
source_name: "Claude 官方定价页",
},
{
key: "gemini-api-daily-quota",
vendor_id: "google",
service: "Gemini API 免费层",
plan: "AI Studio / Developer API",
rule_text: "免费额度按模型逐日计算、每日重置（太平洋时间午夜）；每个模型的每日请求上限不同，Flash 类模型通常更高。在 AI Studio 的用量页能看到各模型今天还剩多少。",
cycle: "daily",
tz: "America/Los_Angeles",
check_url: "https://aistudio.google.com",
source_url: "https://discuss.ai.google.dev/t/question-regarding-rate-limits-for-the-build-with-gemini-in-ai-studio/111691/5",
source_name: "Google AI 开发者论坛",
},
{
key: "cursor-monthly-quota",
vendor_id: "cursor",
service: "Cursor / Grok Build",
plan: "新计划 Free–Ultra",
rule_text: "新计划用量池每周刷新、在 Grok Chat/Imagine/Voice/Grok Bot 与 Cursor/Grok Build 间共享，未用额度不结转（自 2026-10-12 生效，11-30 更名后延续）。旧 Hobby/Pro 等 legacy 计划保留双月池、按月重置。具体重置日以账户页显示为准。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "https://cursor.com/pricing",
source_url: "https://codersera.com/blog/cursor-pricing-plans-spacex-grok-2026/",
source_name: "CoderSera",
},
{
key: "copilot-student-monthly",
vendor_id: "github",
service: "GitHub Copilot",
plan: "Student",
rule_text: "学生资格由 GitHub 每月复核；Copilot 的 AI Credits 与聊天/智能体用量按月发放，月初刷新。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://github.com/settings/copilot",
source_url: "https://docs.github.com/en/copilot/get-started/plans",
source_name: "GitHub 官方文档",
},
{
key: "glm-coding-plan-weekly-5-4",
vendor_id: "zhipu",
service: "GLM Coding Plan（智谱 Z.ai）",
plan: "V2 / V3 / 团队版",
rule_text: "2026-11-23 GLM-5.4 发布后，Coding Plan V2/V3/团队版用户使用 GLM-5.4 的周额度提升至 1.5 倍；有报道称 GLM-5.4 约消耗 GLM-5.3 的 2/3 credits。GLM-5.4 已向 Coding Plan 全量用户开放，API 待安全评估后开放。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://technode.com/2026/11/23/zhipu-rolls-out-glm-5-4-with-vision-and-million-token-context/",
source_name: "TechNode（2026-11-23）",
},
{
key: "google-antigravity-quota",
vendor_id: "google",
service: "Google Antigravity",
plan: "Free / AI Plus / AI Pro / AI Ultra",
rule_text: "常规刷新：AI Ultra 每 5 小时刷新（每周上限最高）；付费 AI Pro 每 5 小时刷新至每周上限；Free 与 AI Plus 每周刷新。Google 不公布具体额度数字，以用量页为准。2026-12-01 06:19 UTC 官方为全体用户做了一次性 Gemini 额度重置（第 18 次全局重置，无需领取）；同日 Gemini 3.8 Flash 与 Gemini 4 Argon 退出常规计划模型选择器（仅 Enterprise 保留），容量向 Neon 集中；常规计划现可用 Neon/Carbon/Hydrogen 与 Claude Opus/Sonnet 5.5（付费）。Antigravity 额度与 Gemini App/API 分开计算。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://9to5google.com/2026/12/01/google-antigravity-argon-flash/",
source_name: "9to5Google（2026-12-01）",
},
{
key: "perplexity-computer-weekly",
vendor_id: "perplexity",
service: "Perplexity Computer",
plan: "Pro / Max",
rule_text: "Computer credits 只支付 Computer 智能体任务，普通搜索不消耗。付费 Pro 无月度 credits，改为每周包含用量（逐步推送中，用量页只显示剩余百分比，官方未公布大小；促销/免费 Pro 不享）；Pro 另有一次性 4,000 credits 赠送（约 30 天过期）。Max 每月 10,000 credits。100 credits = $1。以账户 Usage 页为准。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://limitdigest.com/guides/perplexity-credits/",
source_name: "LimitDigest（2026-12-01，据官方帮助中心）",
},
{
key: "doubao-ark-daily-checkin",
vendor_id: "doubao",
service: "豆包大模型（火山方舟）",
plan: "协作奖励计划",
rule_text: "协作奖励计划每天可签到领取 200 万 tokens，按北京时间自然日 0 点重置、不累积，必须每天在控制台活动中心手动签到领取，不是自动发放。另：安心体验模式下每个模型另有 50 万 tokens 一次性免费额度，用完即停（不重置）。每日额度数字以火山方舟控制台显示为准。",
cycle: "daily",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://www.airukou.cn/blog/20052",
source_name: "AI 入口（引火山引擎官网，2026-11-24 核查）",
},
{
key: "qwen-bailian-new-user-grant",
vendor_id: "qwen",
service: "通义千问（阿里云百炼）",
plan: "新用户免费额度",
rule_text: "一次性赠送、不重置：首次开通百炼后，每款模型各赠 100 万免费 tokens（70+ 款模型合计超 7000 万），自开通之日起 90 天内有效，各模型额度相互独立、用完或到期后自动转按量计费。建议开启「免费额度用完即停」避免意外扣费；剩余额度在百炼控制台「免费额度」页查看。",
cycle: "one_time",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://developer.aliyun.com/article/1789323",
source_name: "阿里云开发者社区（2026-11 核查）",
},
{
key: "deepseek-new-user-grant",
vendor_id: "deepseek",
service: "DeepSeek 开放平台",
plan: "新用户赠送额度",
rule_text: "一次性赠送、不重置：新注册账号赠送约 500 万 tokens 免费额度（邮箱注册、无需实名），有效期约 30 天；不同批次赠送数字有调整，以平台「用量/余额」页显示为准。额度用完或过期后按量计费；网页/App 对话与 API 额度是两套体系。",
cycle: "one_time",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://waynetalk.com/deepseek-volcano-zhipu-free-token/",
source_name: "江狐説（2026-09 公开资料整理）",
},
{
key: "openai-chatgpt-codex-shared-allowance",
vendor_id: "openai",
service: "ChatGPT与Codex",
plan: "Plus/Pro/Business",
rule_text: "12月起Plus/Pro/Business的ChatGPT与Codex共用同一token额度，Instant不计；Plus有5小时加周限额，Pro只有周额度。Usage页查剩余与重置。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://www.memorylake.ai/en/blogs/chatgpt-codex-shared-usage-limits",
source_name: "MemoryLake引OpenAI帮助中心",
},
{
key: "google-antigravity-custom-agent-quota-rollback",
vendor_id: "google",
service: "Antigravity",
plan: "Free/Plus/Pro/Ultra",
rule_text: "已回滚自定义智能体 4倍扣额（11-30确认，无需更新客户端）。11-30起Free/Plus下架Argon等5个模型，默认Hydrogen；Pro每5小时刷新加周上限。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://fathomzero.ai/ai-news/",
source_name: "Fathom Zero",
},
{
key: "openai-gpt62-usage-accounting-fix",
vendor_id: "openai",
service: "GPT-6.2用量",
plan: "Plus/Pro/Business",
rule_text: "11-26修正GPT-6.2计量错误，修正后Astra约快40%、Sol约快25%触限，不追溯收费。以Usage页为准。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://www.toolglade.com/blog/ai-news-week-of-2026-11-29",
source_name: "ToolGlade",
},
{
key: "openai-chatgpt-codex-shared-pool-2026-12",
vendor_id: "openai",
service: "ChatGPT Work / Codex",
plan: "Plus / Pro / Business / Enterprise",
rule_text: "2026年12月起 OpenAI 扩大共享用量池：ChatGPT Work 与 Codex 在付费计划上共用一个按 token 计量的用量额度，不再分开计算；日常刷新仍按个人计时（5小时或每周，视限额类型）。可在 ChatGPT Settings > Usage 查看剩余额度与刷新时间，额度用尽可等待刷新、升级计划或购买额外 credits。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://cryptobriefing.com/openai-global-reset-chatgpt-work-codex/",
source_name: "CryptoBriefing",
},
{
key: "openai-global-reset-2026-12-02",
vendor_id: "openai",
service: "ChatGPT Work / Codex",
plan: "Plus / Pro / Business / Enterprise",
rule_text: "一次性全局重置：OpenAI 于2026年12月2日约 16:00 PST（12月3日 00:00 UTC / 北京时间12月3日 08:00）为所有付费 ChatGPT Work 与 Codex 账户同步补满共享用量额度，叠加在个人5小时/每周刷新计时之上，无需任何操作自动到账。",
cycle: "one_time",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://techbriefly.com/2026/12/01/openai-to-reset-paid-chatgpt-work-and-codex-usage-december-2/",
source_name: "TechBriefly",
},
{
key: "google-antigravity-quota-reset-2026-12-01",
vendor_id: "google",
service: "Gemini Antigravity",
plan: "全部用户",
rule_text: "一次性额度重置：Google 于2026年12月1日约 06:19 UTC 为 Antigravity 全部用户重置 Gemini 用量额度，此前消耗清零重新计算。常规周期不变：AI Pro/Ultra 每5小时刷新，免费用户每周刷新（Antigravity 额度与 Gemini App、Gemini API 分开计算）。",
cycle: "one_time",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://cryptobriefing.com/google-resets-gemini-quota-antigravity-models/",
source_name: "CryptoBriefing",
},
{
key: "cursor-grok-build-weekly-pool",
vendor_id: "cursor",
service: "Cursor（Grok Build）",
plan: "The X Subscription（Plus/Premium/Super/Ultra）",
rule_text: "新订阅（The X Subscription）付费计划含每周用量池（Grok 4.7/4.6/4.5 与 Composer 2.5），在 Grok Build 与 Grok 间共享、每周刷新；Premium 为 4x Plus、Super 15x、Ultra 50x。旧版计划（Pro/Pro+/Ultra 等）维持每月双池（Grok Build Models + Other Models）按账单周期重置。剩余用量与下次重置日在编辑器设置及 grok.com/dashboard 的 Usage 查看。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "https://grok.com/help/account-and-billing/pricing",
source_url: "https://grok.com/help/account-and-billing/pricing",
source_name: "Grok Help 官方定价说明",
},
{
key: "mistral-monthly-allowance",
vendor_id: "mistral",
service: "Mistral（Vibe/Studio/API）",
plan: "全部计划",
rule_text: "各计划含每月用量额度、按账单周期重置，含额度先于预付 credits 消耗；含额度分 Vibe&Studio 与 API 两部分（Pro/Education/Team 两者皆含）。Free 模式仅含 Vibe/Studio 月度额度、不含 API 用量（2026年11月初起免费 API 取消，旧 Experiment 免费层已移除）；额度用尽且未开 pay-as-you-go 时 Vibe Code 停至下一账单周期。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://docs.mistral.ai/admin/billing-usage/usage-limits#request-higher-limits",
source_url: "https://docs.mistral.ai/admin/billing-usage/usage-limits#request-higher-limits",
source_name: "Mistral Docs",
},
{
key: "moonshot-kimi-code-rolling-5h",
vendor_id: "moonshot",
service: "Kimi Code",
plan: "Plus及以上新套餐",
rule_text: "新套餐（Plus及以上）保留滚动5小时用量限制、已取消每周限制；5小时窗口滚动恢复，触顶需等窗口滚动、购Extra Usage或升级。旧套餐仍保留5小时加每周双限。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "https://www.kimi.ai/help/membership/update-rules",
source_url: "https://www.kimi.ai/help/membership/update-rules",
source_name: "Kimi帮助中心",
},
{
key: "moonshot-kimi-monthly-shared-pool",
vendor_id: "moonshot",
service: "Kimi会员共享额度池",
plan: "月付/年付订阅",
rule_text: "会员全部功能共享同一月度credit池，按订阅周年日刷新（非自然月），未用完清零不结转；月池耗尽时即使Kimi Code短窗有余量也无法继续请求，需等下周期刷新或升级。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://www.kimi.ai/help/membership/update-rules",
source_url: "https://www.kimi.ai/help/membership/update-rules",
source_name: "Kimi帮助中心",
},
{
key: "zhipu-glm-coding-plan-rolling-5h",
vendor_id: "zhipu",
service: "GLM Coding Plan",
plan: "Lite/Pro/Max",
rule_text: "Coding Plan积分5小时滚动刷新（消耗5小时后动态恢复）：Lite每5小时2000分、Pro 12000分、Max 28000分；与按量API的2000万体验包不互通。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "https://modelplan.guanbear.com/plans/bigmodel-coding-plan",
source_url: "https://modelplan.guanbear.com/plans/bigmodel-coding-plan",
source_name: "ModelPlan",
},
{
key: "zhipu-glm-coding-plan-weekly",
vendor_id: "zhipu",
service: "GLM Coding Plan",
plan: "Lite/Pro/Max",
rule_text: "Coding Plan周额度自订阅开通起每7天一循环重置：Lite每周10000分、Pro 60000分、Max 140000分；5小时池与周池任一耗尽都会阻断调用，需等对应窗口重置。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "https://modelplan.guanbear.com/plans/bigmodel-coding-plan",
source_url: "https://modelplan.guanbear.com/plans/bigmodel-coding-plan",
source_name: "ModelPlan",
},
{
key: "zhipu-autoclaw-weekly-clear",
vendor_id: "zhipu",
service: "AutoClaw每周福利",
plan: "客户端登录用户",
rule_text: "AutoClaw每周福利按周发放、周日23:59统一清零不结转（最近一轮11月23至29日国内100M Tokens/10000积分已于11月29日23:59失效）；每账号每轮限领一次，仅客户端内使用、不能导出API，下一轮以官方公告为准。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "https://www.cnesa.cn/13000.html",
source_url: "https://www.cnesa.cn/13000.html",
source_name: "CNESA免费模型日报",
},
{
key: "doubao-ark-daily-checkin-reset",
vendor_id: "doubao",
service: "火山方舟协作奖励计划",
plan: "实名用户",
rule_text: "每日签到200万Tokens按自然日重置、不累积，必须当天手动签到领取；安心体验每模型50万为一次性额度不在此重置范围内。",
cycle: "daily",
tz: "Asia/Shanghai",
check_url: "https://www.airukou.cn/blog/20052",
source_url: "https://www.airukou.cn/blog/20052",
source_name: "Ai入口",
},
{
key: "doubao-arkclaw-monthly-reset",
vendor_id: "doubao",
service: "ArkClaw试用Tokens",
plan: "ArkClaw订阅用户",
rule_text: "ArkClaw每月5000万试用Tokens于每月月初自动发放，按自然月结算并全量重置，未用完不结转至下月。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://docs.volcengine.com/docs/arkclaw/limited-timetokeneventpurchasearkclawandreceivea50mmonthtokenexperiencepackage?lang=en",
source_url: "https://docs.volcengine.com/docs/arkclaw/limited-timetokeneventpurchasearkclawandreceivea50mmonthtokenexperiencepackage?lang=en",
source_name: "火山引擎官方文档",
},
{
key: "qwen-bailian-token-plan-monthly",
vendor_id: "qwen",
service: "百炼Token Plan",
plan: "个人版四档",
rule_text: "Token Plan Credits按月重置不结转（Lite 20000、Essential 45000、Standard 80000、Pro 200000 Credits/月），仅华北2（北京）可用；额度耗尽且无用量包时调用直接阻断、不自动转按量付费，免费Tokens与订阅额度相互独立不互通。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://developer.aliyun.com/article/1788699",
source_url: "https://developer.aliyun.com/article/1788699",
source_name: "阿里云开发者社区",
},
{
key: "minimax-mplan-windows",
vendor_id: "minimax",
service: "MiniMax M Plan",
plan: "Go/Explore/Build",
rule_text: "M Plan用量以5小时滚动窗（非视频模型）加每周窗（全部模型）双重计量，文本/图像/语音共享额度且不结转；超额可用有效期1年的credits包抵扣。Free层无API Key，不适用订阅窗。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "https://www.usagepricing.com/blueprint/minimax",
source_url: "https://www.usagepricing.com/blueprint/minimax",
source_name: "UsagePricing",
},
{
key: "openai-codex-5h-window",
vendor_id: "openai",
service: "ChatGPT Work / Codex 用量额度",
plan: "Plus 与 Business Standard",
rule_text: "5 小时滚动窗口 + 每周额度双限：新窗口在上一窗口结束后首次发送消息时开启，窗口内用量取决于模型与任务复杂度（非固定消息数；Plus 参考区间如 GPT-6.2 Sol 约 17–180 条本地消息/5 小时）。2026-11-26 起计量修复生效：GPT-6.2 Astra 触达上限快 40%、Sol 快 25%（此前少算），官方参考区间未变。2026 年 12 月起 Plus/Pro/Business 的额度在 ChatGPT 与 Codex 间共享。在 Settings>Usage 查看剩余量与重置时间；banked reset 兑换后周期重新计时。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "https://limitdigest.com/guides/gpt-6-2-billing-fix-codex-limits/",
source_url: "https://limitdigest.com/guides/gpt-6-2-billing-fix-codex-limits/",
source_name: "LimitDigest（引 OpenAI 官方帖与帮助页，2026-12-02 更新）",
},
{
key: "openai-codex-weekly-allowance",
vendor_id: "openai",
service: "ChatGPT Work / Codex 用量额度",
plan: "Pro（$100/$200/$500）与 Business Premium；Plus/Business Standard 亦有周限",
rule_text: "每周额度按 7 天周期重置（周期自本期首次请求起算，重置后下一次请求开启新周期）；Pro 与 Business Premium 无 5 小时窗口、只有周限，Plus/Business Standard 需 5 小时与周额度同时有余量才能继续。2026-11-26 GPT-6.2 计量修复后周额度消耗同样加快（Astra +40%、Sol +25% 触达速度）。2026 年 12 月起 Plus/Pro/Business 额度跨 ChatGPT 与 Codex 共享，即时聊天不消耗该额度。官方不公布固定周额度数字，以 Settings>Usage 显示为准。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "https://limitdigest.com/guides/gpt-6-2-billing-fix-codex-limits/",
source_url: "https://limitdigest.com/guides/gpt-6-2-billing-fix-codex-limits/",
source_name: "LimitDigest（引 OpenAI 官方帖与帮助页，2026-12-02 更新）",
},
{
key: "harness-free-monthly-reset",
vendor_id: "harness",
service: "Harness Free",
plan: "Free",
rule_text: "Free计划每月1000 Harness Subscription Units按月重置、未用不结转；Units在全部Harness能力间共享同一余额消耗。11月下旬官方将计费改为统一Units模式（Essentials捆绑套餐下线）。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://www.harness.io/pricing",
source_url: "https://www.harness.io/pricing",
source_name: "Harness官方定价页",
},
{
key: "zhipu-glm-coding-plan-5h-window",
vendor_id: "zhipu",
service: "GLM Coding Plan",
plan: "GLM Coding Plan",
rule_text: "滚动5小时窗口：每笔用量在消耗5小时后恢复。模型积分=（未缓存输入×输入系数+缓存命中×缓存系数+输出×输出系数）÷10000，联网搜索、网页读取、Zread固定1.2积分/次另计。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://coding-plan.org/quota-calculator",
source_name: "AI Coding Plan额度规则（引智谱官方完整规则）",
},
{
key: "zhipu-glm-coding-plan-weekly-window",
vendor_id: "zhipu",
service: "GLM Coding Plan",
plan: "GLM Coding Plan",
rule_text: "7天窗口自购买时起每七天刷新，与滚动5小时限制同时生效。工作日14:00-18:00为高峰，其余时段模型积分按50%扣减（北京时间）。ZCode原客户端专属1.5倍用量活动已结束，不再叠加客户端折扣。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://coding-plan.org/quota-calculator",
source_name: "AI Coding Plan额度规则（引智谱官方完整规则）",
},
{
key: "qwen-token-plan-monthly-clear",
vendor_id: "qwen",
service: "阿里云百炼Token Plan",
plan: "Token Plan个人版",
rule_text: "套餐内Credits当月清零、不结转至下个月，耗尽后可购加油包补充。夜间22:00至次日08:00（北京时间）指定模型Credits消耗自动折扣（Qwen3.8系4折、DeepSeek v4系5折），无需报名。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://www.aliyun.com/benefit/scene/tokenplan",
source_url: "https://developer.aliyun.com/article/1785523",
source_name: "阿里云开发者社区",
},
{
key: "doubao-work-weekly-credits",
vendor_id: "doubao",
service: "豆包工作订阅",
plan: "标准/加强/高级",
rule_text: "订阅额度按7天发放：标准版每7天2100额度、加强版5600、高级版14000。签到赠送额度优先于套餐额度消耗，每笔自发放起30天有效。个人日常简单问答不消耗付费额度（由系统判定）。",
cycle: "weekly",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://news.aibase.com/news/31988",
source_name: "AIBase",
},
{
key: "tencent-workbuddy-hy4-daily-quota",
vendor_id: "tencent",
service: "腾讯WorkBuddy Hy4 flash",
plan: "限免期",
rule_text: "限免期（至12月31日）内官方对每日免费额度做合理分配、订阅用户额度更高；触及免费限额后可消耗积分继续使用，页面提示额度重置时间，当日资源繁忙时进入排队。",
cycle: "daily",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://www.ithome.com/1/034/565.htm",
source_name: "IT之家",
},
{
key: "github-copilot-ai-credits-monthly",
vendor_id: "github",
service: "GitHub Copilot",
plan: "Free / Pro / Pro+ / Max / Student",
rule_text: "Copilot 个人计划含每月 GitHub AI Credits 额度（1 credit=$0.01），Chat/CLI/云端智能体等消耗 credits，代码补全不计 credits。付费计划月额度=基础额度+flex 额度：Pro 共1,500、Pro+ 共7,000、Max 共20,000（flex 部分官方可调整）；Free 每月2,000次补全、Student 无限补全，两者均含 credits 额度且仅自动选模。额度不结转，每月1日 00:00 UTC 重置为全额、与账单日无关；用尽可购额外用量或等下月重置。",
cycle: "monthly",
tz: "UTC",
check_url: "https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing#what-happens-if-i-exceed-my-included-ai-credits",
source_url: "https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing#what-happens-if-i-exceed-my-included-ai-credits",
source_name: "GitHub 官方文档",
},
{
key: "perplexity-free-pro-search-daily",
vendor_id: "perplexity",
service: "Perplexity",
plan: "Free (Standard)",
rule_text: "Free 计划：基础搜索近乎不限，Pro Searches 每天3次（按日刷新），Research 每月1次，文件上传有未公布数值的限额；无高级模型选择与图像生成。Pro/Max 改为按周/按月限额，官方未公布具体数值，以账户用量显示为准。",
cycle: "daily",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://www.enrichlabs.ai/blog/perplexity-pricing",
source_name: "Enrich Labs（引 Perplexity 官方计划页）",
},
];

const SEED_NEWS = [
{
dedupe_key: "seed:openai-shared-allowance-dec-2026",
vendor_id: "openai",
title: "OpenAI 把 ChatGPT 与 Codex 的额度合并了",
summary:
"12 月起 Plus/Pro/Business 变成一份共享额度：在 ChatGPT 里聊得多，Codex 就少，反过来也一样。你两个都在用，记得去 设置 → 用量 看合并后的剩余和重置时间，别到赶工时才发现额度被另一边吃光。",
level: "major",
event_date: "2026-12-01",
source_url: "https://standardcompute.com/codex-usage-limits",
source_name: "Standard Compute（引 OpenAI 帮助中心）",
},
{
dedupe_key: "seed:nvidia-nemotron-4-super-2026-12",
vendor_id: "nvidia",
title: "NVIDIA 预告 Nemotron 4 Super：主打智能体的开放模型",
summary:
"在 GTC 华盛顿上宣布：Nemotron 4 Super 预计 2027 年初发布、专为智能体场景，Nemotron 3.5 Decision 本月晚些时候先到。想在本地跑智能体工作流的可以先观望参数与开放权重细节。",
level: "notable",
event_date: "2026-12-01",
source_url: "https://explainx.ai/blog/nvidia-nemotron-4-super-decision-model-gtc-washington-december-2026",
source_name: "explainx.ai",
},
{
dedupe_key: "seed:mistral-clipstral-embed-2026-12",
vendor_id: "mistral",
title: "Mistral 发布多模态嵌入模型 Clipstral",
summary:
"1.24B 开放权重，把图像、视频和多语言文本映射到同一个向量空间。做素材检索、作品集语义搜索这类活儿，成本会更低。",
level: "normal",
event_date: "2026-12-01",
source_url: "https://www.marktechpost.com/category/technology/artificial-intelligence/language-model/",
source_name: "MarkTechPost",
},
{
dedupe_key: "seed:tencent-hy-image-3-5",
vendor_id: "tencent",
title: "腾讯混元 Hy Image3.5 preview 发布：文生图/图生图，最高 2K",
summary:
"9月22日腾讯混元发布图像生成模型 Hy Image3.5 preview：支持文生图与图生图，最高输出 2K 分辨率，通过腾讯云 API 提供服务（约 $0.024/张）。与文本模型 Hy4 是不同产品线，面向图像创作场景。",
level: "notable",
event_date: "2026-09-22",
source_url: "https://hunyuan.tencent.com/model/hy-image",
source_name: "腾讯混元官方",
},
{
dedupe_key: "seed:tencent-hy-asr-3-0",
vendor_id: "tencent",
title: "腾讯混元 Hy ASR 3.0 preview 发布：语音转文字模型",
summary:
"腾讯混元发布语音识别模型 Hy ASR 3.0 preview，专注语音转文字，与文本模型 Hy4、图像模型 Hy Image 分属不同产品线，面向会议记录、字幕与语音交互场景。",
level: "normal",
event_date: "2026-11-03",
source_url: "https://hunyuan.tencent.com/model/hy-asr",
source_name: "腾讯混元官方",
},
{
dedupe_key: "seed:tencent-hy3d-3-6",
vendor_id: "tencent",
title: "腾讯混元 Hy3D 3.6 发布：生产级 3D 资产生成，最高 200 万面 8K 贴图",
summary:
"11月27日腾讯混元发布 Hy3D 3.6：原生 3D 生成模型，最高 200 万面、贴图最高 8K，带 PBR 材质与水密网格，输出可直接进生产流程的 3D 资产；已上腾讯云 Token Hub API（每次约 3–9 元，上线期间 8 折），普通用户每天可免费体验 5 次。",
level: "notable",
event_date: "2026-11-27",
source_url: "https://hunyuan.tencent.com/model/hy3d",
source_name: "腾讯混元官方",
},
{
dedupe_key: "seed:anthropic-claude-opus-5-5",
vendor_id: "anthropic",
title: "Claude Opus 5.5 发布：Fable 5.1 级性能，运行成本比 Opus 5 低 40%",
summary:
"9月22日 Anthropic 发布 Claude 5.5 家族首个模型 Opus 5.5：多数工作达到 Fable 5.1 水平，典型负载成本比 Opus 5 低 40%（输入 $4/百万、输出 $20/百万，缓存读取 $0.20/百万），输出速度快 30% 以上；智能体编码、计算机使用与知识工作基准领先，自动化行为审计为历来最佳。Pro/Max/Team 五小时限额同步上调，订阅用户另得一次可保存的限额重置。",
level: "major",
event_date: "2026-09-22",
source_url: "https://www.anthropic.com/claude-opus-5-5",
source_name: "Anthropic 官方",
},
{
dedupe_key: "seed:minimax-m3-2026-06",
vendor_id: "minimax",
title: "MiniMax M3 发布：1M 上下文原生多模态，MSA 稀疏注意力",
summary:
"6月1日 MiniMax 发布旗舰模型 M3：约 428B 总参数、23B 激活的 MoE，自研 MSA 稀疏注意力实现 100 万 token 上下文（1M 处单 token 计算量为上代 1/20，预填充约 9 倍、解码约 15 倍加速），原生支持文本/图像/视频输入与桌面操作，SWE-Bench Pro 59.0%。权重已按 MiniMax Community License 开放，API 输入 $0.60/百万、输出 $2.40/百万。",
level: "notable",
event_date: "2026-06-01",
source_url: "https://www.minimax.io/blog/minimax-m3",
source_name: "MiniMax 官方",
},
{
dedupe_key: "seed:minimax-music-3-0",
vendor_id: "minimax",
title: "MiniMax Music 3.0 开放权重：一次生成最长 5 分钟完整歌曲",
summary:
"8月13日 MiniMax 开放 Music 3.0 权重：约 11.1B 参数，由带段落标签的歌词与结构化音乐描述一次生成最长 5 分钟、32kHz 立体声完整歌曲（人声+编曲+制作）；8B 全局 LLM 规划结构、0.6B 局部模型补细节，附提示词改写工具。权重在 Hugging Face/GitHub/ModelScope，24GB 显存可跑；API 版 music-3.0 已于 7 月上线。",
level: "notable",
event_date: "2026-08-13",
source_url: "https://www.minimax.io/blog/minimax-music-3-0-next-generation-open-weights-production-ready-versatile-music-model",
source_name: "MiniMax 官方",
},
{
dedupe_key: "seed:minimax-speech-2-8",
vendor_id: "minimax",
title: "MiniMax Speech 2.8 发布：原生音效标签与 10 秒声音克隆",
summary:
"1月23日 MiniMax 发布语音模型 Speech 2.8（HD/Turbo 双版本）：原生支持语气词、呼吸、停顿等音效标签，约 10 秒样本即可克隆声音，音频清理与跨语言口音表现提升；已上线 MiniMax Audio 与 API。",
level: "normal",
event_date: "2026-01-23",
source_url: "https://www.minimax.io/news/minimax-speech-28",
source_name: "MiniMax 官方",
},
{
dedupe_key: "seed:github-opus-4-8-fast-deprecated",
vendor_id: "github",
title: "Claude Opus 4.8 (fast) 已于 11 月 30 日在 GitHub 全面弃用",
summary:
"11月30日起 GitHub 已在全部 Claude Opus 4.8 (fast) 体验中弃用该模型，包括 Copilot Chat、内联编辑、Ask 与 Agent 模式及代码补全。",
level: "normal",
event_date: "2026-11-30",
source_url: "https://blog.github.com/changelog/2026-11-30-claude-opus-4-8-fast-deprecated-on-november-30-2026/",
source_name: "GitHub Copilot",
},
{
dedupe_key: "seed:github-secure-build-ai-code",
vendor_id: "github",
title: "AI 写更多代码时如何安全构建：GitHub 的分层检查方案",
summary:
"GitHub 指出 2026 年 1–10 月其检测到的漏洞超 2 亿个、同比翻倍，并给出分层方案：提交前用 /security-review 做本地安全审查，PR 阶段 CodeQL 与 AI Scanning 双路检查，存量代码用 Standard AI Scan 扫默认分支，重大发布可用 Deep Scan 深扫；所有发现汇入同一代码扫描待办并可走自动修复。",
level: "normal",
event_date: "2026-12-02",
source_url: "https://blog.github.com/security/application-security/how-do-you-build-securely-when-ai-is-writing-more-of-the-code/",
source_name: "GitHub 博客",
},
{
dedupe_key: "seed:github-copilot-code-review-agents",
vendor_id: "github",
title: "Copilot 代码审查重构：多智能体评审 + 新增 Max 档",
summary:
"GitHub 用多个独立评审智能体（不同模型互补盲点）重构 Copilot 代码审查：Lite 4×GPT-5.6 Luna 投票聚合，Balanced 3×GPT-6.1 Sol 智能体聚合，新增 Max 档 8 个评审（GPT-6.1 Sol×4、Claude Opus 5.5×2、GPT-6 Astra×2）；线上实验显示 Max 召回 67%、精确率 73%，中位成本 $7.90/次、约 12 分钟。",
level: "notable",
event_date: "2026-11-30",
source_url: "https://blog.github.com/ai-and-ml/github-copilot/more-agents-fewer-blind-spots-inside-github-copilot-code-review/",
source_name: "GitHub 博客",
},
];

async function seedData(env: Env): Promise<void> {
/* 墓碑：已被同题合并掉的种子行不再重插（防孪生复活 churn） */
const tombRow = await env.DB.prepare("SELECT value FROM meta WHERE key='seed_tombstones'").first<{ value: string }>().catch(() => null);
const tombstones = new Set<string>(tombRow ? (JSON.parse(tombRow.value) as string[]) : []);
const stmts: D1PreparedStatement[] = [];
for (const d of [...SEED_DEALS, ...IMPORTED_DEALS]) {
if (tombstones.has(d.dedupe_key)) continue;
stmts.push(
env.DB.prepare(
`INSERT OR IGNORE INTO deals (vendor_id, title, kind, description, value_label, eligibility, original_title, original_description, original_eligibility, claim_url, source_url, source_name, deadline_ms, points, origin, dedupe_key, discovered_at, verified_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'seed',?,?,?,?)`,
).bind(
d.vendor_id, d.title, d.kind, d.description, d.value_label, d.eligibility, d.title, d.description, d.eligibility,
d.claim_url, d.source_url, d.source_name, "deadline_ms" in d ? d.deadline_ms : null, d.points, d.dedupe_key,
VERIFIED_SEED_MS, VERIFIED_SEED_MS, VERIFIED_SEED_MS,
),
);
}
for (const r of SEED_RESETS) {
stmts.push(
env.DB.prepare(
`INSERT INTO reset_rules (key, vendor_id, service, plan, rule_text, cycle, tz, check_url, source_url, source_name, verified_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(key) DO UPDATE SET vendor_id=excluded.vendor_id, service=excluded.service, plan=excluded.plan,
rule_text=excluded.rule_text, cycle=excluded.cycle, tz=excluded.tz, check_url=excluded.check_url,
source_url=excluded.source_url, source_name=excluded.source_name,
verified_at=MAX(reset_rules.verified_at, excluded.verified_at)`,
).bind(r.key, r.vendor_id, r.service, r.plan, r.rule_text, r.cycle, r.tz, r.check_url, r.source_url, r.source_name, VERIFIED_SEED_MS),
);
}
/* 墓碑复活：种子行被合并删除后若无同来源存活行承接内容（如合并 donor 冲坏后又被删），
   解除墓碑重插种子行，保证 Opus 5.5/MiniMax 类条目不永久丢失 */
const { results: liveNewsUrls } = await env.DB.prepare("SELECT source_url FROM news_items").all<{ source_url: string }>().catch(() => ({ results: [] as { source_url: string }[] }));
const normUrlKey = (u: string): string => {
try {
const p = new URL(u);
return p.hostname.toLowerCase().replace(/^www\./, "") + p.pathname.replace(/\/+$/, "");
} catch { return ""; }
};
const liveUrlSet = new Set(liveNewsUrls.map((r) => normUrlKey(r.source_url ?? "")));
let tombstonesChanged = false;
for (const n of SEED_NEWS) {
if (tombstones.has(n.dedupe_key) && !liveUrlSet.has(normUrlKey(n.source_url))) {
tombstones.delete(n.dedupe_key);
tombstonesChanged = true;
}
}
if (tombstonesChanged) {
stmts.push(env.DB.prepare("INSERT INTO meta (key, value) VALUES ('seed_tombstones', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify([...tombstones])));
}
for (const n of SEED_NEWS) {
if (tombstones.has(n.dedupe_key)) continue;
stmts.push(
env.DB.prepare(
`INSERT OR IGNORE INTO news_items (vendor_id, title, summary, original_title, original_summary, level, source_url, source_name, event_date, origin, dedupe_key, discovered_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?, 'seed',?,?,?)`,
).bind(n.vendor_id, n.title, n.summary, n.title, n.summary, n.level, n.source_url, n.source_name, n.event_date, n.dedupe_key, VERIFIED_SEED_MS, VERIFIED_SEED_MS),
);
/* 种子新闻摘要被扫描短提取冲空时恢复种子摘要（标题/原文一并恢复） */
stmts.push(
env.DB.prepare(
`UPDATE news_items SET title=?, summary=?, original_title=?, original_summary=? WHERE dedupe_key=? AND length(COALESCE(summary,'')) < 15`,
).bind(n.title, n.summary, n.title, n.summary, n.dedupe_key),
);
}
await env.DB.batch(stmts);
/* 受损种子行恢复：展示标题/摘要被英文覆盖（需翻译判定为真）时恢复策展中文 */
for (const n of SEED_NEWS) {
if (tombstones.has(n.dedupe_key)) continue;
const row = await env.DB.prepare("SELECT title, summary FROM news_items WHERE dedupe_key=?").bind(n.dedupe_key).first<{ title: string; summary: string }>().catch(() => null);
if (row && (needsTranslation(row.title) || needsTranslation(row.summary))) {
await env.DB.prepare("UPDATE news_items SET title=?, summary=?, original_title=?, original_summary=? WHERE dedupe_key=?")
.bind(n.title, n.summary, n.title, n.summary, n.dedupe_key).run().catch(() => null);
}
}
for (const d of [...SEED_DEALS, ...IMPORTED_DEALS]) {
if (tombstones.has(d.dedupe_key)) continue;
const row = await env.DB.prepare("SELECT title, description FROM deals WHERE dedupe_key=?").bind(d.dedupe_key).first<{ title: string; description: string }>().catch(() => null);
if (row && (needsTranslation(row.title) || needsTranslation(row.description))) {
await env.DB.prepare("UPDATE deals SET title=?, description=?, eligibility=?, value_label=?, original_title=?, original_description=?, original_eligibility=? WHERE dedupe_key=?")
.bind(d.title, d.description, d.eligibility, d.value_label, d.title, d.description, d.eligibility, d.dedupe_key).run().catch(() => null);
}
}
}

const INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_deals_vendor ON deals(vendor_id);
CREATE INDEX IF NOT EXISTS idx_news_date ON news_items(event_date DESC);
`;

let schemaReady: Promise<void> | null = null;
function ensureSchema(env: Env): Promise<void> {
if (!schemaReady) {
schemaReady = (async () => {
// 先只建表（不建索引）：旧表缺新列时建索引会整批失败，必须迁移后再建索引
await env.DB.exec(SCHEMA_SQL);
await migrateOldSchema(env);
await env.DB.exec(SCHEMA_SQL);
await env.DB.exec(INDEX_SQL);
await seedData(env);
await repairDatesAndResets(env);
})();
// 失败时清掉缓存的 rejected promise，允许下一次请求重试，而不是永久 1101
schemaReady.catch(() => {
schemaReady = null;
});
}
return schemaReady;
}

/**
 * 存量修复（幂等）：
 * 1. verified_at=0 的行回填真实核实时间（旧迁移写了 0，前端会显示 1970）：
 *    重置规则回填种子核实日；福利回填其发现时间（无则种子核实日）。
 * 2. 重置规则同产品重复行清理（种子 key 与扫描 key 并存导致双卡）：
 *    保留策展行、合并 verified_at、删除重复行、订阅 key 迁移到保留行。meta 标记只跑一次。
 */
async function repairDatesAndResets(env: Env): Promise<void> {
await env.DB.batch([
env.DB.prepare("UPDATE reset_rules SET verified_at=? WHERE verified_at=0").bind(VERIFIED_SEED_MS),
env.DB.prepare("UPDATE deals SET verified_at=CASE WHEN discovered_at>0 THEN discovered_at ELSE ? END WHERE verified_at=0").bind(VERIFIED_SEED_MS),
]);
const done = await getMeta(env, "resets_deduped_v1");
if (done === "1") return;
const { results: rows } = await env.DB.prepare("SELECT * FROM reset_rules ORDER BY id ASC").all<Record<string, unknown>>();
const { kept, remap } = dedupeResetRows(rows);
if (remap.size) {
const stmts: D1PreparedStatement[] = [];
for (const r of kept) {
stmts.push(env.DB.prepare("UPDATE reset_rules SET verified_at=? WHERE key=?").bind(Number(r.verified_at ?? 0), String(r.key)));
}
for (const droppedKey of remap.keys()) {
stmts.push(env.DB.prepare("DELETE FROM reset_rules WHERE key=?").bind(droppedKey));
}
await env.DB.batch(stmts);
const raw = await getSetting(env, "subscribed");
if (Array.isArray(raw)) {
const next = [...new Set(raw.filter((x): x is string => typeof x === "string").map((k) => remap.get(k) ?? k))];
await setSetting(env, "subscribed", next);
}
}
await setMeta(env, "resets_deduped_v1", "1");
}

/* ---------------- 设置与元数据 ---------------- */

async function getSetting(env: Env, key: string): Promise<unknown> {
const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first<{ value: string}>();
if (!row) return null;
try {
return JSON.parse(row.value);
} catch {
return null;
}
}

async function setSetting(env: Env, key: string, value: unknown): Promise<void> {
await env.DB.prepare(
"INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
)
.bind(key, JSON.stringify(value))
.run();
}

async function getMeta(env: Env, key: string): Promise<string | null> {
const row = await env.DB.prepare("SELECT value FROM meta WHERE key=?").bind(key).first<{ value: string}>();
return row?.value?? null;
}

async function setMeta(env: Env, key: string, value: string): Promise<void> {
await env.DB.prepare(
"INSERT INTO meta (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
)
.bind(key, value)
.run();
}

/* 默认全关注：与空间版当前状态一致（空间 getradar 19 家 follows 全开）。
   旧版默认关 8 家导致重置日历只显示 20/38 条、相关福利被过滤，终验 #24 已纠正。 */
const DEFAULT_OFF_VENDORS = new Set<string>();

function resolveFollows(raw: unknown): Record<string, boolean> {
const follows: Record<string, boolean> = {};
for (const v of VENDORS) {
const f = (raw as Record<string, unknown> | undefined)?.[v.id];
follows[v.id] = typeof f === "boolean"? f:!DEFAULT_OFF_VENDORS.has(v.id);
}
return follows;
}

const VENDOR_LABELS: Record<string, string> = Object.fromEntries(VENDORS.map((v) => [v.id, v.name]));

/* ---------------- 精选评分（与空间版 featuredScoreFor 一致） ---------------- */

const FEATURED_THRESHOLD = 50;
const FAVORITE_POINTS = 2;

function featuredScoreFor(
d: { points: number; kind: string; vendor: string; title: string; description: string; expires_at: number | null; discovered_at: number},
now: number,
subscribedVendors: Set<string>,
keywords: string[],
): { score: number; reason: string} {
let score = d.points * 1.2;
const remainMs = d.expires_at!= null? d.expires_at - now: null;
const urgent3d = remainMs!= null && remainMs > 0 && remainMs <= 3 * 24 * 3600 * 1000;
if (remainMs!= null && remainMs > 0) {
if (remainMs <= 3 * 24 * 3600 * 1000) score += 18;
else if (remainMs <= 7 * 24 * 3600 * 1000) score += 12;
else if (remainMs <= 14 * 24 * 3600 * 1000) score += 6;
}
const ageMs = now - d.discovered_at;
const freshToday = ageMs <= 24 * 3600 * 1000;
if (freshToday) score += 10;
else if (ageMs <= 3 * 24 * 3600 * 1000) score += 5;
if (d.kind === "student") score += 8;
if (d.kind === "event") score += 8;
if (/限量|首发|限额/.test(d.title + d.description)) score += 4;
if (subscribedVendors.has(d.vendor)) score += 12;
if (d.vendor === "google" || d.vendor === "openai") score += 8;
if (keywords.some((kw) => kw && (d.title + d.description).includes(kw))) score += 6;
const reason = urgent3d
? "3 天内截止"
: freshToday
? "今日新上架"
: d.kind === "student"
? "学生可领"
: subscribedVendors.has(d.vendor)
? "你订阅的服务"
: d.points >= 45
? "价值最高"
: d.kind === "event"
? "限时活动"
: "高价值";
return { score, reason};
}

/* ---------------- /api/radar ---------------- */

const SCAN_STALE_MS = 10 * 60 * 1000;

/**
 * 重置规则去重：同产品（特征词匹配）只保留一行。
 * 保留规则：有 plan 的（种子策展行）优先，其次 verified_at 最新，再 id 最小。
 * 返回保留行与被合并 key → 保留 key 的映射（订阅状态随之迁移）。
 */
function dedupeResetRows(rows: Record<string, unknown>[]): { kept: Record<string, unknown>[]; remap: Map<string, string> } {
  /* 非传递合并：只与簇代表（首行）比对，避免桥接行把多个产品簇连成一簇；
     跨厂商只在服务名特征词完全一致时合并（GitHub Copilot ↔ Microsoft Copilot 由写入侧匹配处理）。
     计划级种子保护：同产品但计划或窗口不同的行是不同规则，不合并；
     扫描行（plan 为空）仍并入同产品同窗口的种子行 */
  const normKey = (x: unknown): string => String(x ?? "").toLowerCase().replace(/[\s\p{P}]/gu, "");
  const sameResetRow = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => {
    if (!sameResetProduct(String(a.service ?? ""), String(b.service ?? ""))) return false;
    if (String(a.cycle ?? "") !== String(b.cycle ?? "")) return false;
    const planA = normKey(a.plan);
    const planB = normKey(b.plan);
    if (planA && planB && (planA !== planB || normKey(a.service) !== normKey(b.service))) return false;
    return true;
  };
  const clusters: Record<string, unknown>[][] = [];
  for (const r of rows) {
    const hit = clusters.find((c) => {
      const rep = c[0];
      if (String(rep.vendor_id ?? "") !== String(r.vendor_id ?? "")) return false;
      return sameResetRow(rep, r);
    });
    if (hit) hit.push(r);
    else clusters.push([r]);
  }
const kept: Record<string, unknown>[] = [];
const remap = new Map<string, string>();
for (const cluster of clusters.values()) {
const best = [...cluster].sort((a, b) => {
const planA = String(a.plan ?? "") ? 0 : 1;
const planB = String(b.plan ?? "") ? 0 : 1;
return planA - planB || Number(b.verified_at ?? 0) - Number(a.verified_at ?? 0) || Number(a.id) - Number(b.id);
})[0];
const mergedVerified = Math.max(...cluster.map((r) => Number(r.verified_at ?? 0)));
kept.push(mergedVerified > Number(best.verified_at ?? 0) ? { ...best, verified_at: mergedVerified } : best);
for (const r of cluster) {
if (r.key !== best.key) remap.set(String(r.key), String(best.key));
}
}
kept.sort((a, b) => Number(a.id) - Number(b.id));
return { kept, remap };
}

async function radarPayload(env: Env): Promise<unknown> {
const now = Date.now();
const [dealRes, newsRes, resetRes, stateRes, favRes] = await Promise.all([
env.DB.prepare("SELECT * FROM deals ORDER BY discovered_at DESC").all<Record<string, unknown>>(),
env.DB.prepare("SELECT * FROM news_items ORDER BY event_date DESC, id DESC").all<Record<string, unknown>>(),
env.DB.prepare("SELECT * FROM reset_rules ORDER BY id ASC").all<Record<string, unknown>>(),
env.DB.prepare("SELECT * FROM item_states").all<{ item_type: string; item_id: number; state: string; state_at: number}>(),
env.DB.prepare("SELECT * FROM favorites").all<{ item_type: string; item_id: number}>(),
]);
const stateByKey = new Map<string, { state: string; at: number}>();
for (const s of stateRes.results) stateByKey.set(`${s.item_type}:${s.item_id}`, { state: s.state, at: s.state_at});
const favSet = new Set(favRes.results.map((f) => `${f.item_type}:${f.item_id}`));

const follows = resolveFollows(await getSetting(env, "follows"));
/* 重置规则读时去重：同产品只出一张卡；订阅 key 随合并迁移到保留行 */
const { kept: keptResets, remap: resetKeyRemap } = dedupeResetRows(resetRes.results);
const subscribedRaw = await getSetting(env, "subscribed");
const subscribed = [
...new Set(
(Array.isArray(subscribedRaw)
? subscribedRaw.filter((x): x is string => typeof x === "string")
: ["chatgpt-codex-plus-window", "gemini-api-daily-quota"]
).map((k) => resetKeyRemap.get(k) ?? k),
),
];
const keywordsRaw = await getSetting(env, "keywords");
const keywords = Array.isArray(keywordsRaw)
? keywordsRaw.filter((x): x is string => typeof x === "string")
: [];

const deals = dealRes.results
.map((d) => {
const st = stateByKey.get(`deal:${d.id}`)?.state?? "pending";
const at = stateByKey.get(`deal:${d.id}`)?.at?? null;
return {
id: d.id as number,
vendor: d.vendor_id as string,
vendor_label: VENDOR_LABELS[d.vendor_id as string]?? (d.vendor_id as string),
title: d.title as string,
original_title: (d.original_title as string)?? "",
kind: d.kind as string,
description: d.description as string,
value_label: d.value_label as string,
eligibility: d.eligibility as string,
claim_link: d.claim_url as string,
source_url: d.source_url as string,
source_name: d.source_name as string,
expires_at: (d.deadline_ms as number | null)?? null,
points: d.points as number,
verified_at: d.verified_at as number,
discovered_at: d.discovered_at as number,
state: st,
expired: d.deadline_ms!= null && (d.deadline_ms as number) < now,
has_update: d.has_update === 1,
favorite: favSet.has(`deal:${d.id}`),
read_at: st === "read"? at: null,
};
})
.filter((d) => d.state!== "cleared");
/* 中文可见性闸门（第三阶段）：标题/正文仍英文主导的条目暂缓上架，repair 译完自动可见；
   价值标签多为金额/专名短语，不参与整卡门控（防英文标签把中文卡整张隐藏） */
deals.splice(0, deals.length, ...deals.filter((d) => !needsTranslation(d.title) && !needsTranslation(d.description) && !needsTranslation(d.eligibility)));

const subscribedVendors = new Set(
keptResets.filter((r) => subscribed.includes(r.key as string)).map((r) => r.vendor_id as string),
);
const featuredById = new Map<number, { score: number; reason: string}>();
deals
.filter((d) => d.state === "pending" &&!d.expired)
.map((d) => ({ d,...featuredScoreFor(d, now, subscribedVendors, keywords)}))
.filter((x) => x.score >= FEATURED_THRESHOLD)
.sort(
(a, b) =>
b.score - a.score ||
(a.d.expires_at?? Number.POSITIVE_INFINITY) - (b.d.expires_at?? Number.POSITIVE_INFINITY) ||
b.d.discovered_at - a.d.discovered_at,
)
/* 精选同题去重守卫：同规范化标题只进一张，空位按评分顺序补位 */
.filter((x, i, arr) => arr.findIndex((y) => y.d.title.replace(/[\s\p{P}]/gu, "").toLowerCase() === x.d.title.replace(/[\s\p{P}]/gu, "").toLowerCase()) === i)
.slice(0, 5)
.forEach((x) => featuredById.set(x.d.id, { score: x.score, reason: x.reason}));
const dealsOut = deals.map((d) => {
const f = featuredById.get(d.id);
return {
...d,
featured: f!= null,
featured_score: f? Math.round(f.score): 0,
featured_reason: f?.reason?? "",
};
});

const news = newsRes.results
.map((n) => {
const st = stateByKey.get(`news:${n.id}`)?.state?? "pending";
const at = stateByKey.get(`news:${n.id}`)?.at?? null;
return {
id: n.id as number,
title: n.title as string,
original_title: (n.original_title as string)?? "",
summary: n.summary as string,
level: n.level as string,
vendor_label: VENDOR_LABELS[n.vendor_id as string]?? (n.vendor_id as string)?? "",
event_date: n.event_date as string,
source_url: n.source_url as string,
source_name: n.source_name as string,
state: st,
has_update: n.has_update === 1,
favorite: favSet.has(`news:${n.id}`),
read_at: st === "read" || st === "dismissed"? at: null,
};
})
.filter((n) => n.state!== "cleared");
/* 窗口规则（数据层修复 B）：先过中文闸门再截断——旧逻辑 SQL LIMIT 120 在闸门前截断，
   被隐藏的英文行与新行把旧可见行/旧种子挤出窗口（计为丢失）。
   现在：闸门过滤后普通行取最新 300 条，seed/import 策展行豁免截断恒可见。 */
news.splice(0, news.length, ...news.filter((n) => !needsTranslation(n.title) && !needsTranslation(n.summary)));
const NEWS_WINDOW = 300;
if (news.length > NEWS_WINDOW) {
const curatedNewsIds = new Set(newsRes.results.filter((r) => /^(seed|import):/.test(String(r.dedupe_key ?? ""))).map((r) => r.id as number));
const curatedNews = news.filter((n) => curatedNewsIds.has(n.id));
const restNews = news.filter((n) => !curatedNewsIds.has(n.id));
const keptNews = [...curatedNews, ...restNews.slice(0, Math.max(0, NEWS_WINDOW - curatedNews.length))];
keptNews.sort((a, b) => String(b.event_date).localeCompare(String(a.event_date)) || b.id - a.id);
news.splice(0, news.length, ...keptNews);
}

const claimed = deals.filter((d) => d.state === "claimed");
const visibleDealIds = new Set(deals.map((d) => d.id));
const visibleNewsIds = new Set(news.map((n) => n.id));
const favoriteCount = favRes.results.filter((f) =>
f.item_type === "deal"? visibleDealIds.has(f.item_id): visibleNewsIds.has(f.item_id),
).length;
const favoritePoints = favoriteCount * FAVORITE_POINTS;

// 扫描进度（与空间版一致：10 分钟无进展自动回落为部分未完成）
const scanProg = await getMeta(env, "scan_in_progress");
const scanStarted = Number((await getMeta(env, "scan_started_at"))?? 0);
let session = await readSession(env);
let scanActive = scanProg === "1" && now - scanStarted < SCAN_STALE_MS;
if (scanProg === "1" &&!scanActive) {
await setMeta(env, "scan_in_progress", "0");
if (session &&!session.finished) {
session = {...session, finished: true};
await setMeta(env, "scan_session", JSON.stringify(session));
}
}
const pendingKeys = session? session.expected.filter((k) =>!session.done.includes(k)): [];
const labelOf = (k: string) => SCAN_GROUPS.find((g) => g.key === k)?.label?? k;
const scanProgress = {
total: session? session.expected.length: 0,
done: session? session.done.length: 0,
pending_labels: pendingKeys.map(labelOf),
partial:!!session &&!scanActive && session.finished &&!session.cancelled && pendingKeys.length > 0,
// 分组完成标记（前端 ✓/✗ 与后端 status 同源）
groups: (session? SCAN_GROUPS.filter((g) => session.expected.includes(g.key)): SCAN_GROUPS).map((g) => ({
key: g.key,
label: g.label,
done:!!session && session.done.includes(g.key),
})),
active: scanActive,
finished:!!session && session.finished &&!scanActive,
};

const remindersDismissedAt = Number((await getMeta(env, "reminders_dismissed_at"))?? 0);
const lastScanAt = await getMeta(env, "last_scan_at");
// 最近一轮扫描的厂商级失败记录（便于核查各厂商成败，前端不展示）
const lastRun = await env.DB.prepare("SELECT status, error FROM scan_runs ORDER BY id DESC LIMIT 1").first<{ status: string; error: string | null}>().catch(() => null);

return {
deals: dealsOut,
resets: keptResets.map((r) => ({
id: r.id as number,
key: r.key as string,
vendor: r.vendor_id as string,
vendor_label: VENDOR_LABELS[r.vendor_id as string]?? (r.vendor_id as string),
service: r.service as string,
plan: r.plan as string,
rule_text: r.rule_text as string,
cycle: r.cycle as string,
tz: r.tz as string,
check_url: r.check_url as string,
usage_url: r.check_url as string,
rule_source_url: r.source_url as string,
source_name: r.source_name as string,
verified_at: r.verified_at as number,
})),
news,
vendors: VENDORS.map((v) => ({ key: v.id, label: v.name})),
follows,
subscribed,
keywords,
total_points: claimed.reduce((sum, d) => sum + d.points, 0) + favoritePoints,
claimed_count: claimed.length,
favorite_count: favoriteCount,
favorite_points: favoritePoints,
last_scan_at: lastScanAt? Number(lastScanAt): null,
scan_in_progress: scanActive,
scan_progress: scanProgress,
last_scan_status: lastRun?.status ?? null,
last_scan_error: lastRun?.error ? String(lastRun.error).slice(0, 2000) : null,
reminders_dismissed_at: remindersDismissedAt > 0? remindersDismissedAt: null,
};
}

/* ---------------- 动作接口 ---------------- */

function json(data: unknown, status = 200): Response {
return new Response(JSON.stringify(data), {
status,
headers: { "content-type": "application/json; charset=utf-8"},
});
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
try {
return (await req.json()) as Record<string, unknown>;
} catch {
return {};
}
}

async function setItemState(env: Env, type: "deal" | "news", id: number, state: string): Promise<void> {
await env.DB.prepare(
`INSERT INTO item_states (item_type, item_id, state, state_at) VALUES (?,?,?,?)
ON CONFLICT(item_type, item_id) DO UPDATE SET state=excluded.state, state_at=excluded.state_at`,
)
.bind(type, id, state, Date.now())
.run();
// 任何一次用户处置都清掉「有更新」标记（与空间版一致）
const table = type === "deal"? "deals": "news_items";
await env.DB.prepare(`UPDATE ${table} SET has_update=0 WHERE id=?`).bind(id).run();
}

function fmtDateMs(ms: number): string {
const d = new Date(ms);
return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

async function handleApi(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
const url = new URL(req.url);
const path = url.pathname;

if (path === "/api/radar" && req.method === "GET") {
// 自愈推进：扫描链断了时借轮询推进下一组（认领锁防重复）
const session = await readSession(env);
const inProgress = (await getMeta(env, "scan_in_progress")) === "1";
if (session && inProgress &&!session.finished &&!session.cancelled) {
const nextGroup = session.expected.find((k) =>!session.done.includes(k));
const runId = Number(session.id.replace("run-", ""));
if (nextGroup && Number.isFinite(runId) && Date.now() - session.started_at > 10_000) {
ctx.waitUntil(processScanGroup(env, runId, nextGroup, url.origin));
}
}
return json(await radarPayload(env));
}

if (path === "/api/deals/state" && req.method === "POST") {
const b = await readJson(req);
const id = Number(b.id);
const state = String(b.state?? "");
if (!id || !["claimed", "dismissed", "snoozed", "read", "pending", "cleared"].includes(state)) {
return json({ error: "bad request"}, 400);
}
await setItemState(env, "deal", id, state);
return json({ ok: true});
}

if (path === "/api/news/state" && req.method === "POST") {
const b = await readJson(req);
const id = Number(b.id);
const state = String(b.state?? "");
if (!id || !["read", "pending", "dismissed", "cleared"].includes(state)) {
return json({ error: "bad request"}, 400);
}
await setItemState(env, "news", id, state);
return json({ ok: true});
}

if (path === "/api/favorite" && req.method === "POST") {
const b = await readJson(req);
const type = (b.item_type ?? b.kind) === "news"? "news": "deal";
const id = Number(b.item_id ?? b.id);
if (!id) return json({ error: "bad request"}, 400);
if (b.favorite) {
await env.DB.prepare("INSERT OR IGNORE INTO favorites (item_type, item_id) VALUES (?,?)")
.bind(type, id)
.run();
} else {
await env.DB.prepare("DELETE FROM favorites WHERE item_type=? AND item_id=?").bind(type, id).run();
}
return json({ ok: true});
}

if (path === "/api/follow" && req.method === "POST") {
const b = await readJson(req);
const vendor = String(b.vendor?? "");
if (!VENDOR_LABELS[vendor]) return json({ error: "bad request"}, 400);
const follows = resolveFollows(await getSetting(env, "follows"));
follows[vendor] = (b.followed ?? b.follow) === true;
await setSetting(env, "follows", follows);
return json({ ok: true});
}

if (path === "/api/subscribed" && req.method === "POST") {
const b = await readJson(req);
const key = String(b.reset_key ?? b.key ?? "");
if (!key) return json({ error: "bad request"}, 400);
const raw = await getSetting(env, "subscribed");
const cur = Array.isArray(raw)
? raw.filter((x): x is string => typeof x === "string")
: ["chatgpt-codex-plus-window", "gemini-api-daily-quota"];
const next = b.subscribed? [...new Set([...cur, key])]: cur.filter((k) => k!== key);
await setSetting(env, "subscribed", next);
return json({ ok: true});
}

if (path === "/api/keywords" && req.method === "POST") {
const b = await readJson(req);
const kw = String(b.keyword?? "").trim();
if (!kw) return json({ error: "先输入一个关键词再添加。"}, 400);
const raw = await getSetting(env, "keywords");
const cur = Array.isArray(raw)? raw.filter((x): x is string => typeof x === "string"): [];
if (!cur.includes(kw)) await setSetting(env, "keywords", [...cur, kw]);
return json({ ok: true});
}

if (path === "/api/keywords" && req.method === "DELETE") {
const b = await readJson(req);
const kw = String(b.keyword?? "");
const raw = await getSetting(env, "keywords");
const cur = Array.isArray(raw)? raw.filter((x): x is string => typeof x === "string"): [];
await setSetting(env, "keywords", cur.filter((k) => k!== kw));
return json({ ok: true});
}

if (path === "/api/mark-all" && req.method === "POST") {
const b = await readJson(req);
const scope = b.scope === "news"? "news": "deals";
const now = Date.now();
let marked = 0;
if (scope === "deals") {
const { results} = await env.DB.prepare(
`SELECT d.id FROM deals d LEFT JOIN item_states s ON s.item_type='deal' AND s.item_id=d.id
WHERE COALESCE(s.state,'pending')='pending' AND (d.deadline_ms IS NULL OR d.deadline_ms >=?)`,
)
.bind(now)
.all<{ id: number}>();
const stmts = results.map((r) =>
env.DB.prepare(
`INSERT INTO item_states (item_type, item_id, state, state_at) VALUES ('deal',?, 'read',?)
ON CONFLICT(item_type, item_id) DO UPDATE SET state='read', state_at=excluded.state_at`,
).bind(r.id, now),
);
if (stmts.length) await env.DB.batch(stmts);
marked = results.length;
} else {
const { results} = await env.DB.prepare(
`SELECT n.id FROM news_items n LEFT JOIN item_states s ON s.item_type='news' AND s.item_id=n.id
WHERE COALESCE(s.state,'pending')='pending'`,
).all<{ id: number}>();
const stmts = results.map((r) =>
env.DB.prepare(
`INSERT INTO item_states (item_type, item_id, state, state_at) VALUES ('news',?, 'read',?)
ON CONFLICT(item_type, item_id) DO UPDATE SET state='read', state_at=excluded.state_at`,
).bind(r.id, now),
);
if (stmts.length) await env.DB.batch(stmts);
marked = results.length;
}
return json({ ok: true, marked});
}

if (path === "/api/undo-mark-all" && req.method === "POST") {
const b = await readJson(req);
const scope = b.scope === "news"? "news": "deals";
const type = scope === "news"? "news": "deal";
const since = Date.now() - 10 * 60 * 1000;
// 只恢复最近同时间戳批次（state_at 相同且在 10 分钟内）
const batch = await env.DB.prepare(
`SELECT state_at, COUNT(*) AS c FROM item_states WHERE item_type=? AND state='read' AND state_at>=?
GROUP BY state_at ORDER BY state_at DESC LIMIT 1`,
)
.bind(type, since)
.first<{ state_at: number; c: number}>();
if (!batch) return json({ ok: true, restored: 0});
const res = await env.DB.prepare(
"UPDATE item_states SET state='pending', state_at=? WHERE item_type=? AND state='read' AND state_at=?",
)
.bind(Date.now(), type, batch.state_at)
.run();
return json({ ok: true, restored: res.meta.changes?? 0});
}

if (path === "/api/reminders/dismiss" && req.method === "POST") {
await setMeta(env, "reminders_dismissed_at", String(Date.now()));
return json({ ok: true});
}

if (path === "/api/reminders/show" && req.method === "POST") {
await setMeta(env, "reminders_dismissed_at", "0");
return json({ ok: true});
}

if (path === "/api/ask" && req.method === "POST") {
const b = await readJson(req);
const type = (b.item_type ?? b.kind) === "news"? "news": "deal";
const id = Number(b.item_id ?? b.id);
if (!id) return json({ error: "bad request"}, 400);
let question: string;
if (type === "deal") {
const deal = await env.DB.prepare("SELECT * FROM deals WHERE id=?")
.bind(id)
.first<Record<string, unknown>>();
if (!deal) return json({ error: "这条福利已经不在了，可能被合并或删除。"}, 404);
const expiresText =
deal.deadline_ms == null? "长期有效，无固定截止": `${fmtDateMs(deal.deadline_ms as number)}截止`;
const link = (deal.claim_url as string) || (deal.source_url as string) || "见来源页";
question =
`帮我分析 AI Discover里的这条福利：${VENDOR_LABELS[deal.vendor_id as string]?? deal.vendor_id} ${deal.title}；` +
`价值：${deal.value_label || "未标注"}；内容：${deal.description}；` +
`领取条件：${deal.eligibility || "无特殊说明"}；截止：${expiresText}；官方链接：${link}。` +
`请解释这是什么、值不值得领、我该怎么领、有什么坑。`;
} else {
const item = await env.DB.prepare("SELECT * FROM news_items WHERE id=?")
.bind(id)
.first<Record<string, unknown>>();
if (!item) return json({ error: "这条大事已经不在了，可能被合并或删除。"}, 404);
const vendorLabel = VENDOR_LABELS[item.vendor_id as string]?? "";
question =
`帮我分析 AI Discover里的这条 AI 大事：${item.title}；` +
`摘要：${item.summary}；` +
(vendorLabel? `相关厂商：${vendorLabel}；`: "") +
`时间：${item.event_date}；来源：${item.source_name || "原文"}；链接：${item.source_url || "无"}。` +
`请解释这是什么、为什么重要、对我有什么影响。`;
}
const inserted = await env.DB.prepare(
"INSERT INTO asks (item_type, item_id, question, status, created_at) VALUES (?,?,?, 'pending',?) RETURNING id",
)
.bind(type, id, question, Date.now())
.first<{ id: number}>();
return json({ ok: true, ask_id: inserted?.id?? 0, question});
}

if (path === "/api/scan" && req.method === "POST") {
const session = await readSession(env);
const inProgress = (await getMeta(env, "scan_in_progress")) === "1";
if (session && inProgress &&!session.finished && Date.now() - session.started_at < SCAN_STALE_MS) {
return json({ ok: true, alreadyRunning: true});
}
const { runId} = await startScan(env, "manual");
const first = SCAN_GROUPS[0].key;
ctx.waitUntil(processScanGroup(env, runId, first, url.origin));
return json({ ok: true, started: true, runId});
}

if (path === "/api/scan/cancel" && req.method === "POST") {
await cancelScan(env);
return json({ ok: true});
}

if (path === "/api/scan/retry" && req.method === "POST") {
const session = await readSession(env);
if (!session) return json({ ok: true, started: false});
const pending = session.expected.filter((k) =>!session.done.includes(k));
if (!pending.length) return json({ ok: true, started: false});
const { runId} = await startScan(env, "manual", pending);
ctx.waitUntil(processScanGroup(env, runId, pending[0], url.origin));
return json({ ok: true, started: true, runId});
}

if (path === "/api/scan/step" && req.method === "POST") {
const b = await readJson(req);
const runId = Number(b.run);
const group = String(b.group?? "");
if (!runId ||!group) return json({ error: "missing run/group"}, 400);
const session = await readSession(env);
if (!session || session.id!== `run-${runId}` || session.finished || session.cancelled) {
return json({ ok: true, reason: "stale step"});
}
if (session.done.includes(group)) return json({ ok: true, reason: "stale step"});
ctx.waitUntil(processScanGroup(env, runId, group, url.origin));
return json({ ok: true});
}

if (path === "/api/repair" && req.method === "POST") {
const b: Record<string, unknown> = await readJson(req).catch(() => ({}));
const limit = Math.min(12, Math.max(1, Number(b.limit ?? 6) || 6));
const result = await repairStoredData(env, limit, b.reset === true);
return json({ ok: true, ...result});
}

return json({ error: "not found"}, 404);
}

export default {
async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
const url = new URL(req.url);
if (url.pathname.startsWith("/api/")) {
await ensureSchema(env);
return handleApi(req, env, ctx);
}
return new Response(null, { status: 404});
},

/** Cron：每天 04:00 UTC（12:00 Asia/Shanghai）自动扫描。 */
async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
await ensureSchema(env);
const { runId} = await startScan(env, "cron");
ctx.waitUntil(processScanGroup(env, runId, SCAN_GROUPS[0].key, SELF_ORIGIN));
},
};
