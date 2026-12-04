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
const BATCH_TIMEOUT_MS = 12_000;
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
  ["丟", "丢"], ["並", "并"], ["乾", "干"], ["亂", "乱"], ["亞", "亚"], ["佈", "布"], ["來", "来"], ["個", "个"],
  ["們", "们"], ["倫", "伦"], ["偉", "伟"], ["側", "侧"], ["偵", "侦"], ["偽", "伪"], ["傘", "伞"], ["備", "备"],
  ["傳", "传"], ["債", "债"], ["傷", "伤"], ["傾", "倾"], ["僅", "仅"], ["僑", "侨"], ["價", "价"], ["儀", "仪"],
  ["償", "偿"], ["優", "优"], ["儲", "储"], ["兌", "兑"], ["兒", "儿"], ["內", "内"], ["兩", "两"], ["冊", "册"],
  ["凍", "冻"], ["凱", "凯"], ["別", "别"], ["刪", "删"], ["則", "则"], ["剛", "刚"], ["創", "创"], ["劃", "划"],
  ["劇", "剧"], ["劉", "刘"], ["劍", "剑"], ["劑", "剂"], ["勁", "劲"], ["動", "动"], ["務", "务"], ["勝", "胜"],
  ["勞", "劳"], ["勢", "势"], ["勳", "勋"], ["勸", "劝"], ["勻", "匀"], ["區", "区"], ["協", "协"], ["卻", "却"],
  ["厭", "厌"], ["厲", "厉"], ["參", "参"], ["呂", "吕"], ["員", "员"], ["唸", "念"], ["問", "问"], ["啞", "哑"],
  ["啟", "启"], ["喪", "丧"], ["喬", "乔"], ["單", "单"], ["喲", "哟"], ["嗎", "吗"], ["嘔", "呕"], ["噴", "喷"],
  ["嚇", "吓"], ["嚮", "向"], ["嚴", "严"], ["國", "国"], ["圍", "围"], ["園", "园"], ["圓", "圆"], ["圖", "图"],
  ["團", "团"], ["堅", "坚"], ["場", "场"], ["塊", "块"], ["墜", "坠"], ["墮", "堕"], ["墳", "坟"], ["壇", "坛"],
  ["壓", "压"], ["壞", "坏"], ["壟", "垄"], ["壩", "坝"], ["壯", "壮"], ["壺", "壶"], ["壽", "寿"], ["夠", "够"],
  ["夾", "夹"], ["奧", "奥"], ["奪", "夺"], ["奮", "奋"], ["妝", "妆"], ["婦", "妇"], ["媽", "妈"], ["嬌", "娇"],
  ["嬰", "婴"], ["嬸", "婶"], ["孫", "孙"], ["學", "学"], ["寢", "寝"], ["實", "实"], ["寧", "宁"], ["審", "审"],
  ["寫", "写"], ["寬", "宽"], ["寵", "宠"], ["寶", "宝"], ["將", "将"], ["專", "专"], ["尋", "寻"], ["對", "对"],
  ["導", "导"], ["屆", "届"], ["屍", "尸"], ["屢", "屡"], ["層", "层"], ["屬", "属"], ["岡", "冈"], ["島", "岛"],
  ["峽", "峡"], ["崗", "岗"], ["嶄", "崭"], ["嶺", "岭"], ["嶼", "屿"], ["嶽", "岳"], ["巖", "岩"], ["帥", "帅"],
  ["師", "师"], ["帳", "帐"], ["帶", "带"], ["幀", "帧"], ["幫", "帮"], ["幹", "干"], ["幾", "几"], ["庫", "库"],
  ["廟", "庙"], ["廠", "厂"], ["廢", "废"], ["廣", "广"], ["廳", "厅"], ["強", "强"], ["彈", "弹"], ["彙", "汇"],
  ["後", "后"], ["徑", "径"], ["從", "从"], ["復", "复"], ["徵", "征"], ["徹", "彻"], ["愛", "爱"], ["態", "态"],
  ["慣", "惯"], ["慶", "庆"], ["憂", "忧"], ["憑", "凭"], ["憤", "愤"], ["憲", "宪"], ["憶", "忆"], ["應", "应"],
  ["懷", "怀"], ["戰", "战"], ["戲", "戏"], ["戶", "户"], ["拋", "抛"], ["換", "换"], ["損", "损"], ["擇", "择"],
  ["擔", "担"], ["據", "据"], ["擬", "拟"], ["擴", "扩"], ["擺", "摆"], ["擾", "扰"], ["攜", "携"], ["攝", "摄"],
  ["敗", "败"], ["敘", "叙"], ["敵", "敌"], ["數", "数"], ["斂", "敛"], ["斃", "毙"], ["斷", "断"], ["於", "于"],
  ["時", "时"], ["書", "书"], ["會", "会"], ["東", "东"], ["條", "条"], ["棄", "弃"], ["業", "业"], ["極", "极"],
  ["構", "构"], ["槍", "枪"], ["樂", "乐"], ["樑", "梁"], ["標", "标"], ["樣", "样"], ["樸", "朴"], ["樹", "树"],
  ["橋", "桥"], ["機", "机"], ["橫", "横"], ["檔", "档"], ["檢", "检"], ["權", "权"], ["歎", "叹"], ["歐", "欧"],
  ["歡", "欢"], ["歲", "岁"], ["歷", "历"], ["歸", "归"], ["殺", "杀"], ["殼", "壳"], ["毀", "毁"], ["氣", "气"],
  ["氫", "氢"], ["決", "决"], ["沒", "没"], ["沖", "冲"], ["況", "况"], ["涼", "凉"], ["淨", "净"], ["減", "减"],
  ["測", "测"], ["準", "准"], ["溝", "沟"], ["溫", "温"], ["滅", "灭"], ["滯", "滞"], ["滾", "滚"], ["滿", "满"],
  ["漁", "渔"], ["漢", "汉"], ["漲", "涨"], ["漿", "浆"], ["潑", "泼"], ["潔", "洁"], ["潛", "潜"], ["潤", "润"],
  ["潰", "溃"], ["澀", "涩"], ["澤", "泽"], ["澱", "淀"], ["濁", "浊"], ["濃", "浓"], ["濕", "湿"], ["濟", "济"],
  ["濤", "涛"], ["濫", "滥"], ["濱", "滨"], ["瀏", "浏"], ["瀕", "濒"], ["瀰", "弥"], ["瀾", "澜"], ["灘", "滩"],
  ["灣", "湾"], ["災", "灾"], ["為", "为"], ["烏", "乌"], ["無", "无"], ["煉", "炼"], ["煙", "烟"], ["煥", "焕"],
  ["熱", "热"], ["燈", "灯"], ["燭", "烛"], ["爐", "炉"], ["爭", "争"], ["爺", "爷"], ["爾", "尔"], ["牆", "墙"],
  ["牘", "牍"], ["牽", "牵"], ["犧", "牺"], ["狀", "状"], ["獅", "狮"], ["獨", "独"], ["獲", "获"], ["獵", "猎"],
  ["獸", "兽"], ["獻", "献"], ["現", "现"], ["環", "环"], ["產", "产"], ["畫", "画"], ["異", "异"], ["當", "当"],
  ["疇", "畴"], ["疊", "叠"], ["療", "疗"], ["癡", "痴"], ["癢", "痒"], ["發", "发"], ["盜", "盗"], ["盡", "尽"],
  ["監", "监"], ["盤", "盘"], ["盧", "卢"], ["眾", "众"], ["確", "确"], ["碼", "码"], ["磚", "砖"], ["礎", "础"],
  ["礙", "碍"], ["礦", "矿"], ["礪", "砺"], ["礬", "矾"], ["祿", "禄"], ["禦", "御"], ["禪", "禅"], ["禮", "礼"],
  ["禱", "祷"], ["種", "种"], ["穩", "稳"], ["競", "竞"], ["範", "范"], ["簡", "简"], ["簾", "帘"], ["級", "级"],
  ["索", "索"], ["組", "组"], ["絡", "络"], ["給", "给"], ["絲", "丝"], ["經", "经"], ["網", "网"], ["線", "线"],
  ["編", "编"], ["縮", "缩"], ["織", "织"], ["繩", "绳"], ["繼", "继"], ["續", "续"], ["習", "习"], ["聞", "闻"],
  ["聯", "联"], ["聲", "声"], ["職", "职"], ["聽", "听"], ["腦", "脑"], ["腳", "脚"], ["腸", "肠"], ["膚", "肤"],
  ["臉", "脸"], ["臥", "卧"], ["臨", "临"], ["與", "与"], ["舉", "举"], ["舊", "旧"], ["萬", "万"], ["著", "着"],
  ["藝", "艺"], ["處", "处"], ["號", "号"], ["虧", "亏"], ["術", "术"], ["衛", "卫"], ["裡", "里"], ["複", "复"],
  ["褲", "裤"], ["襪", "袜"], ["襯", "衬"], ["規", "规"], ["視", "视"], ["親", "亲"], ["覺", "觉"], ["覽", "览"],
  ["觀", "观"], ["觸", "触"], ["訂", "订"], ["計", "计"], ["訊", "讯"], ["設", "设"], ["評", "评"], ["詞", "词"],
  ["試", "试"], ["話", "话"], ["該", "该"], ["詳", "详"], ["語", "语"], ["誤", "误"], ["說", "说"], ["請", "请"],
  ["證", "证"], ["譯", "译"], ["讀", "读"], ["變", "变"], ["讓", "让"], ["豐", "丰"], ["負", "负"], ["買", "买"],
  ["資", "资"], ["賓", "宾"], ["賣", "卖"], ["購", "购"], ["賽", "赛"], ["贈", "赠"], ["贏", "赢"], ["趨", "趋"],
  ["軍", "军"], ["載", "载"], ["輕", "轻"], ["輯", "辑"], ["輸", "输"], ["轉", "转"], ["農", "农"], ["這", "这"],
  ["週", "周"], ["進", "进"], ["運", "运"], ["過", "过"], ["遠", "远"], ["選", "选"], ["還", "还"], ["針", "针"],
  ["鈕", "钮"], ["錄", "录"], ["錢", "钱"], ["錯", "错"], ["錶", "表"], ["鍊", "链"], ["鍋", "锅"], ["鎖", "锁"],
  ["鏈", "链"], ["鏡", "镜"], ["鐘", "钟"], ["鐲", "镯"], ["鑰", "钥"], ["長", "长"], ["門", "门"], ["開", "开"],
  ["間", "间"], ["閱", "阅"], ["闆", "板"], ["關", "关"], ["陳", "陈"], ["隊", "队"], ["階", "阶"], ["雖", "虽"],
  ["雙", "双"], ["雜", "杂"], ["雞", "鸡"], ["離", "离"], ["難", "难"], ["雲", "云"], ["電", "电"], ["霧", "雾"],
  ["靜", "静"], ["韌", "韧"], ["韓", "韩"], ["韜", "韬"], ["響", "响"], ["頁", "页"], ["頂", "顶"], ["頃", "顷"],
  ["項", "项"], ["順", "顺"], ["頌", "颂"], ["預", "预"], ["頑", "顽"], ["頒", "颁"], ["頓", "顿"], ["頗", "颇"],
  ["領", "领"], ["頜", "颌"], ["頡", "颉"], ["頤", "颐"], ["頦", "颏"], ["頭", "头"], ["頰", "颊"], ["頸", "颈"],
  ["頹", "颓"], ["頻", "频"], ["顆", "颗"], ["題", "题"], ["額", "额"], ["顏", "颜"], ["願", "愿"], ["顛", "颠"],
  ["類", "类"], ["顧", "顾"], ["顫", "颤"], ["顯", "显"], ["顱", "颅"], ["風", "风"], ["颯", "飒"], ["颳", "刮"],
  ["颶", "飓"], ["颺", "扬"], ["颼", "飕"], ["颽", "凯"], ["颾", "飕"], ["颿", "帆"], ["飄", "飘"], ["飆", "飙"],
  ["飛", "飞"], ["飢", "饥"], ["飣", "饤"], ["飥", "饦"], ["飦", "饧"], ["飪", "饪"], ["飫", "饫"], ["飭", "饬"],
  ["飯", "饭"], ["飴", "饴"], ["飶", "饳"], ["飽", "饱"], ["飾", "饰"], ["飿", "饴"], ["餃", "饺"], ["餄", "饸"],
  ["餅", "饼"], ["餉", "饷"], ["養", "养"], ["餌", "饵"], ["餎", "饹"], ["餏", "饻"], ["餑", "饽"], ["餒", "馁"],
  ["餓", "饿"], ["餕", "馂"], ["餘", "余"], ["餙", "饰"], ["餚", "肴"], ["餛", "馄"], ["餜", "馃"], ["餝", "饰"],
  ["餞", "饯"], ["餟", "馇"], ["餠", "饼"], ["餡", "馅"], ["館", "馆"], ["餳", "饧"], ["餵", "喂"], ["餼", "饩"],
  ["餽", "馈"], ["餾", "馏"], ["餿", "馊"], ["饃", "馍"], ["饅", "馒"], ["饋", "馈"], ["饑", "饥"], ["饒", "饶"],
  ["饞", "馋"], ["饢", "馕"], ["馬", "马"], ["馭", "驭"], ["馮", "冯"], ["馱", "驮"], ["馳", "驰"], ["馴", "驯"],
  ["馵", "驵"], ["馶", "驺"], ["馷", "驷"], ["馸", "驸"], ["馹", "驹"], ["馺", "驺"], ["馻", "驺"], ["馼", "驺"],
  ["馽", "驺"], ["驗", "验"], ["髒", "脏"], ["體", "体"], ["鬥", "斗"], ["鮮", "鲜"], ["鹽", "盐"], ["麗", "丽"],
  ["麵", "面"], ["麼", "么"], ["麽", "么"], ["點", "点"], ["黨", "党"],
]);

