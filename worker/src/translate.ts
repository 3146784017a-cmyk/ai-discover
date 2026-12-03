/**
 * 英文 → 简体中文翻译（Workers AI 专用翻译模型 M2M100）。
 *
 * 通道选择：Cloudflare Workers AI `@cf/meta/m2m100-1.2b`（专用多语言翻译模型，
 * 非通用 LLM）。免费额度 10,000 Neurons/天（Workers Free 与 Paid 均含，00:00 UTC 重置）；
 * 该模型 31,050 Neurons / 百万 token（输入+输出同价）。本站存量回填约 1.5 万 token、
 * 日常扫描只译新增/变更字段，预估 <600 Neurons/天，远低于免费上限；超限时调用失败，
 * 本模块回退原文（不丢数据），存量修复下次运行自动重试。
 *
 * 稳定性设计：
 * - 批量走 Workers AI Batch API（queueRequest + 轮询），一组扫描只占个位数子请求；
 *   批量失败/超时回退同步逐条（限并发）。
 * - 厂商/产品名、缩略词、token 等专有名词先占位保护，译后还原，避免被音译或误译。
 * - 译文校验：必须含汉字、数字/金额不得丢失、占位符必须完整还原、英文长句不得残留；
 *   校验不过逐级重试（同步保护版 → 同步无保护版），仍不过回退原文。
 * - 译后统一简体化（常见繁体字映射）、中文标点空格修正、汉字与英文词间补空格。
 */

export interface AiBindingLike {
  run(model: string, input: unknown, options?: unknown): Promise<unknown>;
}

export interface TranslateEnv {
  AI?: AiBindingLike;
}

export interface TranslateOutcome {
  /** 与入参等长；null 表示该条翻译失败，调用方应回退原文 */
  texts: (string | null)[];
  translated: number;
  failed: number;
  /** 实际走通的通道（报告/日志用） */
  method: string;
  /** 失败采样（最多 3 条：原文片段/模型原始输出片段/失败原因），供线上诊断 */
  debug: { source: string; raw: string; reason: string }[];
}

const MODEL = "@cf/meta/m2m100-1.2b";
const BATCH_MAX_ITEMS = 24;
const BATCH_MAX_CHARS = 6_000;
/* 子请求预算（Workers 免费版单次调用 50 上限）：批量轮询是子请求大户，
   轮询间隔拉到 3s、总超时 21s，单次批量最多约 8 个子请求 */
const BATCH_POLL_MS = 3_000;
const BATCH_TIMEOUT_MS = 21_000;
const SYNC_TIMEOUT_MS = 9_000;
const SYNC_CONCURRENCY = 3;

/* ---------------- 语言判定 ---------------- */

