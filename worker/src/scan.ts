/**
 * 扫描流水线：fetch → extract → classify → dedupe → score → upsert。
 * 与空间版对齐：4 组并行（intl-a / intl-b / cn / news），每组完成即落库并
 * 更新 meta.scan_session，前端 4 秒轮询 /api/radar 增量上屏。
 *
 * 真实性铁律：
 * - 每条入库内容必须带官方 source_url 与 evidence（来源页原文句子摘录），缺一丢弃。
 * - 抓不到/核实不了的宁可不入库；单家厂商失败记录到 scan_runs.error 并跳过，不中断整轮。
 *
 * 免费额度约束（Workers 免费版：每请求 50 子请求、CPU 有限）：
 * - 每组一个 invocation（自调用 /api/scan/step 链式推进），组内厂商并行抓取，
 *   每家厂商详情页预算独立（5 次），子请求远低于上限。
 * - 页面截断到 260KB 再解析；写库用 D1 batch 一次提交。
 */

import { VENDORS, type SourceDef, type VendorDef } from "./sources";
import { needsTranslation, translateTexts, toSimplified, hasTraditional, type AiBindingLike } from "./translate";

export interface Env {
  DB: D1Database;
  SCAN_TIMEZONE: string;
  /** 自调用 Service Binding（独立 invocation 推进下一组；缺失时回退普通 fetch） */
  SELF?: Fetcher;
  /** Workers AI 绑定（英文→简体中文翻译；缺失时翻译回退原文，不丢数据） */
  AI?: AiBindingLike;
}

/** Cron 链式调用的自调用源（手动扫描用请求自身的 origin） */
export const SELF_ORIGIN = "https://ai-discover.compensation-test.workers.dev";

const MAX_PAGE_BYTES = 260_000;
const FETCH_TIMEOUT_MS = 9_000;
const MAX_ITEMS_PER_SOURCE = 12;
const MAX_DETAIL_FETCHES_PER_VENDOR = 5;
const VENDOR_TIMEOUT_MS = 25_000;
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/* ===== 扫描分组（与空间版 SCAN_BATCHES 一致） ===== */
export const SCAN_GROUPS: { key: string; label: string; vendors: string[]; scope: "deals" | "news" }[] = [
  /* 每组 ≤3 家：单 invocation 子请求上限 50，抓取+落库翻译同 invocation 累计，
     组越大越易在 persist/翻译阶段被掐断（cn-b 旧组 4 家两轮均未完成） */
  { key: "intl-a1", label: "海外组 A1 · OpenAI/Google/Claude", vendors: ["openai", "google", "anthropic"], scope: "deals" },
  { key: "intl-a2", label: "海外组 A2 · Microsoft/xAI", vendors: ["microsoft", "xai"], scope: "deals" },
  { key: "intl-b1", label: "海外组 B1 · Perplexity/Cursor/GitHub", vendors: ["perplexity", "cursor", "github"], scope: "deals" },
  { key: "intl-b2", label: "海外组 B2 · Mistral/Meta/NVIDIA", vendors: ["mistral", "meta", "nvidia"], scope: "deals" },
  { key: "cn-a1", label: "国产组 A1 · 豆包/DeepSeek/Kimi", vendors: ["doubao", "deepseek", "moonshot"], scope: "deals" },
  { key: "cn-a2", label: "国产组 A2 · 通义/智谱", vendors: ["qwen", "zhipu"], scope: "deals" },
  { key: "cn-b1", label: "国产组 B1 · MiniMax/百度", vendors: ["minimax", "baidu"], scope: "deals" },
  { key: "cn-b2", label: "国产组 B2 · Harness/腾讯", vendors: ["harness", "tencent"], scope: "deals" },
  { key: "news", label: "AI 大事组", vendors: [], scope: "news" },
];

export type ScanSession = {
  id: string;
  expected: string[];
  done: string[];
  /** 厂商粒度完成标记 `${groupKey}:${vendorId}`（数据层修复 D：persist 后立即落标记，
      invocation 被杀时已完成厂商不重跑） */
  vendor_done?: string[];
  started_at: number;
  finished: boolean;
  cancelled: boolean;
};

export interface DealCand {
  vendorId: string;
  title: string;
  kind: string;
  description: string;
  valueLabel: string;
  eligibility: string;
  claimUrl: string;
  sourceUrl: string;
  sourceName: string;
  evidence: string;
  deadlineMs: number | null;
  points: number;
}

export interface NewsCand {
  vendorId: string;
  title: string;
  summary: string;
  level: "major" | "notable" | "normal";
  sourceUrl: string;
  sourceName: string;
  evidence: string;
  eventDate: string;
}

export interface ResetCand {
  vendorId: string;
  key: string;
  service: string;
  plan: string;
  ruleText: string;
  cycle: "rolling_5h" | "daily" | "weekly" | "monthly" | "one_time";
  tz: string;
  checkUrl: string;
  sourceUrl: string;
  sourceName: string;
}

interface VendorResult {
  deals: DealCand[];
  news: NewsCand[];
  resets: ResetCand[];
  error?: string;
}

/* ---------------- 基础工具 ---------------- */

/** 标题规范化：NFKC 折叠全角/兼容字符、剥日期前缀、去空白/标点/符号——去重比较的唯一口径 */
export function normTitle(title: string): string {  return titleCore(String(title ?? "").normalize("NFKC"))
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

export function dedupeKey(vendorId: string, title: string): string {
  return `${vendorId}:${normTitle(title)}`;
}

/* 产品词集（模块级，与合并内 productTokens 同口径）：别名认回与同源兜底的产品门槛。
   旧过度合并写入的别名（如 Hy Image → Hy4 存活卡）必须被产品门槛拦截，
   否则别名机制会把不同产品永久吸进同一张卡。 */
const PRODUCT_CAP_STOP = new Set(["The", "Today", "How", "Introducing", "Announcing", "New", "Our", "Your", "This", "With", "For", "And", "From", "Into", "Over", "After", "Before", "Class", "Release", "Releases", "Update", "Updates", "Launch", "Launches", "Unveiling", "Presenting", "Meet", "Welcome", "Inside", "Behind", "Building", "Making", "Bringing", "Officially", "Now", "Opening", "Releasing", "Released", "Launching", "Announces", "Introduces"]);
/* 全大写通用词不算产品信号（API/APP/GA 等出现在任意标题里，会破坏产品词集全等判定） */
const PRODUCT_CAPS_GENERIC = new Set(["api", "apis", "app", "ga", "sdk", "ai"]);
export function productTokensOf(t: string): Set<string> {
  const s = new Set<string>();
  (t.match(/[A-Z][a-z]{2,}/g) ?? []).filter((w) => !PRODUCT_CAP_STOP.has(w)).forEach((w) => { const lw = w.toLowerCase(); if (!PRODUCT_CAPS_GENERIC.has(lw)) s.add(lw); });
  (t.match(/\b[A-Z]{2,}[0-9]*\b/g) ?? []).forEach((w) => { const lw = w.toLowerCase(); if (!PRODUCT_CAPS_GENERIC.has(lw)) s.add(lw); });
  (t.toLowerCase().match(/\d+\.\d+|k\d+(?:\.\d+)?|m\d+(?:\.\d+)?/g) ?? []).forEach((w) => s.add(w));
  (t.toLowerCase().match(/\b[a-z]{1,4}\d+(?:\.\d+)?[a-z]?\b/g) ?? []).forEach((w) => s.add(w));
  (t.toLowerCase().match(/\b\d+[a-z]\b/g) ?? []).forEach((w) => s.add(w));
  return s;
}
export function productSetsCompatible(pa: Set<string>, pb: Set<string>): boolean {
  if (!pa.size || !pb.size) return true;
  if (pa.size === pb.size) return [...pa].every((x) => pb.has(x));
  /* 碎片子集须至少 2 个产品词：单 token 集（如 ChatGPT→{chat}）信息量不足，
     不得凭子集关系与任意含该词的标题兼容（2026-12-04 实测 Dots 新闻误并 Salesforce） */
  const [small, big] = pa.size < pb.size ? [pa, pb] : [pb, pa];
  return small.size >= 2 && big.size - small.size >= 2 && [...small].every((x) => big.has(x));
}
export function titlesProductCompatible(aTitle: string, bTitle: string): boolean {
  return productSetsCompatible(productTokensOf(aTitle), productTokensOf(bTitle));
}
/* 别名吸收判定：产品兼容是必要条件；同语言标题还须有包含关系或产品子集关系
   （碎片→综合卡），否则是误并留下的别名（如同落地页不同优惠被 slug 误并后
   写下的别名），不得吸收——候选应独立成卡，别名删除。双语对（中英各一版）
   不受包含关系约束，照常吸收。 */
export function aliasAbsorbOk(candTitle: string, prevTitle: string): boolean {
  if (!titlesProductCompatible(candTitle, prevTitle)) return false;
  const han = (t: string): boolean => (t.match(/[\u3400-\u9fff]/g) ?? []).length >= 2;
  if (han(candTitle) === han(prevTitle)) {
    const nc = normTitle(candTitle);
    const np = normTitle(prevTitle);
    if (nc && np && !np.includes(nc) && !nc.includes(np)) {
      const pc = productTokensOf(candTitle);
      const pp = productTokensOf(prevTitle);
      const subset = pc.size > 0 && pp.size > 0 && ([...pc].every((x) => pp.has(x)) || [...pp].every((x) => pc.has(x)));
      if (!subset) return false;
    }
  }
  return true;
}

/** 翻译字段键哈希（与 repair 内 hashOf 同算法，translation_pending/done 共用） */
function fieldHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

/** 中文标点空格修正：标点前不留空格、开括号后不留空格（修「支持 ，并」「还原 、」） */
function fixPunctSpacing(s: string): string {
  return s
    .replace(/\s+([，。；：、！？）】》」』%])/g, "$1")
    .replace(/([（【《「『])\s+/g, "$1")
    .replace(/([\u4e00-\u9fff])\s+([，。；：、！？])/g, "$1$2")
    .replace(/[，、；：,;:]+$/, "");
}

function cleanText(s: string): string {
  return fixPunctSpacing(
    decodeEntities(s)
      .replace(/[\u200b\u200c\u200d\ufeff]/g, " ")
      .replace(/\\n/g, " ")
      .replace(/\\(?=[^a-zA-Z0-9])/g, "")
      .replace(/\s+/g, " ")
      .replace(/(\w)\s+'\s*(\w)/g, "$1'$2")
      .replace(/(\w)\s+’\s*(\w)/g, "$1’$2")
      .trim(),
  );
}

/** 词边界截断：不留半词；截断一律加省略号（标题亦然，终验 #11） */
function truncateWords(s: string, max: number, ellipsis = true): string {
  const t = s.trim();
  if (t.length <= max) return t;
  let cut = t.slice(0, max);
  const sp = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("，"), cut.lastIndexOf("。"), cut.lastIndexOf("、"));
  if (sp > max * 0.5) cut = cut.slice(0, sp);
  cut = cut.replace(/[\s,，、:：;；\-—]+$/, "").trim();
  return ellipsis ? `${cut}…` : cut;
}

/** 标题自重复去重：同一短语在标题内重复出现两次时只留一份 */
function dedupeTitleSelf(t: string): string {
  const s = t.trim();
  if (s.length < 12) return s;
  const half = Math.floor(s.length / 2);
  for (let len = half; len >= 6; len--) {
    const head = s.slice(0, len).trim();
    const rest = s.slice(len).replace(/^[\s·\-—:：,，、]+/, "").trim();
    if (rest && head && rest.startsWith(head)) return head;
    if (rest && head && head.startsWith(rest) && rest.length >= 6) return head;
  }
  const words = s.split(/\s+/);
  if (words.length >= 6) {
    const mid = Math.floor(words.length / 2);
    const a = words.slice(0, mid).join(" ");
    const b = words.slice(mid).join(" ");
    if (a && b.startsWith(a)) return a;
  }
  return s;
}

/** 入库前统一清洗：解码实体 → 剥标签 → 再解码 → 合并撇号空格（防 &lt;img&gt; 式转义 HTML 漏网） */
function sanitizeText(s: string): string {
  const noTags = decodeEntities(s).replace(/<[^>]+>/g, " ");
  return cleanText(noTags);
}

/** HTML → 纯文本（块级标签换行保留句子结构） */
function htmlToText(html: string): string {
  /* Next.js 等框架把正文放在脚本 JSON 的 "text" 字段里：先抽出来拼到文末，
     否则 Anthropic 这类站点的详情页正文全在 script 中、剥完只剩导航 */
  const jsonTexts: string[] = [];
  const pushJsonText = (raw: string) => {
    if (jsonTexts.length >= 40) return;
    try {
      const t = JSON.parse(`"${raw}"`) as string;
      if (/[a-zA-Z\u4e00-\u9fff]{10,}/.test(t)) jsonTexts.push(t);
    } catch {
      // 非法转义则跳过该片段
    }
  };
  for (const m of html.matchAll(/"(?:text|description|headline)":"((?:[^"\\]|\\.){20,600})"/g)) pushJsonText(m[1]);
  for (const m of html.matchAll(/\\"text\\":\\"((?:[^"\\]|\\.){20,600})\\"/g)) pushJsonText(m[1].replace(/\\"/g, '"'));
  let noScript = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const dangling = noScript.search(/<script[\s>]/i);
  if (dangling >= 0) noScript = noScript.slice(0, dangling);
  const withBreaks = noScript.replace(
    /<\/(p|li|h[1-6]|div|tr|section|article|header|footer|td|th)>|<br\s*\/?>/gi,
    "\n",
  );
  return decodeEntities(withBreaks.replace(/<[^>]+>/g, " "))
    .replace(/[\u200b\u200c\u200d\ufeff]/g, " ")
    .split("\n")
    .map((l) =>
      fixPunctSpacing(
        l
          .replace(/\\n/g, " ")
          .replace(/\\(?=[^a-zA-Z0-9])/g, "")
          .replace(/\s+/g, " ")
          .replace(/(\w)\s+'\s*(\w)/g, "$1'$2")
          .replace(/(\w)\s+’\s*(\w)/g, "$1’$2")
          .trim(),
      ),
    )
    .filter(Boolean)
    .join("\n") + (jsonTexts.length ? `\n${jsonTexts.join("\n")}` : "");
}

