/**
 * 扫描流水线：fetch → extract → classify → dedupe → score → upsert。
 *
 * 真实性铁律：
 * - 每条入库内容必须带官方 source_url 与 evidence（来源页原文句子摘录），缺一丢弃。
 * - 抓不到/核实不了的宁可不入库；单家厂商失败记录到 scan_runs.error 并跳过，不中断整轮。
 *
 * 免费额度约束（Workers 免费版：每请求 50 子请求、CPU 有限）：
 * - 厂商分批处理（每批 4 家），批次间用自调用 /api/scan/step 链式推进，
 *   每批子请求 ≈ 来源抓取 ≤8 + 详情页 ≤3 + D1 批量写 ≤3 + 链式 1，远低于上限。
 * - 页面截断到 260KB 再解析；写库用 D1 batch 一次提交。
 */

import { VENDORS, type SourceDef, type VendorDef } from "./sources";

export interface Env {
  DB: D1Database;
  SCAN_TIMEZONE: string;
  /** 自调用 Service Binding（独立 invocation 推进下一批；缺失时回退普通 fetch） */
  SELF?: Fetcher;
}

/** Cron 链式调用的自调用源（手动扫描用请求自身的 origin） */
export const SELF_ORIGIN = "https://ai-discover.compensation-test.workers.dev";

const BATCH_SIZE = 4;
const MAX_PAGE_BYTES = 260_000;
const FETCH_TIMEOUT_MS = 9_000;
const MAX_ITEMS_PER_SOURCE = 12;
const MAX_DETAIL_FETCHES_PER_VENDOR = 5;
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export interface DealCand {
  vendorId: string;
  title: string;
  summary: string;
  valueLabel: string | null;
  claimUrl: string;
  sourceUrl: string;
  evidence: string;
  deadline: string | null;
  score: number;
}

export interface NewsCand {
  vendorId: string;
  title: string;
  summary: string;
  importance: "major" | "normal";
  sourceUrl: string;
  evidence: string;
  publishedAt: string | null;
}

export interface ResetCand {
  vendorId: string;
  product: string;
  ruleText: string;
  resetCycle: "daily" | "weekly" | "monthly" | "one_time";
  resetTime: string | null;
  quotaLabel: string | null;
  sourceUrl: string;
}

interface VendorResult {
  deals: DealCand[];
  news: NewsCand[];
  resets: ResetCand[];
  error?: string;
}

/* ---------------- 基础工具 ---------------- */