const HAN_RE = /[\u3400-\u9fff]/g;
const LATIN_WORD_RE = /[A-Za-z][A-Za-z'’-]*/g;
/** 连续 ≥5 个英文词的长句（中英混排文本里识别英文句子） */
const EN_CLAUSE_RE = /(?:[A-Za-z][A-Za-z'’-]*[\s,，、:：;；()（）"“”'‘’]+){4,}[A-Za-z][A-Za-z'’-]*/;

/**
 * 文本是否需要翻译：纯英文（≥2 个英文词）必译；中英混排时，
 * 英文字母量占优或含 ≥5 词英文长句才译，避免把「Codex 学生 $100」这类
 * 以中文为主、仅带专有名词的文本送去机翻。
 */
export function needsTranslation(text: string): boolean {
  const t = String(text ?? "").replace(/https?:\/\/\S+/g, " ").trim();
  if (!t) return false;
  /* 先剥掉专有名词再判定：「MiniMax M3」这类只有产品名+编号的文本无可译内容，不送机翻 */
  const { text: protectedText } = protectTerms(t);
  const stripped = protectedText.replace(/ZXQ\d+QXZ|ZNP\d+PNZ/g, " ");
  const han = (t.match(HAN_RE) ?? []).length;
  const words = (stripped.match(LATIN_WORD_RE) ?? []).filter((w) => w.length >= 2);
  const latinLetters = words.reduce((n, w) => n + w.length, 0);
  if (han === 0) return words.length >= 2;
  if (EN_CLAUSE_RE.test(stripped)) return true;
  return words.length >= 4 && latinLetters > han * 1.2;
}

/* ---------------- 专有名词保护 ---------------- */

/** 保留英文原名的厂商/产品/术语（大小写不敏感匹配，译后按原文还原） */
const PROTECTED_TERMS = [
  "OpenAI", "ChatGPT", "Codex", "GPT-5", "GPT-4", "GPT", "Sora", "Whisper", "DALL-E",
  "Google", "Gemini", "AI Studio", "NotebookLM", "Veo", "Imagen", "Gemma",
  "Anthropic", "Claude", "Microsoft", "Copilot", "Azure", "GitHub", "GitLab",
  "Cursor", "Perplexity", "Mistral", "Meta", "Llama", "NVIDIA", "Nemotron",
  "Opus", "Sonnet", "Haiku", "Fable", "Mythos",
  "xAI", "Grok", "Harness", "Kimi", "Moonshot", "DeepSeek", "Qwen", "Doubao",
  "MiniMax", "GLM", "ERNIE", "Hunyuan", "Seedance", "Seedream",
  "API", "AI", "LLM", "MLLM", "GPU", "CPU", "SDK", "CLI", "RAG", "MCP",
  "token", "tokens", "agent", "agents", "benchmark", "benchmarks",
];

const PLACEHOLDER_RE = /Z\s*X\s*Q\s*(\d+)\s*Q\s*X\s*Z/gi;
const NUM_PLACEHOLDER_RE = /Z\s*N\s*P\s*(\d+)\s*P\s*N\s*Z/gi;

function protectTerms(text: string): { text: string; terms: string[] } {
  const terms: string[] = [];
  let out = text;
  const sorted = [...PROTECTED_TERMS].sort((a, b) => b.length - a.length);
  for (const term of sorted) {
    const re = new RegExp(`(?<![A-Za-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "gi");
    out = out.replace(re, (m) => {
      const idx = terms.length;
      terms.push(m);
      return `ZXQ${idx}QXZ`;
    });
  }
  /* 全大写缩略词与驼峰产品名同样保护（如 MLLM、Opus5.5 中的 Opus 由词表外兜底） */
  out = out.replace(/\b[A-Z]{2,}[A-Za-z0-9]*\b|\b[A-Z][a-z]+(?:[A-Z][a-z]+)+\b/g, (m) => {
    if (/^ZXQ\d+QXZ$/.test(m)) return m;
    const idx = terms.length;
    terms.push(m);
    return `ZXQ${idx}QXZ`;
  });
  /* 数字/金额/百分比同样占位保护：机翻常把 72、4 这类数字改成中文数词或吞掉，
     占位后原样还原，number-lost 校验不再误杀（占位符自身编号的数字除外） */
  out = out.replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|\d+(?:\.\d+)?%?/g, (m, offset: number, str: string) => {
    if (/ZXQ$/.test(str.slice(Math.max(0, offset - 3), offset))) return m;
    const idx = terms.length;
    terms.push(m);
    return `ZNP${idx}PNZ`;
  });
  return { text: out, terms };
}

function restoreTerms(text: string, terms: string[]): string {
  return text
    .replace(PLACEHOLDER_RE, (m, n) => terms[Number(n)] ?? m)
    .replace(NUM_PLACEHOLDER_RE, (m, n) => terms[Number(n)] ?? m);
}

/* ---------------- 译后处理 ---------------- */

/** 常见繁体 → 简体（机翻偶出繁体时的兜底；只映射高频字，逐条显式配对防错位） */
const T2S_MAP = new Map<string, string>([
  ["這", "这"], ["裡", "里"], ["麼", "么"], ["們", "们"], ["國", "国"], ["發", "发"], ["佈", "布"],
  ["應", "应"], ["該", "该"], ["還", "还"], ["進", "进"], ["過", "过"], ["後", "后"], ["時", "时"],
  ["點", "点"], ["開", "开"], ["關", "关"], ["門", "门"], ["問", "问"], ["題", "题"], ["實", "实"],
  ["現", "现"], ["將", "将"], ["對", "对"], ["與", "与"], ["為", "为"], ["無", "无"], ["產", "产"],
  ["業", "业"], ["務", "务"], ["員", "员"], ["學", "学"], ["術", "术"], ["藝", "艺"], ["創", "创"],
  ["設", "设"], ["計", "计"], ["畫", "画"], ["圖", "图"], ["書", "书"], ["數", "数"], ["據", "据"],
  ["資", "资"], ["訊", "讯"], ["網", "网"], ["絡", "络"], ["雲", "云"], ["儲", "储"], ["備", "备"],
  ["錄", "录"], ["載", "载"], ["運", "运"], ["輸", "输"], ["選", "选"], ["擇", "择"], ["購", "购"],
  ["買", "买"], ["賣", "卖"], ["價", "价"], ["錢", "钱"], ["優", "优"], ["禮", "礼"], ["贈", "赠"],
  ["領", "领"], ["驗", "验"], ["證", "证"], ["審", "审"], ["標", "标"], ["準", "准"], ["規", "规"],
  ["則", "则"], ["條", "条"], ["範", "范"], ["圍", "围"], ["廣", "广"], ["擴", "扩"], ["縮", "缩"],
  ["減", "减"], ["漲", "涨"], ["勢", "势"], ["趨", "趋"], ["穩", "稳"], ["強", "强"], ["評", "评"],
  ["測", "测"], ["試", "试"], ["顯", "显"], ["觀", "观"], ["視", "视"], ["覺", "觉"], ["聽", "听"],
  ["觸", "触"], ["響", "响"], ["變", "变"], ["換", "换"], ["轉", "转"], ["譯", "译"], ["編", "编"],
  ["輯", "辑"], ["寫", "写"], ["讀", "读"], ["說", "说"], ["話", "话"], ["語", "语"], ["詞", "词"],
  ["彙", "汇"], ["庫", "库"], ["檔", "档"], ["夾", "夹"], ["頁", "页"], ["麵", "面"], ["闆", "板"],
  ["塊", "块"], ["區", "区"], ["層", "层"], ["級", "级"], ["別", "别"], ["類", "类"], ["種", "种"],
  ["樣", "样"], ["態", "态"], ["狀", "状"], ["環", "环"], ["場", "场"], ["眾", "众"], ["參", "参"],
  ["動", "动"], ["體", "体"], ["經", "经"], ["歷", "历"], ["階", "阶"], ["間", "间"], ["長", "长"],
  ["遠", "远"], ["寬", "宽"], ["輕", "轻"], ["熱", "热"], ["溫", "温"], ["濕", "湿"], ["乾", "干"],
  ["淨", "净"], ["髒", "脏"], ["亂", "乱"], ["雜", "杂"], ["簡", "简"], ["單", "单"], ["複", "复"],
  ["難", "难"], ["舊", "旧"], ["鮮", "鲜"], ["陳", "陈"], ["廢", "废"], ["棄", "弃"], ["損", "损"],
  ["壞", "坏"], ["誤", "误"], ["錯", "错"], ["確", "确"], ["額", "额"], ["訂", "订"], ["於", "于"],
  ["週", "周"], ["請", "请"], ["閱", "阅"], ["覽", "览"], ["檢", "检"], ["索", "索"], ["尋", "寻"],
  ["獲", "获"], ["贏", "赢"], ["輸", "输"], ["勝", "胜"], ["負", "负"], ["敗", "败"], ["戰", "战"],
  ["爭", "争"], ["鬥", "斗"], ["競", "竞"], ["賽", "赛"], ["館", "馆"], ["隊", "队"], ["組", "组"],
  ["織", "织"], ["機", "机"], ["構", "构"], ["處", "处"], ["島", "岛"], ["嶼", "屿"], ["灣", "湾"],
  ["橋", "桥"], ["樑", "梁"], ["牆", "墙"], ["簾", "帘"], ["帳", "帐"], ["燈", "灯"], ["燭", "烛"],
  ["爐", "炉"], ["鍋", "锅"], ["盤", "盘"], ["壺", "壶"], ["傘", "伞"], ["襪", "袜"], ["褲", "裤"],
  ["襯", "衬"], ["領", "领"], ["帶", "带"], ["鈕", "钮"], ["針", "针"], ["線", "线"], ["繩", "绳"],
  ["鏈", "链"], ["鎖", "锁"], ["鑰", "钥"], ["鐘", "钟"], ["錶", "表"], ["鏡", "镜"], ["妝", "妆"],
  ["飾", "饰"], ["墜", "坠"], ["鐲", "镯"], ["項", "项"], ["鍊", "链"], ["個", "个"], ["來", "来"],
  ["給", "给"], ["讓", "让"], ["從", "从"], ["當", "当"], ["裡", "里"], ["麼", "么"], ["著", "着"],
  ["麼", "么"], ["麽", "么"], ["這", "这"], ["麼", "么"], ["麼", "么"], ["麼", "么"], ["麼", "么"],
  ["詳", "详"], ["說", "说"], ["頁", "页"], ["額", "额"],
]);

function toSimplified(s: string): string {
  let out = "";
  for (const ch of s) out += T2S_MAP.get(ch) ?? ch;
  return out;
}

function polishChinese(s: string): string {
  let out = toSimplified(s)
    .replace(/\s+/g, " ")
    .replace(/\s+([，。；：、！？）】》」』%])/g, "$1")
    .replace(/([（【《「『])\s+/g, "$1")
    .replace(/([\u3400-\u9fff]),/g, "$1，")
    .replace(/([\u3400-\u9fff])\.(?![0-9])/g, "$1。")
    .replace(/([\u3400-\u9fff])([A-Za-z0-9$])/g, "$1 $2")
    .replace(/([A-Za-z0-9%])([\u3400-\u9fff])/g, "$1 $2")
    .trim();
  out = out.replace(/[，、；：,;:]+$/, "");
  return out;
}

/* ---------------- 校验 ---------------- */

/* 中文大单位归一化：11.27亿→1127000000、83万→830000、十一亿→1100000000 */
const CN_VAL: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnParse(s: string): number | null {
  let total = 0;
  let cur = 0;
  let seen = false;
  for (const ch of s) {
    if (ch in CN_VAL) {
      cur = CN_VAL[ch];
      seen = true;
    } else if (ch === "十") { total += (cur || 1) * 10; cur = 0; seen = true; }
    else if (ch === "百") { total += (cur || 1) * 100; cur = 0; seen = true; }
    else if (ch === "千") { total += (cur || 1) * 1000; cur = 0; seen = true; }
    else return null;
  }
  return seen ? total + cur : null;
}
function normalizeCnUnits(s: string): string {
  /* 复合形式先合并：十一亿二千七百万 / 11亿2700万 → 1127000000 */
  let out = s.replace(/([零〇一二两三四五六七八九十百千]+)\s*亿\s*([零〇一二两三四五六七八九十百千]+)\s*万/g, (m, a, b) => {
    const va = cnParse(a);
    const vb = cnParse(b);
    return va == null || vb == null ? m : String(va * 1e8 + vb * 1e4);
  });
  out = out.replace(/(\d+(?:\.\d+)?)\s*亿\s*(\d+(?:\.\d+)?)\s*万/g, (_, a, b) => String(Math.round(Number(a) * 1e8 + Number(b) * 1e4)));
  out = out.replace(/(\d+(?:\.\d+)?)\s*亿/g, (_, n) => String(Math.round(Number(n) * 1e8)));
  out = out.replace(/(\d+(?:\.\d+)?)\s*万/g, (_, n) => String(Math.round(Number(n) * 1e4)));
  out = out.replace(/([零〇一二两三四五六七八九十百千]+)\s*亿/g, (m, cn) => {
    const v = cnParse(cn);
    return v == null ? m : String(v * 1e8);
  });
  out = out.replace(/([零〇一二两三四五六七八九十百千]+)\s*万/g, (m, cn) => {
    const v = cnParse(cn);
    return v == null ? m : String(v * 1e4);
  });
  return out;
}

function numberTokens(s: string): string[] {
  const norm = normalizeCnUnits(s.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))).replace(/,/g, "");
  /* 规范化：去前导零/尾随零（02→2、5.20→5.2），日期与金额的写法差异不误判丢失 */
  return (norm.match(/\d+(?:\.\d+)?/g) ?? []).map((t) => {
    const [int, frac] = t.split(".");
    const i = int.replace(/^0+(?=\d)/, "");
    const f = (frac ?? "").replace(/0+$/, "");
    return f ? `${i}.${f}` : i;
  });
}

/* 机翻常把数字写成中文数词（72→七十二、2026→二零二六）：校验前把数词还原成阿拉伯数字，
   既避免 number-lost 误杀，也让展示保持数字写法（金额/日期更易读） */
const CN_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
function cnValueForm(n: number): string {
  if (n === 0) return "零";
  const units = ["", "十", "百", "千"];
  const str = String(n);
  let s = "";
  for (let i = 0; i < str.length; i++) {
    const digit = Number(str[i]);
    const pos = str.length - 1 - i;
    if (digit === 0) {
      if (s && !s.endsWith("零") && pos !== 0) s += "零";
    } else {
      if (!(digit === 1 && pos === 1 && i === 0)) s += CN_DIGITS[digit];
      s += units[pos];
    }
  }
  return s.replace(/零+$/, "") || "零";
}
function cnSpellings(num: string): string[] {
  const clean = num.replace(/%$/, "").replace(/,/g, "");
  const out = new Set<string>();
  if (/^\d+$/.test(clean)) {
    out.add([...clean].map((c) => CN_DIGITS[Number(c)]).join("")); /* 逐字读法：二零二六 */
    if (clean.length <= 4) out.add(cnValueForm(Number(clean))); /* 数值读法：七十二 */
    if (clean.length === 2 && clean[0] === "2") out.add(`两${CN_DIGITS[Number(clean[1])]}`);
  } else if (/^\d+\.\d+$/.test(clean)) {
    const [i, f] = clean.split(".");
    out.add(`${cnValueForm(Number(i))}点${[...f].map((c) => CN_DIGITS[Number(c)]).join("")}`);
  }
  return [...out].filter((s) => s.length >= 1);
}
function repairNumbers(source: string, out: string): string {
  let res = out;
  const srcNums = [...new Set(source.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|\d+(?:\.\d+)?%?/g) ?? [])];
  for (const num of srcNums) {
    if (res.includes(num)) continue;
    for (const spelling of cnSpellings(num)) {
      if (res.includes(spelling)) {
        res = res.replace(spelling, num);
        break;
      }
    }
  }
  return res;
}

/** 校验译文；返回 null 表示通过，否则返回失败原因（供线上诊断采样） */
function validateTranslation(source: string, translated: string, terms: string[]): string | null {
  const out = translated.trim();
  if (!out) return "empty";
  if (/Z\s*X\s*Q\s*\d+\s*Q\s*X\s*Z/i.test(out) || /Z\s*N\s*P\s*\d+\s*P\s*N\s*Z/i.test(out)) return "placeholder-residue";
  const han = (out.match(HAN_RE) ?? []).length;
  if (han < 2) return "han<2";
  if (out.length > Math.max(400, source.length * 3)) return "too-long";
  /* 数字/金额不得丢失（允许千分位、全角与前导零差异）；
     关键数字（金额/百分比/小数/四位年份）丢失必判失败；单个普通整数被机翻
     语义化（如 72 小时→三天、NVL72 型号尾数）放行，避免整字段陪葬 */
  const outNums = new Set(numberTokens(out));
  const missing = [...new Set(numberTokens(source))].filter((n) => !outNums.has(n));
  const isCritical = (n: string): boolean => {
    if (n.includes(".") || source.includes(`$${n}`) || source.includes(`${n}%`) || source.includes(`${n} %`)) return true;
    if (n.length >= 4) {
      /* 中文日期里的年份被机翻省略但月日保留时放行（如 2026年11月12日→11月12日） */
      if (/^20\d\d$/.test(n) && source.includes(`${n}年`) && out.includes("月") && out.includes("日")) return false;
      return true;
    }
    return false;
  };
  const critMissing = missing.filter(isCritical);
  if (critMissing.length) return `number-lost:${critMissing[0]}`;
  if (missing.length > 1) return `number-lost:${missing[0]}`;
  /* 受保护专有名词必须仍在（大小写不敏感）；国家/地区缩略词允许中文等价译名 */
  const TERM_EQUIV: Record<string, string[]> = { UK: ["英国"], US: ["美国"], USA: ["美国"], EU: ["欧盟"], AI: ["人工智能"], MICROSOFT: ["微软"], GOOGLE: ["谷歌"] };
  const lower = out.toLowerCase();
  for (const t of terms) {
    const ok = lower.includes(t.toLowerCase()) || (TERM_EQUIV[t.toUpperCase()] ?? []).some((e) => out.includes(e));
    if (!ok) return `term-lost:${t}`;
  }
  /* 英文长句不得残留（先剥掉受保护专有名词再判，避免产品名串误判） */
  let stripped = out;
  for (const t of terms) {
    stripped = stripped.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  }
  if (EN_CLAUSE_RE.test(stripped)) {
    /* 残留英文词 ≤3 个的短片段（如口号尾巴）放行，整句未译才判失败 */
    const residual = (stripped.match(LATIN_WORD_RE) ?? []).filter((w) => w.length >= 2);
    if (residual.length > 3) return "en-clause";
  }
  return null;
}

/* ---------------- Workers AI 调用 ---------------- */

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("translate timeout")), ms)),
  ]);
}

function extractTranslatedText(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.translated_text === "string") return o.translated_text;
  const result = o.result as Record<string, unknown> | undefined;
  if (result && typeof result.translated_text === "string") return result.translated_text;
  if (typeof o.response === "string") return o.response;
  return null;
}

async function runSync(ai: AiBindingLike, text: string, timeoutMs: number = SYNC_TIMEOUT_MS): Promise<string | null> {
  /* 单次尝试省子请求；en/zh 语言代码已被线上验证可用 */
  try {
    const raw = await withTimeout(ai.run(MODEL, { text, source_lang: "en", target_lang: "zh" }), timeoutMs);
    return extractTranslatedText(raw);
  } catch {
    return null;
  }
}

/* 兜底通道：MyMemory / LibreTranslate 公共实例（Workers AI 当日 Neurons 额度耗尽时启用；
   免费额度按出口 IP 计，超限/报错识别后按失败处理，警告文本绝不落库） */
let lastFallbackError = "";
async function runMyMemory(text: string): Promise<string | null> {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > 450) {
    const cut = Math.max(rest.lastIndexOf(". ", 450), rest.lastIndexOf("。", 450), rest.lastIndexOf(", ", 450));
    const at = cut > 100 ? cut + 1 : 450;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  chunks.push(rest);
  const parts: string[] = [];
  for (const chunk of chunks) {
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=en%7Czh-CN&de=ai-discover-radar%40example.com`;
      const resp = await withTimeout(fetch(url), 10_000);
      if (!resp.ok) {
        lastFallbackError = `mm-http-${resp.status}`;
        return null;
      }
      const data = (await resp.json()) as { responseData?: { translatedText?: string }; quotaFinished?: boolean };
      const t = data.responseData?.translatedText;
      if (!t || data.quotaFinished || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID/i.test(t)) {
        lastFallbackError = "mm-quota";
        return null;
      }
      parts.push(t);
    } catch (e) {
      lastFallbackError = `mm-throw:${e instanceof Error ? e.message.slice(0, 40) : "err"}`;
      return null;
    }
  }
  return parts.join("");
}

const LIBRE_INSTANCES = [
  "https://translate.argosopentech.com/translate",
  "https://libretranslate.de/translate",
  "https://translate.flossboxin.org.in/translate",
];
async function runLibre(text: string): Promise<string | null> {
  for (const endpoint of LIBRE_INSTANCES) {
    try {
      const resp = await withTimeout(
        fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q: text, source: "en", target: "zh", format: "text" }),
        }),
        12_000,
      );
      if (!resp.ok) {
        lastFallbackError = `libre-http-${resp.status}`;
        continue;
      }
      const data = (await resp.json()) as { translatedText?: string; error?: string };
      if (data.translatedText && !data.error) return data.translatedText;
      lastFallbackError = `libre-err:${String(data.error ?? "empty").slice(0, 40)}`;
    } catch (e) {
      lastFallbackError = `libre-throw:${e instanceof Error ? e.message.slice(0, 40) : "err"}`;
    }
  }
  return null;
}