/** 疑似 JSON/代码残渣片段（Next.js 嵌入数据泄漏） */
function looksLikeCode(s: string): boolean {
  if (/(\{"|","|\\n|":\[|":\{|children:|__NEXT|data-target)/.test(s)) return true;
  const symbols = (s.match(/[{}[\]<>]/g) ?? []).length;
  return symbols > 5;
}

/** 抓取样板残留（JS 提示/导航/页脚/文档索引等）：一律剥离，绝不入库充数 */
const BOILERPLATE_RE =
  /(you need to enable javascript|enable javascript to run|javascript is (required|disabled)|please enable|skip to (main )?content|skip navigation|fetch the complete documentation index|complete documentation index|llms\.txt|documentation index|use this file to discover|discover all available pages|before exploring further|copy (url|link) to clipboard|copy link|copied to clipboard|back to (changelog|blog|news|home|top)|all rights reserved|copyright ©|privacy policy|terms of (service|use)|cookie (policy|settings|preferences)|we use cookies|subscribe to (our|the) newsletter|sign up for (our|the) newsletter|follow us on|share this (page|article)|related (articles|posts|stories)|you may also like|recommended for you|read next|table of contents|on this page|edit this page|was this (page|article) helpful|last updated on|printed from|跳过导航|回到顶部|隐私政策|服务条款|版权所有|订阅我们的|相关文章|推荐阅读)/i;

/** 署名/分类样板行（如 "Engineering December 2, 2026 By Mistral"） */
const BYLINE_RE =
  /^(research|engineering|product|company|announcements?|news|blog|updates?|stories|perspectives?)\s+[a-z]+ \d{1,2}, \d{4}\s+by\s+\w+[\s.…]*$/i;

function isBoilerplate(s: string): boolean {
  if (BOILERPLATE_RE.test(s)) return true;
  /* 来源尾注句与日期/署名残片句（终验 #16）：整句即残留，不进摘要 */
  if (/(该帖子最初出现在|这篇文章最初发表于|本文最初发表于|this post originally appeared|originally (published|appeared|posted) (on|at))/i.test(s)) return true;
  if (/^\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*[….]*$/.test(s.trim())) return true;
  if (/^\d{1,2}\s*月\s*\d{1,2},?\s*\d{4}\s*由/.test(s.trim())) return true;
  if (BYLINE_RE.test(s.trim())) return true;
  if (looksLikeNav(s)) return true;
  if (s.length <= 90 && /\b(january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}, \d{4}\s+by\s+/i.test(s)) return true;
  if (/\b\d+\s*minute read\b/i.test(s)) return true;
  if (s.length < 60) {
    const navHits = (s.match(/登录|注册|控制台|开放平台|首页|定价|社区|sign in|log in/gi) ?? []).length;
    if (navHits >= 2) return true;
    if (/^(en|中文|english)\s*(登录|sign in)/i.test(s.trim())) return true;
  }
  if (/\\/.test(s)) return true;
  if (/^(home|blog|news|docs|documentation|support|pricing|products|solutions|company|about|contact|login|sign in|get started)(\s*[|·\/]\s*\w+){2,}$/i.test(s.trim())) return true;
  return false;
}

/** 切句：按行再按句末标点（英文句点需空格+大写，避免切断 9.9 / $0.01） */
function segments(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    for (const s of line.split(/(?<=[。！？；])\s*|(?<=[.!?;])\s+(?=[A-Z\u4e00-\u9fff"“])/)) {
      const t = fixPunctSpacing(s.trim());
      if (t.length >= 12 && t.length <= 320 && !looksLikeCode(t) && !isBoilerplate(t)) out.push(t);
    }
  }
  return out;
}

interface Anchor {
  href: string;
  text: string;
  dateText?: string;
}

const DATE_ONLY_RE =
  /^((jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2}年\d{1,2}月\d{1,2}日)$/i;

function extractAnchors(html: string, baseUrl: string): Anchor[] {
  const byHref = new Map<string, Anchor>();
  const re = /<a\s[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const rawHref = decodeEntities(m[1].trim());
    if (!rawHref || rawHref.startsWith("#") || /^(javascript:|mailto:|tel:)/i.test(rawHref)) continue;
    let abs: URL;
    try {
      abs = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    if (abs.hostname.includes("beian")) continue;
    const text = cleanText(m[2].replace(/<[^>]+>/g, " "));
    if (text.length < 4) continue;
    const prev = byHref.get(abs.href);
    if (DATE_ONLY_RE.test(text)) {
      if (prev) prev.dateText = prev.dateText ?? text;
      else byHref.set(abs.href, { href: abs.href, text: "", dateText: text });
      continue;
    }
    if (!prev || text.length > prev.text.length) {
      byHref.set(abs.href, { href: abs.href, text, dateText: prev?.dateText });
    }
  }
  return [...byHref.values()].filter((a) => a.text.length >= 10);
}

async function fetchText(url: string, maxBytes: number = MAX_PAGE_BYTES, ua: string = UA): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": ua,
        accept: "text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
      redirect: "follow",
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    return body.length > maxBytes ? body.slice(0, maxBytes) : body;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 分类与字段提取 ---------------- */

const DEAL_KW =
  /(免费|额度|优惠|折扣|限时|赠送|福利|领取|补贴|试用|学生|奖励|首月|低至|代金券|优惠券|试用券|签到|新人|新客|新用户|半价|买一送一|体验包|教育优惠|学生价|注册.*(送|赠|额度)|credits?\b|free (tier|plan|trial|credits?|access)|discount|promo|giveaway|bonus|student|save \$|sign[- ]?up (bonus|credit))/i;
/** 页面句子级福利提取的强信号（定价/产品页噪声多，门槛更高） */
const PROMO_STRONG =
  /(限时免费|免费额度|免费试用|免费体验|新用户|新客|新人|首月|低至|赠送|补贴|领取|开通即享|免费开通|代金券|优惠券|签到|体验包|半价|买一送一|学生价|教育优惠|限时.*(折|免费|优惠)|free credits|free tier|no cost|limited[- ]time|discount|折)/i;
const MAJOR_KW =
  /(发布|推出|上线|开源|重大|重磅|launch|introduc|release|announc|unveil|breakthrough|new model|generally available)/i;
const NOTABLE_KW =
  /(更新|升级|新增|支持|available|update|upgrade|now supports|rollout|expand|partnership|合作)/i;
const RESET_KW =
  /(重置|每分钟|每日|每天|每周|每月|限额|速率限制|rate limit|requests per|tokens per|per day|per minute|per month|daily limit|monthly|usage limit|concurrency limit|赠送余额|免费额度|usage allowance|included usage|allowance|limited to)/i;
const QUESTION_KW = /(是否|如何|怎么|？|\?)/;

function isDealText(t: string): boolean {
  return DEAL_KW.test(t);
}

/** 礼品指南/购物清单（编辑内容，非可领取福利） */
const GIFT_GUIDE_RE =
  /gift guide|holiday gifts?\b|gifts?\b[^.]{0,40}\b(developers?|want|ideas?|guide)\b|礼品指南|礼物清单|购物指南|送礼指南/i;

/** 详情页完整标题优先：og:title 更长且与现标题共享足够实词时替换（修列表页截断标题） */
function fullerTitle(current: string, pageTitle: string | null): string {
  if (!pageTitle) return dedupeTitleSelf(current);
  const pt = dedupeTitleSelf(pageTitle.trim().replace(/\s*[\\|]\s*[^\\|]{2,30}$/, "").trim());
  if (pt.length <= current.length) return dedupeTitleSelf(current);
  if (pt.toLowerCase().startsWith(current.toLowerCase().slice(0, 24))) return pt;
  const words = (s: string) =>
    new Set(s.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter((w) => w.length >= 4));
  const cur = words(current);
  const shared = [...words(pt)].filter((w) => cur.has(w)).length;
  return shared >= 3 ? pt : dedupeTitleSelf(current);
}

function pickEvidence(segs: string[], kw: RegExp): string | null {
  const hit = segs.find((s) => kw.test(s) && !QUESTION_KW.test(s) && !isBoilerplate(s));
  return hit ? truncateWords(hit, 240) : null;
}

function extractValueLabel(t: string): string {
  const pctOff = t.match(/(\d+(?:\.\d+)?)\s*%\s*(off|discount)/i) ?? t.match(/(\d+(?:\.\d+)?)\s*%\s*折扣/);
  if (pctOff) return `${pctOff[1]}% 折扣`;
  /* 数值必须以数字开头：[\d,]+ 会把孤立逗号当数值（曾产出「, token」残缺徽章，终验 #10） */
  const patterns = [
    /\$\s?\d[\d,]*(?:\.\d+)?\s*(?:credits?|USD|美元)?/i,
    /最高\s*\d[\d,]*(?:\.\d+)?\s*(?:万|亿)?\s*(?:元|美元|tokens?|额度)?/,
    /\d[\d,]*(?:\.\d+)?\s*(?:万|亿)\s*(?:tokens?|积分|元|美元)/i,
    /\d[\d,]*(?:\.\d+)?\s*(?:tokens?|积分)/i,
    /首月\s*[\d.]+\s*元/,
    /低至\s*[\d.]+\s*折/,
    /[\d.]+\s*折/,
    /[\d.]+\s*元\s*(?:代金券|优惠券|试用券)/,
    /\d[\d,]*\s*(?:积分|credits?)\s*(?:\/|每)?\s*(?:天|日|月)/i,
    /(?:最高|至高)\s*\$?\s?\d[\d,]*(?:\.\d+)?\s*(?:万|亿)?\s*(?:元|美元|credits?|额度)?/i,
    /(限时免费|免费额度|免费试用|新用户免费|免费体验|每日免费额度|免费层|新人包|体验包|代金券)/,
    /(每周用量|weekly (computer )?usage|weekly allowance)/i,
    /(订阅包含|now includes|included in)/i,
  ];
  for (const p of patterns) {
    const m = t.match(p);
    if (m && m[0].trim().length >= 2) {
      const v = m[0].trim().slice(0, 24);
      return /weekly|included/i.test(v) ? (/usage/i.test(v) ? "每周用量" : "订阅包含") : v;
    }
  }
  return "";
}

/** 价值标签残缺判定：前导逗号、或带 token/积分/元/美元字样却无数值（如「, token」） */
function valueLabelMalformed(v: string): boolean {
  const t = (v ?? "").trim();
  if (!t) return false;
  if (/^[,，、]/.test(t)) return true;
  if (/(tokens?|积分|元|美元|credits?)/i.test(t) && !/\d/.test(t) && !/(免费|赠送|额度|试用|层|用量|包含)/.test(t)) return true;
  if (/^[\d,]+$/.test(t)) return true;
  return false;
}

/** 福利类型（与空间版 KIND_LABEL 对齐）：student / free_credit / trial / discount / event */
function classifyKind(t: string): string {
  if (/(学生|教育|student|education|校园)/i.test(t)) return "student";
  if (/(折扣|优惠|半价|低至|discount|% off|\d\s*折|save \$)/i.test(t)) return "discount";
  if (/(试用|体验|trial|try (it|now)|免费体验)/i.test(t)) return "trial";
  if (/(限时|限量|活动|limited|活动价|大促)/i.test(t)) return "event";
  return "free_credit";
}

/** 积分（空间版规则：按价值 10–50） */
function pointsFor(valueLabel: string, blob: string, deadlineMs: number | null): number {
  let p = 10;
  const usd = valueLabel.match(/\$\s?([\d,]+(?:\.\d+)?)/);
  const wan = valueLabel.match(/([\d,]+(?:\.\d+)?)\s*(万|亿)/);
  if (usd) {
    const v = parseFloat(usd[1].replace(/,/g, ""));
    if (v >= 100) p = 50;
    else if (v >= 40) p = 40;
    else if (v >= 10) p = 30;
    else p = 20;
  } else if (wan) {
    const v = parseFloat(wan[1].replace(/,/g, "")) * (wan[2] === "亿" ? 10000 : 1);
    if (v >= 100) p = 50;
    else if (v >= 10) p = 40;
    else if (v >= 1) p = 30;
    else p = 20;
  } else if (valueLabel) {
    p = 20;
  }
  if (/(免费额度|free credits|赠送)/i.test(blob)) p += 5;
  if (deadlineMs != null) {
    const days = (deadlineMs - Date.now()) / 86_400_000;
    if (days >= 0 && days <= 7) p += 5;
  }
  return Math.max(10, Math.min(50, p));
}

/** 领取条件：只取原文里带条件语义的句子，取不到留空（不编造） */
function extractEligibility(text: string): string {
  const hit = segments(text).find(
    (s) =>
      /(需|要求|仅限|面向|资格|验证|eligible|eligibility|students? only|new users? only|注册.*即可|账号即可)/i.test(s) &&
      !QUESTION_KW.test(s),
  );
  return hit ? truncateWords(hit, 160) : "";
}

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function toIsoDate(y: number, mo: number, d: number, allowPast = false): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const now = Date.now();
  if (allowPast) {
    if (t < now - 3 * 365 * 86_400_000 || t > now + 365 * 86_400_000) return null;
  } else if (t < now - 86_400_000 || t > now + 2 * 365 * 86_400_000) return null;
  return iso;
}

/** 截止日期：要求日期附近有截止语义（截止/至/until/through/by 等） */
function extractDeadline(t: string): string | null {
  const near = (idx: number) => {
    const ctx = t.slice(Math.max(0, idx - 16), idx + 4);
    return /(截止|至|到|前|until|through|by|ends?|expires?|before)/i.test(ctx);
  };
  let m: RegExpExecArray | null;
  const cnRe = /(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
  while ((m = cnRe.exec(t)) !== null) {
    if (near(m.index)) return toIsoDate(+m[1], +m[2], +m[3]);
  }
  const isoRe = /(20\d{2})-(\d{1,2})-(\d{1,2})/g;
  while ((m = isoRe.exec(t)) !== null) {
    if (near(m.index)) return toIsoDate(+m[1], +m[2], +m[3]);
  }
  const enRe = /(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(20\d{2})/gi;
  while ((m = enRe.exec(t)) !== null) {
    if (near(m.index)) return toIsoDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  }
  return null;
}

function parseDateLoose(t: string): string | null {
  let m = t.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (m) return toIsoDate(+m[1], +m[2], +m[3], true);
  m = t.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s+(20\d{2})/i);
  if (m) return toIsoDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2], true);
  m = t.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (m) return toIsoDate(+m[1], +m[2], +m[3], true);
  return null;
}

function deadlineMsOf(iso: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(`${iso}T23:59:59+08:00`);
  return Number.isNaN(t) ? null : t;
}

/** 列表锚点标题清洗：去分类/日期前缀与尾随日期，在摘要起始处或词边界截断 */
/** 标题尾巴清洗：去站点后缀（| 品牌 / - X Changelog / Back 等列表页拼缀） */
function stripTitleSuffix(t: string): string {
  let out = t.trim();
  const pipe = out.indexOf(" | ");
  if (pipe >= 12) out = out.slice(0, pipe).trim();
  out = out.replace(/\s+(back to changelog|back|返回)\s*$/i, "").trim();
  out = out.replace(/\s*[-—]\s*[^-—]{2,40}\b(changelog|blog|news|newsroom|research|docs|documentation)\s*$/i, "").trim();
  out = out.replace(/\s*[-—]\s*(back|返回)\s*$/i, "").trim();
  /* 尾随裸厂商名（列表页把站点名拼在标题尾，如「…levels of government Anthropic」）：
     长标题才剥，避免误伤以厂商名为实义结尾的短标题；剥后仍须保留足够长度 */
  if (out.length >= 40) {
    const stripped = out
      .replace(
        /\s*[-—|]?\s*(Anthropic|OpenAI|Google|Microsoft|GitHub|GitLab|Cursor|Perplexity|Mistral|Meta|NVIDIA|DeepSeek|Kimi|Moonshot|Qwen|MiniMax|Baidu|Tencent|xAI|Grok|Copilot|Gemini|Claude|ChatGPT)\s*$/i,
        "",
      )
      .trim();
    if (stripped.length >= 30) out = stripped;
  }
  return out;
}

/** 摘要导航前缀剥离：详情页正文段常以站点导航文案开头（GitHub Changelog / MiniMax 产品簇），剥掉再判正文 */
function stripNavPrefix(s: string): string {
  let out = s.trim();
  out = out.replace(/^github changelog\s+back to changelog\s*/i, "");
  out = out.replace(/^changelog\s+back to changelog\s*/i, "");
  out = out.replace(/^back to (changelog|blog|news|home)\s*/i, "");
  out = out.replace(/^skip to (main )?content\s*/i, "");
  out = out.replace(/^skip to navigation\s*/i, "");
  /* 品牌词重复出现的首字母大写词簇（导航菜单拼缀，如「MiniMax M3.1 Flash MiniMax M3 …」） */
  const tokens = out.split(/\s+/);
  let run = 0;
  const seen = new Set<string>();
  let repeated = false;
  for (const tok of tokens) {
    if (!/^[A-Z0-9][\w.]*$/.test(tok)) break;
    run++;
    const low = tok.toLowerCase();
    if (seen.has(low)) repeated = true;
    seen.add(low);
    if (run >= 8) break;
  }
  if (run >= 3 && repeated) out = tokens.slice(run).join(" ").trim();
  return out;
}

function cleanTitle(raw: string): { title: string; publishedAt: string | null } {
  let t = raw;
  const publishedAt = parseDateLoose(t);
  t = t.replace(
    /^(news|research|product|company|engineering|ideas|developers|announcements?)\s+/i,
    "",
  );
  t = t.replace(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+20\d{2}\s*/i, "");
  t = t.replace(/20\d{2}-\d{2}-\d{2}\s*(了解更多\s*>?)?\s*$/i, "").trim();
  t = t.replace(/^(20\d{2}-\d{2}-\d{2})\s+/, "");
  t = t.replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*/, "");
  t = t.replace(/\s*(了解更多|查看详情|read more)\s*>?\s*$/i, "").trim();
  let titleCut = false;
  if (t.length > 70) {
    const cut = t.slice(25).search(/\s(Our|We|We're|We’re|Today|This|The|Introducing the)\s/);
    if (cut > 0 && 25 + cut <= 90) t = t.slice(0, 25 + cut);
    else {
      const sp = t.lastIndexOf(" ", 70);
      t = t.slice(0, sp > 30 ? sp : 70);
    }
    titleCut = true;
  }
  t = t.replace(/[\s,，、]+(at|the|a|an|of|to|in|on|for|with|and|or|most|more|our|we|we're|we’re)$/i, "").trim();
  /* 截断过的标题补省略号（终验 #11）：CSS line-clamp 只在溢出时加省略号，
     存量半截标题能完整显示时不会自带省略号，必须在数据层标明截断 */
  if (titleCut && t && !/[。！？.!?…」”）)]$/.test(t)) t = `${t}…`;
  return { title: stripTitleSuffix(dedupeTitleSelf(t.trim())), publishedAt };
}

/** 从详情页提取 og:title / <title>（完整标题，优先于列表锚点截断标题） */
function extractPageTitle(html: string): string | null {
  const og =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  let t = og ? cleanText(og[1]) : "";
  if (!t) {
    const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (m) t = cleanText(m[1]);
  }
  if (!t || t.length < 9) return null;
  t = stripTitleSuffix(t.replace(/\s*[|]\s*[^|]{2,40}$/, "").trim());
  return t.length >= 9 ? truncateWords(dedupeTitleSelf(t), 120) : null;
}

function extractPublishedMeta(html: string): string | null {
  const m =
    html.match(/<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']article:published_time["']/i);
  if (!m) return null;
  const ts = Date.parse(m[1]);
  return Number.isNaN(ts) ? null : new Date(ts).toISOString();
}

/** 摘要与标题分离：去掉摘要中的标题重复（开头或内嵌子句），剩余太短则视为无摘要 */
function summaryMinusTitle(desc: string, title: string): string {
  let s = desc.trim();
  const norm = (x: string) => x.toLowerCase().replace(/[\s\p{P}]/gu, "");
  if (norm(s).startsWith(norm(title).slice(0, 30))) {
    let i = 0;
    let j = 0;
    const tChars = title.replace(/[\s\p{P}]/gu, "").toLowerCase();
    while (i < s.length && j < tChars.length) {
      if (/[\s\p{P}]/u.test(s[i])) { i++; continue; }
      if (s[i].toLowerCase() === tChars[j]) { i++; j++; } else break;
    }
    if (j >= Math.min(20, tChars.length)) s = s.slice(i).replace(/^[\s:：·\-—,.，。]+/, "").trim();
  }
  if (title.length >= 10 && s.includes(title)) {
    s = s.replace(title, " ").replace(/\s+/g, " ").replace(/^[\s:：·\-—,.，。]+/, "").trim();
  }
  return s;
}

/** 标题与正文高度重叠判定（规范化字符集 Jaccard ≥0.6 视为重复） */
function overlapsTitle(text: string, title: string): boolean {
  const normStr = (x: string) => x.toLowerCase().replace(/[\s\p{P}]/gu, "");
  const nt = normStr(text);
  const nb = normStr(title);
  if (nt.length >= 12 && (nb.includes(nt) || nt.includes(nb))) return true;
  const wordsOf = (x: string) => x.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter((w) => w.length >= 4);
  const tw = wordsOf(text);
  if (tw.length >= 3) {
    const titleWords = new Set(wordsOf(title));
    const hit = tw.filter((w) => titleWords.has(w)).length;
    if (hit / tw.length >= 0.7) return true;
  }
  const norm = (x: string) => new Set(x.toLowerCase().replace(/[\s\p{P}]/gu, ""));
  const a = norm(text);
  const b = norm(title);
  if (!a.size || !b.size) return false;
  let inter = 0;
  b.forEach((c) => { if (a.has(c)) inter++; });
  /* 长度门槛按规范化文本长度而非字符集大小：英文长句必然与标题共享字母集，
     用字符集大小会把正文摘要误判为标题重复而整段丢弃 */
  return inter / b.size >= 0.85 && nt.length <= nb.length * 1.6;
}

/**
 * 从候选段落里挑正文摘要：逐段剥离标题重复，取第一段剩余足够长且与标题
 * 不高度重叠的；全不合则留空（绝不拿标题或样板句充数）。
 */
/** 标题核心（剥离列表页拼上的日期前缀），用于标题/摘要去重比较 */
function titleCore(t: string): string {
  return t
    .replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*/, "")
    .replace(/^[A-Z][a-z]+ \d{1,2}, \d{4}\s*[·\-—:：]?\s*/, "")
    .trim();
}

function pickSummary(title: string, candidates: string[], max = 220): string {
  const core = titleCore(title);
  const titleLike = (c: string) =>
    /tech blog|技术博客/i.test(c) && /tech blog|技术博客/i.test(title);
  for (const c of candidates) {
    if (!c) continue;
    /* 先剥导航前缀再判定：带导航头的正文段不应被整段误杀，纯导航段剥后为空自然淘汰 */
    const cClean = stripNavPrefix(c);
    if (!cClean || isBoilerplate(cClean) || titleLike(cClean)) continue;
    const rest = stripNavPrefix(summaryMinusTitle(cClean, core));
    if (!rest || isBoilerplate(rest) || looksLikeNav(rest)) continue;
    if (rest.length >= 28 && !overlapsTitle(rest, core)) return finishSummary(rest, max);
    if (cClean.length >= 40 && !overlapsTitle(cClean, core) && rest.length >= 12) return finishSummary(rest, max);
  }
  for (const c of candidates) {
    if (!c) continue;
    const cClean = stripNavPrefix(c);
    if (!cClean || isBoilerplate(cClean) || titleLike(cClean)) continue;
    const rest = stripNavPrefix(summaryMinusTitle(cClean, core));
    if (isBoilerplate(rest) || looksLikeNav(rest)) continue;
    if (rest.length >= 25 && !overlapsTitle(rest, core)) return finishSummary(rest, max);
  }
  return "";
}

/**
 * 标题补全（正文首句版）：og:title 比列表标题短时，用详情页正文里
 * 以标题为前缀开头的完整首句补全（≤120 词边界）。
 */
function completeTitleFromSegs(title: string, segs: string[]): string {
  if (!looksTruncatedTitle(title) && title.length < 40) return title;
  const core = titleCore(title);
  const norm = (x: string) => x.toLowerCase().replace(/[\s\p{P}]/gu, "");
  const prefix = norm(core).slice(0, 30);
  if (prefix.length < 15) return title;
  for (const seg of segs) {
    const nseg = norm(seg);
    const at = nseg.indexOf(prefix);
    if (at < 0) continue;
    const sentence = seg.split(/(?<=[。！？])|(?<=[.!?])\s+(?=[A-Z\u4e00-\u9fff])/)[0].trim();
    const cand = stripTitleSuffix(truncateWords(dedupeTitleSelf(cleanText(sentence)), 120));
    if (cand.length > core.length && norm(cand).includes(prefix.slice(0, 20))) return cand;
  }
  return title;
}

/**
 * 摘要尾部残留剥离（终验 #16 新类型）：
 * - 来源尾注句（「该帖子最初出现在 GitHub 博客上。」「Originally published on…」）
 * - 尾部日期/署名残片（「。。2026 年 12 月 2 日…」「。。12 月 2, 2026 由 Mistral…」）
 * 只动尾部与尾注句本身，不碰正文中的日期叙述（如「从 2026 年 12 月 2 日起」）。
 */
function stripSummaryTail(s: string): string {
  let out = s;
  out = out
    .replace(/(该帖子最初出现在|这篇文章最初发表于|本文最初发表于|该文章最初发表于)[^。]*。?/g, "")
    .replace(/This post originally appeared[^.]*\.?/gi, "")
    .replace(/Originally (published|appeared|posted) (on|at)[^.]*\.?/gi, "");
  let prev = "";
  while (prev !== out) {
    prev = out;
    out = out
      .replace(/[。．.]+\s*\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*[….]*$/, "。")
      .replace(/[。．.]+\s*\d{1,2}\s*月\s*\d{1,2},?\s*\d{4}\s*由[^。]*$/, "。")
      .replace(/[。．.]+\s*[A-Z][a-z]+\s+\d{1,2},\s*\d{4}\s+by\s+\w+[^。]*$/i, "。")
      .replace(/。{2,}\s*\d{4}\s*年[^。]*…?/, "。")
      .replace(/。{2,}/g, "。")
      .replace(/([。！？.!?])…$/, "$1")
      .trim();
  }
  return out;
}

/**
 * 中文展示文本抛光（终验 #16 机翻残留）：站点残片与已知误译词统一修正。
 * 应用于全部展示字段（标题/摘要/描述/条件），新扫描与存量修复同一口径。
 */
function dedupeRepeatedPhrase(s: string): string {
  /* 标题去重：「Claude Opus 5.5 Claude Opus 5.5 引领…」连续重复产品名/短语折叠为一次 */
  let out = s;
  for (let i = 0; i < 3; i++) {
    const next = out.replace(/^(.{2,48}?)\s+\1(?=[\s，。：:、；;]|$)/, "$1");
    if (next === out) break;
    out = next;
  }
  out = out.replace(/([A-Za-z][A-Za-z0-9'’ .-]{2,40}?)\s+\1(?=[\s，。：:、；;]|$)/g, "$1");
  return out;
}

function polishZhText(s: string): string {
  s = dedupeRepeatedPhrase(s);
  if (!s) return s;
  let out = s
    .replace(/GitHubZ/g, "GitHub")
    .replace(/背景窗口/g, "上下文窗口")
    .replace(/车型/g, "模型")
    .replace(/代理编码/g, "智能体编码")
    .replace(/代理模型/g, "智能体模型")
    /* Kimi K2.6 摘要误译（复验第二轮，原文 open sourcing / long-horizon / agent swarm） */
    .replace(/我们正在开放采购我们最新的模型/g, "我们正式开源发布最新模型")
    .replace(/开放采购/g, "开源发布")
    .replace(/长地平线执行/g, "长程执行")
    .replace(/长地平线/g, "长程")
    .replace(/agent 阴影功能/g, "智能体集群功能")
    .replace(/阴影功能/g, "集群功能")
    .replace(/智能体集群功能/g, "智能体集群能力")
    .replace(/长程执行和/g, "长程执行与")
    .replace(/具有最先进的编码/g, "具备业界领先的编码能力")
    .replace(/最先进的编码/g, "业界领先的编码能力")
    /* 同类机翻误译清扫 */
    .replace(/工具呼叫周游/g, "工具调用往返")
    .replace(/工具呼叫/g, "工具调用")
    .replace(/平行脚本/g, "并行脚本")
    .replace(/更快的推断/g, "更快的推理")
    .replace(/推断成本/g, "推理成本")
    .replace(/在今天之前，/g, "此前，")
    .replace(/平台的任何信用/g, "平台的任何额度")
    /* agent 相关词统一「智能体」（产品名 Agent Plan / Agent API / Hermes Agent 保留） */
    .replace(/Agent Swarm/g, "智能体集群")
    .replace(/AI agent/g, "AI 智能体")
    .replace(/(?<!Hermes )(?<!K2\.6 )\bAgents?\b(?!\s+(?:Plan|API)\b)/g, "智能体")
    .replace(/\bagents?\b/g, "智能体")
    .replace(/智能体 (?=[\u4e00-\u9fff])/g, "智能体")
    .replace(/(?<=[\u4e00-\u9fff]) 智能体/g, "智能体")
    .replace(/([A-Za-z0-9]),(?=[\u4e00-\u9fff])/g, "$1，")
    .replace(/的点点/g, "的 Dots")
    .replace(/他的点(?=[如何发现分享在会就也都])/g, "他的 Dots")
    .replace(/和点(?=[。．，,）)])/g, "和 Dots")
    .replace(/一个巢/g, "Leave a Nest")
    /* off/credits 机翻：44% 离 → 44% 折扣；API 学分 → API 额度 */
    .replace(/(\d+(?:\.\d+)?)%\s*离/g, "$1% 折扣")
    .replace(/API 学分/g, "API 额度")
    .replace(/Computer 学分/g, "Computer 额度")
    .replace(/计算机学分/g, "Computer 额度")
    .replace(/承包商充分行使/g, "承销商充分行使")
    .replace(/承包商购买/g, "承销商购买")
    /* 英文词 New 残留（news 525「GLM-5.4 New」）：中文语境下译为「全新发布」；
       纯专名标题（MiniMax M3.1 Flash NEW）同样处理：尾部 NEW/New → 全新发布 */
    .replace(/(?<=[\u4e00-\u9fff0-9.])\s+New\s*$/g, " 全新发布")
    .replace(/\s+NEW\s*$/g, " 全新发布")
    .replace(/\bNew\s+(?=[\u4e00-\u9fff])/g, "全新")
    .replace(/(?<=[\u4e00-\u9fff])\s+New\b/g, " 全新")
    .replace(/([A-Za-z]),([A-Z])/g, "$1, $2");
  out = stripSummaryTail(out);
  /* 尾部标点簇规范化：译文把省略号渲染成「。..」时统一回单个「…」 */
  out = out.replace(/。…$/, "…").replace(/([。．.])\.{1,2}$/, "…");
  out = out.replace(/[，、；：,;:]+(?=…?$)/, "").trim();
  return out;
}

/** 摘要收尾：去日期前缀、去尾部标点簇；非句末结尾的长摘要补省略号（不半词裸结尾） */
function finishSummary(s: string, max: number): string {
  let out = truncateWords(
    s.replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*/, "").replace(/^[A-Z][a-z]+ \d{1,2}, \d{4}\s*[·\-—:：]?\s*/, ""),
    max,
  );
  out = stripSummaryTail(out);
  out = out.replace(/[，、；：,;:]+(?=…?$)/, "").replace(/([。！？.!?])…$/, "$1");
  if (out.length >= 40 && !/[。！？.!?…」”）)]$/.test(out)) out = `${out.replace(/[\s,，、:：;；\-—]+$/, "")}…`;
  return out;
}

function hostAllowed(hostname: string, suffixes: string[]): boolean {
  return suffixes.some((s) => hostname === s || hostname.endsWith(`.${s}`));
}

function findClaimUrl(html: string, baseUrl: string, vendor: VendorDef): string | null {
  const claimText =
    /(申请|领取|立即|开始使用|免费试用|免费体验|claim|apply|get started|sign up|try (it|now)|start now|开通)/i;
  for (const a of extractAnchors(html, baseUrl)) {
    if (!claimText.test(a.text)) continue;
    try {
      const u = new URL(a.href);
      if (hostAllowed(u.hostname, vendor.claimHosts)) return a.href;
    } catch {
      continue;
    }
  }
  return null;
}

/* ---------------- 各类来源提取 ---------------- */

interface RawItem {
  title: string;
  link: string;
  desc: string;
  publishedAt: string | null;
}

function tagText(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  if (!m) return "";
  return sanitizeText(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"));
}

function parseRss(xml: string): RawItem[] {
  const items: RawItem[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null && items.length < MAX_ITEMS_PER_SOURCE) {
    const b = m[1];
    const title = tagText(b, "title");
    const link = tagText(b, "link");
    if (!title || !link) continue;
    const pub = tagText(b, "pubDate") || tagText(b, "dc:date");
    const pubTs = pub ? Date.parse(pub) : NaN;
    items.push({
      title: stripTitleSuffix(truncateWords(dedupeTitleSelf(title), 120)),
      link,
      desc: truncateWords(tagText(b, "description") || tagText(b, "content:encoded"), 600),
      publishedAt: Number.isNaN(pubTs) ? null : new Date(pubTs).toISOString(),
    });
  }
  if (!items.length) {
    const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
    while ((m = entryRe.exec(xml)) !== null && items.length < MAX_ITEMS_PER_SOURCE) {
      const b = m[1];
      const title = tagText(b, "title");
      const linkM = b.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (!title || !linkM) continue;
      const pub = tagText(b, "published") || tagText(b, "updated");
      const pubTs = pub ? Date.parse(pub) : NaN;
      items.push({
        title: stripTitleSuffix(truncateWords(dedupeTitleSelf(title), 120)),
        link: linkM[1],
        desc: truncateWords(tagText(b, "summary"), 600),
        publishedAt: Number.isNaN(pubTs) ? null : new Date(pubTs).toISOString(),
      });
    }
  }
  return items;
}

function extractListing(html: string, src: SourceDef): RawItem[] {
  const patterns = (src.paths ?? []).map((p) => new RegExp(p));
  const items: RawItem[] = [];
  for (const a of extractAnchors(html, src.url)) {
    let path: string;
    try {
      path = new URL(a.href).pathname;
    } catch {
      continue;
    }
    if (/\/page\/\d+\/?$/.test(path)) continue;
    if (patterns.length && !patterns.some((p) => p.test(path) || p.test(a.href))) continue;
    const { title, publishedAt } = cleanTitle(a.text);
    if (title.length < 9) continue;
    if (/^(next|previous|older|newer|skip|back|announcements?|developers?|news|blog|home|all|view all|see all|more)\b/i.test(title)) continue;
    if (!/\s/.test(title) && !/[\u4e00-\u9fff]/.test(title) && title.length < 15) continue;
    items.push({
      title,
      link: a.href,
      desc: a.text.slice(0, 300),
      publishedAt: publishedAt ?? (a.dateText ? parseDateLoose(a.dateText) : null),
    });
    if (items.length >= MAX_ITEMS_PER_SOURCE) break;
  }
  return items;
}

function extractChangelog(text: string, pageUrl: string): RawItem[] {
  const items: RawItem[] = [];
  const dateRe =
    /(20\d{2}-\d{2}-\d{2}|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+20\d{2}|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}\b)/gi;
  const flat = text.replace(/\n/g, " ");
  let m: RegExpExecArray | null;
  const hits: { idx: number; end: number; date: string }[] = [];
  while ((m = dateRe.exec(flat)) !== null) {
    let d = parseDateLoose(m[1]);
    if (!d) {
      const mm = m[1].match(/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})/i);
      if (mm) d = toIsoDate(new Date().getUTCFullYear(), MONTHS[mm[1].toLowerCase()], +mm[2], true);
    }
    if (d) hits.push({ idx: m.index, end: m.index + m[0].length, date: d });
  }
  for (let i = 0; i < hits.length && items.length < 8; i++) {
    const from = hits[i].end;
    const to = i + 1 < hits.length ? hits[i + 1].idx : Math.min(flat.length, from + 400);
    const chunk = flat.slice(from, to).replace(/^[\s:：·\-—)）]+/, "").trim();
    if (chunk.length < 14) continue;
    if (/^[,，;；、]/.test(chunk)) continue;
    if (/(FAQ|Privacy|Terms and Policies|REST Reference|API Docs|Legacy|Migrating to|Cookie)/.test(chunk.slice(0, 120))) continue;
    let title = chunk.split(/(?<=[。.!?])\s/)[0];
    if (title.length > 70) {
      const sp = title.lastIndexOf(" ", 70);
      title = title.slice(0, sp > 30 ? sp : 70);
    }
    title = stripTitleSuffix(truncateWords(dedupeTitleSelf(title), 100));
    if (!/^[A-Za-z\u4e00-\u9fff]/.test(title)) continue;
    items.push({
      title,
      link: pageUrl,
      desc: truncateWords(chunk, 300),
      publishedAt: hits[i].date,
    });
  }
  return items;
}

/** 标题字符集 Jaccard 相似度（近重复判定） */
function titleSimilarity(a: string, b: string): number {
  const norm = (s: string) => new Set(s.toLowerCase().replace(/[\s\p{P}]/gu, ""));
  const sa = norm(a);
  const sb = norm(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  sa.forEach((c) => {
    if (sb.has(c)) inter++;
  });
  return inter / (sa.size + sb.size - inter);
}

function makeDeal(partial: Omit<DealCand, "kind" | "points">): DealCand {
  const blob = `${partial.title} ${partial.description} ${partial.evidence}`;
  return {
    ...partial,
    kind: classifyKind(blob),
    points: pointsFor(partial.valueLabel, blob, partial.deadlineMs),
  };
}

function extractPromoDeals(text: string, pageUrl: string, vendor: VendorDef): DealCand[] {
  const deals: DealCand[] = [];
  const segs = segments(text);
  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si];
    if (!PROMO_STRONG.test(seg) || QUESTION_KW.test(seg)) continue;
    if (seg.length < 14) continue;
    if (/[|*`<>]/.test(seg)) continue;
    if (!/^[A-Za-z\u4e00-\u9fff]/.test(seg)) continue;
    if (!/(\d|元|tokens|额度|免费)/i.test(seg)) continue;
    const toks = seg.split(/\s+/);
    if (/[\u4e00-\u9fff]/.test(seg) && !/[，。；：]/.test(seg) && toks.length >= 4) {
      const avg = toks.reduce((n, t) => n + t.length, 0) / toks.length;
      if (avg <= 6.5) continue;
    }
    const clauses = seg.split(/[，,：:；;]/).map((c) => c.trim()).filter(Boolean);
    let ci = clauses.findIndex((c) => PROMO_STRONG.test(c));
    if (ci < 0) ci = 0;
    let title = clauses[ci] ?? seg.slice(0, 40);
    if (title.length < 10 && ci > 0) title = `${clauses[ci - 1]}，${title}`;
    if (title.length > 44) title = truncateWords(title, 44);
    title = dedupeTitleSelf(title);
    if (!/[a-zA-Z\u4e00-\u9fff]/.test(title) || /^\d/.test(title)) continue;
    if (deals.some((d) => titleSimilarity(d.title, title) >= 0.65)) continue;
    const idx = text.indexOf(seg);
    const ctx = idx >= 0 ? text.slice(Math.max(0, idx - 40), idx + seg.length + 140) : seg;
    /* 描述取正文段落并剥离标题重复；本段剥完太短时用后续段落，取不到留空 */
    const description = pickSummary(title, [seg, ...segs.slice(si + 1, si + 4)]);
    deals.push(
      makeDeal({
        vendorId: vendor.id,
        title,
        description,
        valueLabel: extractValueLabel(`${seg} ${ctx}`),
        eligibility: extractEligibility(ctx),
        claimUrl: pageUrl,
        sourceUrl: pageUrl,
        sourceName: vendor.name,
        evidence: truncateWords(seg, 240),
        deadlineMs: deadlineMsOf(extractDeadline(ctx)),
      }),
    );
    if (deals.length >= 4) break;
  }
  return deals;
}

/** 导航菜单式片段（英文词多为首字母大写、无动词结构） */
function looksLikeNav(s: string): boolean {
  const words = s.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  if (words.length < 4) return false;
  const cap = words.filter((w) => /^[A-Z]/.test(w)).length;
  if (words.length >= 6) return cap / words.length > 0.55;
  /* 句末标点须后跟空白/结尾：版本号里的点（M3.1）不是句子标点，不能让导航簇蒙混过关 */
  return cap / words.length > 0.6 && !/[。！？]|[.!?](\s|$)/.test(s);
}

function extractReset(text: string, src: SourceDef, vendor: VendorDef): ResetCand | null {
  if (!src.resetProduct) return null;
  let best: { seg: string; score: number } | null = null;
  for (const seg of segments(text)) {
    if (!RESET_KW.test(seg) || QUESTION_KW.test(seg) || looksLikeNav(seg)) continue;
    let s = 0;
    if (/\d/.test(seg)) s += 2;
    if (/(重置|reset)/i.test(seg)) s += 2;
    if (/(per minute|per day|RPM|TPM|RPD|requests per|limited to|每分钟|每日|每天)/i.test(seg)) s += 2;
    if (/(免费|free|赠送)/i.test(seg)) s += 1;
    if (seg.length > 200) s -= 1;
    if (!best || s > best.score) best = { seg, score: s };
  }
  if (!best) return null;
  const seg = best.seg;
  const acceptable =
    best.score >= 2 || (/(allowance|额度)/i.test(seg) && seg.length >= 25);
  if (!acceptable) return null;
  const cycle: ResetCand["cycle"] = /(5\s*小时|5-hour|five.hour|rolling)/i.test(seg)
    ? "rolling_5h"
    : /(每月|per month|monthly)/i.test(seg)
      ? "monthly"
      : /(每周|weekly)/i.test(seg)
        ? "weekly"
        : /(赠送|新用户|一次性|开通即享)/.test(seg)
          ? "one_time"
          : "daily";
  const tz = /(太平洋|pacific)/i.test(seg) ? "America/Los_Angeles" : "Asia/Shanghai";
  const slug = src.resetProduct.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "quota";
  return {
    vendorId: vendor.id,
    key: `${vendor.id}-${slug}`,
    service: src.resetProduct,
    plan: "",
    ruleText: truncateWords(seg, 220),
    cycle,
    tz,
    checkUrl: "",
    sourceUrl: src.url,
    sourceName: vendor.name,
  };
}

/* ---------------- 单厂商扫描 ---------------- */

async function enrichDealFromDetail(
  vendor: VendorDef,
  item: RawItem,
  budget: { left: number },
): Promise<DealCand | null> {
  let evidence = pickEvidence(segments(item.desc), DEAL_KW);
  let claimUrl = item.link;
  let deadline = extractDeadline(item.desc);
  let summary = pickSummary(item.title, segments(item.desc));
  let eligibility = extractEligibility(item.desc);

  let title = item.title;
  if ((!evidence || !deadline || !summary || title.length >= 45) && budget.left > 0) {
    budget.left--;
    try {
      const html = await fetchText(item.link);
      title = fullerTitle(title, extractPageTitle(html));
      const text = htmlToText(html);
      const segs = segments(text);
      title = completeTitleFromSegs(title, segs);
      evidence = evidence ?? pickEvidence(segs, DEAL_KW);
      deadline = deadline ?? extractDeadline(text);
      claimUrl = findClaimUrl(html, item.link, vendor) ?? item.link;
      if (!eligibility) eligibility = extractEligibility(text);
      summary = pickSummary(title, [item.desc, ...segs]) || summary;
    } catch {
      // 详情页失败则退回条目证据；无证据则下方丢弃
    }
  }
  if (!evidence) return null; // 真实性门槛：无原文证据不入库
  title = stripTitleSuffix(title);
  return makeDeal({
    vendorId: vendor.id,
    title,
    description: summary,
    valueLabel: extractValueLabel(`${title} ${evidence} ${summary} ${eligibility}`),
    eligibility,
    claimUrl,
    sourceUrl: item.link,
    sourceName: vendor.name,
    evidence,
    deadlineMs: deadlineMsOf(deadline),
  });
}

/** 新闻条目丰富化：摘要与标题分离；摘要不足时抓详情页补完整标题/摘要/发布时间 */
async function enrichNews(
  vendor: VendorDef,
  item: RawItem,
  budget: { left: number },
): Promise<NewsCand> {
  let title = item.title;
  let summary = pickSummary(item.title, segments(item.desc));
  let publishedAt = item.publishedAt;
  let evidence = pickSummary(item.title, segments(item.desc), 240) || truncateWords(item.title, 240);

  if ((summary.length < 20 || title.length >= 38) && budget.left > 0) {
    budget.left--;
    try {
      const html = await fetchText(item.link);
      title = fullerTitle(title, extractPageTitle(html));
      publishedAt = publishedAt ?? extractPublishedMeta(html);
      const segs = segments(htmlToText(html));
      title = completeTitleFromSegs(title, segs);
      const good = segs.find(
        (s) => s.length >= 40 && !looksLikeNav(s) && summaryMinusTitle(s, title).length >= 30,
      );
      summary = pickSummary(title, [item.desc, ...segs]) || summary;
      if (good) evidence = truncateWords(good, 240);
    } catch {
      // 详情页失败则保留列表摘要（可为空，不复制标题充数）
    }
  }
  /* 摘要兜底：详情补不到时用列表描述去标题后的实质部分，仍无则留空待 repair 回源 */
  if (!summary.trim()) {
    const rest = summaryMinusTitle(item.desc, title).trim();
    if (rest.length >= 25) summary = rest;
  }
  const level: NewsCand["level"] = MAJOR_KW.test(title)
    ? "major"
    : NOTABLE_KW.test(`${title} ${summary}`)
      ? "notable"
      : "normal";
  title = stripTitleSuffix(title);
  const eventDate = (publishedAt ?? new Date().toISOString()).slice(0, 10);
  return {
    vendorId: vendor.id,
    title,
    summary: truncateWords(summary, 220),
    level,
    sourceUrl: item.link,
    sourceName: vendor.name,
    evidence,
    eventDate,
  };
}

export async function scanVendor(vendor: VendorDef): Promise<VendorResult> {
  const result: VendorResult = { deals: [], news: [], resets: [] };
  const errors: string[] = [];
  const dealItems: RawItem[] = [];
  const newsItems: RawItem[] = [];
  const budget = { left: MAX_DETAIL_FETCHES_PER_VENDOR };

  // 厂商内多来源并行抓取（单来源失败只记 error，不拖慢整家厂商）
  await Promise.all(
    vendor.sources.map(async (src) => {
      let raw: string;
      try {
        const cap = src.kind === "promo" || src.kind === "changelog" ? 520_000 : MAX_PAGE_BYTES;
        raw = await fetchText(src.url, cap);
      } catch (e) {
        errors.push(`${src.url}: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      try {
        let items: RawItem[] = [];
        if (src.kind === "rss") items = parseRss(raw);
        else if (src.kind === "listing") items = extractListing(raw, src);
        else if (src.kind === "changelog") items = extractChangelog(htmlToText(raw), src.url);
        else if (src.kind === "page") {
          /* 产品发布页直抓：整页即一条新闻（标题取页标题，摘要取首个实质段落） */
          const pt = extractPageTitle(raw);
          const segs = segments(htmlToText(raw));
          const first = segs.find((s) => s.length >= 40 && !looksLikeNav(s)) ?? "";
          if (pt) {
            items = [{ title: pt, link: src.url, desc: first, publishedAt: extractPublishedMeta(raw) }];
          }
        }
        for (const item of items) {
          // 礼品指南/购物清单类编辑内容不是可领取福利（哪怕提到折扣），归新闻
          if (GIFT_GUIDE_RE.test(item.title)) newsItems.push(item);
          else if (isDealText(`${item.title} ${item.desc}`)) dealItems.push(item);
          else newsItems.push(item);
        }
        if (src.kind === "promo" || src.promo) {
          result.deals.push(...extractPromoDeals(htmlToText(raw), src.url, vendor));
        }
        if (src.resetProduct) {
          const r = extractReset(htmlToText(raw), src, vendor);
          if (r) result.resets.push(r);
        }
      } catch (e) {
        errors.push(`${src.url} parse: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  );

  // 福利优先使用详情页预算（证据/截止/领取链接），新闻摘要其次
  for (const item of dealItems) {
    const d = await enrichDealFromDetail(vendor, item, budget);
    if (d) result.deals.push(d);
  }
  for (const item of newsItems) {
    result.news.push(await enrichNews(vendor, item, budget));
  }

  const dedupe = <T extends { title: string }>(arr: T[]): T[] => {
    const seen = new Set<string>();
    return arr.filter((x) => {
      const k = dedupeKey(vendor.id, x.title);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  result.deals = dedupe(result.deals);
  result.news = dedupe(result.news);
  /* 新闻入库门槛：无实质摘要的条目（帮助中心目录/文章列表链接等）不入库；
     标题命中帮助/目录类垃圾模式直接丢弃（扩源后帮助页只供福利提取） */
  const NEWS_JUNK_TITLE = /\d+\s*篇文章|帮助中心|首页$|FAQs?$|登入|登录帐户|取消.*订阅|如何获得支持|开始使用|释放笔记|release notes|付款计划|帐户\s*&\s*登录|隐私与数据|订阅计划和收费|桌面应用程序|连接器与集成/i;
  const isHelpUrl = (u: string): boolean => {
    try {
      const x = new URL(u);
      return /^(help|support)\./i.test(x.hostname) || /\/(help|support|hc)\//i.test(x.pathname);
    } catch { return false; }
  };
  /* 摘要短不等于垃圾：标题与来源合法的文章保留入库，摘要由 repair 回源补齐；
     仅标题命中垃圾模式/帮助中心 URL/标题过短无实质内容时丢弃 */
  result.news = result.news.filter(
    (n) => !NEWS_JUNK_TITLE.test(n.title) && !isHelpUrl(n.sourceUrl) && (n.summary.trim().length >= 25 || n.title.trim().length >= 12),
  );
  if (vendor.newsFilter) {
    const f = new RegExp(vendor.newsFilter, "i");
    result.news = result.news.filter((n) => f.test(`${n.title} ${n.summary}`));
  }
  if (errors.length) result.error = errors.join(" | ");
  return result;
}

/* ---------------- 落库 ---------------- */

export async function seedVendors(env: Env): Promise<void> {
  const stmts = VENDORS.map((v) =>
    env.DB.prepare(
      `INSERT INTO vendors (id, name, brand_color, homepage) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, brand_color=excluded.brand_color, homepage=excluded.homepage`,
    ).bind(v.id, v.name, v.brandColor, v.homepage),
  );
  await env.DB.batch(stmts);
}

interface BatchCounts {
  dealsNew: number;
  dealsUpdated: number;
  newsNew: number;
}

/* ---------------- 重置规则同产品匹配（防种子行与扫描行重复） ---------------- */

const RESET_GENERIC_TOKENS = new Set([
  "api", "free", "plan", "pro", "plus", "ultra", "student", "monthly", "daily", "weekly",
  "quota", "usage", "limit", "limits", "rate", "new", "user", "tier", "coding", "computer",
  "the", "for", "and", "window", "session",
]);

/** 服务名的特征词：ASCII 词（去通用词）；无 ASCII 时用中文核心（去通用中文词） */
function resetServiceTokens(service: string): { ascii: Set<string>; zh: string } {
  const lower = String(service ?? "").normalize("NFKC").toLowerCase();
  const ascii = new Set(
    (lower.match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 3 && !RESET_GENERIC_TOKENS.has(w)),
  );
  const zh = lower
    .replace(/[a-z0-9\s\p{P}\p{S}]/gu, "")
    .replace(/新用户|免费|额度|计划|平台|开放|速率|限制|赠送|余额|并发|用量|层|版/g, "");
  return { ascii, zh };
}

/** 两个服务名是否指同一产品：特征词相交，或中文核心互相包含 */
export function sameResetProduct(a: string, b: string): boolean {
  const ta = resetServiceTokens(a);
  const tb = resetServiceTokens(b);
  for (const w of ta.ascii) if (tb.ascii.has(w)) return true;
  if (ta.zh.length >= 2 && tb.zh.length >= 2 && (ta.zh.includes(tb.zh) || tb.zh.includes(ta.zh))) return true;
  return false;
}

interface DisplayJob {
  /** 原文（来源语言，已清洗） */
  original: string;
  /** 已有行的当前展示值（无已有行时 null） */
  prevDisplay: string | null;
  /** 已有行的原文（无已有行时 null） */
  prevOriginal: string | null;
  /** 字段类别：title 不可置空（回退旧标题或原文），body 可置空待译 */
  kind?: "title" | "body";
}

/**
 * 为一批字段计算中文展示值：
 * - 原文已是中文（或只有专有名词）→ 原文即展示；
 * - 已有行原文未变且展示已中文 → 复用旧译文，不重复调用翻译；
 * - 其余送 Workers AI 翻译；失败回退（原文未变则旧展示，否则原文），存量修复下次重试。
 */
async function resolveDisplayFields(
  env: Env,
  jobs: DisplayJob[],
): Promise<{
  displays: string[];
  /** 每字段是否仍欠一次中文翻译（译失败/原文已变但保留旧中文展示） */
  pending: boolean[];
  translated: number;
  failed: number;
  debug: { source: string; raw: string; reason: string }[];
  method: string;
}> {
  const displays: string[] = new Array(jobs.length).fill("");
  const pending: boolean[] = new Array(jobs.length).fill(false);
  const queueIdx: number[] = [];
  /* 失败回退铁律（数据层修复 A）：已有行（prevDisplay 非 null）翻译失败时回退旧展示，
     旧展示为空串就回退空串（保持可见、摘要留空待译），绝不回退英文原文——
     旧逻辑 `prevDisplay &&` 对空串为假，空摘要行回填英文后被中文闸门整卡隐藏。
     全新行（prevDisplay=null）无旧展示可回退，才暂用原文并由闸门暂缓上架。 */
  const fallbackDisplay = (j: DisplayJob): string => {
    if (j.prevDisplay === null) return j.original;
    if (!needsTranslation(j.prevDisplay)) return j.prevDisplay;
    /* 旧展示本身英文主导：body 置空待译（原文在 original_* 中保留），title 保留旧标题防空标题 */
    return j.kind === "title" ? j.prevDisplay : "";
  };
  jobs.forEach((j, i) => {
    /* 空提取不得冲掉已有展示：重抓摘要为空时保留旧中文展示（防闸门隐藏/垃圾清理 churn） */
    if (!j.original.trim() && j.prevDisplay !== null) {
      displays[i] = fallbackDisplay(j);
      return;
    }
    if (!needsTranslation(j.original)) {
      displays[i] = j.original;
      return;
    }
    if (j.prevDisplay && j.prevOriginal === j.original && !needsTranslation(j.prevDisplay)) {
      displays[i] = j.prevDisplay;
      return;
    }
    queueIdx.push(i);
  });
  let translated = 0;
  let failed = 0;
  let debug: { source: string; raw: string; reason: string }[] = [];
  let method = "no-op";
  /* 单次落库翻译上限：超出部分记 pending 并回退旧中文展示（无旧展示暂用原文），
     repair 在独立 invocation 分批回填——防 persist 阶段子请求/时长爆掉整组 */
  const MAX_TRANSLATE_PER_PERSIST = 18;
  if (queueIdx.length > MAX_TRANSLATE_PER_PERSIST) {
    const overflow = queueIdx.splice(MAX_TRANSLATE_PER_PERSIST);
    for (const i of overflow) {
      pending[i] = true;
      failed++;
      displays[i] = fallbackDisplay(jobs[i]);
    }
  }
  if (queueIdx.length) {
    const out = await translateTexts(env, queueIdx.map((i) => jobs[i].original));
    debug = out.debug;
    method = out.method;
    queueIdx.forEach((jobIdx, k) => {
      const t = out.texts[k];
      const j = jobs[jobIdx];
      /* 中文闸门（第三阶段）：译文仍英文主导视为失败，绝不用英文覆盖已有中文展示；
         失败时保留旧中文展示（原文变化记 pending 待 repair 重译），无旧展示才暂用原文
         并由雷达可见性闸门暂缓上架，repair 译完自动可见。 */
      if (t != null && !needsTranslation(t)) {
        displays[jobIdx] = t;
        translated++;
      } else {
        failed++;
        pending[jobIdx] = true;
        displays[jobIdx] = fallbackDisplay(j);
      }
    });
  }
  /* 展示值统一抛光：机翻残留词/来源尾注/日期残片在出口处清掉，新旧行同一口径 */
  for (let i = 0; i < displays.length; i++) displays[i] = polishZhText(displays[i]);
  return { displays, pending, translated, failed, debug, method };
}

export async function persistResults(env: Env, results: VendorResult[]): Promise<BatchCounts> {
  const now = Date.now();
  const counts: BatchCounts = { dealsNew: 0, dealsUpdated: 0, newsNew: 0 };

  /* 批内先去重（跨厂商同标题同来源只留一条），计数从一开始就以去重后为准 */
  const batchDedupe = <T extends { vendorId: string; title: string; sourceUrl: string }>(arr: T[]): T[] => {
    const seenVendorTitle = new Set<string>();
    const seenTitleHost = new Set<string>();
    return arr.filter((x) => {
      const nt = normTitle(x.title);
      if (!nt) return false;
      const vt = `${x.vendorId}|${nt}`;
      const host = hostOfUrl(x.sourceUrl);
      const th = host ? `${nt}|${host}` : "";
      if (seenVendorTitle.has(vt) || (th && seenTitleHost.has(th))) return false;
      seenVendorTitle.add(vt);
      if (th) seenTitleHost.add(th);
      return true;
    });
  };
  const deals = batchDedupe(results.flatMap((r) => r.deals));
  const news = batchDedupe(results.flatMap((r) => r.news));
  const resets = results.flatMap((r) => r.resets);
  if (!deals.length && !news.length && !resets.length) return counts;

  /* 写入前全表查重：唯一键 = vendor+规范化标题，其次同标题+同来源站。
     命中已有行（含种子行、旧格式 key 的行）一律 UPDATE，不再 INSERT 出第二张卡。 */
  interface ExistingDeal { id: number; vendor_id: string; title: string; description: string; eligibility: string; value_label: string; deadline_ms: number | null; dedupe_key: string; source_url: string; original_title: string; original_description: string; original_eligibility: string }
  const dealByKey = new Map<string, ExistingDeal>();
  const dealByVendorTitle = new Map<string, ExistingDeal>();
  const dealByTitleHost = new Map<string, ExistingDeal>();
  /* 同来源页兜底匹配（第二阶段）：导入卡标题是人工策展句、扫描候选是页面原句，
     标题口径对不上时，用「同厂商+同来源URL+价值标签或标题词重合」认回同一张卡，
     避免扫描在导入卡旁再插一张重复卡。 */
  const normSourceUrl = (u: string): string => {
    try {
      const p = new URL(u);
      const host = p.hostname.toLowerCase().replace(/^www\./, "");
      const path = p.pathname.replace(/\/+$/, "");
      return host + path;
    } catch {
      return "";
    }
  };
  const titleTokens = (t: string): Set<string> => {
    const s = new Set<string>();
    for (const w of t.toLowerCase().split(/[^a-z0-9]+/)) if (w.length >= 3) s.add(w);
    const cjk = t.replace(/[^\u4e00-\u9fff]/g, "");
    for (let i = 0; i + 1 < cjk.length; i++) s.add(cjk.slice(i, i + 2));
    return s;
  };
  const dealByVendorSource = new Map<string, ExistingDeal[]>();
  if (deals.length) {
    const { results: rows } = await env.DB.prepare(
      "SELECT id, vendor_id, title, description, eligibility, value_label, deadline_ms, dedupe_key, source_url, original_title, original_description, original_eligibility FROM deals",
    ).all<ExistingDeal>();
    for (const r of rows) {
      dealByKey.set(r.dedupe_key, r);
      /* 去重口径以原文为准：展示标题是中文译文，不能拿来和英文候选比对；
         尾随厂商名等拼缀先剥离，避免同一条目因后缀变体拆成两卡 */
      const nt = normTitle(stripTitleSuffix(titleCore(r.original_title || r.title)));
      if (nt) {
        dealByVendorTitle.set(`${r.vendor_id}|${nt}`, r);
        const host = hostOfUrl(r.source_url);
        if (host) dealByTitleHost.set(`${nt}|${host}`, r);
      }
      const nsu = normSourceUrl(r.source_url);
      if (nsu) {
        const k = `${r.vendor_id}|${nsu}`;
        dealByVendorSource.set(k, [...(dealByVendorSource.get(k) ?? []), r]);
      }
    }
  }
  interface ExistingNews { id: number; vendor_id: string | null; title: string; summary: string; dedupe_key: string; source_url: string; original_title: string; original_summary: string }
  const newsByKey = new Map<string, ExistingNews>();
  const newsByVendorTitle = new Map<string, ExistingNews>();
  const newsByTitleHost = new Map<string, ExistingNews>();
  /* 同来源兜底匹配（与福利侧同口径）：种子新闻标题是中文策展句、扫描候选是英文原句，
     标题口径对不上时用同厂商+同来源URL/slug 认回种子行，防旁插英文孪生行再被合并冲掉中文 */
  const newsByVendorSource = new Map<string, ExistingNews[]>();
  const slugOf = (u: string): string => {
    try {
      return new URL(u).pathname.toLowerCase().split("/").filter((s) => s && !["zh", "en", "zh-cn", "en-us", "cn"].includes(s)).join("/");
    } catch { return ""; }
  };
  if (news.length) {
    const { results: rows } = await env.DB.prepare(
      "SELECT id, vendor_id, title, summary, dedupe_key, source_url, original_title, original_summary FROM news_items",
    ).all<ExistingNews>();
    for (const r of rows) {
      newsByKey.set(r.dedupe_key, r);
      const nt = normTitle(stripTitleSuffix(titleCore(r.original_title || r.title)));
      if (nt) {
        newsByVendorTitle.set(`${r.vendor_id ?? ""}|${nt}`, r);
        const host = hostOfUrl(r.source_url);
        if (host) newsByTitleHost.set(`${nt}|${host}`, r);
      }
      const nsu = normSourceUrl(r.source_url);
      if (nsu) {
        const k = `${r.vendor_id ?? ""}|${nsu}`;
        newsByVendorSource.set(k, [...(newsByVendorSource.get(k) ?? []), r]);
      }
      const slug = slugOf(r.source_url);
      if (slug.length >= 8) {
        const k = `${r.vendor_id ?? ""}|slug:${hostOfUrl(r.source_url)}/${slug}`;
        newsByVendorSource.set(k, [...(newsByVendorSource.get(k) ?? []), r]);
      }
    }
  }

  const stmts: D1PreparedStatement[] = [];
  /* 合并别名（数据层修复 C）：碎片卡被合并后其键指向存活综合卡，
     persist 先按别名认回，避免每轮扫描重插碎片卡再合并的 churn */
  const mergeAliases = JSON.parse((await getMeta(env, "merge_aliases")) ?? "{}") as Record<string, number>;
  let aliasDirty = false;
  const dealById = new Map<number, ExistingDeal>();
  for (const r of dealByKey.values()) dealById.set(r.id, r);
  const newsById = new Map<number, ExistingNews>();
  for (const r of newsByKey.values()) newsById.set(r.id, r);
  /* 候选先以原文形态完成查重/变更判定，再批量翻译展示字段（原文列与展示列同批写入） */
  interface DealEntry { d: DealCand; prev?: ExistingDeal; key: string; nextKey: string; changed: boolean; oTitle: string; oDesc: string; oElig: string; curated: boolean }
  const dealEntries: DealEntry[] = deals.map((d) => {
    const oTitle = sanitizeText(d.title);
    let oDesc = sanitizeText(d.description);
    let oElig = sanitizeText(d.eligibility);
    const key = dedupeKey(d.vendorId, oTitle);
    const nt = normTitle(stripTitleSuffix(titleCore(oTitle)));
    const host = hostOfUrl(d.sourceUrl);
    let prev =
      dealByKey.get(key) ??
      dealByVendorTitle.get(`${d.vendorId}|${nt}`) ??
      (host ? dealByTitleHost.get(`${nt}|${host}`) : undefined);
    if (!prev) {
      /* 别名认回须过产品门槛：旧过度合并的别名（Hy Image→Hy4）不得把不同产品吸回同一卡；
         被门槛拦截的别名当场删除，候选走同源兜底/新建 */
      const aliasKeys = [`deal:${key}`, `vt:deal:${d.vendorId}|${nt}`];
      const aliasPrev = dealById.get(mergeAliases[aliasKeys[0]] ?? mergeAliases[aliasKeys[1]] ?? -1);
      if (aliasPrev) {
        if (aliasAbsorbOk(oTitle, aliasPrev.original_title || aliasPrev.title)) prev = aliasPrev;
        else for (const k of aliasKeys) if (mergeAliases[k] === aliasPrev.id) { delete mergeAliases[k]; aliasDirty = true; }
      }
    }
    if (!prev) {
      const nsu = normSourceUrl(d.sourceUrl);
      let sameSource = nsu ? dealByVendorSource.get(`${d.vendorId}|${nsu}`) ?? [] : [];
      if (!sameSource.length && host) {
        /* 同厂商同域名标题高度相似也视为同一条（提取标题变体/落地页路径变化防重复插入 churn） */
        sameSource = [...dealByVendorTitle.entries()]
          .filter(([k]) => k.startsWith(`${d.vendorId}|`))
          .map(([, r]) => r)
          .filter((r) => hostOfUrl(r.source_url) === host);
      }
      if (sameSource.length) {
        const candTokens = titleTokens(oTitle);
        let best: ExistingDeal | undefined;
        let bestScore = 0;
        for (const r of sameSource) {
          if (!titlesProductCompatible(oTitle, r.original_title || r.title)) continue;
          const valueHit = d.valueLabel !== "" && r.value_label !== "" && d.valueLabel.replace(/\s/g, "") === r.value_label.replace(/\s/g, "");
          const rt = titleTokens(r.original_title || r.title);
          const inter = [...candTokens].filter((x) => rt.has(x)).length;
          const union = new Set([...candTokens, ...rt]).size || 1;
          const score = valueHit ? 1 : inter / union;
          if (score > bestScore) { bestScore = score; best = r; }
        }
        if (best && bestScore >= 0.6) prev = best;
      }
    }
    /* 短提取不覆盖长存量（同新闻守卫）：描述/条件提取过短时保留库里已有文本 */
    if (prev && oDesc.length < 25 && (prev.original_description || prev.description || "").length >= 25) {
      oDesc = prev.original_description || prev.description;
    }
    /* 碎片认回守卫：别名/同源认回综合卡时，碎片的短标题/短正文不得降级综合卡存量 */
    if (prev && prev.dedupe_key !== key && oDesc.length < (prev.original_description || prev.description || "").length) {
      oDesc = prev.original_description || prev.description;
    }
    if (prev && oElig.length < 10 && (prev.original_eligibility || prev.eligibility || "").length >= 10) {
      oElig = prev.original_eligibility || prev.eligibility;
    }
    const changed =
      prev != null &&
      ((prev.original_title || prev.title) !== oTitle ||
        (prev.original_description || prev.description) !== oDesc ||
        prev.value_label !== d.valueLabel ||
        prev.deadline_ms !== d.deadlineMs);
    const keyOwner = dealByKey.get(key);
    /* 种子行保留 seed: key：改写会让 seedData 在冷启动时误判缺失而重复插入（Copilot 学生卡复活） */
    const nextKey = prev ? (prev.dedupe_key.startsWith("seed:") || prev.dedupe_key.startsWith("import:") ? prev.dedupe_key : !keyOwner || keyOwner.id === prev.id ? key : prev.dedupe_key) : key;
    /* 策展行（seed/import）：展示字段冻结，扫描命中只刷新原文/链接/核实时间，
       英文原文与机翻都不得覆盖策展中文（防翻译失败整卡被门控隐藏） */
    const curated = !!prev && /^(seed|import):/.test(prev.dedupe_key);
    return { d, prev, key, nextKey, changed, oTitle, oDesc, oElig, curated };
  });
  const dealResolved = await resolveDisplayFields(
    env,
    dealEntries.flatMap((e) =>
      e.curated
        ? [
            { original: e.prev!.title, prevDisplay: e.prev!.title, prevOriginal: e.prev!.title, kind: "title" as const },
            { original: e.prev!.description, prevDisplay: e.prev!.description, prevOriginal: e.prev!.description },
            { original: e.prev!.eligibility, prevDisplay: e.prev!.eligibility, prevOriginal: e.prev!.eligibility },
          ]
        : [
            { original: e.oTitle, prevDisplay: e.prev?.title ?? null, prevOriginal: e.prev ? e.prev.original_title || e.prev.title : null, kind: "title" as const },
            { original: e.oDesc, prevDisplay: e.prev?.description ?? null, prevOriginal: e.prev ? e.prev.original_description || e.prev.description : null },
            { original: e.oElig, prevDisplay: e.prev?.eligibility ?? null, prevOriginal: e.prev ? e.prev.original_eligibility || e.prev.eligibility : null },
          ],
    ),
  );
  const dealDisplays = dealResolved.displays;
  const pendingKeys = new Set<string>();
  dealEntries.forEach((e, i) => {
    if (!e.prev) return;
    const fields: Array<[string, string]> = [["title", e.oTitle], ["description", e.oDesc], ["eligibility", e.oElig]];
    fields.forEach(([field, original], k) => {
      if (dealResolved.pending[i * 3 + k]) pendingKeys.add(`d${e.prev!.id}:${field}:${fieldHash(original)}`);
    });
  });
  dealEntries.forEach((e, i) => {
    const d = e.d;
    const dTitle = dealDisplays[i * 3];
    const dDesc = dealDisplays[i * 3 + 1];
    const dElig = dealDisplays[i * 3 + 2];
    if (e.prev && e.curated) {
      counts.dealsUpdated++;
      /* 策展行命中：展示字段（标题/描述/条件/价值标签/类型）冻结不写，
         只刷新原文、链接、截止与核实时间 */
      stmts.push(
        env.DB.prepare(
          `UPDATE deals SET original_title=?, original_description=?, original_eligibility=?,
             claim_url=?, source_url=?, source_name=?, evidence=?, deadline_ms=?, points=?,
             has_update=CASE WHEN ? THEN 1 ELSE has_update END,
             verified_at=?, updated_at=? WHERE id=?`,
        ).bind(
          e.oTitle, e.oDesc, e.oElig, d.claimUrl, d.sourceUrl, d.sourceName,
          sanitizeText(d.evidence), d.deadlineMs, d.points, e.changed ? 1 : 0, now, now, e.prev.id,
        ),
      );
    } else if (e.prev) {
      counts.dealsUpdated++;
      /* 价值标签守卫：新标签英文主导而旧标签中文时保留旧标签（防门控整卡隐藏） */
      const keepLabel = needsTranslation(d.valueLabel) && e.prev.value_label && !needsTranslation(e.prev.value_label)
        ? e.prev.value_label
        : d.valueLabel;
      /* 命中已有行：原地更新（保留 id/用户状态/发现时间）；key 归一为新格式（被占则保留旧 key） */
      stmts.push(
        env.DB.prepare(
          `UPDATE deals SET vendor_id=?, title=?, kind=?, description=?, value_label=?, eligibility=?,
             original_title=?, original_description=?, original_eligibility=?,
             claim_url=?, source_url=?, source_name=?, evidence=?, deadline_ms=?, points=?,
             has_update=CASE WHEN ? THEN 1 ELSE has_update END,
             dedupe_key=?, verified_at=?, updated_at=? WHERE id=?`,
        ).bind(
          d.vendorId, dTitle, d.kind, dDesc, keepLabel, dElig,
          e.oTitle, e.oDesc, e.oElig, d.claimUrl, d.sourceUrl, d.sourceName,
          sanitizeText(d.evidence), d.deadlineMs, d.points, e.changed ? 1 : 0, e.nextKey, now, now, e.prev.id,
        ),
      );
    } else {
      counts.dealsNew++;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO deals (vendor_id, title, kind, description, value_label, eligibility, original_title, original_description, original_eligibility, claim_url, source_url, source_name, evidence, deadline_ms, points, has_update, origin, dedupe_key, discovered_at, verified_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'scan', ?, ?, ?, ?)
           ON CONFLICT(dedupe_key) DO UPDATE SET title=excluded.title, kind=excluded.kind, description=excluded.description,
             value_label=excluded.value_label, eligibility=excluded.eligibility,
             original_title=excluded.original_title, original_description=excluded.original_description, original_eligibility=excluded.original_eligibility,
             claim_url=excluded.claim_url,
             source_url=excluded.source_url, source_name=excluded.source_name, evidence=excluded.evidence,
             deadline_ms=excluded.deadline_ms, points=excluded.points,
             has_update=CASE WHEN ? THEN 1 ELSE deals.has_update END,
             verified_at=excluded.verified_at, updated_at=excluded.updated_at`,
        ).bind(
          d.vendorId, dTitle, d.kind, dDesc, d.valueLabel, dElig,
          e.oTitle, e.oDesc, e.oElig, d.claimUrl, d.sourceUrl, d.sourceName,
          sanitizeText(d.evidence), d.deadlineMs, d.points, e.key, now, now, now, e.changed ? 1 : 0,
        ),
      );
    }
  });
  interface NewsEntry { n: NewsCand; prev?: ExistingNews; key: string; nextKey: string; changed: boolean; oTitle: string; oSummary: string; curated: boolean }
  const newsEntries: NewsEntry[] = news.map((n) => {
    const oTitle = sanitizeText(n.title);
    let oSummary = sanitizeText(n.summary);
    const key = dedupeKey(n.vendorId, oTitle);
    const nt = normTitle(stripTitleSuffix(titleCore(oTitle)));
    const host = hostOfUrl(n.sourceUrl);
    let prev =
      newsByKey.get(key) ??
      newsByVendorTitle.get(`${n.vendorId}|${nt}`) ??
      (host ? newsByTitleHost.get(`${nt}|${host}`) : undefined);
    if (!prev) {
      /* 别名认回须过产品门槛（同 deals）：拦截旧过度合并别名并删除 */
      const aliasKeys = [`news:${key}`, `vt:news:${n.vendorId}|${nt}`];
      const aliasPrev = newsById.get(mergeAliases[aliasKeys[0]] ?? mergeAliases[aliasKeys[1]] ?? -1);
      if (aliasPrev) {
        if (aliasAbsorbOk(oTitle, aliasPrev.original_title || aliasPrev.title)) prev = aliasPrev;
        else for (const k of aliasKeys) if (mergeAliases[k] === aliasPrev.id) { delete mergeAliases[k]; aliasDirty = true; }
      }
    }
    if (!prev) {
      /* 同来源兜底：同厂商同来源 URL/slug + 标题特征词重合 → 认回已有行（种子行优先） */
      const nsu = normSourceUrl(n.sourceUrl);
      const slug = slugOf(n.sourceUrl);
      const pool = [
        ...(nsu ? newsByVendorSource.get(`${n.vendorId}|${nsu}`) ?? [] : []),
        ...(slug.length >= 8 ? newsByVendorSource.get(`${n.vendorId}|slug:${host}/${slug}`) ?? [] : []),
      ];
      if (pool.length) {
        const candTokens = titleTokens(oTitle);
        let best: ExistingNews | undefined;
        let bestScore = 0;
        for (const r of pool) {
          if (!titlesProductCompatible(oTitle, r.original_title || r.title)) continue;
          const rt = titleTokens(r.original_title || r.title);
          const inter = [...candTokens].filter((x) => rt.has(x)).length;
          const union = new Set([...candTokens, ...rt]).size || 1;
          const score = inter / union;
          const seedBonus = /^(seed|import):/.test(r.dedupe_key) ? 0.15 : 0;
          if (score + seedBonus > bestScore) { bestScore = score + seedBonus; best = r; }
        }
        if (best && bestScore >= 0.45) prev = best;
      }
    }
    /* 短提取不覆盖长存量：列表页提取摘要为空/过短时保留库里已有摘要（防种子新闻摘要被冲掉） */
    if (prev && oSummary.length < 25 && (prev.original_summary || prev.summary || "").length >= 25) {
      oSummary = prev.original_summary || prev.summary;
    }
    const changed =
      prev != null &&
      ((prev.original_title || prev.title) !== oTitle || (prev.original_summary || prev.summary) !== oSummary);
    const keyOwner = newsByKey.get(key);
    /* 种子行保留 seed: key：改写会让 seedData 在冷启动时误判缺失而重复插入（Copilot 学生卡复活） */
    const nextKey = prev ? (prev.dedupe_key.startsWith("seed:") || prev.dedupe_key.startsWith("import:") ? prev.dedupe_key : !keyOwner || keyOwner.id === prev.id ? key : prev.dedupe_key) : key;
    const curated = !!prev && /^(seed|import):/.test(prev.dedupe_key);
    return { n, prev, key, nextKey, changed, oTitle, oSummary, curated };
  });
  const newsResolved = await resolveDisplayFields(
    env,
    newsEntries.flatMap((e) =>
      e.curated
        ? [
            { original: e.prev!.title, prevDisplay: e.prev!.title, prevOriginal: e.prev!.title, kind: "title" as const },
            { original: e.prev!.summary, prevDisplay: e.prev!.summary, prevOriginal: e.prev!.summary },
          ]
        : [
            { original: e.oTitle, prevDisplay: e.prev?.title ?? null, prevOriginal: e.prev ? e.prev.original_title || e.prev.title : null, kind: "title" as const },
            { original: e.oSummary, prevDisplay: e.prev?.summary ?? null, prevOriginal: e.prev ? e.prev.original_summary || e.prev.summary : null },
          ],
    ),
  );
  const newsDisplays = newsResolved.displays;
  newsEntries.forEach((e, i) => {
    if (!e.prev) return;
    const fields: Array<[string, string]> = [["title", e.oTitle], ["summary", e.oSummary]];
    fields.forEach(([field, original], k) => {
      if (newsResolved.pending[i * 2 + k]) pendingKeys.add(`n${e.prev!.id}:${field}:${fieldHash(original)}`);
    });
  });
  newsEntries.forEach((e, i) => {
    const n = e.n;
    const dTitle = newsDisplays[i * 2];
    const dSummary = newsDisplays[i * 2 + 1];
    if (e.prev && e.curated) {
      /* 策展新闻命中：标题/摘要冻结，只刷新原文与来源信息 */
      stmts.push(
        env.DB.prepare(
          `UPDATE news_items SET original_title=?, original_summary=?, source_url=?, source_name=?,
             evidence=?, has_update=CASE WHEN ? THEN 1 ELSE has_update END,
             updated_at=? WHERE id=?`,
        ).bind(
          e.oTitle, e.oSummary, n.sourceUrl,
          n.sourceName, sanitizeText(n.evidence), e.changed ? 1 : 0, now, e.prev.id,
        ),
      );
    } else if (e.prev) {
      stmts.push(
        env.DB.prepare(
          `UPDATE news_items SET vendor_id=?, title=?, summary=?, original_title=?, original_summary=?, level=?, source_url=?, source_name=?,
             evidence=?, event_date=?, has_update=CASE WHEN ? THEN 1 ELSE has_update END,
             dedupe_key=?, updated_at=? WHERE id=?`,
        ).bind(
          n.vendorId, dTitle, dSummary, e.oTitle, e.oSummary, n.level, n.sourceUrl,
          n.sourceName, sanitizeText(n.evidence), n.eventDate, e.changed ? 1 : 0, e.nextKey, now, e.prev.id,
        ),
      );
    } else {
      counts.newsNew++;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO news_items (vendor_id, title, summary, original_title, original_summary, level, source_url, source_name, evidence, event_date, has_update, origin, dedupe_key, discovered_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'scan', ?, ?, ?)
           ON CONFLICT(dedupe_key) DO UPDATE SET title=excluded.title, summary=excluded.summary,
             original_title=excluded.original_title, original_summary=excluded.original_summary, level=excluded.level,
             source_url=excluded.source_url, source_name=excluded.source_name, evidence=excluded.evidence,
             event_date=excluded.event_date,
             has_update=CASE WHEN ? THEN 1 ELSE news_items.has_update END,
             updated_at=excluded.updated_at`,
        ).bind(
          n.vendorId, dTitle, dSummary, e.oTitle, e.oSummary, n.level, n.sourceUrl,
          n.sourceName, sanitizeText(n.evidence), n.eventDate, e.key, now, now, e.changed ? 1 : 0,
        ),
      );
    }
  });

  /* 重置规则：先按同产品匹配已有行（种子行优先），命中只刷新核实时间，
     不再生成第二行；未命中才按扫描 key 新增/更新。 */
  if (resets.length) {
    interface ExistingReset { key: string; vendor_id: string; service: string; plan: string; rule_text: string; cycle: string }
    const { results: rows } = await env.DB.prepare(
      "SELECT key, vendor_id, service, plan, rule_text, cycle FROM reset_rules",
    ).all<ExistingReset>();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    for (const r of resets) {
      const own = byKey.get(r.key);
      /* 同厂商优先；跨厂商只认同产品特征词（如 GitHub Copilot ↔ Microsoft Copilot） */
      const matched =
        own ??
        rows.find(
          (x) => x.key !== r.key && x.vendor_id === r.vendorId && x.cycle === r.cycle && sameResetProduct(x.service, r.service),
        ) ??
        rows.find((x) => x.key !== r.key && x.vendor_id === r.vendorId && sameResetProduct(x.service, r.service)) ??
        rows.find((x) => x.key !== r.key && sameResetProduct(x.service, r.service));
      if (matched && matched.key !== r.key) {
        /* 命中种子/已有行：只刷新核实时间（种子文案是策展的，不被句子级提取覆盖）；
           规则文案为空时才补扫描提取的文案 */
        stmts.push(
          env.DB.prepare(
            `UPDATE reset_rules SET verified_at=?,
               rule_text=CASE WHEN rule_text='' THEN ? ELSE rule_text END,
               source_url=CASE WHEN source_url='' THEN ? ELSE source_url END
             WHERE key=?`,
          ).bind(now, sanitizeText(r.ruleText), r.sourceUrl, matched.key),
        );
      } else {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO reset_rules (key, vendor_id, service, plan, rule_text, cycle, tz, check_url, source_url, source_name, verified_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET rule_text=excluded.rule_text, cycle=excluded.cycle, tz=excluded.tz,
               source_url=excluded.source_url, source_name=excluded.source_name, verified_at=excluded.verified_at`,
          ).bind(r.key, r.vendorId, r.service, r.plan, sanitizeText(r.ruleText), r.cycle, r.tz, r.checkUrl, r.sourceUrl, r.sourceName, now),
        );
      }
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
  if (aliasDirty) await setMeta(env, "merge_aliases", JSON.stringify(mergeAliases));
  if (pendingKeys.size) {
    const prevPending = new Set<string>(JSON.parse((await getMeta(env, "translation_pending")) ?? "[]") as string[]);
    for (const k of pendingKeys) prevPending.add(k);
    await setMeta(env, "translation_pending", JSON.stringify([...prevPending]));
  }
  return counts;
}

/**
 * 重复行合并（扫描收尾执行）：同规范化标题且（同厂商或同来源站）的行只留信息最全的一条，
 * 其余连同其用户状态/收藏一并删除——保证每轮扫描结束后库里没有同标题双卡。
 */
export async function mergeDuplicateRows(env: Env): Promise<void> {
  const mergeTable = async (
    table: "deals" | "news_items",
    type: "deal" | "news",
    bodyCol: "description" | "summary",
    obodyCol: "original_description" | "original_summary",
  ): Promise<number> => {
    interface Row { id: number; vendor_id: string | null; title: string; original_title: string; body: string; obody: string; source_url: string; discovered_at: number; event_date: string; dedupe_key: string }
    const { results: rows } = await env.DB.prepare(
      `SELECT id, vendor_id, title, original_title, ${bodyCol} AS body, ${obodyCol} AS obody, source_url, discovered_at, dedupe_key, ${table === "news_items" ? "event_date" : "'' AS event_date"} FROM ${table}`,
    ).all<Row>();
    const isSeedRow = (r: Row): boolean => /^(seed|import):/.test(r.dedupe_key ?? "");
    /* 同题簇合并为一（含全种子簇）：保留最早行保 id 稳定，正文取最全者，
       被删行的用户状态/收藏迁移到保留行；种子行被合并时写入墓碑防 seedData 重插 */
    const mergeCluster = async (cluster: Row[], out: D1PreparedStatement[]): Promise<void> => {
      const seedRows = cluster.filter(isSeedRow);
      const pool = seedRows.length > 0 ? seedRows : cluster;
      const best = [...pool].sort((a, b) => a.discovered_at - b.discovered_at || a.id - b.id)[0];
      const han = (t: string): number => (t.match(/[\u3400-\u9fff]/g) ?? []).length;
      /* donor 铁律：展示字段中文优先——英文展示绝不覆盖已有中文展示
         （旧逻辑按原文长度选正文，扫描英文长摘要曾冲掉种子中文摘要致整卡被门控隐藏） */
      const zhFirst = (x: string, y: string): number => Number(!needsTranslation(x)) - Number(!needsTranslation(y));
      const titleDonor = [...cluster].sort(
        (a, b) =>
          zhFirst(b.title, a.title) ||
          Number(han(b.title) >= 2) - Number(han(a.title) >= 2) ||
          Number(!(looksTruncatedTitle(b.original_title || b.title) || zhTitleFragment(b.title))) -
            Number(!(looksTruncatedTitle(a.original_title || a.title) || zhTitleFragment(a.title))) ||
          ((b.obody || b.body)?.length ?? 0) - ((a.obody || a.body)?.length ?? 0),
      )[0];
      const bodyDonor = [...cluster].sort(
        (a, b) =>
          zhFirst(b.body, a.body) ||
          ((b.obody || b.body)?.length ?? 0) - ((a.obody || a.body)?.length ?? 0) ||
          b.discovered_at - a.discovered_at,
      )[0];
      /* 保留行展示已中文时，donor 英文展示一律不得覆盖（双保险） */
      const finalTitle = !needsTranslation(best.title) && needsTranslation(titleDonor.title) ? best.title : titleDonor.title;
      const finalBody = !needsTranslation(best.body) && needsTranslation(bodyDonor.body) ? best.body : bodyDonor.body;
      if (titleDonor.id !== best.id || bodyDonor.id !== best.id) {
        out.push(
          env.DB.prepare(`UPDATE ${table} SET title=?, original_title=?, ${bodyCol}=?, ${obodyCol}=? WHERE id=?`).bind(
            finalTitle,
            titleDonor.original_title || titleDonor.title,
            finalBody,
            bodyDonor.obody || bodyDonor.body,
            best.id,
          ),
        );
      }
      const deadSeedKeys: string[] = [];
      const aliasEntries: Record<string, number> = {};
      for (const r of cluster) {
        if (r.id === best.id) continue;
        deletedIds.add(r.id);
        /* 合并别名（数据层修复 C）：碎片卡被并入综合卡后，其 dedupe_key 与厂商+标题键
           指向存活行，persist 下轮按别名认回综合卡，断「重插碎片→再合并」churn 循环 */
        if (r.dedupe_key) aliasEntries[`${type}:${r.dedupe_key}`] = best.id;
        const ant = normTitle(stripTitleSuffix(titleCore(r.original_title || r.title)));
        if (ant) aliasEntries[`vt:${type}:${r.vendor_id ?? ""}|${ant}`] = best.id;
        out.push(
          env.DB.prepare(
            "INSERT OR IGNORE INTO item_states (item_type, item_id, state, state_at) SELECT item_type, ?, state, state_at FROM item_states WHERE item_type=? AND item_id=?",
          ).bind(best.id, type, r.id),
        );
        out.push(
          env.DB.prepare(
            "INSERT OR IGNORE INTO favorites (item_type, item_id) SELECT item_type, ? FROM favorites WHERE item_type=? AND item_id=?",
          ).bind(best.id, type, r.id),
        );
        out.push(env.DB.prepare(`DELETE FROM ${table} WHERE id=?`).bind(r.id));
        out.push(env.DB.prepare("DELETE FROM item_states WHERE item_type=? AND item_id=?").bind(type, r.id));
        out.push(env.DB.prepare("DELETE FROM favorites WHERE item_type=? AND item_id=?").bind(type, r.id));
        if (isSeedRow(r)) deadSeedKeys.push(r.dedupe_key);
      }
      if (deadSeedKeys.length) {
        const prev = new Set<string>(JSON.parse((await getMeta(env, "seed_tombstones")) ?? "[]") as string[]);
        for (const k of deadSeedKeys) prev.add(k);
        await setMeta(env, "seed_tombstones", JSON.stringify([...prev]));
      }
      if (Object.keys(aliasEntries).length) {
        const prevAliases = JSON.parse((await getMeta(env, "merge_aliases")) ?? "{}") as Record<string, number>;
        Object.assign(prevAliases, aliasEntries);
        /* 别名表封顶：超过 3000 条时丢弃指向已删行的旧别名（存活行 id 集合外） */
        const keys = Object.keys(prevAliases);
        if (keys.length > 3000) {
          const alive = new Set(rows.map((r) => r.id));
          for (const k of keys) {
            if ((k.startsWith(`${type}:`) || k.startsWith(`vt:${type}:`)) && !alive.has(prevAliases[k])) delete prevAliases[k];
          }
        }
        await setMeta(env, "merge_aliases", JSON.stringify(prevAliases));
      }
    };
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      /* 展示标题（中文）完全一致且同厂商 → 同一事件（导入中文原文 vs 扫描英文原文的跨语言对靠此归组） */
      const dt = normTitle(stripTitleSuffix(titleCore(r.title)));
      if (dt && (r.title.match(/[\u3400-\u9fff]/g) ?? []).length >= 4) {
        const dk = `disp|${r.vendor_id ?? ""}|${dt}`;
        if (!groups.has(dk)) groups.set(dk, []);
        groups.get(dk)!.push(r);
      }
      /* 分组以原文标题为准（展示标题已译中文，同原文不同译法不能拆组）；
         尾随厂商名拼缀先剥离，后缀变体归入同组 */
      const nt = normTitle(stripTitleSuffix(titleCore(r.original_title || r.title)));
      if (!nt) continue;
      if (!groups.has(nt)) groups.set(nt, []);
      groups.get(nt)!.push(r);
    }
    const stmts: D1PreparedStatement[] = [];
    const deletedIds = new Set<number>();
    for (const rawGroup of groups.values()) {
      const group = rawGroup.filter((r) => !deletedIds.has(r.id));
      if (group.length <= 1) continue;
      /* 原文标题完整一致（规范化后 ≥12 字符）即同一事件：多方同发同一声明
         （如后量子加密联合声明 Anthropic/OpenAI 各发一版）只留一张卡，不受厂商/域名限制 */
      const nt0 = normTitle(stripTitleSuffix(titleCore(group[0].original_title || group[0].title)));
      const clusters: Row[][] = [];
      if (nt0.length >= 12) {
        clusters.push([...group]);
      } else {
        for (const r of group) {
          const host = hostOfUrl(r.source_url);
          const hit = clusters.find((c) =>
            c.some((x) => x.vendor_id === r.vendor_id || (host !== "" && hostOfUrl(x.source_url) === host)),
          );
          if (hit) hit.push(r);
          else clusters.push([r]);
        }
      }
      for (const cluster of clusters) {
        if (cluster.length <= 1) continue;
        await mergeCluster(cluster, stmts);
      }
    }
    if (stmts.length) await env.DB.batch(stmts);

    /* 跨语言近重复合并：同厂商 + 同来源域 + 共享含数字的特征词（如 k3.1）与另一特征词
       + 日期接近，且中英各一版（或同语言标题高度重合）→ 合并保留中文版。
       典型：Kimi K3.1 Pro 英文 Tech Blog 与中文技术博客是同一篇的双语版 */
    const survivors = rows.filter((r) => !deletedIds.has(r.id));
    const STOP = new Set(["the", "a", "an", "of", "to", "in", "on", "for", "and", "with", "tech", "blog", "news", "update", "updates", "introducing", "announcing", "release", "releases", "now", "new", "is", "are", "our", "your"]);
    const latinTokens = (t: string): Set<string> =>
      new Set((t.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? []).filter((w) => w.length >= 2 && !STOP.has(w)));
    const hanCount = (t: string): number => (t.match(/[\u3400-\u9fff]/g) ?? []).length;
    const hanBigrams = (t: string): Set<string> => {
      const han = [...t].filter((c) => /[\u3400-\u9fff]/.test(c));
      const out = new Set<string>();
      for (let i = 0; i + 1 < han.length; i++) out.add(han[i] + han[i + 1]);
      return out;
    };
    const jaccard = (a: Set<string>, b: Set<string>): number => {
      if (!a.size || !b.size) return 0;
      let inter = 0;
      a.forEach((x) => { if (b.has(x)) inter++; });
      return inter / (a.size + b.size - inter);
    };
    const dateOf = (r: Row): number => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(r.event_date ?? "");
      return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : r.discovered_at;
    };
    const windowMs = (table === "news_items" ? 3 : 7) * 24 * 3600 * 1000;
    const parent = new Map<number, number>();
    const find = (x: number): number => {
      let root = x;
      while (parent.get(root) !== root) root = parent.get(root)!;
      return root;
    };
    for (const r of survivors) parent.set(r.id, r.id);
    const byId = new Map(survivors.map((r) => [r.id, r]));
    const union = (x: number, y: number): void => {
      const rx = find(x);
      const ry = find(y);
      if (rx !== ry) parent.set(rx, ry);
    };
    /* 全对校验（防链式过度合并）：token 合并前要求两簇任意跨对产品兼容，
       A~B、B~C 不得把产品不兼容的 A、C 链进同一簇 */
    const guardedUnion = (a: Row, b: Row): void => {
      const ra = find(a.id);
      const rb = find(b.id);
      if (ra === rb) return;
      const membersA = survivors.filter((r) => find(r.id) === ra);
      const membersB = survivors.filter((r) => find(r.id) === rb);
      for (const x of membersA) for (const y of membersB) if (!productCompatible(x, y)) return;
      parent.set(ra, rb);
    };
    /* 同事件聚类（终验 #14：Anthropic IPO 定价/路演/关闭三稿同属一事件）：
       同厂商 + 共享 ≥2 个厂商内低频特征词（含 ≥1 个长词）+ 标题词集 Jaccard ≥0.18，
       且版本号词集不冲突、专名大写词集互不冲突（防 Opus/Haiku、K2.5/K3 误并），21 天窗口 */
    const tokenDf = new Map<string, Map<string, number>>();
    for (const r of survivors) {
      const v = r.vendor_id ?? "";
      if (!tokenDf.has(v)) tokenDf.set(v, new Map());
      const m = tokenDf.get(v)!;
      latinTokens(r.original_title || r.title).forEach((w) => m.set(w, (m.get(w) ?? 0) + 1));
    }
    const versionTokens = (t: string): Set<string> =>
      new Set((t.toLowerCase().match(/\d+\.\d+|k\d+(?:\.\d+)?|m\d+(?:\.\d+)?/g) ?? []));
    const CAP_STOP = new Set(["The", "Today", "How", "Introducing", "Announcing", "New", "Our", "Your", "This", "With", "For", "And", "From", "Into", "Over", "After", "Before", "Class", "Release", "Releases", "Update", "Updates", "Launch", "Launches", "Unveiling", "Presenting", "Meet", "Welcome", "Inside", "Behind", "Building", "Making", "Bringing", "Officially", "Now", "Opening", "Releasing", "Released", "Launching", "Announces", "Introduces"]);
    const capTokens = (t: string): Set<string> =>
      new Set((t.match(/[A-Z][a-z]{2,}/g) ?? []).filter((w) => !CAP_STOP.has(w)));
    /* 产品名精确门槛（数据层修复 C）：产品词集 = 大写专名 + 全大写缩略 + 型号词（hy4/k3.1/3d 等）。
       两标题产品词集必须全等才允许 token 合并——Tencent Hy Image / Hy ASR / Hy 3D 与 Hy4
       是不同产品，旧逻辑仅靠 capConflict 双向冲突判定，子集关系（如 {Tencent,Image}⊃{Tencent}）
       漏判导致过度合并。任一侧为空集时不设门槛（无产品信号，靠其他规则）。 */
    const productTokens = (t: string): Set<string> => {
      const s = new Set<string>();
      capTokens(t).forEach((w) => { const lw = w.toLowerCase(); if (!PRODUCT_CAPS_GENERIC.has(lw)) s.add(lw); });
      (t.match(/\b[A-Z]{2,}[0-9]*\b/g) ?? []).forEach((w) => { const lw = w.toLowerCase(); if (!PRODUCT_CAPS_GENERIC.has(lw)) s.add(lw); });
      versionTokens(t).forEach((w) => s.add(w));
      (t.toLowerCase().match(/\b[a-z]{1,4}\d+(?:\.\d+)?[a-z]?\b/g) ?? []).forEach((w) => s.add(w));
      (t.toLowerCase().match(/\b\d+[a-z]\b/g) ?? []).forEach((w) => s.add(w));
      return s;
    };
    const productCompatible = (a: Row, b: Row): boolean => {
      const pa = productTokens(a.original_title || a.title);
      const pb = productTokens(b.original_title || b.title);
      if (!pa.size || !pb.size) return true;
      if (pa.size === pb.size) return [...pa].every((x) => pb.has(x));
      /* 碎片并入综合卡：小集 ⊂ 大集、小集至少 2 个产品词且大集至少多 2 个产品词
         （综合卡含多产品信号）才放行；只多 1 个（如 GPT-5 vs GPT-5 Pro）仍视为不同产品；
         单 token 小集（如 {chat}）不得凭子集兼容（Dots/Salesforce 误并实测） */
      const [small, big] = pa.size < pb.size ? [pa, pb] : [pb, pa];
      return small.size >= 2 && big.size - small.size >= 2 && [...small].every((x) => big.has(x));
    };
    const sameEvent = (a: Row, b: Row): boolean => {
      if (!productCompatible(a, b)) return false;
      const ta = latinTokens(a.original_title || a.title);
      const tb = latinTokens(b.original_title || b.title);
      if (jaccard(ta, tb) < 0.18) return false;
      const df = tokenDf.get(a.vendor_id ?? "") ?? new Map<string, number>();
      const sharedRare = [...ta].filter((w) => tb.has(w) && (df.get(w) ?? 0) <= 4);
      if (sharedRare.length < 2 || !sharedRare.some((w) => w.length >= 5)) return false;
      const va = versionTokens(a.original_title || a.title);
      const vb = versionTokens(b.original_title || b.title);
      if (va.size && vb.size && ([...va].some((x) => !vb.has(x)) || [...vb].some((x) => !va.has(x)))) return false;
      const ca = capTokens(a.original_title || a.title);
      const cb = capTokens(b.original_title || b.title);
      const capConflict = [...ca].some((x) => !cb.has(x)) && [...cb].some((x) => !ca.has(x));
      if (capConflict) return false;
      return true;
    };
    const slugOfUrl = (u: string): string => {
      try {
        return new URL(u).pathname
          .toLowerCase()
          .split("/")
          .filter((seg) => seg && !["zh", "en", "zh-cn", "en-us", "cn"].includes(seg))
          .join("/");
      } catch {
        return "";
      }
    };
    for (let i = 0; i < survivors.length; i++) {
      for (let j = i + 1; j < survivors.length; j++) {
        const a = survivors[i];
        const b = survivors[j];
        if (!a.vendor_id || a.vendor_id !== b.vendor_id) continue;
        const hostA = hostOfUrl(a.source_url);
        if (!hostA || hostA !== hostOfUrl(b.source_url)) continue;
        /* 强信号优先：去语言前缀后 URL slug 完全一致（如 /blog/perception-bench ↔
           /en/blog/perception-bench）即同一篇双语版，直接合并，不受日期窗口限制
           （终验 #14：Salesforce 中英对因 3 天窗口被挡）。
           仅限新闻：一篇一 slug。优惠落地页（如 aliyun.com/product/bailian）同页多条
           不同优惠共用 slug，slug 全等不得合并优惠（2026-12-04 实测误并 34959） */
        const slugEarly = slugOfUrl(a.source_url);
        if (table === "news_items" && slugEarly.length >= 8 && slugEarly === slugOfUrl(b.source_url)) {
          union(a.id, b.id);
          continue;
        }
        const dateDiff = Math.abs(dateOf(a) - dateOf(b));
        if (dateDiff > 21 * 24 * 3600 * 1000) continue;
        /* 双语镜像强信号（新闻）：同域 + 同事件日 + 产品兼容 + 标题拉丁词重合或
           中文摘要高度重合 → 同一篇更新日志的中英双版（如 DeepSeek /updates/ 与
           /zh-cn/updates/ 同日条目，slug 同为 updates 无区分度，靠日期+产品+摘要判定） */
        if (table === "news_items" && dateDiff === 0 && productCompatible(a, b)) {
          const ltA = latinTokens(a.original_title || a.title);
          const ltB = latinTokens(b.original_title || b.title);
          const bgA = hanBigrams(a.body || "");
          const bgB = hanBigrams(b.body || "");
          const sharedBg = [...bgA].filter((x) => bgB.has(x)).length;
          /* 摘要双字词共享 ≥8：不同译法/节选的同一公告仍共享大量实词双字组合，
             不同事件同日条目实测仅共享约 2 个通用组合 */
          if (jaccard(ltA, ltB) >= 0.25 || jaccard(bgA, bgB) >= 0.35 || sharedBg >= 8) {
            guardedUnion(a, b);
            continue;
          }
        }
        /* 优惠中文碎片合并：同厂商同落地页 + 标题中文双字词共享 ≥3 且占小集 ≥30%
           + 价值数字兼容（折扣/金额有交集或任一侧无数字）→ 同一优惠的提取碎片，
           并入信息更全的卡（如「按训练 Tokens 计费，当前限时 5 折」⊂ 蒸馏/精调综合卡） */
        if (table === "deals" && productCompatible(a, b)) {
          const bgA = hanBigrams(a.title || "");
          const bgB = hanBigrams(b.title || "");
          const sharedBg = [...bgA].filter((x) => bgB.has(x)).length;
          const minBg = Math.min(bgA.size, bgB.size);
          const nums = (r: Row): Set<string> => new Set(`${r.title} ${r.body}`.match(/\d+(?:\.\d+)?\s*折|\d+(?:\.\d+)?\s*元|\d+(?:\.\d+)?%/g) ?? []);
          const na = nums(a);
          const nb = nums(b);
          const valueOk = !na.size || !nb.size || [...na].some((x) => nb.has(x));
          if (minBg > 0 && sharedBg >= 3 && sharedBg / minBg >= 0.3 && valueOk) {
            guardedUnion(a, b);
            continue;
          }
        }
        if (dateDiff > windowMs) {
          if (sameEvent(a, b)) guardedUnion(a, b);
          continue;
        }
        if (sameEvent(a, b)) {
          guardedUnion(a, b);
          continue;
        }
        if (!productCompatible(a, b)) continue;
        const ta = latinTokens(a.original_title || a.title);
        const tb = latinTokens(b.original_title || b.title);
        const shared = [...ta].filter((w) => tb.has(w));
        if (shared.length < 2 || !shared.some((w) => /\d/.test(w))) continue;
        const hanA = hanCount(a.original_title || a.title) >= 2;
        const hanB = hanCount(b.original_title || b.title) >= 2;
        const crossLang = hanA !== hanB;
        if (crossLang) {
          /* 双语镜像的强信号：去语言前缀后 URL slug 一致（如 /blog/k31-pro ↔ /zh/blog/k31-pro）；
             slug 不一致时须标题特征词高度重合，防止同模型不同主题被误并 */
          const slugOf = (u: string): string => {
            try {
              return new URL(u).pathname
                .toLowerCase()
                .split("/")
                .filter((seg) => seg && !["zh", "en", "zh-cn", "en-us", "cn"].includes(seg))
                .join("/");
            } catch {
              return "";
            }
          };
          const slugA = slugOf(a.source_url);
          /* slug 全等捷径仅限新闻（同上：优惠落地页多条共用 slug） */
          const slugEq = table === "news_items" && slugA !== "" && slugA === slugOf(b.source_url);
          if (!slugEq && !(jaccard(ta, tb) >= 0.5 && shared.length >= 4)) continue;
        } else {
          if (jaccard(ta, tb) < 0.6) continue;
          if (hanA && hanB && jaccard(hanBigrams(a.original_title || a.title), hanBigrams(b.original_title || b.title)) < 0.4) continue;
        }
        const ra = find(a.id);
        const rb = find(b.id);
        if (ra !== rb) guardedUnion(a, b);
      }
    }
    const xClusters = new Map<number, Row[]>();
    for (const r of survivors) {
      const root = find(r.id);
      xClusters.set(root, [...(xClusters.get(root) ?? []), byId.get(r.id)!]);
    }
    const xStmts: D1PreparedStatement[] = [];
    for (const cluster of xClusters.values()) {
      if (cluster.length <= 1) continue;
      await mergeCluster(cluster, xStmts);
    }
    if (xStmts.length) await env.DB.batch(xStmts);
    return deletedIds.size;
  };
  /* 同轮收敛：合并会改变保留行的标题/正文，可能形成新同题对；
     重读重跑直至一整轮零删除（上限 4 轮），保证调用结束时重复标题对=0 */
  for (let pass = 0; pass < 4; pass++) {
    const deleted =
      (await mergeTable("deals", "deal", "description", "original_description")) +
      (await mergeTable("news_items", "news", "summary", "original_summary"));
    if (deleted === 0) break;
  }

  /* 重置规则精确重复守卫（终验 #4）：同厂商+服务+计划+周期只留规则文案最全的一行；
     同名不同周期/计划的行保留，靠前端周期徽章区分 */
  interface ResetRow { key: string; vendor_id: string; service: string; plan: string; cycle: string; rule_text: string }
  const { results: resetRows } = await env.DB.prepare(
    "SELECT key, vendor_id, service, plan, cycle, rule_text FROM reset_rules",
  ).all<ResetRow>();
  const resetGroups = new Map<string, ResetRow[]>();
  for (const r of resetRows) {
    const gk = `${r.vendor_id}|${r.service.trim()}|${(r.plan ?? "").trim()}|${r.cycle}`;
    resetGroups.set(gk, [...(resetGroups.get(gk) ?? []), r]);
  }
  const resetStmts: D1PreparedStatement[] = [];
  for (const g of resetGroups.values()) {
    if (g.length <= 1) continue;
    const best = [...g].sort((a, b) => (b.rule_text?.length ?? 0) - (a.rule_text?.length ?? 0) || a.key.localeCompare(b.key))[0];
    for (const r of g) {
      if (r.key !== best.key) resetStmts.push(env.DB.prepare("DELETE FROM reset_rules WHERE key=?").bind(r.key));
    }
  }
  if (resetStmts.length) await env.DB.batch(resetStmts);
}

