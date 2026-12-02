/**
 * 数据源清单：19 家厂商的官方信息页与抓取策略（2026-12-03 逐个实测可抓）。
 *
 * 规则：
 * - 只抓公开页面（官方博客、更新日志、定价/活动页、RSS），不抓登录墙后内容。
 * - kind 决定提取方式：
 *   rss       解析 RSS/Atom 条目（title/link/description/pubDate）
 *   listing   列表页锚点提取（paths 过滤文章链接；promo=true 时同时做页面句子级福利提取）
 *   promo     产品/定价页句子级提取（命中福利关键词的原文句子入库）
 *   changelog 更新日志页按日期条目提取（文本中的日期+标题）
 * - resetProduct 非空时，对同一页面额外做额度重置规则提取（句子级，核实不到不入库）。
 * - claimHosts：领取链接允许的官方域名后缀（去领取按钮只跳官方域）。
 */

export interface SourceDef {
  url: string;
  kind: "rss" | "listing" | "promo" | "changelog";
  note: string;
  /** listing 专用：文章链接路径白名单（正则源字符串） */
  paths?: string[];
  /** listing 专用：是否同时从页面句子提取福利 */
  promo?: boolean;
  /** 非空时从该页提取一条重置规则，值为产品名 */
  resetProduct?: string;
}

export interface VendorDef {
  id: string;
  name: string;
  /** 品牌定色（全站统一，与空间版一致） */
  brandColor: string;
  /** 官方主页 */
  homepage: string;
  /** 领取链接允许的官方域名后缀 */
  claimHosts: string[];
  /** 新闻相关性过滤（正则源字符串）；综合新闻源用它只留 AI 相关条目 */
  newsFilter?: string;
  sources: SourceDef[];
}

