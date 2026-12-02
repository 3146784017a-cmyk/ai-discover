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
import { VENDORS} from "./sources";

/* ---------------- Schema（新版，与 db/schema.sql 一致） ---------------- */

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS vendors (id TEXT PRIMARY KEY, name TEXT NOT NULL, brand_color TEXT NOT NULL, homepage TEXT, created_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS deals (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'free_credit', description TEXT NOT NULL DEFAULT '', value_label TEXT NOT NULL DEFAULT '', eligibility TEXT NOT NULL DEFAULT '', claim_url TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '', deadline_ms INTEGER, points INTEGER NOT NULL DEFAULT 10, has_update INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'scan', dedupe_key TEXT NOT NULL UNIQUE, discovered_at INTEGER NOT NULL DEFAULT 0, verified_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS news_items (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'normal', source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '', event_date TEXT NOT NULL DEFAULT '', has_update INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'scan', dedupe_key TEXT NOT NULL UNIQUE, discovered_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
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
"通过 GitHub Education 验证学生身份后，可免费使用 Copilot 的补全、聊天与 agent 功能，并含一份 AI Credits 用量额度。",
value_label: "约 $10/月等值",
eligibility: "需学生验证（学校邮箱或学籍材料）；GitHub 每月复核资格，毕业后失效。",
claim_url: "https://github.com/settings/education",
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

const SEED_RESETS = [
{
key: "chatgpt-codex-plus-window",
vendor_id: "openai",
service: "ChatGPT / Codex",
plan: "Plus",
rule_text:
"5 小时窗口与每周额度双重限制，两个窗口都要有余量才能继续用。2026 年 12 月起 Plus/Pro 的 ChatGPT 与 Codex 合并为一份共享额度。在 Codex CLI 输入 /status，或到 设置 → 用量 查看剩余额度和重置时间——以你账号页显示为准。",
cycle: "rolling_5h",
tz: "Asia/Shanghai",
check_url: "https://chatgpt.com/codex/settings/usage",
source_url: "https://standardcompute.com/codex-usage-limits",
source_name: "Standard Compute（引 OpenAI 官方文档，2026-11-18 核查）",
},
{
key: "claude-session-weekly",
vendor_id: "anthropic",
service: "Claude",
plan: "Free / Pro / Max",
rule_text:
"会话额度每 5 小时重置（从你开始用一段新会话起算），同时还有每周上限；Free、Pro、Max 都有，只是数值不同。5 小时窗口是滚动的，没有固定钟点，看 Claude 里提示的重置时间为准。",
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
rule_text:
"免费额度按模型逐日计算、每日重置（太平洋时间午夜）；每个模型的每日请求上限不同，Flash 类模型通常更高。在 AI Studio 的用量页能看到各模型今天还剩多少。",
cycle: "daily",
tz: "America/Los_Angeles",
check_url: "https://aistudio.google.com",
source_url: "https://discuss.ai.google.dev/t/question-regarding-rate-limits-for-the-build-with-gemini-in-ai-studio/111691/5",
source_name: "Google AI 开发者论坛",
},
{
key: "cursor-monthly-quota",
vendor_id: "cursor",
service: "Cursor",
plan: "Hobby / Pro",
rule_text:
"补全与请求额度按月计算、每月重置；免费层为 2000 次补全 + 50 次慢速请求。具体重置日以 Cursor 账户页显示为准。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://cursor.com/pricing",
source_url: "https://aisaastoolkit.com/blog/cursor-pricing-explained-2026",
source_name: "AI SaaS Toolkit（2026-08 核查）",
},
{
key: "copilot-student-monthly",
vendor_id: "github",
service: "GitHub Copilot",
plan: "Student",
rule_text:
"学生资格由 GitHub 每月复核；Copilot 的 AI Credits 与聊天/agent 用量按月发放，月初刷新。",
cycle: "monthly",
tz: "Asia/Shanghai",
check_url: "https://github.com/settings/copilot",
source_url: "https://docs.github.com/en/copilot/get-started/plans",
source_name: "GitHub 官方文档",
},
{
key: "doubao-ark-daily-checkin",
vendor_id: "doubao",
service: "豆包大模型（火山方舟）",
plan: "协作奖励计划",
rule_text:
"协作奖励计划每天可签到领取 200 万 tokens，按北京时间自然日 0 点重置、不累积，必须每天在控制台活动中心手动签到领取，不是自动发放。另：安心体验模式下每个模型另有 50 万 tokens 一次性免费额度，用完即停（不重置）。每日额度数字以火山方舟控制台显示为准。",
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
rule_text:
"一次性赠送、不重置：首次开通百炼后，每款模型各赠 100 万免费 tokens（70+ 款模型合计超 7000 万），自开通之日起 90 天内有效，各模型额度相互独立、用完或到期后自动转按量计费。建议开启「免费额度用完即停」避免意外扣费；剩余额度在百炼控制台「免费额度」页查看。",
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
rule_text:
"一次性赠送、不重置：新注册账号赠送约 500 万 tokens 免费额度（邮箱注册、无需实名），有效期约 30 天；不同批次赠送数字有调整，以平台「用量/余额」页显示为准。额度用完或过期后按量计费；网页/App 对话与 API 额度是两套体系。",
cycle: "one_time",
tz: "Asia/Shanghai",
check_url: "",
source_url: "https://waynetalk.com/deepseek-volcano-zhipu-free-token/",
source_name: "江狐説（2026-09 公开资料整理）",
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
title: "NVIDIA 预告 Nemotron 4 Super：主打 Agent 的开放模型",
summary:
"在 GTC 华盛顿上宣布：Nemotron 4 Super 预计 2027 年初发布、专为智能体场景，Nemotron 3.5 Decision 本月晚些时候先到。想在本地跑 agent 工作流的可以先观望参数与开放权重细节。",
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
];

async function seedData(env: Env): Promise<void> {
const stmts: D1PreparedStatement[] = [];
for (const d of SEED_DEALS) {
stmts.push(
env.DB.prepare(
`INSERT OR IGNORE INTO deals (vendor_id, title, kind, description, value_label, eligibility, claim_url, source_url, source_name, points, origin, dedupe_key, discovered_at, verified_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?, 'seed',?,?,?,?)`,
).bind(
d.vendor_id, d.title, d.kind, d.description, d.value_label, d.eligibility,
d.claim_url, d.source_url, d.source_name, d.points, d.dedupe_key,
VERIFIED_SEED_MS, VERIFIED_SEED_MS, VERIFIED_SEED_MS,
),
);
}
for (const r of SEED_RESETS) {
stmts.push(
env.DB.prepare(
`INSERT OR IGNORE INTO reset_rules (key, vendor_id, service, plan, rule_text, cycle, tz, check_url, source_url, source_name, verified_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
).bind(r.key, r.vendor_id, r.service, r.plan, r.rule_text, r.cycle, r.tz, r.check_url, r.source_url, r.source_name, VERIFIED_SEED_MS),
);
}
for (const n of SEED_NEWS) {
stmts.push(
env.DB.prepare(
`INSERT OR IGNORE INTO news_items (vendor_id, title, summary, level, source_url, source_name, event_date, origin, dedupe_key, discovered_at, updated_at)
VALUES (?,?,?,?,?,?,?, 'seed',?,?,?)`,
).bind(n.vendor_id, n.title, n.summary, n.level, n.source_url, n.source_name, n.event_date, n.dedupe_key, VERIFIED_SEED_MS, VERIFIED_SEED_MS),
);
}
await env.DB.batch(stmts);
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

/* 2026-12-02 扩充的厂商库默认不关注（与空间版一致） */
const DEFAULT_OFF_VENDORS = new Set(["doubao", "deepseek", "moonshot", "qwen", "zhipu", "minimax", "baidu", "harness"]);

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
const parent = rows.map((_, i) => i);
const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
for (let i = 0; i < rows.length; i++) {
for (let j = i + 1; j < rows.length; j++) {
if (sameResetProduct(String(rows[i].service ?? ""), String(rows[j].service ?? ""))) {
parent[find(j)] = find(i);
}
}
}
const clusters = new Map<number, Record<string, unknown>[]>();
rows.forEach((r, i) => {
const root = find(i);
if (!clusters.has(root)) clusters.set(root, []);
clusters.get(root)!.push(r);
});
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
env.DB.prepare("SELECT * FROM news_items ORDER BY event_date DESC, id DESC LIMIT 60").all<Record<string, unknown>>(),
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