/**
 * 条目保留规则（2026-12-03 终验修复）：扫描本轮未重新抓到的存量条目不得删除。
 * 列表页提取每轮只返回子集（提取波动/单页失败），旧逻辑把「未抓到」误判为
 * 「已从来源消失」而删行，导致 Claude Opus 5.5 等条目被误删、删后重入库 id churn。
 * 现在仅在以下情形删除：
 * - 新闻事件日期已过期（>30 天）且无用户状态/收藏；
 * - 同事件被更新条目明确取代 —— 由 mergeDuplicateRows 合并处理，不在此删；
 * - 内容垃圾（帮助中心目录/空摘要）—— 由 repair 的内容规则处理，不在此删。
 * 福利条目过期由 expires_at/expired 标记在读取时呈现，不在此删行。
 */
async function cleanupStaleRows(env: Env, _runStartedAt: number): Promise<void> {
  /* 保留策略（数据层修复续）：扫描永不删除条目——旧 30 天清理会在扫描首次完整收尾时
     批量删掉旧闻（2026-12-04 扫描 1 实测删 29 条），与「不丢条目」标准冲突。
     展示侧由 radar 窗口（最新 300 + 策展豁免）与中文闸门界定，库内保留全部行；
     同题取代只走合并（mergeDuplicateRows），不走删除。 */
  void env;
}