export const VENDORS: VendorDef[] = [
  {
    id: "openai",
    name: "OpenAI / Codex",
    brandColor: "#000000",
    homepage: "https://openai.com",
    claimHosts: ["openai.com", "chatgpt.com"],
    sources: [
      { url: "https://openai.com/news/rss.xml", kind: "rss", note: "官方新闻 RSS（条目多，截断解析）" },
      {
        url: "https://developers.openai.com/codex/pricing",
        kind: "promo",
        note: "Codex 定价页：用量额度与 credits 说明",
        resetProduct: "Codex 用量额度",
      },
    ],
  },
  {
    id: "google",
    name: "Google Gemini",
    brandColor: "#ffffff",
    homepage: "https://gemini.google.com",
    claimHosts: ["google.com", "google.dev"],
    sources: [
      { url: "https://blog.google/technology/ai/rss/", kind: "rss", note: "Google 官方 AI 博客 RSS" },
      {
        url: "https://ai.google.dev/gemini-api/docs/rate-limits",
        kind: "promo",
        note: "Gemini API 速率限制官方文档",
        resetProduct: "Gemini API 速率限制",
      },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    brandColor: "#d97757",
    homepage: "https://www.anthropic.com",
    claimHosts: ["anthropic.com", "claude.com"],
    sources: [
      {
        url: "https://www.anthropic.com/news",
        kind: "listing",
        note: "官方新闻列表页",
        paths: ["^/news/", "^/research/", "^/claude-"],
      },
      {
        url: "https://docs.anthropic.com/en/api/rate-limits",
        kind: "promo",
        note: "Claude API 速率限制官方文档",
        resetProduct: "Claude API 速率限制",
      },
    ],
  },
  {
    id: "microsoft",
    name: "Microsoft Copilot",
    brandColor: "#ffffff",
    homepage: "https://www.microsoft.com",
    claimHosts: ["microsoft.com"],
    sources: [
      { url: "https://www.microsoft.com/en-us/microsoft-365/blog/feed/", kind: "rss", note: "Microsoft 365 官方博客 RSS（Copilot 相关）" },
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    brandColor: "#000000",
    homepage: "https://www.cursor.com",
    claimHosts: ["cursor.com"],
    sources: [
      {
        url: "https://www.cursor.com/changelog",
        kind: "listing",
        note: "更新日志列表页",
        paths: ["^/changelog/"],
      },
      {
        url: "https://www.cursor.com/pricing",
        kind: "promo",
        note: "定价页：计划用量说明",
        resetProduct: "Cursor 计划用量",
      },
    ],
  },
  {
    id: "github",
    name: "GitHub Copilot",
    brandColor: "#24292f",
    homepage: "https://github.com/features/copilot",
    claimHosts: ["github.com"],
    sources: [
      { url: "https://github.blog/feed/", kind: "rss", note: "GitHub 官方博客 RSS" },
      { url: "https://github.blog/changelog/feed/", kind: "rss", note: "GitHub 更新日志 RSS（Copilot 发布多）" },
      {
        url: "https://docs.github.com/en/copilot/get-started/plans",
        kind: "promo",
        note: "Copilot 计划官方文档：免费计划额度（每月补全次数）",
        resetProduct: "Copilot 免费计划",
      },
    ],
  },
  {
    id: "perplexity",
    name: "Perplexity",
    brandColor: "#20808d",
    homepage: "https://www.perplexity.ai",
    claimHosts: ["perplexity.ai"],
    sources: [
      {
        url: "https://www.perplexity.ai/hub/blog",
        kind: "listing",
        note: "官方博客列表页",
        paths: ["^/hub/blog/"],
      },
    ],
  },
  {
    id: "moonshot",
    name: "Kimi / Moonshot",
    brandColor: "#000000",
    homepage: "https://www.kimi.com",
    claimHosts: ["kimi.com", "moonshot.cn"],
    sources: [
      {
        url: "https://www.kimi.com/blog",
        kind: "listing",
        note: "Kimi 官方博客列表页（科研计划等活动在此发布）",
        paths: ["/blog/[a-z0-9][a-z0-9-]*$"],
      },
      {
        url: "https://platform.moonshot.cn/docs/pricing/chat",
        kind: "promo",
        note: "Moonshot 开放平台定价页（限时免费接口等）",
      },
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    brandColor: "#4d6bfe",
    homepage: "https://www.deepseek.com",
    claimHosts: ["deepseek.com"],
    sources: [
      { url: "https://api-docs.deepseek.com/updates/", kind: "changelog", note: "API 更新日志（按日期条目）" },
      {
        url: "https://api-docs.deepseek.com/zh-cn/quick_start/pricing",
        kind: "promo",
        note: "API 定价页（赠送余额说明）",
        resetProduct: "DeepSeek API 赠送余额",
      },
      {
        url: "https://api-docs.deepseek.com/quick_start/rate_limit/",
        kind: "promo",
        note: "API 并发限制官方文档",
        resetProduct: "DeepSeek API 并发限制",
      },
    ],
  },
  {
    id: "doubao",
    name: "豆包 / 字节跳动",
    brandColor: "#325ae4",
    homepage: "https://www.volcengine.com",
    claimHosts: ["volcengine.com"],
    sources: [
      {
        url: "https://www.volcengine.com/",
        kind: "listing",
        note: "火山引擎官网：活动链接 + 页面福利句子",
        paths: ["/activity/"],
        promo: true,
      },
    ],
  },
  {
    id: "qwen",
    name: "通义千问 Qwen",
    brandColor: "#6c3ce9",
    homepage: "https://www.aliyun.com/product/bailian",
    claimHosts: ["aliyun.com"],
    sources: [
      {
        url: "https://www.aliyun.com/product/bailian",
        kind: "promo",
        note: "阿里云百炼产品页：新客折扣与新用户免费额度（带截止日期）",
        resetProduct: "百炼新用户免费额度",
      },
    ],
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    brandColor: "#3859ff",
    homepage: "https://open.bigmodel.cn",
    claimHosts: ["bigmodel.cn"],
    sources: [
      {
        url: "https://docs.bigmodel.cn/cn/guide/start/pricing",
        kind: "promo",
        note: "智谱开放平台定价页（多款模型限时免费）",
      },
      {
        url: "https://docs.bigmodel.cn/",
        kind: "listing",
        note: "开放文档首页：新模型条目",
        paths: ["/cn/guide/models/"],
      },
    ],
  },
  {
    id: "minimax",
    name: "MiniMax",
    brandColor: "#16161a",
    homepage: "https://www.minimaxi.com",
    claimHosts: ["minimaxi.com", "minimax.cn"],
    sources: [
      {
        url: "https://www.minimaxi.com/",
        kind: "listing",
        note: "官网博客/新闻列表",
        paths: ["^/(blog|news)/"],
      },
    ],
  },
  {
    id: "baidu",
    name: "文心一言 / 百度",
    brandColor: "#306eff",
    homepage: "https://yiyan.baidu.com",
    claimHosts: ["baidu.com"],
    sources: [
      {
        url: "https://cloud.baidu.com/product/wenxinworkshop",
        kind: "promo",
        note: "百度千帆大模型平台产品页（官网 yiyan.baidu.com 为 JS 空壳，改用千帆官方页）",
      },
    ],
  },
  {
    id: "tencent",
    name: "腾讯混元",
    brandColor: "#0052d9",
    homepage: "https://hunyuan.tencent.com",
    claimHosts: ["tencent.com"],
    sources: [
      {
        url: "https://cloud.tencent.com/product/hunyuan",
        kind: "listing",
        note: "腾讯云混元产品页：新模型卡片 + 页面句子（官网为 JS 空壳，改用腾讯云官方页）",
        paths: ["tokenhub/models/detail"],
        promo: true,
      },
    ],
  },
  {
    id: "mistral",
    name: "Mistral",
    brandColor: "#ff7000",
    homepage: "https://mistral.ai",
    claimHosts: ["mistral.ai"],
    sources: [
      {
        url: "https://mistral.ai/news/",
        kind: "listing",
        note: "官方新闻列表页（页面大，截断解析）",
        paths: ["^/news/"],
      },
    ],
  },
  {
    id: "meta",
    name: "Meta",
    brandColor: "#ffffff",
    homepage: "https://about.fb.com",
    claimHosts: ["fb.com", "meta.com"],
    newsFilter: "(\\bAI\\b|artificial intelligence|Llama|agent|model|Muse)",
    sources: [
      { url: "https://about.fb.com/news/feed/", kind: "rss", note: "Meta 官方新闻 RSS" },
    ],
  },
  {
    id: "nvidia",
    name: "NVIDIA",
    brandColor: "#76b900",
    homepage: "https://www.nvidia.com",
    claimHosts: ["nvidia.com"],
    sources: [
      { url: "https://blogs.nvidia.com/feed/", kind: "rss", note: "NVIDIA 官方博客 RSS" },
    ],
  },
  {
    id: "xai",
    name: "xAI Grok",
    brandColor: "#000000",
    homepage: "https://x.ai",
    claimHosts: ["x.ai"],
    sources: [
      {
        url: "https://docs.x.ai/developers/release-notes",
        kind: "changelog",
        note: "xAI 官方文档发布说明（x.ai 主站对抓取返回 403，改用官方文档站）",
      },
    ],
  },

  {
    id: "harness",
    name: "Harness",
    brandColor: "#5b21b6",
    homepage: "https://www.harness.io",
    claimHosts: ["harness.io"],
    sources: [],
  },
  {
    id: "other",
    name: "其他",
    brandColor: "#3a3a3f",
    homepage: "",
    claimHosts: [],
    sources: [],
  },
];