export function dedupeKey(vendorId: string, title: string): string {
  const norm = title.toLowerCase().replace(/[\s\p{P}]/gu, "");
  return `${vendorId}:${norm}`;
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

function cleanText(s: string): string {
  return decodeEntities(s)
    .replace(/[\u200b\u200c\u200d\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/(\w)\s+'\s*(\w)/g, "$1'$2")
    .replace(/(\w)\s+’\s*(\w)/g, "$1’$2")
    .trim();
}

/** 入库前统一清洗：解码实体 → 剥标签 → 再解码 → 合并撇号空格（防 &lt;img&gt; 式转义 HTML 漏网） */
function sanitizeText(s: string): string {
  const noTags = decodeEntities(s).replace(/<[^>]+>/g, " ");
  return cleanText(noTags);
}

/** HTML → 纯文本（块级标签换行保留句子结构） */
function htmlToText(html: string): string {
  let noScript = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  // 页面截断可能切断 script 块：残留的未闭合 script 整段丢弃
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
      l
        .replace(/\s+/g, " ")
        .replace(/(\w)\s+'\s*(\w)/g, "$1'$2")
        .replace(/(\w)\s+’\s*(\w)/g, "$1’$2")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}

/** 疑似 JSON/代码残渣片段（Next.js 嵌入数据泄漏） */
function looksLikeCode(s: string): boolean {
  if (/(\{"|","|\\n|":\[|":\{|children:|__NEXT|data-target)/.test(s)) return true;
  const symbols = (s.match(/[{}[\]<>]/g) ?? []).length;
  return symbols > 5;
}

/** 切句：按行再按句末标点（英文句点需空格+大写，避免切断 9.9 / $0.01） */
function segments(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    for (const s of line.split(/(?<=[。！？；])\s*|(?<=[.!?;])\s+(?=[A-Z\u4e00-\u9fff"“])/)) {
      const t = s.trim();
      if (t.length >= 12 && t.length <= 320 && !looksLikeCode(t)) out.push(t);
    }
  }
  return out;
}

interface Anchor {
  href: string;
  text: string;
  /** 同链接日期锚点的日期文本（如有） */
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
      // 日期锚点：只记录日期，不覆盖标题锚点
      if (prev) prev.dateText = prev.dateText ?? text;
      else byHref.set(abs.href, { href: abs.href, text: "", dateText: text });
      continue;
    }
    // 同一链接保留文本最长的标题锚点
    if (!prev || text.length > prev.text.length) {
      byHref.set(abs.href, { href: abs.href, text, dateText: prev?.dateText });
    }
  }
  return [...byHref.values()].filter((a) => a.text.length >= 10);
}

async function fetchText(url: string, maxBytes: number = MAX_PAGE_BYTES): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent": UA,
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
  /(免费|额度|优惠|折扣|限时|赠送|福利|领取|补贴|试用|学生|奖励|首月|低至|credits?\b|free (tier|plan|trial|credits?|access)|discount|promo|giveaway|bonus|student|save \$)/i;
/** 页面句子级福利提取的强信号（定价/产品页噪声多，门槛更高） */
const PROMO_STRONG =
  /(限时免费|免费额度|免费试用|免费体验|新用户|新客|首月|低至|赠送|补贴|领取|开通即享|免费开通|free credits|free tier|no cost|limited[- ]time|discount|折)/i;
const MAJOR_KW =
  /(发布|推出|上线|开源|重大|重磅|launch|introduc|release|announc|unveil|breakthrough|new model|generally available)/i;
const RESET_KW =
  /(重置|每分钟|每日|每天|每周|每月|限额|速率限制|rate limit|requests per|tokens per|per day|per minute|per month|daily limit|monthly|usage limit|concurrency limit|赠送余额|免费额度|usage allowance|included usage|allowance|limited to)/i;
const QUESTION_KW = /(是否|如何|怎么|？|\?)/;

function isDealText(t: string): boolean {
  return DEAL_KW.test(t);
}

function pickEvidence(segs: string[], kw: RegExp): string | null {
  const hit = segs.find((s) => kw.test(s) && !QUESTION_KW.test(s));
  return hit ? hit.slice(0, 240) : null;
}

function extractValueLabel(t: string): string | null {
  const patterns = [
    /\$\s?[\d,]+(?:\.\d+)?\s*(?:credits?|USD|美元)?/i,
    /最高\s*[\d,]+(?:\.\d+)?\s*(?:万|亿)?\s*(?:元|美元|tokens?|额度)?/,
    /[\d,]+(?:\.\d+)?\s*(?:万|亿)\s*(?:tokens?|积分|元|美元)/i,
    /[\d,]+(?:\.\d+)?\s*(?:tokens?|积分)/i,
    /首月\s*[\d.]+\s*元/,
    /低至\s*[\d.]+\s*折/,
    /[\d.]+\s*折/,
    /(限时免费|免费额度|免费试用|新用户免费|免费体验)/,
  ];
  for (const p of patterns) {
    const m = t.match(p);
    if (m && m[0].trim().length >= 2) return m[0].trim().slice(0, 24);
  }
  return null;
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

/** 截止日期：要求日期附近有截止语义（截止/至/until/through/by 等）或本身带完整年月日 */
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

function scoreDeal(d: Omit<DealCand, "score">): number {
  let s = 40;
  if (d.valueLabel) s += 20;
  const blob = `${d.title} ${d.evidence}`;
  if (/(限时|limited)/i.test(blob)) s += 12;
  if (/(免费额度|free credits|赠送|免费试用)/i.test(blob)) s += 8;
  if (d.claimUrl !== d.sourceUrl) s += 5;
  if (d.deadline) {
    const days = (Date.parse(d.deadline) - Date.now()) / 86_400_000;
    if (days >= 0 && days <= 7) s += 20;
    else if (days > 7 && days <= 30) s += 10;
  }
  return Math.min(100, s);
}

function finalizeDeal(d: Omit<DealCand, "score">): DealCand {
  return { ...d, score: scoreDeal(d) };
}

/** 列表锚点标题清洗：去分类/日期前缀与尾随日期，在摘要起始处或词边界截断 */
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
  t = t.replace(/\s*(了解更多|查看详情|read more)\s*>?\s*$/i, "").trim();
  // 标题+摘要粘连时，在 25 字后的摘要起始词处截断
  if (t.length > 70) {
    const cut = t.slice(25).search(/\s(Our|We|We're|We’re|Today|This|The|Introducing the)\s/);
    if (cut > 0 && 25 + cut <= 90) t = t.slice(0, 25 + cut);
    else {
      const sp = t.lastIndexOf(" ", 70);
      t = t.slice(0, sp > 30 ? sp : 70);
    }
  }
  // 去掉截断后残留的尾随虚词（"We're at"、"most" 等半截短语）
  t = t.replace(/[\s,，、]+(at|the|a|an|of|to|in|on|for|with|and|or|most|more|our|we|we're|we’re)$/i, "").trim();
  return { title: t.trim(), publishedAt };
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
  t = t.replace(/\s*[|]\s*[^|]{2,40}$/, "").trim(); // 去 " | 站点名" 后缀
  return t.length >= 9 ? t.slice(0, 120) : null;
}

function extractPublishedMeta(html: string): string | null {
  const m =
    html.match(/<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']article:published_time["']/i);
  if (!m) return null;
  const ts = Date.parse(m[1]);
  return Number.isNaN(ts) ? null : new Date(ts).toISOString();
}

/** 摘要与标题分离：去掉摘要开头的标题重复部分 */
function summaryMinusTitle(desc: string, title: string): string {
  let s = desc.trim();
  const norm = (x: string) => x.toLowerCase().replace(/[\s\p{P}]/gu, "");
  if (norm(s).startsWith(norm(title).slice(0, 30))) {
    // 按字符对齐去掉标题前缀（容忍标点差异：逐字推进）
    let i = 0;
    let j = 0;
    const tChars = title.replace(/[\s\p{P}]/gu, "").toLowerCase();
    while (i < s.length && j < tChars.length) {
      if (/[\s\p{P}]/u.test(s[i])) { i++; continue; }
      if (s[i].toLowerCase() === tChars[j]) { i++; j++; } else break;
    }
    if (j >= Math.min(20, tChars.length)) s = s.slice(i).replace(/^[\s:：·\-—,.，。]+/, "").trim();
  }
  return s;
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
  // 先解码实体再剥标签：RSS 描述常把 HTML 转义成 &lt;img...&gt;，顺序反了会漏网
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
      title: title.slice(0, 120),
      link,
      desc: (tagText(b, "description") || tagText(b, "content:encoded")).slice(0, 600),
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
        title: title.slice(0, 120),
        link: linkM[1],
        desc: tagText(b, "summary").slice(0, 600),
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
    // 单个英文单词的短标题多为分类/导航链接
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
      // 无年份的 "November 2"：按当前年份补全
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
    if (/^[,，;；、]/.test(chunk)) continue; // 句中日期产生的碎片
    if (/(FAQ|Privacy|Terms and Policies|REST Reference|API Docs|Legacy|Migrating to|Cookie)/.test(chunk.slice(0, 120))) continue; // 导航文本
    // 标题取首句；过长则在 70 字词边界截断
    let title = chunk.split(/(?<=[。.!?])\s/)[0];
    if (title.length > 70) {
      const sp = title.lastIndexOf(" ", 70);
      title = title.slice(0, sp > 30 ? sp : 70);
    }
    title = title.slice(0, 100);
    if (!/^[A-Za-z\u4e00-\u9fff]/.test(title)) continue;
    items.push({
      title,
      link: pageUrl,
      desc: chunk.slice(0, 300),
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

function extractPromoDeals(text: string, pageUrl: string, vendorId: string): DealCand[] {
  const deals: DealCand[] = [];
  for (const seg of segments(text)) {
    if (!PROMO_STRONG.test(seg) || QUESTION_KW.test(seg)) continue;
    if (seg.length < 14) continue;
    if (/[|*`<>]/.test(seg)) continue; // markdown 表格/代码残渣
    if (!/^[A-Za-z\u4e00-\u9fff]/.test(seg)) continue; // 残句
    if (!/(\d|元|tokens|额度|免费)/i.test(seg)) continue; // 必须有金额/额度信息
    // 中文导航式片段：多个短词空格分隔、无中文标点
    const toks = seg.split(/\s+/);
    if (/[\u4e00-\u9fff]/.test(seg) && !/[，。；：]/.test(seg) && toks.length >= 4) {
      const avg = toks.reduce((n, t) => n + t.length, 0) / toks.length;
      if (avg <= 6.5) continue;
    }
    // 标题取含强信号词的分句（原文）；过短则拼前一分句
    const clauses = seg.split(/[，,：:；;]/).map((c) => c.trim()).filter(Boolean);
    let ci = clauses.findIndex((c) => PROMO_STRONG.test(c));
    if (ci < 0) ci = 0;
    let title = clauses[ci] ?? seg.slice(0, 40);
    if (title.length < 10 && ci > 0) title = `${clauses[ci - 1]}，${title}`;
    if (title.length > 44) title = title.slice(0, 44);
    if (!/[a-zA-Z\u4e00-\u9fff]/.test(title) || /^\d/.test(title)) continue;
    if (deals.some((d) => titleSimilarity(d.title, title) >= 0.65)) continue;
    // 截止日期在片段上下文窗口内找（日期常在相邻分句）
    const idx = text.indexOf(seg);
    const ctx = idx >= 0 ? text.slice(Math.max(0, idx - 40), idx + seg.length + 140) : seg;
    deals.push(
      finalizeDeal({
        vendorId,
        title,
        summary: seg.slice(0, 220),
        valueLabel: extractValueLabel(seg),
        claimUrl: pageUrl,
        sourceUrl: pageUrl,
        evidence: seg.slice(0, 240),
        deadline: extractDeadline(ctx),
      }),
    );
    if (deals.length >= 4) break;
  }
  return deals;
}

/** 导航菜单式片段（英文词多为首字母大写、无动词结构） */
function looksLikeNav(s: string): boolean {
  const words = s.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  if (words.length < 6) return false;
  const cap = words.filter((w) => /^[A-Z]/.test(w)).length;
  return cap / words.length > 0.55;
}

function extractReset(text: string, src: SourceDef, vendorId: string): ResetCand | null {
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
  const cycle: ResetCand["resetCycle"] = /(每月|per month|monthly)/i.test(seg)
    ? "monthly"
    : /(每周|weekly)/i.test(seg)
      ? "weekly"
      : /(赠送|新用户|一次性|开通即享)/.test(seg)
        ? "one_time"
        : "daily";
  const quotaM =
    seg.match(/[\d,]+\s*(?:requests?|tokens?|completions?|次|个请求|并发)(?:\s*(?:per|每)\s*(?:minute|day|month|分钟|天|月))?/i) ||
    seg.match(/(RPM|TPM|RPD|速率限制|并发限制|免费额度|赠送余额)/i);
  const timeM = seg.match(/(UTC\s*\d{1,2}:\d{2}|太平洋时间[^，。；;]{0,10}|midnight[^.]{0,24})/i);
  const quotaRaw = quotaM ? quotaM[0].trim() : null;
  const quotaLabel = quotaRaw
    ? quotaRaw.length > 28
      ? quotaRaw.slice(0, 28).replace(/\s+\S*$/, "").trim() || quotaRaw.slice(0, 28)
      : quotaRaw
    : null;
  return {
    vendorId,
    product: src.resetProduct,
    ruleText: seg.slice(0, 220),
    resetCycle: cycle,
    resetTime: timeM ? timeM[0].trim() : null,
    quotaLabel,
    sourceUrl: src.url,
  };
}

/* ---------------- 单厂商扫描 ---------------- */

async function enrichDealFromDetail(
  vendor: VendorDef,
  item: RawItem,
  budget: { left: number },
): Promise<DealCand | null> {
  // 先用条目自带描述找证据
  let evidence = pickEvidence(segments(item.desc), DEAL_KW);
  let claimUrl = item.link;
  let deadline = extractDeadline(item.desc);
  let summary = item.desc.slice(0, 220) || item.title;

  if ((!evidence || !deadline) && budget.left > 0) {
    budget.left--;
    try {
      const html = await fetchText(item.link);
      const text = htmlToText(html);
      const segs = segments(text);
      evidence = evidence ?? pickEvidence(segs, DEAL_KW);
      deadline = deadline ?? extractDeadline(text);
      claimUrl = findClaimUrl(html, item.link, vendor) ?? item.link;
      if (summary.length < 40 && segs.length) summary = segs.slice(0, 2).join(" ").slice(0, 220);
    } catch {
      // 详情页失败则退回条目证据；无证据则下方丢弃
    }
  }
  if (!evidence) return null; // 真实性门槛：无原文证据不入库
  return finalizeDeal({
    vendorId: vendor.id,
    title: item.title,
    summary: summary || evidence,
    valueLabel: extractValueLabel(`${item.title} ${evidence}`),
    claimUrl,
    sourceUrl: item.link,
    evidence,
    deadline,
  });
}

/** 新闻条目丰富化：摘要与标题分离；摘要不足时抓详情页补完整标题/摘要/发布时间 */
async function enrichNews(
  vendor: VendorDef,
  item: RawItem,
  budget: { left: number },
): Promise<NewsCand> {
  let title = item.title;
  let summary = summaryMinusTitle(item.desc, item.title);
  let publishedAt = item.publishedAt;
  let evidence = (item.desc || item.title).slice(0, 240);

  if (summary.length < 20 && budget.left > 0) {
    budget.left--;
    try {
      const html = await fetchText(item.link);
      title = extractPageTitle(html) ?? title;
      publishedAt = publishedAt ?? extractPublishedMeta(html);
      const segs = segments(htmlToText(html));
      const good = segs.find(
        (s) => s.length >= 40 && !looksLikeNav(s) && summaryMinusTitle(s, title).length >= 30,
      );
      if (good) {
        summary = summaryMinusTitle(good, title).slice(0, 220);
        evidence = good.slice(0, 240);
      }
    } catch {
      // 详情页失败则保留列表摘要（可为空，不复制标题充数）
    }
  }
  return {
    vendorId: vendor.id,
    title,
    summary: summary.slice(0, 220),
    importance: MAJOR_KW.test(title) ? "major" : "normal",
    sourceUrl: item.link,
    evidence,
    publishedAt,
  };
}

export async function scanVendor(
  vendor: VendorDef,
  budget: { left: number },
): Promise<VendorResult> {
  const result: VendorResult = { deals: [], news: [], resets: [] };
  const errors: string[] = [];
  const dealItems: RawItem[] = [];
  const newsItems: RawItem[] = [];

  // 厂商内多来源并行抓取（单来源失败只记 error，不拖慢整家厂商）
  await Promise.all(
    vendor.sources.map(async (src) => {
      let raw: string;
      try {
        // promo/changelog 页常把正文放在大段脚本之后，放宽截断上限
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
        for (const item of items) {
          if (isDealText(`${item.title} ${item.desc}`)) dealItems.push(item);
          else newsItems.push(item);
        }
        if (src.kind === "promo" || src.promo) {
          result.deals.push(...extractPromoDeals(htmlToText(raw), src.url, vendor.id));
        }
        if (src.resetProduct) {
          const r = extractReset(htmlToText(raw), src, vendor.id);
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

  // 厂商内去重（同标题多来源合并）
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
  if (vendor.newsFilter) {
    const f = new RegExp(vendor.newsFilter, "i");
    result.news = result.news.filter((n) => f.test(`${n.title} ${n.summary}`));
  }
  if (errors.length) result.error = errors.join(" | ");
  return result;
}

/* ---------------- 落库 ---------------- */

async function seedVendors(env: Env): Promise<void> {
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

async function persistResults(env: Env, results: VendorResult[]): Promise<BatchCounts> {
  const deals = results.flatMap((r) => r.deals);
  const news = results.flatMap((r) => r.news);
  const resets = results.flatMap((r) => r.resets);
  const now = new Date().toISOString();
  const counts: BatchCounts = { dealsNew: 0, dealsUpdated: 0, newsNew: 0 };
  if (!deals.length && !news.length && !resets.length) return counts;

  // 预查已存在键，区分新增/更新
  const existingDeals = new Set<string>();
  if (deals.length) {
    const keys = deals.map((d) => dedupeKey(d.vendorId, d.title));
    const ph = keys.map(() => "?").join(",");
    const { results: rows } = await env.DB.prepare(
      `SELECT dedupe_key FROM deals WHERE dedupe_key IN (${ph})`,
    )
      .bind(...keys)
      .all<{ dedupe_key: string }>();
    rows.forEach((r) => existingDeals.add(r.dedupe_key));
  }
  const existingNews = new Set<string>();
  if (news.length) {
    const keys = news.map((n) => dedupeKey(n.vendorId, n.title));
    const ph = keys.map(() => "?").join(",");
    const { results: rows } = await env.DB.prepare(
      `SELECT dedupe_key FROM news_items WHERE dedupe_key IN (${ph})`,
    )
      .bind(...keys)
      .all<{ dedupe_key: string }>();
    rows.forEach((r) => existingNews.add(r.dedupe_key));
  }

  const stmts: D1PreparedStatement[] = [];
  for (const d of deals) {
    const key = dedupeKey(d.vendorId, d.title);
    if (existingDeals.has(key)) counts.dealsUpdated++;
    else counts.dealsNew++;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO deals (vendor_id, title, summary, value_label, claim_url, source_url, evidence, deadline, score, status, dedupe_key, fetched_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
         ON CONFLICT(dedupe_key) DO UPDATE SET title=excluded.title, summary=excluded.summary, value_label=excluded.value_label,
           claim_url=excluded.claim_url, evidence=excluded.evidence, deadline=excluded.deadline,
           score=excluded.score, status='active', fetched_at=excluded.fetched_at, updated_at=excluded.updated_at`,
      ).bind(
        d.vendorId, sanitizeText(d.title), sanitizeText(d.summary), d.valueLabel, d.claimUrl, d.sourceUrl,
        sanitizeText(d.evidence), d.deadline, d.score, key, now, now,
      ),
    );
  }
  for (const n of news) {
    const key = dedupeKey(n.vendorId, n.title);
    if (!existingNews.has(key)) counts.newsNew++;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO news_items (vendor_id, title, summary, importance, source_url, evidence, published_at, dedupe_key, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(dedupe_key) DO UPDATE SET title=excluded.title, summary=excluded.summary, importance=excluded.importance,
           evidence=excluded.evidence, published_at=COALESCE(excluded.published_at, news_items.published_at),
           fetched_at=excluded.fetched_at`,
      ).bind(n.vendorId, sanitizeText(n.title), sanitizeText(n.summary), n.importance, n.sourceUrl, sanitizeText(n.evidence), n.publishedAt, key, now),
    );
  }
  for (const r of resets) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO reset_rules (vendor_id, product, rule_text, reset_cycle, reset_time, quota_label, source_url, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(vendor_id, product) DO UPDATE SET rule_text=excluded.rule_text, reset_cycle=excluded.reset_cycle,
           reset_time=excluded.reset_time, quota_label=excluded.quota_label, source_url=excluded.source_url,
           verified_at=excluded.verified_at`,
      ).bind(r.vendorId, r.product, sanitizeText(r.ruleText), r.resetCycle, r.resetTime, r.quotaLabel ? sanitizeText(r.quotaLabel) : null, r.sourceUrl, now),
    );
  }
  if (stmts.length) await env.DB.batch(stmts);
  return counts;
}

async function expireDeals(env: Env): Promise<void> {
  await env.DB.prepare(
    "UPDATE deals SET status='expired' WHERE status='active' AND deadline IS NOT NULL AND deadline < date('now')",
  ).run();
}

/**
 * 清理脏数据与失效条目：本轮成功抓到数据的厂商，其旧轮次条目（fetched_at 早于本轮开始）
 * 视为已被新数据取代或已从来源消失，删除之（新提取的标题变化不会留下旧脏行）。
 */
async function cleanupStaleRows(env: Env, runId: number): Promise<void> {
  const run = await env.DB.prepare("SELECT started_at FROM scan_runs WHERE id=?")
    .bind(runId)
    .first<{ started_at: string }>();
  if (!run) return;
  const startedIso = run.started_at.replace(" ", "T");
  const { results: vendors } = await env.DB.prepare(
    `SELECT DISTINCT vendor_id FROM (
       SELECT vendor_id FROM deals WHERE fetched_at >= ?
       UNION SELECT vendor_id FROM news_items WHERE fetched_at >= ?
     )`,
  )
    .bind(startedIso, startedIso)
    .all<{ vendor_id: string }>();
  if (!vendors.length) return;
  const ids = vendors.map((v) => v.vendor_id);
  const ph = ids.map(() => "?").join(",");
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM deals WHERE vendor_id IN (${ph}) AND fetched_at < ?`).bind(...ids, startedIso),
    env.DB.prepare(`DELETE FROM news_items WHERE vendor_id IN (${ph}) AND fetched_at < ?`).bind(...ids, startedIso),
  ]);
}

/* ---------------- 扫描调度（分批链式） ---------------- */

export async function startScan(
  env: Env,
  trigger: "manual" | "cron" | "ci",
): Promise<number> {
  await seedVendors(env);
  const run = await env.DB.prepare(
    "INSERT INTO scan_runs (trigger, vendors_total) VALUES (?, ?) RETURNING id",
  )
    .bind(trigger, VENDORS.length)
    .first<{ id: number }>();
  return run!.id;
}

/** 单厂商总超时：超时即跳过并记录 error，保证整轮扫描必然终止 */
const VENDOR_TIMEOUT_MS = 25_000;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms),
    ),
  ]);
}

/**
 * 处理一批厂商（from 起 BATCH_SIZE 家）：批内并行抓取，
 * 每家完成立即落库并原子更新 scan_runs 进度（前端轮询即可看到先到的结果），
 * 未完则自调用 /api/scan/step 推进下一批；完成则过期下架并标记 done。
 */
export async function processScanBatch(
  env: Env,
  runId: number,
  from: number,
  origin: string,
): Promise<void> {
  // 批次认领锁：同一批次只允许一个 invocation 执行（45 秒 > 单批最长耗时）
  const claim = await env.DB.prepare(
    `UPDATE scan_runs SET step_claimed_at=datetime('now')
     WHERE id=? AND status='running' AND vendors_done=?
       AND (step_claimed_at IS NULL OR step_claimed_at < datetime('now','-45 seconds'))`,
  )
    .bind(runId, from)
    .run();
  if (claim.meta.changes !== 1) return;

  const batch = VENDORS.slice(from, from + BATCH_SIZE);
  const errors: string[] = [];

  await Promise.all(
    batch.map(async (vendor) => {
      // 每家厂商独立的详情页抓取预算，避免批次内前面的厂商吃光预算
      const budget = { left: MAX_DETAIL_FETCHES_PER_VENDOR };
      let counts: BatchCounts = { dealsNew: 0, dealsUpdated: 0, newsNew: 0 };
      try {
        const r = await withTimeout(scanVendor(vendor, budget), VENDOR_TIMEOUT_MS, vendor.id);
        if (r.error) errors.push(`${vendor.id}: ${r.error}`);
        counts = await persistResults(env, [r]);
      } catch (e) {
        errors.push(`${vendor.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
      await env.DB.prepare(
        `UPDATE scan_runs SET vendors_done=vendors_done+1, deals_new=deals_new+?,
           deals_updated=deals_updated+?, news_new=news_new+? WHERE id=?`,
      )
        .bind(counts.dealsNew, counts.dealsUpdated, counts.newsNew, runId)
        .run();
    }),
  );

  const doneCount = Math.min(from + batch.length, VENDORS.length);
  if (errors.length) {
    const row = await env.DB.prepare("SELECT error FROM scan_runs WHERE id=?")
      .bind(runId)
      .first<{ error: string | null }>();
    const mergedError = [row?.error, ...errors].filter(Boolean).join(" | ");
    await env.DB.prepare("UPDATE scan_runs SET error=? WHERE id=?").bind(mergedError, runId).run();
  }

  if (doneCount < VENDORS.length) {
    // 链式推进下一批：优先 Service Binding 自调用（独立 invocation，不随当前 isolate 回收）。
    // 若轮询自愈已抢先推进（step 返回 stale），视为推进成功，绝不能因此把整轮标失败。
    let chained = false;
    let lastErr = "";
    for (let attempt = 0; attempt < 2 && !chained; attempt++) {
      try {
        const stepReq = new Request(`${origin}/api/scan/step`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ run: runId, from: doneCount }),
        });
        const res = env.SELF ? await env.SELF.fetch(stepReq) : await fetch(stepReq);
        const ack = (await res.json().catch(() => null)) as { ok?: boolean; reason?: string } | null;
        if (ack?.ok) chained = true;
        else if (ack?.reason === "stale step") chained = true; // 已被自愈推进或批次已认领
        else lastErr = `step not accepted: HTTP ${res.status}`;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }
    if (!chained) {
      // 链式推进失败不直接判死：释放认领锁，GET 轮询自愈会在数秒内接续推进；
      // 若自愈也无法推进，5 分钟 stale 回收会给出终态，绝不永久 running。
      await env.DB.prepare(
        "UPDATE scan_runs SET step_claimed_at=NULL, error=COALESCE(error,'') || ? WHERE id=?",
      )
        .bind(` | chain: ${lastErr}`, runId)
        .run();
    }
    return;
  }

  await expireDeals(env);
  await cleanupStaleRows(env, runId);
  await env.DB.prepare(
    "UPDATE scan_runs SET status='done', finished_at=datetime('now') WHERE id=?",
  )
    .bind(runId)
    .run();
}