async function runFallback(text: string): Promise<string | null> {
  return (await runMyMemory(text)) ?? (await runLibre(text));
}

interface BatchItem {
  idx: number;
  source: string;
  protectedText: string;
  terms: string[];
}

async function runBatchChunk(ai: AiBindingLike, chunk: BatchItem[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const submitted = (await withTimeout(
    ai.run(
      MODEL,
      { requests: chunk.map((c, i) => ({ id: i, text: c.protectedText, source_lang: "en", target_lang: "zh" })) },
      { queueRequest: true },
    ),
    SYNC_TIMEOUT_MS,
  )) as Record<string, unknown> | null;

  const collect = (raw: unknown): boolean => {
    const responses = (raw as Record<string, unknown> | null)?.responses;
    if (!Array.isArray(responses)) return false;
    (responses as Record<string, unknown>[]).forEach((r, pos) => {
      /* 响应 id 可能缺失或为字符串：优先数值 id，其次按数组顺序对位 */
      const idNum = typeof r.id === "number" ? r.id : Number(r.id);
      const id = Number.isInteger(idNum) && idNum >= 0 && idNum < chunk.length ? idNum : pos;
      const item = chunk[id];
      if (!item) return;
      const text = extractTranslatedText(r);
      if (text) out.set(item.idx, text);
    });
    return true;
  };

  if (collect(submitted)) return out;
  const requestId = submitted && typeof submitted.request_id === "string" ? submitted.request_id : null;
  if (!requestId) return out;

  const deadline = Date.now() + BATCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(BATCH_POLL_MS);
    let statusRaw: unknown;
    try {
      statusRaw = await withTimeout(ai.run(MODEL, { request_id: requestId }), SYNC_TIMEOUT_MS);
    } catch {
      continue;
    }
    if (collect(statusRaw)) return out;
    const status = (statusRaw as Record<string, unknown> | null)?.status;
    if (status === "failed" || status === "error") break;
  }
  return out;
}