/* ---------------- 扫描会话与调度（4 组链式） ---------------- */

async function getMeta(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key=?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

async function setMeta(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  )
    .bind(key, value)
    .run();
}

export async function readSession(env: Env): Promise<ScanSession | null> {
  const raw = await getMeta(env, "scan_session");
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as ScanSession;
    if (!s || typeof s.id !== "string" || !Array.isArray(s.expected)) return null;
    return {
      id: s.id,
      expected: s.expected.filter((x): x is string => typeof x === "string"),
      done: Array.isArray(s.done) ? s.done.filter((x): x is string => typeof x === "string") : [],
      vendor_done: Array.isArray(s.vendor_done) ? s.vendor_done.filter((x): x is string => typeof x === "string") : [],
      started_at: typeof s.started_at === "number" ? s.started_at : 0,
      finished: s.finished === true,
      cancelled: s.cancelled === true,
    };
  } catch {
    return null;
  }
}

async function writeSession(env: Env, s: ScanSession): Promise<void> {
  await setMeta(env, "scan_session", JSON.stringify(s));
}

export async function startScan(
  env: Env,
  trigger: "manual" | "cron" | "ci",
  groups: string[] = SCAN_GROUPS.map((g) => g.key),
): Promise<{ runId: number; session: ScanSession }> {
  await seedVendors(env);
  const run = await env.DB.prepare(
    "INSERT INTO scan_runs (trigger, status, started_at) VALUES (?, 'running', ?) RETURNING id",
  )
    .bind(trigger, Date.now())
    .first<{ id: number }>();
  const session: ScanSession = {
    id: `run-${run!.id}`,
    expected: groups,
    done: [],
    started_at: Date.now(),
    finished: false,
    cancelled: false,
  };
  await writeSession(env, session);
  await setMeta(env, "scan_in_progress", "1");
  await setMeta(env, "scan_started_at", String(session.started_at));
  return { runId: run!.id, session };
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms),
    ),
  ]);
}