function toSimplified(s: string): string {
  let out = "";
  for (const ch of s) out += T2S_MAP.get(ch) ?? ch;
  return out;
}

export function hasTraditional(s: string): boolean {
  for (const ch of s) if (T2S_MAP.has(ch)) return true;
  return false;
}

export { toSimplified };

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
  let out = s.replace(/([零〇一二两三四五六七八九十百千]+)\s*[亿億]\s*([零〇一二两三四五六七八九十百千]+)\s*[万萬]/g, (m, a, b) => {
    const va = cnParse(a);
    const vb = cnParse(b);
    return va == null || vb == null ? m : String(va * 1e8 + vb * 1e4);
  });
  out = out.replace(/(\d+(?:\.\d+)?)\s*[亿億]\s*(\d+(?:\.\d+)?)\s*[万萬]/g, (_, a, b) => String(Math.round(Number(a) * 1e8 + Number(b) * 1e4)));
  out = out.replace(/(\d+(?:\.\d+)?)\s*[亿億]/g, (_, n) => String(Math.round(Number(n) * 1e8)));
  out = out.replace(/(\d+(?:\.\d+)?)\s*[万萬]/g, (_, n) => String(Math.round(Number(n) * 1e4)));
  out = out.replace(/([零〇一二两三四五六七八九十百千]+)\s*[亿億]/g, (m, cn) => {
    const v = cnParse(cn);
    return v == null ? m : String(v * 1e8);
  });
  out = out.replace(/([零〇一二两三四五六七八九十百千]+)\s*[万萬]/g, (m, cn) => {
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
    /* 万/亿量级读法：50000→5万/五万、200000000→2亿/两亿（机翻高频写法） */
    const v = Number(clean);
    if (v >= 10000 && v % 10000 === 0) {
      const w = v / 10000;
      out.add(`${w}万`);
      if (w <= 9999) out.add(`${cnValueForm(w)}万`);
    }
    if (v >= 100000000 && v % 100000000 === 0) {
      const y = v / 100000000;
      out.add(`${y}亿`);
      if (y <= 9999) out.add(`${cnValueForm(y)}亿`);
    }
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
  /* 数字等价：英文量级缩写（8B/1.5M/300K、billion/million）与中文万/亿互译后数值等价，
     不算丢失（如 8B→80亿、50,000→5万）；裸中文数词（八/十二）同样等价 */
  const scaledEquiv = (text: string): Set<string> => {
    const s = new Set<string>();
    for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(billion|million|thousand|[BMK])\b/gi)) {
      const mult = /b/i.test(m[2]) ? 1e9 : /m/i.test(m[2]) ? 1e6 : 1e3;
      s.add(String(Math.round(Number(m[1]) * mult)));
    }
    return s;
  };
  const srcScaled = scaledEquiv(source);
  const outScaled = scaledEquiv(out);
  const numPresent = (n: string): boolean =>
    outNums.has(n) ||
    outScaled.has(n) ||
    [...srcScaled].some((v) => outNums.has(v) && numberTokens(source).includes(n) && Math.abs(Number(v) - Number(n) * (v.length - n.length >= 3 ? 10 ** (v.length - n.length) : 1)) < 1) ||
    cnSpellings(n).some((sp) => sp.length >= 1 && out.includes(sp));
  const missing = [...new Set(numberTokens(source))].filter((n) => !numPresent(n));
  const isCritical = (n: string): boolean => {
    if (source.includes(`$${n}`) || source.includes(`${n}%`) || source.includes(`${n} %`)) return true;
    /* 小数多为版本号（5.5/K3.1）：型号尾数被机翻语义化不算关键丢失；
       金额小数（$0.60/百万）由上面的 $ 规则兜住 */
    if (n.includes(".")) return false;
    if (n.length >= 4) {
      /* 中文日期里的年份被机翻省略但月日保留时放行（如 2026年11月12日→11月12日） */
      if (/^20\d\d$/.test(n) && source.includes(`${n}年`) && out.includes("月") && out.includes("日")) return false;
      return true;
    }
    return false;
  };
  const critMissing = missing.filter(isCritical);
  if (critMissing.length) return `number-lost:${critMissing[0]}`;
  if (missing.length > 2) return `number-lost:${missing[0]}`;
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