async function translateOne(
  ai: AiBindingLike,
  item: BatchItem,
  debug: { source: string; raw: string; reason: string }[],
): Promise<string | null> {
  /* 子请求预算优先：保护版同步一次 → 无输出走兜底通道；校验不过才走无保护版 */
  let protectedOut = await runSync(ai, item.protectedText);
  const syncWorked = protectedOut != null;
  if (!protectedOut) protectedOut = await runFallback(item.protectedText);
  let lastReason = "";
  if (protectedOut) {
    const restored = repairNumbers(item.source, polishChinese(restoreTerms(protectedOut, item.terms)));
    const reason = validateTranslation(item.source, restored, item.terms);
    if (!reason) return restored;
    lastReason = reason;
    if (debug.length < 3) debug.push({ source: item.source.slice(0, 80), raw: protectedOut.slice(0, 120), reason });
  } else if (debug.length < 3) {
    debug.push({ source: item.source.slice(0, 80), raw: "", reason: `sync-no-output+fb:${lastFallbackError || "none"}` });
  }
  /* 同步通道可用时无保护版也走同步；同步已无输出时直接走兜底，不再白烧子请求 */
  let plainOut = syncWorked ? await runSync(ai, item.source) : null;
  if (!plainOut) plainOut = await runFallback(item.source);
  if (plainOut) {
    const polished = repairNumbers(item.source, polishChinese(plainOut));
    const reason = validateTranslation(item.source, polished, item.terms);
    if (!reason) return polished;
    lastReason = reason;
    if (debug.length < 3) debug.push({ source: item.source.slice(0, 80), raw: plainOut.slice(0, 120), reason: `plain:${reason}` });
  }
  /* 第三级：分段翻译（整段校验失败时启用：长文本尾部常被机翻截断，
     导致尾部数字/专有名词丢失或英文残留；分段后逐段更易保全） */
  const segments = item.source.split(/(?<=[.:;!?])\s+/).filter((s) => s.trim().length > 1);
  if (segments.length > 1 && lastReason) {
    const parts: string[] = [];
    let segOk = true;
    for (const seg of segments) {
      if (!needsTranslation(seg)) {
        parts.push(seg);
        continue;
      }
      const segProt = protectTerms(seg);
      let segOut = await runSync(ai, segProt.text, 12_000);
      if (!segOut) segOut = await runFallback(segProt.text);
      if (!segOut) {
        segOk = false;
        break;
      }
      parts.push(repairNumbers(seg, polishChinese(restoreTerms(segOut, segProt.terms))));
    }
    if (segOk) {
      const joined = polishChinese(parts.join(item.source.includes(":") ? "：" : "。"));
      const reason = validateTranslation(item.source, joined, item.terms);
      if (!reason) return joined;
      if (debug.length < 3) debug.push({ source: item.source.slice(0, 80), raw: joined.slice(0, 120), reason: `segment:${reason}` });
    }
  }
  return null;
}