async function chainNext(env: Env, origin: string, runId: number, groupKey: string): Promise<void> {
  const body = JSON.stringify({ run: runId, group: groupKey });
  const init: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  };
  let ok = false;
  for (let attempt = 0; attempt < 2 && !ok; attempt++) {
    try {
      const res = env.SELF
        ? await env.SELF.fetch(`${SELF_ORIGIN}/api/scan/step`, init)
        : await fetch(`${origin}/api/scan/step`, init);
      ok = res.ok;
    } catch {
      ok = false;
    }
  }
  // 链断时由 /api/radar 轮询自愈推进（见 index.ts），这里不报错
}

/**
 * 处理一组：组内厂商并行抓取，每家完成即落库；组完成写入 session.done，
 * 全部组完成则收尾（清理失效条目、写 last_scan_at、标记 finished）。
 * news 组：各厂商新闻已随福利组提取，本组做新闻侧收尾（清理与计数）后完成。
 */
export async function processScanGroup(
  env: Env,
  runId: number,
  groupKey: string,
  origin: string,
): Promise<void> {
  const session = await readSession(env);
  if (!session || session.id !== `run-${runId}` || session.finished || session.cancelled) return;
  if (session.done.includes(groupKey)) return;
  const group = SCAN_GROUPS.find((g) => g.key === groupKey);
  if (!group) {
    /* 旧版组键（分组拆分前的 intl-a/cn-b 等）遗留会话：直接标记完成防卡死 */
    const fresh0 = await readSession(env);
    if (fresh0 && fresh0.id === session.id && !fresh0.cancelled) {
      const done0 = [...new Set([...fresh0.done, groupKey])];
      const allDone0 = fresh0.expected.every((k) => done0.includes(k));
      await writeSession(env, { ...fresh0, done: done0, finished: allDone0 });
      if (!allDone0) {
        const nx = fresh0.expected.find((k) => !done0.includes(k));
        if (nx) await chainNext(env, origin, runId, nx);
      }
    }
    return;
  }

  // 认领锁：同一组只跑一次（step_claimed_at 45 秒内视为占用）
  const claim = await env.DB.prepare(
    `UPDATE scan_runs SET step_claimed_at=?, current_group=? WHERE id=? AND status='running'
     AND (current_group IS NULL OR current_group<>? OR step_claimed_at IS NULL OR step_claimed_at < ?)`,
  )
    .bind(Date.now(), groupKey, runId, groupKey, Date.now() - 45_000)
    .run();
  if (!claim.meta.changes) return;

  const errors: string[] = [];
  if (group.scope === "deals") {
    const vendors = VENDORS.filter((v) => group.vendors.includes(v.id) && v.sources.length > 0);
    /* 单厂商一个 invocation（数据层修复 D）：旧逻辑整组串行跑完才写 done，
       单厂商 scan+persist 在 invocation 内因子请求/CPU 超限被杀时 done 与 errors 都来不及落库，
       认领锁过期后整组重跑、同一厂商再被杀，循环至 stale 标 partial。
       现在：每 invocation 只跑一家厂商，persist 后立即落 vendor_done 并续期
       （scan_started_at 按组进展刷新、认领锁心跳），再链式推进下一家；
       invocation 被杀只损失当前一家，重入时跳过已落标记的厂商。 */
    const vendorDone = new Set(session.vendor_done ?? []);
    const vendor = vendors.find((v) => !vendorDone.has(`${groupKey}:${v.id}`));
    if (vendor) {
      try {
        const result = await withTimeout(scanVendor(vendor), VENDOR_TIMEOUT_MS, vendor.id);
        await withTimeout(persistResults(env, [result]), 30_000, `${vendor.id}-persist`);
        if (result.error) errors.push(`${vendor.id}: ${result.error}`);
      } catch (e) {
        errors.push(`${vendor.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (errors.length) {
        await env.DB.prepare(
          "UPDATE scan_runs SET error=COALESCE(error,'') || ? WHERE id=?",
        )
          .bind(` | [${groupKey}] ${errors.join(" | ")}`, runId)
          .run();
      }
      /* 厂商落标记 + 进展续期（stale 窗口按组进展刷新，不再整组重启） */
      const freshV = await readSession(env);
      if (!freshV || freshV.id !== session.id || freshV.cancelled) return;
      const vd = [...new Set([...(freshV.vendor_done ?? []), `${groupKey}:${vendor.id}`])];
      await writeSession(env, { ...freshV, vendor_done: vd, started_at: Date.now() });
      await setMeta(env, "scan_started_at", String(Date.now()));
      /* 释放认领锁让链式下一 invocation 能立即认领同组下一家厂商 */
      await env.DB.prepare("UPDATE scan_runs SET step_claimed_at=NULL, current_group=NULL WHERE id=? AND status='running'")
        .bind(runId)
        .run();
      const remainingVendors = vendors.filter((v) => !vd.includes(`${groupKey}:${v.id}`));
      if (remainingVendors.length) {
        await chainNext(env, origin, runId, groupKey);
        return;
      }
      /* 本组厂商全部落标记 → 落入下方组完成收尾 */
    }
  }

  // 组完成：写入 session（重读防并发覆盖）
  const fresh = await readSession(env);
  if (!fresh || fresh.id !== session.id || fresh.cancelled) return;
  const done = [...new Set([...fresh.done, groupKey])];
  const allDone = fresh.expected.every((k) => done.includes(k));
  const next: ScanSession = { ...fresh, done, finished: allDone };
  await writeSession(env, next);

  if (allDone) {
    await cleanupStaleRows(env, fresh.started_at);
    await mergeDuplicateRows(env);
    /* 先标记扫描完成（前端立即退出扫描态），再在后台回刷修复，
       修复耗时不阻塞扫描完成状态 */
    await setMeta(env, "last_scan_at", String(Date.now()));
    await setMeta(env, "scan_in_progress", "0");
    await env.DB.prepare(
      "UPDATE scan_runs SET status='done', finished_at=? WHERE id=? AND status='running'",
    )
      .bind(Date.now(), runId)
      .run();
    try {
      await setMeta(env, "repair_attempted", "[]");
      for (let i = 0; i < 10; i++) {
        const r = await repairStoredData(env, 12);
        if (!r.remaining) break;
      }
    } catch {
      // 修复失败不影响扫描完成状态
    }
    return;
  }
  const nextGroup = fresh.expected.find((k) => !done.includes(k));
  if (nextGroup) await chainNext(env, origin, runId, nextGroup);
}

/** 取消扫描：停会话（已到达结果保留），链式推进随之停止 */
export async function cancelScan(env: Env): Promise<void> {
  const session = await readSession(env);
  if (session && !session.finished) {
    await writeSession(env, { ...session, finished: true, cancelled: true });
  }
  await setMeta(env, "scan_in_progress", "0");
  await env.DB.prepare(
    "UPDATE scan_runs SET status='cancelled', finished_at=? WHERE status='running'",
  )
    .bind(Date.now())
    .run();
}

/* ---------------- 存量数据修复（清洗规则升级后回刷旧行） ---------------- */

/** 标题疑似半截：较长且末词像残词（≤4 字母）/连字符残尾/介词连词结尾——完整词结尾不误判，避免逐轮侵蚀 */
const TITLE_ADJ_END = new Set([
  "public", "initial", "proposed", "everyday", "global", "official", "major", "full", "complete",
  "final", "total", "general", "special", "main", "primary", "free", "open", "available", "more",
  "most", "other", "same", "own", "certain", "specific", "particular", "various", "several",
  "multiple", "single", "entire", "whole", "future", "current", "recent", "previous", "upcoming",
  "ongoing", "existing", "additional", "further", "extra", "overall", "standard", "typical",
  "normal", "regular", "common", "simple", "advanced", "modern", "digital", "online", "virtual",
  "smart", "automated", "personal", "private", "secure", "reliable", "efficient", "effective",
  "creative", "innovative", "unique", "exclusive", "premium", "professional", "enterprise",
  "commercial", "technical", "scientific", "financial", "social", "economic", "educational",
  "cultural", "historical", "natural", "physical", "new", "next", "first", "latest", "best",
  "top", "key", "leading", "emerging",
]);
function looksTruncatedTitle(t: string): boolean {
  if (t.length < 40 || !/[a-z]$/.test(t) || /[。！？.!?…」”）)]$/.test(t)) return false;
  if (/-[a-z]{1,3}$/.test(t)) return true;
  if (/\s(of|the|a|an|to|in|on|for|with|and|or|its|their|our|your|his|her)$/i.test(t)) return true;
  const last = (t.split(/\s+/).pop() ?? "").toLowerCase();
  /* 形容词结尾（「initial public」）语法上必然缺名词，判半截 */
  if (TITLE_ADJ_END.has(last)) return true;
  return last.length <= 4;
}

/**
 * 标题名词补全（回源抓取失败时的兜底）：标题以形容词结尾时，
 * 在摘要/证据文本里找「形容词 + 名词」短语补上缺失名词（如 public → public offering）。
 */
function completeTitleFromText(title: string, text: string): string {
  if (!looksTruncatedTitle(title) || !text) return title;
  const last = (title.trim().split(/\s+/).pop() ?? "").toLowerCase();
  if (!TITLE_ADJ_END.has(last)) return title;
  const m = text.match(new RegExp(`\\b${last}\\s+([a-z]{3,})\\b`, "i"));
  if (!m) return title;
  const noun = m[1].toLowerCase();
  if (TITLE_ADJ_END.has(noun) || /^(and|the|of|to|in|on|for|with|at|by|from|as|is|are|was|were)$/.test(noun)) return title;
  return `${title.trim()} ${noun}`;
}

/** 中文展示标题半截判定：以虚词/残缺短语结尾（如「宣布关闭其初始公众」） */
function zhTitleFragment(t: string): boolean {
  const s = (t ?? "").trim();
  if (s.length < 10 || !/[\u3400-\u9fff]/.test(s)) return false;
  if (/[。！？.!?…」”）)]$/.test(s)) return false;
  if (/(初始公众|初始公开|初始|提议的|关闭其|宣布其|推出其|发布其|介绍其|扩大其|完成其|启动其|开始其|进行其|通过其|使用其|利用其|基于其|针对其|围绕其|关于其|对于其|为了其|由于其|因为其)$/.test(s)) return true;
  /* 「了」是完成体标记（「合并了」是完整标题），不算残缺结尾 */
  return /(其|该|本|这|那|此|之|的|将|为|与|和|在|对|从|向|被|把|以|及|或|而|并|且)$/.test(s);
}

/** 半截标题兜底：切掉残词并去掉尾随介词/连词，补省略号标明截断（终验 #11） */
function trimTitleTail(t: string): string {
  let out = t.replace(/\s+\S+$/, "").trim();
  let prev = "";
  while (prev !== out) {
    prev = out;
    out = out.replace(/[\s,，、]+(at|the|a|an|of|to|in|on|for|with|and|or|most|more|our|we|we're|we’re|its|their|your|his|her|this|that|these|those)$/i, "").trim();
  }
  if (out && !/[。！？.!?…」”）)]$/.test(out)) out = `${out}…`;
  return out;
}

function rowNeedsRepair(title: string, summary: string, valueLabel: string | null): boolean {
  if (isBoilerplate(summary) || isBoilerplate(title)) return true;
  if (summary && stripNavPrefix(summary) !== summary.trim()) return true;
  if (titleCore(title) !== title.trim()) return true;
  if (stripTitleSuffix(title) !== title.trim()) return true;
  if (looksTruncatedTitle(title)) return true;
  if (summary && overlapsTitle(summary, titleCore(title))) return true;
  if (summary && summaryMinusTitle(summary, titleCore(title)).length < summary.length * 0.6) return true;
  if (valueLabel != null && !valueLabel) return true;
  if (/\\/.test(title + summary)) return true;
  if (/\s[，。；：、！？]/.test(title + summary)) return true;
  if (summary && /[，、；：,;:]$/.test(summary.trim())) return true;
  if (summary && summary.trim().length < 25) return true;
  if (summary && looksLikeNav(summary)) return true;
  if (valueLabel != null && valueLabelMalformed(valueLabel)) return true;
  if (summary && stripSummaryTail(summary) !== summary.trim()) return true;
  return false;
}

/**
 * 逐批修复存量 deals/news：按当前清洗规则重算标题/摘要/价值标签；
 * 摘要为空或脏时回源抓详情页补正文段落。返回本批处理数与剩余待修数。
 */
export async function repairStoredData(
  env: Env,
  limit = 6,
  reset = false,
): Promise<{
  processed: number;
  remaining: number;
  fixed: string[];
  translated: number;
  translationRemaining: number;
  translationFailed: number;
  translationMethod: string;
  translationDebug: { source: string; raw: string; reason: string }[];
}> {
  const fixed: string[] = [];
  let processed = 0;
  let translated = 0;
  let translationFailed = 0;
  let translationMethod = "no-op";
  const translationDebug: { source: string; raw: string; reason: string }[] = [];
  const collectDebug = (dbg: { source: string; raw: string; reason: string }[], method: string): void => {
    if (method !== "no-op") translationMethod = method;
    for (const d of dbg) if (translationDebug.length < 3) translationDebug.push(d);
  };
  const now = Date.now();
  if (reset) {
    await setMeta(env, "repair_attempted", "[]");
    await setMeta(env, "translation_attempts", "{}");
    await setMeta(env, "translation_done", "[]");
  }
  /* 先合并重复行（含跨语言近重复），后续清洗/翻译只处理保留行 */
  await mergeDuplicateRows(env);

  /* 新闻垃圾清理：仅删标题命中垃圾模式/帮助中心 URL 的空摘要行；
     摘要为空但标题与来源合法的文章保留，摘要由下方回源补齐（防 3299/3300 类误删） */
  {
    const { results: junkNews } = await env.DB.prepare(
      "SELECT id, title, dedupe_key, source_url FROM news_items WHERE length(COALESCE(summary,'')) < 15 AND length(COALESCE(original_summary,'')) < 15",
    ).all<{ id: number; title: string; dedupe_key: string; source_url: string }>();
    const JUNK = /\d+\s*篇文章|帮助中心|首页$|FAQs?$|登入|登录帐户|取消.*订阅|如何获得支持|开始使用|释放笔记|release notes|付款计划|帐户\s*&\s*登录|隐私与数据|订阅计划和收费|桌面应用程序|连接器与集成/i;
    const isHelpUrl0 = (u: string): boolean => {
      try {
        const x = new URL(u);
        return /^(help|support)\./i.test(x.hostname) || /\/(help|support|hc)\//i.test(x.pathname);
      } catch { return false; }
    };
    for (const r of junkNews) {
      if (/^(seed|import):/.test(r.dedupe_key ?? "")) continue;
      if (!JUNK.test(r.title) && !isHelpUrl0(r.source_url ?? "")) continue;
      await env.DB.prepare("DELETE FROM news_items WHERE id=?").bind(r.id).run();
      await env.DB.prepare("DELETE FROM item_states WHERE item_type='news' AND item_id=?").bind(r.id).run();
      await env.DB.prepare("DELETE FROM favorites WHERE item_type='news' AND item_id=?").bind(r.id).run();
      fixed.push(`news-junk#${r.id} ${r.title.slice(0, 40)}`);
    }
    const { results: junkTitled } = await env.DB.prepare(
      "SELECT id, title, dedupe_key, source_url FROM news_items",
    ).all<{ id: number; title: string; dedupe_key: string; source_url: string }>();
    const isHelp = (u: string): boolean => {
      try {
        const x = new URL(u);
        return /^(help|support)\./i.test(x.hostname) || /\/(help|support|hc)\//i.test(x.pathname);
      } catch { return false; }
    };
    for (const r of junkTitled) {
      if (/^(seed|import):/.test(r.dedupe_key ?? "") || (!JUNK.test(r.title) && !isHelp(r.source_url ?? ""))) continue;
      await env.DB.prepare("DELETE FROM news_items WHERE id=?").bind(r.id).run();
      await env.DB.prepare("DELETE FROM item_states WHERE item_type='news' AND item_id=?").bind(r.id).run();
      await env.DB.prepare("DELETE FROM favorites WHERE item_type='news' AND item_id=?").bind(r.id).run();
      fixed.push(`news-junk-title#${r.id} ${r.title.slice(0, 40)}`);
    }
  }

  /* follows 一次性对齐（终验 #24）：旧默认关 8 家厂商使重置日历只显示 20/38 条；
     与空间版全开状态对齐一次（meta 标记防重复覆盖用户后续手动开关） */
  if ((await getMeta(env, "follows_aligned_v2")) !== "1") {
    const allOn: Record<string, boolean> = {};
    for (const v of VENDORS) allOn[v.id] = true;
    await env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES ('follows', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
      .bind(JSON.stringify(allOn))
      .run();
    await setMeta(env, "follows_aligned_v2", "1");
    fixed.push("follows-aligned-all-on");
  }

  interface DealRowFull {
    id: number; vendor_id: string; title: string; description: string; value_label: string;
    eligibility: string; source_url: string; evidence: string; dedupe_key: string;
    original_title: string; original_description: string; original_eligibility: string;
  }
  interface NewsRowFull {
    id: number; vendor_id: string; title: string; summary: string; source_url: string;
    evidence: string; dedupe_key: string; original_title: string; original_summary: string;
  }
  const { results: dealRows } = await env.DB.prepare(
    "SELECT id, vendor_id, title, description, value_label, eligibility, source_url, evidence, dedupe_key, original_title, original_description, original_eligibility FROM deals ORDER BY id",
  ).all<DealRowFull>();
  const { results: newsRows } = await env.DB.prepare(
    "SELECT id, vendor_id, title, summary, source_url, evidence, dedupe_key, original_title, original_summary FROM news_items ORDER BY id",
  ).all<NewsRowFull>();

  /* 当前状态（展示 + 原文）：清洗与翻译回填都在这份状态上推进，最后统一落库 */
  interface DealState {
    id: number; vendor_id: string; title: string; description: string; eligibility: string;
    oTitle: string; oDesc: string; oElig: string; value_label: string;
  }
  interface NewsState {
    id: number; vendor_id: string; title: string; summary: string; oTitle: string; oSummary: string;
  }
  const dealState = new Map<number, DealState>(
    dealRows.map((r) => [
      r.id,
      {
        id: r.id, vendor_id: r.vendor_id, title: r.title, description: r.description ?? "",
        eligibility: r.eligibility ?? "", oTitle: r.original_title || r.title,
        oDesc: r.original_description || r.description || "",
        oElig: r.original_eligibility || r.eligibility || "", value_label: r.value_label ?? "",
      },
    ]),
  );
  const newsState = new Map<number, NewsState>(
    newsRows.map((r) => [
      r.id,
      {
        id: r.id, vendor_id: r.vendor_id, title: r.title, summary: r.summary ?? "",
        oTitle: r.original_title || r.title, oSummary: r.original_summary || r.summary || "",
      },
    ]),
  );

  /* 重复行合并：同原文标题核心只留信息最全的一条（原文正文长优先，其次 id 小） */
  const normKey = (t: string) => stripTitleSuffix(titleCore(t)).toLowerCase().replace(/[\s\p{P}]/gu, "");
  const dedupeRows = async <T extends { id: number }>(
    rows: T[],
    table: string,
    type: string,
    score: (r: T) => number,
    keyOf: (r: T) => string,
    labelOf: (r: T) => string,
  ): Promise<T[]> => {
    const groups = new Map<string, T[]>();
    for (const r of rows) {
      const k = keyOf(r);
      if (!k) continue;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const keep: T[] = [];
    const isSeed = (r: T): boolean => /^(seed|import):/.test(((r as { dedupe_key?: string }).dedupe_key) ?? "");
    for (const r of rows) {
      const g = groups.get(keyOf(r)) ?? [r];
      if (g.length <= 1) { keep.push(r); continue; }
      /* 同题组只留一行（含全种子组）：种子优先、id 最小者保留；
         被合并的种子行写墓碑防 seedData 重插，用户状态迁移到保留行 */
      const seeds = g.filter(isSeed);
      const best = [...(seeds.length ? seeds : g)].sort((a, b) => a.id - b.id || score(b) - score(a))[0];
      if (r.id === best.id) keep.push(r);
      else {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO item_states (item_type, item_id, state, state_at) SELECT item_type, ?, state, state_at FROM item_states WHERE item_type=? AND item_id=?",
        ).bind(best.id, type, r.id).run();
        await env.DB.prepare(
          "INSERT OR IGNORE INTO favorites (item_type, item_id) SELECT item_type, ? FROM favorites WHERE item_type=? AND item_id=?",
        ).bind(best.id, type, r.id).run();
        await env.DB.prepare(`DELETE FROM ${table} WHERE id=?`).bind(r.id).run();
        await env.DB.prepare("DELETE FROM item_states WHERE item_type=? AND item_id=?").bind(type, r.id).run();
        await env.DB.prepare("DELETE FROM favorites WHERE item_type=? AND item_id=?").bind(type, r.id).run();
        if (isSeed(r)) {
          const dk = (r as { dedupe_key?: string }).dedupe_key ?? "";
          if (dk) {
            const prev = new Set<string>(JSON.parse((await getMeta(env, "seed_tombstones")) ?? "[]") as string[]);
            prev.add(dk);
            await setMeta(env, "seed_tombstones", JSON.stringify([...prev]));
          }
        }
        if (type === "deal") dealState.delete(r.id);
        else newsState.delete(r.id);
        fixed.push(`dedupe-${type}#${r.id} ${labelOf(r).slice(0, 40)}`);
      }
    }
    return keep;
  };
  const dealRowsDeduped = await dedupeRows(
    dealRows, "deals", "deal",
    (r) => ((r.original_description || r.description)?.length ?? 0) + (r.value_label ? 10 : 0),
    (r) => normKey(r.original_title || r.title),
    (r) => r.original_title || r.title,
  );
  const newsRowsDeduped = await dedupeRows(
    newsRows, "news_items", "news",
    (r) => (r.original_summary || r.summary)?.length ?? 0,
    (r) => normKey(r.original_title || r.title),
    (r) => r.original_title || r.title,
  );

  const attempted = new Set<string>(JSON.parse((await getMeta(env, "repair_attempted")) ?? "[]") as string[]);
  /* 清洗判定走原文：英文清洗启发式只对原文成立，中文译文不能触发重洗；
     策展行（seed/import）展示冻结，清洗阶段整体跳过（防回源/机翻覆盖策展中文） */
  const isCuratedKey = (k: string | null | undefined): boolean => /^(seed|import):/.test(k ?? "");
  const todoDeals = dealRowsDeduped.filter((r) => {
    if (isCuratedKey(r.dedupe_key)) return false;
    const st = dealState.get(r.id)!;
    return !attempted.has(`d${r.id}`) && (rowNeedsRepair(st.oTitle, st.oDesc, st.value_label) || zhTitleFragment(st.title));
  });
  const todoNews = newsRowsDeduped.filter((r) => {
    if (isCuratedKey(r.dedupe_key)) return false;
    const st = newsState.get(r.id)!;
    return !attempted.has(`n${r.id}`) && (rowNeedsRepair(st.oTitle, st.oSummary, null) || !st.oSummary.trim() || zhTitleFragment(st.title));
  });

  const fetchDetail = async (url: string): Promise<{ title: string | null; segs: string[] }> => {
    try {
      const html = await fetchText(url);
      return { title: extractPageTitle(html), segs: segments(htmlToText(html)) };
    } catch {
      /* 首抓失败换 Safari UA 重试一次（部分站点按 UA 指纹拦截） */
      try {
        const html = await fetchText(
          url,
          MAX_PAGE_BYTES,
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
        );
        return { title: extractPageTitle(html), segs: segments(htmlToText(html)) };
      } catch {
        return { title: null, segs: [] };
      }
    }
  };

  let processedDeals = 0;
  let processedNews = 0;
  /* 清洗两阶段：先逐行算出清洗后的原文（回源抓取在此阶段），
     再把全部字段合并成一次批量翻译，最后统一落库——避免逐行调用翻译拖长请求 */
  interface PreparedDeal { r: DealRowFull; oTitle: string; oDesc: string; oElig: string; valueLabel: string }
  interface PreparedNews { r: NewsRowFull; oTitle: string; oSummary: string }
  const preparedDeals: PreparedDeal[] = [];
  const preparedNews: PreparedNews[] = [];
  for (const r of todoDeals) {
    if (processed >= limit) break;
    processed++;
    processedDeals++;
    const st = dealState.get(r.id)!;
    let title = stripTitleSuffix(titleCore(dedupeTitleSelf(cleanText(st.oTitle))));
    let description = pickSummary(title, [st.oDesc, r.evidence ?? ""]);
    /* 残缺徽章（如「, token」）不保留：按修正后的提取规则重算，重算仍残缺则清空（不显示徽章） */
    let valueLabel = valueLabelMalformed(st.value_label)
      ? extractValueLabel(`${title} ${r.evidence ?? ""} ${description} ${st.oElig}`)
      : st.value_label || extractValueLabel(`${title} ${r.evidence ?? ""} ${description} ${st.oElig}`);
    if ((looksTruncatedTitle(title) || !description || !valueLabel || (title.length >= 35 && /[a-z]$/.test(title))) && r.source_url) {
      const d = await fetchDetail(r.source_url);
      title = completeTitleFromSegs(fullerTitle(title, d.title), d.segs);
      description = pickSummary(title, [st.oDesc, ...d.segs]) || description;
      valueLabel = valueLabel || extractValueLabel(`${title} ${r.evidence ?? ""} ${description} ${d.segs.join(" ")}`);
      title = completeTitleFromText(title, `${st.oDesc} ${r.evidence ?? ""} ${d.segs.join(" ")}`);
    }
    if (valueLabelMalformed(valueLabel)) valueLabel = "";
    if (looksTruncatedTitle(title)) title = trimTitleTail(title);
    /* 清洗不得把已有正文写空：新提取为空/样板时保留存量原文（防空写触发删行 churn） */
    if (!description.trim() && st.oDesc.trim()) description = st.oDesc;
    if ((isBoilerplate(description) || looksLikeNav(description)) && st.oDesc.trim() && !isBoilerplate(st.oDesc) && !looksLikeNav(st.oDesc)) description = st.oDesc;
    preparedDeals.push({ r, oTitle: sanitizeText(title), oDesc: sanitizeText(description), oElig: st.oElig, valueLabel });
  }
  for (const r of todoNews) {
    if (processed >= limit) break;
    processed++;
    processedNews++;
    const st = newsState.get(r.id)!;
    let title = stripTitleSuffix(titleCore(dedupeTitleSelf(cleanText(st.oTitle))));
    let summary = pickSummary(title, [st.oSummary, r.evidence ?? ""]);
    if ((looksTruncatedTitle(title) || !summary || (title.length >= 35 && /[a-z]$/.test(title))) && r.source_url) {
      const d = await fetchDetail(r.source_url);
      title = completeTitleFromSegs(fullerTitle(title, d.title), d.segs);
      summary = pickSummary(title, [st.oSummary, ...d.segs]) || summary;
      title = completeTitleFromText(title, `${st.oSummary} ${r.evidence ?? ""} ${d.segs.join(" ")}`);
    }
    if (looksTruncatedTitle(title)) title = trimTitleTail(title);
    /* 清洗不得把已有摘要写空：回源补不到时保留存量摘要，空摘要合法行靠下轮再补 */
    if (!summary.trim() && st.oSummary.trim()) summary = st.oSummary;
    if ((isBoilerplate(summary) || looksLikeNav(summary)) && st.oSummary.trim() && !isBoilerplate(st.oSummary) && !looksLikeNav(st.oSummary)) summary = st.oSummary;
    preparedNews.push({ r, oTitle: sanitizeText(title), oSummary: sanitizeText(summary) });
  }
  if (preparedDeals.length || preparedNews.length) {
    const cleanRes = await resolveDisplayFields(env, [
      ...preparedDeals.flatMap((pd) => {
        const st = dealState.get(pd.r.id)!;
        return [
          { original: pd.oTitle, prevDisplay: st.title, prevOriginal: st.oTitle, kind: "title" as const },
          { original: pd.oDesc, prevDisplay: st.description, prevOriginal: st.oDesc },
          { original: pd.oElig, prevDisplay: st.eligibility, prevOriginal: st.oElig },
        ];
      }),
      ...preparedNews.flatMap((pn) => {
        const st = newsState.get(pn.r.id)!;
        return [
          { original: pn.oTitle, prevDisplay: st.title, prevOriginal: st.oTitle, kind: "title" as const },
          { original: pn.oSummary, prevDisplay: st.summary, prevOriginal: st.oSummary },
        ];
      }),
    ]);
    translated += cleanRes.translated;
    translationFailed += cleanRes.failed;
    collectDebug(cleanRes.debug, cleanRes.method);
    let di = 0;
    for (const pd of preparedDeals) {
      const [dTitle, dDesc, dElig] = cleanRes.displays.slice(di, di + 3);
      di += 3;
      const st = dealState.get(pd.r.id)!;
      await env.DB.prepare(
        "UPDATE deals SET title=?, description=?, eligibility=?, original_title=?, original_description=?, original_eligibility=?, value_label=?, dedupe_key=?, updated_at=? WHERE id=?",
      )
        .bind(dTitle, dDesc, dElig, pd.oTitle, pd.oDesc, pd.oElig, pd.valueLabel, /^(seed|import):/.test(pd.r.dedupe_key ?? "") ? pd.r.dedupe_key : dedupeKey(pd.r.vendor_id, pd.oTitle), now, pd.r.id)
        .run()
        .catch(async () => {
          await env.DB.prepare(
            "UPDATE deals SET title=?, description=?, eligibility=?, original_title=?, original_description=?, original_eligibility=?, value_label=?, updated_at=? WHERE id=?",
          )
            .bind(dTitle, dDesc, dElig, pd.oTitle, pd.oDesc, pd.oElig, pd.valueLabel, now, pd.r.id)
            .run();
        });
      Object.assign(st, { title: dTitle, description: dDesc, eligibility: dElig, oTitle: pd.oTitle, oDesc: pd.oDesc, oElig: pd.oElig, value_label: pd.valueLabel });
      attempted.add(`d${pd.r.id}`);
      fixed.push(`deal#${pd.r.id} ${pd.oTitle.slice(0, 40)}`);
    }
    for (const pn of preparedNews) {
      const [dTitle, dSummary] = cleanRes.displays.slice(di, di + 2);
      di += 2;
      const st = newsState.get(pn.r.id)!;
      await env.DB.prepare(
        "UPDATE news_items SET title=?, summary=?, original_title=?, original_summary=?, dedupe_key=?, updated_at=? WHERE id=?",
      )
        .bind(dTitle, dSummary, pn.oTitle, pn.oSummary, /^(seed|import):/.test(pn.r.dedupe_key ?? "") ? pn.r.dedupe_key : dedupeKey(pn.r.vendor_id, pn.oTitle), now, pn.r.id)
        .run()
        .catch(async () => {
          await env.DB.prepare(
            "UPDATE news_items SET title=?, summary=?, original_title=?, original_summary=?, updated_at=? WHERE id=?",
          )
            .bind(dTitle, dSummary, pn.oTitle, pn.oSummary, now, pn.r.id)
            .run();
        });
      Object.assign(st, { title: dTitle, summary: dSummary, oTitle: pn.oTitle, oSummary: pn.oSummary });
      attempted.add(`n${pn.r.id}`);
      fixed.push(`news#${pn.r.id} ${pn.oTitle.slice(0, 40)}`);
    }
  }

  /* 翻译回填：展示字段仍为英文的行逐字段送译（不受 repair_attempted 限制）；
     同一原文连续失败 ≥3 次的字段跳过并计入残留，避免修复循环空转 */
  const hashOf = (s: string): string => {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  };
  const tAttempts = JSON.parse((await getMeta(env, "translation_attempts")) ?? "{}") as Record<string, number>;
  /* 已完成集：仅当展示字段实际为中文时才算完成（第三阶段纠正误标：
     展示仍英文主导的键一律剔除完成集，重新送译） */
  const tDone = new Set<string>(JSON.parse((await getMeta(env, "translation_done")) ?? "[]") as string[]);
  const tPending = new Set<string>(JSON.parse((await getMeta(env, "translation_pending")) ?? "[]") as string[]);
  for (const st of dealState.values()) {
    if (needsTranslation(st.title)) tDone.delete(`d${st.id}:title:${hashOf(st.oTitle)}`);
    if (needsTranslation(st.description)) tDone.delete(`d${st.id}:description:${hashOf(st.oDesc)}`);
    if (needsTranslation(st.eligibility)) tDone.delete(`d${st.id}:eligibility:${hashOf(st.oElig)}`);
  }
  for (const st of newsState.values()) {
    if (needsTranslation(st.title)) tDone.delete(`n${st.id}:title:${hashOf(st.oTitle)}`);
    if (needsTranslation(st.summary)) tDone.delete(`n${st.id}:summary:${hashOf(st.oSummary)}`);
  }
  interface TJob { key: string; type: "deal" | "news"; id: number; field: string; original: string }
  const tjobs: TJob[] = [];
  const curatedDealIds = new Set(dealRows.filter((r) => isCuratedKey(r.dedupe_key)).map((r) => r.id));
  const curatedNewsIds = new Set(newsRows.filter((r) => isCuratedKey(r.dedupe_key)).map((r) => r.id));
  const pushJob = (display: string, job: TJob): void => {
    if ((needsTranslation(display) || tPending.has(job.key)) && !tDone.has(job.key)) tjobs.push(job);
  };
  /* 策展行不进翻译回填（展示冻结；受损策展行由 seedData 恢复）；
     同时收集现行有效键，过期键（原文已变/行已删）从 pending/attempts/done 中清除，
     防 translationRemaining 被僵尸键长期卡住 */
  const validKeys = new Set<string>();
  for (const st of dealState.values()) {
    validKeys.add(`d${st.id}:title:${hashOf(st.oTitle)}`);
    validKeys.add(`d${st.id}:description:${hashOf(st.oDesc)}`);
    validKeys.add(`d${st.id}:eligibility:${hashOf(st.oElig)}`);
    if (curatedDealIds.has(st.id)) continue;
    pushJob(st.title, { key: `d${st.id}:title:${hashOf(st.oTitle)}`, type: "deal", id: st.id, field: "title", original: st.oTitle });
    pushJob(st.description, { key: `d${st.id}:description:${hashOf(st.oDesc)}`, type: "deal", id: st.id, field: "description", original: st.oDesc });
    pushJob(st.eligibility, { key: `d${st.id}:eligibility:${hashOf(st.oElig)}`, type: "deal", id: st.id, field: "eligibility", original: st.oElig });
  }
  for (const st of newsState.values()) {
    validKeys.add(`n${st.id}:title:${hashOf(st.oTitle)}`);
    validKeys.add(`n${st.id}:summary:${hashOf(st.oSummary)}`);
    if (curatedNewsIds.has(st.id)) continue;
    pushJob(st.title, { key: `n${st.id}:title:${hashOf(st.oTitle)}`, type: "news", id: st.id, field: "title", original: st.oTitle });
    pushJob(st.summary, { key: `n${st.id}:summary:${hashOf(st.oSummary)}`, type: "news", id: st.id, field: "summary", original: st.oSummary });
  }
  for (const k of [...tPending]) if (!validKeys.has(k)) tPending.delete(k);
  for (const k of Object.keys(tAttempts)) if (!validKeys.has(k)) delete tAttempts[k];
  for (const k of [...tDone]) if (!validKeys.has(k)) tDone.delete(k);
  /* 尝试耗尽不得永久放弃：耗尽键每轮仍给少量重试位（后端恢复后自动回填），
     且在 remaining 中继续计数（见 fieldLeft），不许假报清零 */
  const exhausted = tjobs.filter((j) => (tAttempts[j.key] ?? 0) >= 6);
  const runnable = tjobs.filter((j) => (tAttempts[j.key] ?? 0) < 6);
  /* 新闻与福利翻译任务交错排队，避免福利任务占满批次饿死新闻（回填期新闻长时间不可见） */
  const newsJobs = runnable.filter((j) => j.type === "news");
  const dealJobs = runnable.filter((j) => j.type === "deal");
  const interleaved: TJob[] = [];
  for (let i = 0; i < Math.max(newsJobs.length, dealJobs.length); i++) {
    if (newsJobs[i]) interleaved.push(newsJobs[i]);
    if (dealJobs[i]) interleaved.push(dealJobs[i]);
  }
  const capped = [...interleaved.slice(0, 20), ...exhausted.slice(0, 4)];
  if (capped.length) {
    const out = await translateTexts(env, capped.map((j) => j.original));
    collectDebug(out.debug, out.method);
    const touchedDeals = new Set<number>();
    const touchedNews = new Set<number>();
    capped.forEach((j, k) => {
      const rawT = out.texts[k] != null ? polishZhText(out.texts[k]!) : null;
      const t = rawT != null && !needsTranslation(rawT) ? rawT : null;
      if (t != null) {
        translated++;
        tDone.add(j.key);
        tPending.delete(j.key);
        if (j.type === "deal") {
          const st = dealState.get(j.id)!;
          if (j.field === "title") st.title = t;
          else if (j.field === "description") st.description = t;
          else st.eligibility = t;
          touchedDeals.add(j.id);
        } else {
          const st = newsState.get(j.id)!;
          if (j.field === "title") st.title = t;
          else st.summary = t;
          touchedNews.add(j.id);
        }
      } else {
        translationFailed++;
        tAttempts[j.key] = (tAttempts[j.key] ?? 0) + 1;
        tPending.add(j.key);
        /* 恢复可见（数据层修复 A）：正文字段展示已英文主导（旧回填污染）且本轮译失败时，
           展示置空待译——原文保存在 original_*，卡片恢复可见，译通后自动回填。
           标题不置空（防空标题卡）。 */
        if (j.field !== "title") {
          if (j.type === "deal") {
            const st = dealState.get(j.id)!;
            if (j.field === "description" && needsTranslation(st.description)) { st.description = ""; touchedDeals.add(j.id); }
            if (j.field === "eligibility" && needsTranslation(st.eligibility)) { st.eligibility = ""; touchedDeals.add(j.id); }
          } else {
            const st = newsState.get(j.id)!;
            if (needsTranslation(st.summary)) { st.summary = ""; touchedNews.add(j.id); }
          }
        }
      }
    });
    const stmts: D1PreparedStatement[] = [];
    for (const id of touchedDeals) {
      const st = dealState.get(id)!;
      stmts.push(
        env.DB.prepare("UPDATE deals SET title=?, description=?, eligibility=?, updated_at=? WHERE id=?")
          .bind(st.title, st.description, st.eligibility, now, id),
      );
    }
    for (const id of touchedNews) {
      const st = newsState.get(id)!;
      stmts.push(
        env.DB.prepare("UPDATE news_items SET title=?, summary=?, updated_at=? WHERE id=?")
          .bind(st.title, st.summary, now, id),
      );
    }
    if (stmts.length) await env.DB.batch(stmts);
    fixed.push(`translate-backfill fields=${capped.length} ok=${capped.length - (out.failed ?? 0)}`);
  }
  await setMeta(env, "translation_attempts", JSON.stringify(tAttempts));
  await setMeta(env, "translation_done", JSON.stringify([...tDone]));
  await setMeta(env, "translation_pending", JSON.stringify([...tPending]));
  /* 存量繁体清理 + 生硬标题润色：展示字段含繁体字则转简体落库；
     已知机翻生硬标题按原文子串替换为润色版 */
  const TITLE_POLISH: Array<[string, string]> = [
    ["weekly Computer usage", "Perplexity Pro 新增每周 Computer 使用额度"],
    ["Voxtral Transcribe 3", "Voxtral Transcribe 3：技术内幕"],
  ];
  let t2sFixed = 0;
  /* 已知失效领取链接修正（GitHub 教育设置页对未登录返回 404，改指教育包主页） */
  const claimFix = await env.DB.prepare(
    "UPDATE deals SET claim_url = 'https://education.github.com/pack' WHERE claim_url = 'https://github.com/settings/education'"
  ).run();
  if ((claimFix.meta?.changes ?? 0) > 0) fixed.push(`claim-link-fix rows=${claimFix.meta.changes}`);
  /* 原文被截断（带省略号）或中文标题本身半截时，展示标题补省略号，不裸结尾（终验 #11） */
  const titleEllipsis = (display: string, original: string): string =>
    (original.trim().endsWith("…") || zhTitleFragment(display)) && display.trim() && !/[。！？.!?…」”）)]$/.test(display.trim())
      ? `${display.trim()}…`
      : display;
  for (const st of dealState.values()) {
    let dirty = false;
    for (const [orig, polished] of TITLE_POLISH) {
      if (st.oTitle.includes(orig) && st.title !== polished) { st.title = polished; dirty = true; }
    }
    if (hasTraditional(st.title)) { st.title = toSimplified(st.title); dirty = true; }
    if (hasTraditional(st.description)) { st.description = toSimplified(st.description); dirty = true; }
    if (hasTraditional(st.eligibility)) { st.eligibility = toSimplified(st.eligibility); dirty = true; }
    const pTitle = titleEllipsis(polishZhText(st.title), st.oTitle);
    const pDesc = polishZhText(st.description);
    const pElig = polishZhText(st.eligibility);
    if (pTitle !== st.title) { st.title = pTitle; dirty = true; }
    if (pDesc !== st.description) { st.description = pDesc; dirty = true; }
    if (pElig !== st.eligibility) { st.eligibility = pElig; dirty = true; }
    if (valueLabelMalformed(st.value_label)) {
      st.value_label = extractValueLabel(`${st.oTitle} ${st.oDesc} ${st.oElig}`);
      if (valueLabelMalformed(st.value_label)) st.value_label = "";
      dirty = true;
      await env.DB.prepare("UPDATE deals SET value_label = ? WHERE id = ?").bind(st.value_label, st.id).run();
    }
    if (dirty) {
      t2sFixed++;
      await env.DB.prepare("UPDATE deals SET title = ?, description = ?, eligibility = ? WHERE id = ?")
        .bind(st.title, st.description, st.eligibility, st.id).run();
    }
  }
  for (const st of newsState.values()) {
    let dirty = false;
    for (const [orig, polished] of TITLE_POLISH) {
      if (st.oTitle.includes(orig) && st.title !== polished) { st.title = polished; dirty = true; }
    }
    if (hasTraditional(st.title)) { st.title = toSimplified(st.title); dirty = true; }
    if (hasTraditional(st.summary)) { st.summary = toSimplified(st.summary); dirty = true; }
    const pTitle = titleEllipsis(polishZhText(st.title), st.oTitle);
    const pSummary = polishZhText(st.summary);
    if (pTitle !== st.title) { st.title = pTitle; dirty = true; }
    if (pSummary !== st.summary) { st.summary = pSummary; dirty = true; }
    if (dirty) {
      t2sFixed++;
      await env.DB.prepare("UPDATE news_items SET title = ?, summary = ? WHERE id = ?")
        .bind(st.title, st.summary, st.id).run();
    }
  }
  if (t2sFixed) fixed.push(`t2s-polish rows=${t2sFixed}`);

  /* 收尾再合并一轮：清洗/回填改写标题后可能形成新同题对，同轮收敛到零重复 */
  await mergeDuplicateRows(env);

  /* 剩余量：清洗未跑完 + 仍有可重试的未译展示字段的行（合并后按库内现行状态重算，
     策展行展示冻结不计入） */
  let translationRemaining = 0;
  const fieldLeft = (display: string, key: string): boolean =>
    (needsTranslation(display) || tPending.has(key)) && !tDone.has(key);
  const { results: freshDeals } = await env.DB.prepare(
    "SELECT id, title, description, eligibility, dedupe_key, original_title, original_description, original_eligibility FROM deals",
  ).all<{ id: number; title: string; description: string; eligibility: string; dedupe_key: string; original_title: string; original_description: string; original_eligibility: string }>();
  const { results: freshNews } = await env.DB.prepare(
    "SELECT id, title, summary, dedupe_key, original_title, original_summary FROM news_items",
  ).all<{ id: number; title: string; summary: string; dedupe_key: string; original_title: string; original_summary: string }>();
  for (const r of freshDeals) {
    if (isCuratedKey(r.dedupe_key)) continue;
    if (
      fieldLeft(r.title, `d${r.id}:title:${hashOf(r.original_title || r.title)}`) ||
      fieldLeft(r.description ?? "", `d${r.id}:description:${hashOf(r.original_description || r.description || "")}`) ||
      fieldLeft(r.eligibility ?? "", `d${r.id}:eligibility:${hashOf(r.original_eligibility || r.eligibility || "")}`)
    ) translationRemaining++;
  }
  for (const r of freshNews) {
    if (isCuratedKey(r.dedupe_key)) continue;
    if (
      fieldLeft(r.title, `n${r.id}:title:${hashOf(r.original_title || r.title)}`) ||
      fieldLeft(r.summary ?? "", `n${r.id}:summary:${hashOf(r.original_summary || r.summary || "")}`)
    ) translationRemaining++;
  }
  const cleaningLeft = todoDeals.length - processedDeals + (todoNews.length - processedNews);
  await setMeta(env, "repair_attempted", JSON.stringify([...attempted]));
  return {
    processed,
    remaining: cleaningLeft + translationRemaining,
    fixed,
    translated,
    translationRemaining,
    translationFailed,
    translationMethod,
    translationDebug,
  };
}