let lastAiError = "";
async function runSync(ai: AiBindingLike, text: string, timeoutMs: number = SYNC_TIMEOUT_MS): Promise<string | null> {
  /* 单次尝试省子请求；en/zh 语言代码已被线上验证可用。
     错误不再吞掉：记录到 lastAiError 供 debug 诊断（配额/容量/模型问题可区分） */
  try {
    const raw = await withTimeout(ai.run(MODEL, { text, source_lang: "en", target_lang: "zh" }), timeoutMs);
    const out = extractTranslatedText(raw);
    if (!out) lastAiError = `empty-output:${JSON.stringify(raw)?.slice(0, 80) ?? "null"}`;
    return out;
  } catch (e) {
    lastAiError = e instanceof Error ? e.message.slice(0, 120) : String(e).slice(0, 120);
    return null;
  }
}

/* Workers AI LLM 翻译兜底：M2M100 无输出（配额/容量）时换通用多语言模型直译，
   与 M2M100 同属 Workers AI 配额池，配额耗尽时同样失败——靠下方 Google 通道独立兜底 */
const LLM_MODEL = "@cf/qwen/qwen3.8-27b";
async function runLlmTranslate(ai: AiBindingLike, text: string): Promise<string | null> {
  try {
    const raw = await withTimeout(
      ai.run(LLM_MODEL, {
        messages: [
          { role: "system", content: "You are a translation engine. Translate the user text from English to Simplified Chinese. Output ONLY the translation, no explanations, no quotes. Keep product names, numbers, URLs and placeholders like ZXQ0QXZ unchanged." },
          { role: "user", content: text },
        ],
        max_tokens: 1024,
        temperature: 0.2,
      }),
      20_000,
    );
    const out = extractTranslatedText(raw);
    if (!out) lastAiError = `llm-empty:${JSON.stringify(raw)?.slice(0, 80) ?? "null"}`;
    return out;
  } catch (e) {
    lastAiError = `llm:${e instanceof Error ? e.message.slice(0, 100) : String(e).slice(0, 100)}`;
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

/* Google Translate 免费端点（gtx）：独立于 Workers AI 配额，出口 IP 限流时返回 Sorry 页，
   识别后按失败处理。长文本按句分段（单段 ≤1200 字符）逐段译后拼接。 */
async function runGoogleGtx(text: string): Promise<string | null> {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > 1200) {
    const cut = Math.max(rest.lastIndexOf(". ", 1200), rest.lastIndexOf("。", 1200), rest.lastIndexOf(", ", 1200));
    const at = cut > 200 ? cut + 1 : 1200;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  chunks.push(rest);
  const parts: string[] = [];
  for (const chunk of chunks) {
    let chunkOut: string | null = null;
    /* 三端点：clients5（dict-chrome-ex）→ client=at（移动端端点，限流较宽）→ gtx 兜底；
       各端点错误分别记录（c5/at/gtx），便于区分出口 IP 限流与解析失败 */
    const endpoints: { tag: string; url: string; ua: string }[] = [
      { tag: "c5", url: `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-CN&q=${encodeURIComponent(chunk)}`, ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36" },
      { tag: "at", url: `https://translate.google.com/translate_a/single?client=at&dt=t&sl=en&tl=zh-CN&q=${encodeURIComponent(chunk)}`, ua: "GoogleTranslate/6.29.59279 (iPhone; iOS 15.4; en; iPhone14,2)" },
      { tag: "gtx", url: `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(chunk)}`, ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36" },
    ];
    const errs: string[] = [];
    for (const ep of endpoints) {
      try {
        const resp = await withTimeout(fetch(ep.url, { headers: { "user-agent": ep.ua, "accept-language": "zh-CN,zh;q=0.9,en;q=0.8" } }), 12_000);
        if (!resp.ok) {
          errs.push(`${ep.tag}-http-${resp.status}`);
          continue;
        }
        const data = (await resp.json().catch(() => null)) as unknown;
        /* clients5 返回 ["译文"] 或 [[["译文","原文",...]]]；at/gtx 返回 [[["译文","原文",...]],...] */
        let joined = "";
        if (Array.isArray(data) && typeof data[0] === "string") joined = data[0];
        else if (Array.isArray(data) && Array.isArray(data[0])) {
          joined = (data[0] as unknown[]).map((s) => (Array.isArray(s) && typeof s[0] === "string" ? s[0] : "")).join("");
        }
        if (joined) {
          chunkOut = joined;
          break;
        }
        errs.push(`${ep.tag}-blocked`);
      } catch (e) {
        errs.push(`${ep.tag}-throw:${e instanceof Error ? e.message.slice(0, 30) : "err"}`);
      }
    }
    if (!chunkOut) lastFallbackError = errs.join("|");
    if (!chunkOut) return null;
    parts.push(chunkOut);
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

/* 兜底通道熔断（单次 translateTexts 调用内）：Libre 实例 523/超时后本轮不再重试，
   兜底总失败 ≥3 次整轮停用——防子请求预算被兜底链烧穿导致整组扫描中断 */
const fallbackState = { fails: 0, libreDead: false, mmDead: false, gtxDead: false };
async function runFallback(text: string): Promise<string | null> {
  if (fallbackState.fails >= 3) return null;
  if (!fallbackState.gtxDead) {
    const gtx = await runGoogleGtx(text);
    if (gtx) return gtx;
    fallbackState.fails++;
    fallbackState.gtxDead = true;
  }
  if (fallbackState.fails >= 3) return null;
  if (!fallbackState.mmDead) {
    const mm = await runMyMemory(text);
    if (mm) return mm;
    fallbackState.fails++;
    if (lastFallbackError.startsWith("mm-http-5") || lastFallbackError.startsWith("mm-throw")) fallbackState.mmDead = true;
  }
  if (fallbackState.fails >= 3 || fallbackState.libreDead) return null;
  const libre = await runLibre(text);
  if (libre) return libre;
  fallbackState.fails++;
  fallbackState.libreDead = true;
  return null;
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
  /* 子请求预算优先：保护版同步一次 → M2M100 无输出时换 LLM 直译 → 外部兜底通道；校验不过才走无保护版 */
  let protectedOut = await runSync(ai, item.protectedText);
  const syncWorked = protectedOut != null;
  if (!protectedOut) protectedOut = await runLlmTranslate(ai, item.protectedText);
  if (!protectedOut) protectedOut = await runFallback(item.protectedText);
  let lastReason = "";
  if (protectedOut) {
    const restored = repairNumbers(item.source, polishChinese(restoreTerms(protectedOut, item.terms)));
    const reason = validateTranslation(item.source, restored, item.terms);
    if (!reason) return restored;
    lastReason = reason;
    if (debug.length < 3) debug.push({ source: item.source.slice(0, 80), raw: protectedOut.slice(0, 120), reason });
  } else if (debug.length < 3) {
    debug.push({ source: item.source.slice(0, 80), raw: "", reason: `sync-no-output[ai:${lastAiError || "none"}]+fb:${lastFallbackError || "none"}` });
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
  if (segments.length > 1 && segments.length <= 6 && lastReason) {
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
  fallbackState.fails = 0;
  fallbackState.libreDead = false;
  fallbackState.mmDead = false;
  fallbackState.gtxDead = false;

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
    } catch (e) {
      lastAiError = `batch:${e instanceof Error ? e.message.slice(0, 100) : String(e).slice(0, 100)}`;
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

  /* 批量未覆盖/校验不过的条目走同步逐条（限并发 + 总量上限）：
     同步逐条是子请求大户，单次调用最多处理 12 条，其余直接计失败由调用方记 pending，
     repair 在独立 invocation 里分批回填——防整组扫描被翻译拖死 */
  if (pending.length) {
    if (method === "workers-ai-m2m100-batch") method = "workers-ai-m2m100-batch+sync-fallback";
    const syncCap = pending.slice(0, 12);
    failed += pending.length - syncCap.length;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(SYNC_CONCURRENCY, syncCap.length) }, async () => {
      while (cursor < syncCap.length) {
        const item = syncCap[cursor++];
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