/**
 * 批量翻译：只处理 needsTranslation 为真的条目，其余原样返回（计入 translated=0）。
 * 返回数组与入参等长：成功为译文，失败为 null（调用方回退原文）。
 */
export async function translateTexts(env: TranslateEnv, texts: string[]): Promise<TranslateOutcome> {
  const results: (string | null)[] = texts.map(() => null);
  const items: BatchItem[] = [];
  texts.forEach((t, idx) => {
    if (!needsTranslation(t)) {
      results[idx] = t;
      return;
    }
    const { text: protectedText, terms } = protectTerms(t.trim());
    items.push({ idx, source: t.trim(), protectedText, terms });
  });
  if (!items.length) return { texts: results, translated: 0, failed: 0, method: "no-op", debug: [] };
  if (!env.AI) return { texts: results, translated: 0, failed: items.length, method: "no-ai-binding", debug: [] };

  const ai = env.AI;
  let method = "workers-ai-m2m100-batch";
  const batchResults = new Map<number, string>();

  /* 分块批量（条数与字符数双上限） */
  const chunks: BatchItem[][] = [];
  let cur: BatchItem[] = [];
  let curChars = 0;
  for (const item of items) {
    if (cur.length >= BATCH_MAX_ITEMS || (cur.length && curChars + item.protectedText.length > BATCH_MAX_CHARS)) {
      chunks.push(cur);
      cur = [];
      curChars = 0;
    }
    cur.push(item);
    curChars += item.protectedText.length;
  }
  if (cur.length) chunks.push(cur);

  for (const chunk of chunks) {
    try {
      const got = await runBatchChunk(ai, chunk);
      for (const [k, v] of got) batchResults.set(k, v);
    } catch {
      method = "workers-ai-m2m100-batch+sync-fallback";
    }
  }

  let translated = 0;
  let failed = 0;
  const debug: { source: string; raw: string; reason: string }[] = [];
  const pending: BatchItem[] = [];
  for (const item of items) {
    const raw = batchResults.get(item.idx);
    if (raw) {
      const restored = repairNumbers(item.source, polishChinese(restoreTerms(raw, item.terms)));
      const reason = validateTranslation(item.source, restored, item.terms);
      if (!reason) {
        results[item.idx] = restored;
        translated++;
        continue;
      }
      if (debug.length < 3) debug.push({ source: item.source.slice(0, 80), raw: raw.slice(0, 120), reason: `batch:${reason}` });
    }
    pending.push(item);
  }

  /* 批量未覆盖/校验不过的条目走同步逐条（限并发） */
  if (pending.length) {
    if (method === "workers-ai-m2m100-batch") method = "workers-ai-m2m100-batch+sync-fallback";
    let cursor = 0;
    const workers = Array.from({ length: Math.min(SYNC_CONCURRENCY, pending.length) }, async () => {
      while (cursor < pending.length) {
        const item = pending[cursor++];
        const out = await translateOne(ai, item, debug);
        if (out) {
          results[item.idx] = out;
          translated++;
        } else {
          failed++;
        }
      }
    });
    await Promise.all(workers);
  }

  return { texts: results, translated, failed, method, debug };
}
