/**
 * 数据源清单：19 家厂商的官方信息页与抓取策略。
 *
 * 规则：
 * - 只写确知的官方域名级地址；具体活动页路径不确定的标 TODO，接入前逐个核实，不编造。
 * - 只抓公开页面（官方博客、更新日志、定价/活动页、RSS），不抓登录墙后内容，遵守 robots。
 * - 每家厂商可配置多个 source：kind 决定抓取方式（rss 优先，page 需解析，api 有官方接口时用）。
 */

export interface SourceDef {
  /** 抓取地址（官方域名级；带 TODO 的为待核实占位） */
  url: string;
  kind: "rss" | "page" | "api";
  /** 抓取策略备注 */
  note: string;
}

export interface VendorDef {
  id: string;
  name: string;
  /** 品牌定色（全站统一） */
  brandColor: string;
  sources: SourceDef[];
}

export const VENDORS: VendorDef[] = [
  {
    id: "openai",
    name: "OpenAI / Codex",
    brandColor: "#0a0a0a",
    sources: [
      { url: "https://openai.com/news/", kind: "page", note: "官方新闻页；额度/重置活动多在此发布。TODO: 核实 RSS 地址" },
      { url: "https://help.openai.com/", kind: "page", note: "帮助中心，Codex 重置规则等以此为准" },
    ],
  },
  {
    id: "gemini",
    name: "Google Gemini",
    brandColor: "#1a73e8",
    sources: [
      { url: "https://blog.google/", kind: "rss", note: "Google 官方博客，Gemini 活动与免费层变化" },
      { url: "https://ai.google.dev/", kind: "page", note: "开发者文档，API 免费层额度规则" },
    ],
  },
  {
    id: "claude",
    name: "Anthropic Claude",
    brandColor: "#d97757",
    sources: [
      { url: "https://www.anthropic.com/news", kind: "page", note: "官方新闻页；限量重置活动多在此宣布" },
    ],
  },
  {
    id: "microsoft",
    name: "Microsoft",
    brandColor: "#f2f2f2",
    sources: [
      { url: "https://www.microsoft.com/en-us/microsoft-365/blog/", kind: "page", note: "Microsoft 365 博客，Copilot 相关活动。TODO: 核实 RSS" },
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    brandColor: "#111111",
    sources: [
      { url: "https://www.cursor.com/changelog", kind: "page", note: "更新日志，额度与计划变化" },
    ],
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    brandColor: "#24292f",
    sources: [
      { url: "https://github.blog/", kind: "rss", note: "GitHub 官方博客，Copilot 免费计划/学生计划" },
    ],
  },
  {
    id: "perplexity",
    name: "Perplexity",
    brandColor: "#20808d",
    sources: [
      { url: "https://www.perplexity.ai/hub/blog", kind: "page", note: "官方博客。TODO: 核实确切路径" },
    ],
  },
  {
    id: "kimi",
    name: "Kimi / Moonshot",
    brandColor: "#000000",
    sources: [
      { url: "https://www.moonshot.cn/", kind: "page", note: "月之暗面官网；科研支持计划等活动入口。TODO: 核实活动页路径" },
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    brandColor: "#0b3d91",
    sources: [
      { url: "https://www.deepseek.com/", kind: "page", note: "官网；API 新用户额度规则见开放平台文档。TODO: 核实文档路径" },
    ],
  },
  {
    id: "doubao",
    name: "豆包",
    brandColor: "#3370ff",
    sources: [
      { url: "https://www.volcengine.com/", kind: "page", note: "火山引擎（豆包大模型协作奖励计划）。TODO: 核实活动页路径" },
    ],
  },
  {
    id: "qwen",
    name: "通义千问",
    brandColor: "#6c3ce9",
    sources: [
      { url: "https://bailian.console.aliyun.com/", kind: "page", note: "阿里云百炼（每模型免费 tokens 规则）。TODO: 核实公开文档路径" },
    ],
  },
  {
    id: "glm",
    name: "智谱 GLM",
    brandColor: "#3859ff",
    sources: [
      { url: "https://open.bigmodel.cn/", kind: "page", note: "智谱开放平台，限时折扣与免费额度。TODO: 核实活动页路径" },
    ],
  },
  {
    id: "minimax",
    name: "MiniMax",
    brandColor: "#111111",
    sources: [
      { url: "https://www.minimaxi.com/", kind: "page", note: "官网。TODO: 核实开放平台活动路径" },
    ],
  },
  {
    id: "ernie",
    name: "文心一言",
    brandColor: "#315efb",
    sources: [
      { url: "https://yiyan.baidu.com/", kind: "page", note: "文心一言官网。TODO: 核实千帆平台活动路径" },
    ],
  },
  {
    id: "hunyuan",
    name: "腾讯混元",
    brandColor: "#0052d9",
    sources: [
      { url: "https://hunyuan.tencent.com/", kind: "page", note: "腾讯混元官网。TODO: 核实活动页路径" },
    ],
  },
  {
    id: "mistral",
    name: "Mistral",
    brandColor: "#ff7000",
    sources: [
      { url: "https://mistral.ai/news/", kind: "page", note: "官方新闻页；无公开领取页的活动回退到来源页" },
    ],
  },
  {
    id: "meta",
    name: "Meta",
    brandColor: "#0082fb",
    sources: [
      { url: "https://about.fb.com/news/", kind: "rss", note: "Meta 官方新闻，Llama 相关发布" },
    ],
  },
  {
    id: "nvidia",
    name: "NVIDIA",
    brandColor: "#76b900",
    sources: [
      { url: "https://blogs.nvidia.com/", kind: "rss", note: "NVIDIA 官方博客，开发者计划与免费资源" },
    ],
  },
  {
    id: "grok",
    name: "xAI Grok",
    brandColor: "#000000",
    sources: [
      { url: "https://x.ai/news", kind: "page", note: "xAI 官方新闻页。TODO: 核实确切路径" },
    ],
  },
];
