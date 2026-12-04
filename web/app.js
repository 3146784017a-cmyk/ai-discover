/* AI Discover 网站前端：与空间版 App.tsx 逐项对齐（结构/数值/手势/文案均取自空间源码）。
   数据契约与空间 getRadar 一致，见 worker/src/index.ts。 */

"use strict";

/* ===== 常量（空间源码原值） ===== */

const KIND_LABEL = {
  free_credit: "免费额度",
  trial: "免费试用",
  student: "学生优惠",
  discount: "折扣",
  event: "限时活动",
};

const LEVELS = [
  { min: 0, name: "薅羊毛新手", next: 30 },
  { min: 30, name: "见习猎手", next: 80 },
  { min: 80, name: "福利猎人", next: 150 },
  { min: 150, name: "鸡蛋大亨", next: 300 },
  { min: 300, name: "雷达站长", next: Infinity },
];

const TAB_ORDER = ["radar", "calendar", "news", "mine"];
const TAB_TITLES = { radar: "今日精选", calendar: "重置日历", news: "AI 大事", mine: "我的蛋仓" };
const WEEKDAY_LABELS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const SCAN_STAGES = ["正在扫描厂商动态…", "正在核查额度与活动…", "正在整理 AI 大事…", "正在去重写入…"];

const BTN_PRIMARY = "btn-base btn-claim";
/* 次级按钮成套高对比玻璃胶囊（2026-12-03）：厂商色面上统一中性玻璃底，
   深色面=高不透明度白玻璃+深字，浅色面=深色玻璃+白字；语义色只进图标。
   旧版各按钮一个半透明同色系底（蓝字压蓝底等）在厂商面板上融进背景。 */
const BTN_HC = "btn-base btn-hc";
const BTN_HC_DARK = "btn-base btn-hc-on-dark";
/* 次级按钮玻璃档位：浅色面深玻璃 / 深色面白玻璃 / 近黑面（Kimi/OpenAI 等）加深一档白玻璃保文字对比 */
function hcClass(theme) {
  if (!theme.dark) return BTN_HC;
  return theme.deep ? `${BTN_HC_DARK} is-deep` : BTN_HC_DARK;
}
const BTN_RESTORE = "btn-base btn-restore";
const BTN_READALL = "btn-base btn-readall";
const BTN_DARK_SOLID = "btn-base btn-dark-solid";

const STAR_PATH = "M12 3.4l2.62 5.31 5.86.85-4.24 4.13 1 5.84L12 16.77l-5.24 2.76 1-5.84L3.52 9.56l5.86-.85L12 3.4z";
const BOLT_PATH = "M13 2 L4.5 13.5 H11 L9.8 22 L19 9.8 H12.6 Z";
const CHECK_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M4.5 12.8 L9.8 18 L19.5 6.8" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CLOCK_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M12 7.4 V12 L15.6 14.2" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SPARK_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M12 2.2 L14.1 9.9 L21.8 12 L14.1 14.1 L12 21.8 L9.9 14.1 L2.2 12 L9.9 9.9 Z" fill="currentColor"/></svg>`;
function starIco(on) {
  return `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="${STAR_PATH}" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>`;
}
const ICO_CHECK = `<span class="btn-ico btn-ico-check">${CHECK_SVG}</span>`;
const ICO_CLOCK = `<span class="btn-ico btn-ico-clock">${CLOCK_SVG}</span>`;
const ICO_ASK = `<span class="btn-ico btn-ico-ask">${SPARK_SVG}</span>`;

/* ===== 厂商品牌（BRANDS / 图标 path / 定色卡，空间源码原值） ===== */

const BRAND_ICON_PATHS = {
  openai: "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z",
  anthropic: "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z",
  cursor: "M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23",
  github: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
  perplexity: "M22.3977 7.0896h-2.3106V.0676l-7.5094 6.3542V.1577h-1.1554v6.1966L4.4904 0v7.0896H1.6023v10.3976h2.8882V24l6.932-6.3591v6.2005h1.1554v-6.0469l6.9318 6.1807v-6.4879h2.8882V7.0896zm-3.4657-4.531v4.531h-5.355l5.355-4.531zm-13.2862.0676 4.8691 4.4634H5.6458V2.6262zM2.7576 16.332V8.245h7.8476l-6.1149 6.1147v1.9723H2.7576zm2.8882 5.0404v-3.8852h.0001v-2.6488l5.7763-5.7764v7.0111l-5.7764 5.2993zm12.7086.0248-5.7766-5.1509V9.0618l5.7766 5.7766v6.5588zm2.8882-5.0652h-1.733v-1.9723L13.3948 8.245h7.8478v8.087z",
  meta: "M6.915 4.03c-1.968 0-3.683 1.28-4.871 3.113C.704 9.208 0 11.883 0 14.449c0 .706.07 1.369.21 1.973a6.624 6.624 0 0 0 .265.86 5.297 5.297 0 0 0 .371.761c.696 1.159 1.818 1.927 3.593 1.927 1.497 0 2.633-.671 3.965-2.444.76-1.012 1.144-1.626 2.663-4.32l.756-1.339.186-.325c.061.1.121.196.183.3l2.152 3.595c.724 1.21 1.665 2.556 2.47 3.314 1.046.987 1.992 1.22 3.06 1.22 1.075 0 1.876-.355 2.455-.843a3.743 3.743 0 0 0 .81-.973c.542-.939.861-2.127.861-3.745 0-2.72-.681-5.357-2.084-7.45-1.282-1.912-2.957-2.93-4.716-2.93-1.047 0-2.088.467-3.053 1.308-.652.57-1.257 1.29-1.82 2.05-.69-.875-1.335-1.547-1.958-2.056-1.182-.966-2.315-1.303-3.454-1.303zm10.16 2.053c1.147 0 2.188.758 2.992 1.999 1.132 1.748 1.647 4.195 1.647 6.4 0 1.548-.368 2.9-1.839 2.9-.58 0-1.027-.23-1.664-1.004-.496-.601-1.343-1.878-2.832-4.358l-.617-1.028a44.908 44.908 0 0 0-1.255-1.98c.07-.109.141-.224.211-.327 1.12-1.667 2.118-2.602 3.358-2.602zm-10.201.553c1.265 0 2.058.791 2.675 1.446.307.327.737.871 1.234 1.579l-1.02 1.566c-.757 1.163-1.882 3.017-2.837 4.338-1.191 1.649-1.81 1.817-2.486 1.817-.524 0-1.038-.237-1.383-.794-.263-.426-.464-1.13-.464-2.046 0-2.221.63-4.535 1.66-6.088.454-.687.964-1.226 1.533-1.533a2.264 2.264 0 0 1 1.088-.285z",
  mistral: "M17.143 3.429v3.428h-3.429v3.429h-3.428V6.857H6.857V3.43H3.43v13.714H0v3.428h10.286v-3.428H6.857v-3.429h3.429v3.429h3.429v-3.429h3.428v3.429h-3.428v3.428H24v-3.428h-3.43V3.429z",
  nvidia: "M8.948 8.798v-1.43a6.7 6.7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964c-.37 0-.733-.035-1.095-.097v1.325c.3.035.61.062.91.062 3.957 0 6.82-2.023 9.593-4.408.459.371 2.34 1.263 2.73 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936z",
  moonshot: "M21.765.351C22.998.351 24 1.353 24 2.586S22.998 4.82 21.765 4.82h-1.974c-.15 0-.26-.12-.26-.26V2.586A2.237 2.237 0 0 1 21.765.35M9.41 13.388l8.447-8.377c.16-.16.07-.471-.14-.471h-4.55s-.1.02-.14.06l-9.099 9.029c-.14.14-.35.02-.35-.21V4.81c0-.15-.1-.27-.221-.27H.22c-.12 0-.22.12-.22.27v18.57c0 .15.1.27.22.27h3.137c.12 0 .22-.12.22-.27v-3.79c0-.08.03-.16.08-.21l2.826-2.796c.07-.07.16-.08.241-.03l7.546 5.551a8.9 8.9 0 0 0 4.018 1.493c.12.01.23-.11.23-.27V19.76c0-.14-.08-.25-.19-.26a5.8 5.8 0 0 1-2.355-.942l-6.533-4.73c-.14-.09-.15-.32-.03-.441",
  deepseek: "M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45",
  qwen: "M23.919 14.545 20.817 9.17l1.47-2.544a.56.56 0 0 0 0-.566l-1.633-2.83a.57.57 0 0 0-.49-.283h-6.207L12.487.402a.57.57 0 0 0-.49-.284H8.732a.56.56 0 0 0-.49.284L5.139 5.775h-2.94a.56.56 0 0 0-.49.284L.077 8.887a.56.56 0 0 0 0 .567L3.18 14.83l-1.47 2.545a.56.56 0 0 0 0 .566l1.634 2.83a.57.57 0 0 0 .49.283h6.205l1.47 2.545a.57.57 0 0 0 .49.284h3.266a.57.57 0 0 0 .49-.284l3.104-5.375h2.94a.57.57 0 0 0 .49-.283l1.634-2.828a.55.55 0 0 0-.004-.568M8.733.686l1.634 2.828-1.634 2.828H21.8L20.164 9.17H7.425L5.63 6.06Zm1.306 19.801-6.205-.002 1.634-2.83h3.265L2.201 6.344h3.267q3.182 5.517 6.367 11.032zm10.124-5.66L18.53 12l-6.532 11.315-1.634-2.83c2.129-3.673 4.25-7.351 6.373-11.028h3.592l3.102 5.374z",
  minimax: "M11.43 3.92a.86.86 0 1 0-1.718 0v14.236a1.999 1.999 0 0 1-3.997 0V9.022a.86.86 0 1 0-1.718 0v3.87a1.999 1.999 0 0 1-3.997 0V11.49a.57.57 0 0 1 1.139 0v1.404a.86.86 0 0 0 1.719 0V9.022a1.999 1.999 0 0 1 3.997 0v9.134a.86.86 0 0 0 1.719 0V3.92a1.998 1.998 0 1 1 3.996 0v11.788a.57.57 0 1 1-1.139 0zm10.572 3.105a2 2 0 0 0-1.999 1.997v7.63a.86.86 0 0 1-1.718 0V3.923a1.999 1.999 0 0 0-3.997 0v16.16a.86.86 0 0 1-1.719 0V18.08a.57.57 0 1 0-1.138 0v2a1.998 1.998 0 0 0 3.996 0V3.92a.86.86 0 0 1 1.719 0v12.73a1.999 1.999 0 0 0 3.996 0V9.023a.86.86 0 1 1 1.72 0v6.686a.57.57 0 0 0 1.138 0V9.022a2 2 0 0 0-1.998-1.997",
  baidu: "M9.154 0C7.71 0 6.54 1.658 6.54 3.707c0 2.051 1.171 3.71 2.615 3.71 1.446 0 2.614-1.659 2.614-3.71C11.768 1.658 10.6 0 9.154 0zm7.025.594C14.86.58 13.347 2.589 13.2 3.927c-.187 1.745.25 3.487 2.179 3.735 1.933.25 3.175-1.806 3.422-3.364.252-1.555-.995-3.364-2.362-3.674a1.218 1.218 0 0 0-.261-.03zM3.582 5.535a2.811 2.811 0 0 0-.156.008c-2.118.19-2.428 3.24-2.428 3.24-.287 1.41.686 4.425 3.297 3.864 2.617-.561 2.262-3.68 2.183-4.362-.125-1.018-1.292-2.773-2.896-2.75zm16.534 1.753c-2.308 0-2.617 2.119-2.617 3.616 0 1.43.121 3.425 2.988 3.362 2.867-.063 2.553-3.238 2.553-3.988 0-.745-.62-2.99-2.924-2.99zm-8.264 2.478c-1.424.014-2.708.925-3.323 1.947-1.118 1.868-2.863 3.05-3.112 3.363-.25.309-3.61 2.116-2.864 5.42.746 3.301 3.365 3.237 3.365 3.237s1.93.19 4.171-.31c2.24-.495 4.17.123 4.17.123s5.233 1.748 6.665-1.616c1.43-3.364-.808-5.109-.808-5.109s-2.99-2.306-4.736-4.798c-1.072-1.665-2.348-2.268-3.528-2.257zm-2.234 3.84l1.542.024v8.197H7.758c-1.47-.291-2.055-1.292-2.13-1.462-.072-.173-.488-.976-.268-2.343.635-2.049 2.447-2.196 2.447-2.196h1.81zm3.964 2.39v3.881c.096.413.612.488.612.488h1.614v-4.343h1.689v5.782h-3.915c-1.517-.39-1.59-1.465-1.59-1.465v-4.317zm-5.458 1.147c-.66.197-.978.708-1.05.928-.076.22-.247.78-.1 1.269.294 1.095 1.248 1.144 1.248 1.144h1.37v-3.34z",
};

const GOOGLE_G_PATHS = [
  { d: "M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z", fill: "#4285F4" },
  { d: "M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z", fill: "#34A853" },
  { d: "M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z", fill: "#FBBC05" },
  { d: "M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z", fill: "#EA4335" },
];

const GEMINI_PATH = "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81";

const BRAND_PALETTE = ["#5e5ce6", "#bf5af2", "#ff6482", "#ff9f0a", "#30d158", "#64d2ff"];
const BRANDS = {
  openai: { bg: "#000000", fg: "#ffffff", glyph: "O", accent: "#26262b", icon: "openai" },
  google: { bg: "#ffffff", fg: "#3c4043", glyph: "G", accent: "#4285f4", icon: "google" },
  anthropic: { bg: "#d97757", fg: "#ffffff", glyph: "A", accent: "#d97757", icon: "anthropic" },
  xai: { bg: "#000000", fg: "#ffffff", glyph: "X", accent: "#86868b" },
  microsoft: { bg: "#ffffff", fg: "#3c4043", glyph: "M", accent: "#0067b8", icon: "microsoft" },
  perplexity: { bg: "#20808d", fg: "#ffffff", glyph: "P", accent: "#20808d", icon: "perplexity" },
  cursor: { bg: "#000000", fg: "#ffffff", glyph: "C", accent: "#5e5ce6", icon: "cursor" },
  github: { bg: "#24292f", fg: "#ffffff", glyph: "G", accent: "#24292f", icon: "github" },
  mistral: { bg: "#ff7000", fg: "#ffffff", glyph: "M", accent: "#ff7000", icon: "mistral" },
  moonshot: { bg: "#000000", fg: "#ffffff", glyph: "K", accent: "#4d6fff", icon: "moonshot" },
  nvidia: { bg: "#76b900", fg: "#ffffff", glyph: "N", accent: "#76b900", icon: "nvidia" },
  meta: { bg: "#ffffff", fg: "#0082fb", glyph: "M", accent: "#0082fb", icon: "meta", iconColor: "#0082fb" },
  doubao: { bg: "#325ae4", fg: "#ffffff", glyph: "豆", accent: "#325ae4" },
  deepseek: { bg: "#4d6bfe", fg: "#ffffff", glyph: "D", accent: "#4d6bfe", icon: "deepseek" },
  qwen: { bg: "#6c3ce9", fg: "#ffffff", glyph: "Q", accent: "#6c3ce9", icon: "qwen" },
  zhipu: { bg: "#3859ff", fg: "#ffffff", glyph: "智", accent: "#3859ff" },
  minimax: { bg: "#16161a", fg: "#ffffff", glyph: "M", accent: "#f23f42", icon: "minimax" },
  baidu: { bg: "#306eff", fg: "#ffffff", glyph: "B", accent: "#306eff", icon: "baidu" },
  harness: { bg: "#5b21b6", fg: "#ffffff", glyph: "H", accent: "#7c3aed" },
  tencent: { bg: "#0052d9", fg: "#ffffff", glyph: "腾", accent: "#0052d9" },
};

const VENDOR_LABELS = {
  openai: "OpenAI / Codex",
  google: "Google Gemini",
  anthropic: "Anthropic Claude",
  xai: "xAI Grok",
  microsoft: "Microsoft Copilot",
  perplexity: "Perplexity",
  cursor: "Cursor",
  github: "GitHub Copilot",
  mistral: "Mistral",
  doubao: "豆包 / 字节跳动",
  deepseek: "DeepSeek",
  moonshot: "Kimi / Moonshot",
  qwen: "通义千问 Qwen",
  zhipu: "智谱 GLM",
  minimax: "MiniMax",
  baidu: "文心一言 / 百度",
  harness: "Harness",
  tencent: "腾讯混元",
  meta: "Meta",
  nvidia: "NVIDIA",
};

const VENDOR_THEMES = {
  openai: { key: "openai", dark: true, deep: true, bg: "linear-gradient(150deg, #070708 0%, #0e0e12 55%, #141319 100%)", glow: "#43434e", glow2: "#26262e", accent: "#c9c9d4", badgeBg: "rgba(255,255,255,0.16)", badgeBorder: "rgba(255,255,255,0.40)", solid: "#000000", onSolid: "#ffffff" },
  google: { key: "google", dark: true, bg: "linear-gradient(138deg, #081f52 0%, #113788 52%, #1b4eb7 100%)", glow: "#4285f4", glow2: "#32ade6", accent: "#9cc2ff", badgeBg: "rgba(66,133,244,0.32)", badgeBorder: "rgba(156,194,255,0.65)", solid: "#1a56db", onSolid: "#ffffff" },
  anthropic: { key: "anthropic", dark: true, bg: "linear-gradient(150deg, #53220f 0%, #763519 55%, #813c1b 100%)", glow: "#d97757", glow2: "#ffb340", accent: "#ffb38a", badgeBg: "rgba(217,119,87,0.30)", badgeBorder: "rgba(255,179,138,0.62)", solid: "#d97757", onSolid: "#1d1d1f" },
  microsoft: { key: "microsoft", dark: false, bg: "linear-gradient(150deg, #ffffff 0%, #eef3fa 60%, #e0eaf8 100%)", glow: "#00a4ef", glow2: "#7fba00", accent: "#0067b8", badgeBg: "#0067b8", badgeBorder: "#0067b8", solid: "#ffffff", onSolid: "#1d1d1f" },
  cursor: { key: "cursor", dark: true, deep: true, bg: "linear-gradient(150deg, #0a0a0c 0%, #17171c 55%, #232329 100%)", glow: "#5e5ce6", glow2: "#3a3a44", accent: "#b9b9ff", badgeBg: "rgba(94,92,230,0.30)", badgeBorder: "rgba(185,185,255,0.55)", solid: "#17171c", onSolid: "#ffffff" },
  github: { key: "github", dark: true, bg: "linear-gradient(150deg, #0d1117 0%, #1c2128 55%, #2d333b 100%)", glow: "#57606a", glow2: "#24292f", accent: "#9ecbff", badgeBg: "rgba(255,255,255,0.14)", badgeBorder: "rgba(255,255,255,0.35)", solid: "#24292f", onSolid: "#ffffff" },
  moonshot: { key: "moonshot", dark: true, deep: true, bg: "linear-gradient(150deg, #070708 0%, #0e0e12 55%, #141319 100%)", glow: "#4d6fff", glow2: "#23232e", accent: "#9db4ff", badgeBg: "rgba(77,111,255,0.28)", badgeBorder: "rgba(157,180,255,0.55)", solid: "#000000", onSolid: "#ffffff" },
  deepseek: { key: "deepseek", dark: true, bg: "linear-gradient(138deg, #081233 0%, #14296b 52%, #2b4acb 100%)", glow: "#4d6bfe", glow2: "#32ade6", accent: "#a3b8ff", badgeBg: "rgba(77,107,254,0.30)", badgeBorder: "rgba(163,184,255,0.60)", solid: "#2b4acb", onSolid: "#ffffff" },
  doubao: { key: "doubao", dark: true, bg: "linear-gradient(138deg, #141a4e 0%, #302f68 52%, #325ae4 100%)", glow: "#325ae4", glow2: "#7c5cff", accent: "#aebfff", badgeBg: "rgba(50,90,228,0.32)", badgeBorder: "rgba(174,191,255,0.60)", solid: "#325ae4", onSolid: "#ffffff" },
  qwen: { key: "qwen", dark: true, bg: "linear-gradient(138deg, #1d0b3d 0%, #3d1470 52%, #6c3ce9 100%)", glow: "#8b5cf6", glow2: "#bf5af2", accent: "#cdb2ff", badgeBg: "rgba(108,60,233,0.32)", badgeBorder: "rgba(205,178,255,0.60)", solid: "#6c3ce9", onSolid: "#ffffff" },
  zhipu: { key: "zhipu", dark: true, bg: "linear-gradient(138deg, #0b2050 0%, #113788 52%, #1b4eb7 100%)", glow: "#3859ff", glow2: "#32ade6", accent: "#a8c0ff", badgeBg: "rgba(56,89,255,0.30)", badgeBorder: "rgba(168,192,255,0.60)", solid: "#3859ff", onSolid: "#ffffff" },
  minimax: { key: "minimax", dark: true, deep: true, bg: "linear-gradient(150deg, #0a0a0c 0%, #16161a 55%, #1f1f24 100%)", glow: "#f23f42", glow2: "#3a3a44", accent: "#ff9d97", badgeBg: "rgba(242,63,66,0.26)", badgeBorder: "rgba(255,157,151,0.55)", solid: "#16161a", onSolid: "#ffffff" },
  baidu: { key: "baidu", dark: true, bg: "linear-gradient(138deg, #081f4d 0%, #113788 52%, #306eff 100%)", glow: "#306eff", glow2: "#32ade6", accent: "#a8c8ff", badgeBg: "rgba(48,110,255,0.30)", badgeBorder: "rgba(168,200,255,0.60)", solid: "#306eff", onSolid: "#ffffff" },
  tencent: { key: "tencent", dark: true, bg: "linear-gradient(138deg, #041f4d 0%, #0e3078 52%, #0052d9 100%)", glow: "#0052d9", glow2: "#00a4ef", accent: "#9cc8ff", badgeBg: "rgba(0,82,217,0.32)", badgeBorder: "rgba(156,200,255,0.60)", solid: "#0052d9", onSolid: "#ffffff" },
  mistral: { key: "mistral", dark: true, bg: "linear-gradient(138deg, #331a00 0%, #7a3c00 52%, #e85d00 100%)", glow: "#ff7000", glow2: "#ffb340", accent: "#ffc46b", badgeBg: "rgba(255,112,0,0.30)", badgeBorder: "rgba(255,196,107,0.62)", solid: "#ff7000", onSolid: "#1d1d1f" },
  harness: { key: "harness", dark: true, bg: "linear-gradient(138deg, #170a33 0%, #2c1160 52%, #5b21b6 100%)", glow: "#7c3aed", glow2: "#4c1d95", accent: "#c4a5ff", badgeBg: "rgba(124,58,237,0.30)", badgeBorder: "rgba(196,165,255,0.58)", solid: "#5b21b6", onSolid: "#ffffff" },
  xai: { key: "xai", dark: true, bg: "linear-gradient(150deg, #050506 0%, #101013 55%, #1a1a1f 100%)", glow: "#3f3f46", glow2: "#26262b", accent: "#d4d4d8", badgeBg: "rgba(255,255,255,0.15)", badgeBorder: "rgba(255,255,255,0.38)", solid: "#000000", onSolid: "#ffffff" },
  perplexity: { key: "perplexity", dark: true, bg: "linear-gradient(138deg, #04252b 0%, #0a4048 52%, #20808d 100%)", glow: "#20808d", glow2: "#32ade6", accent: "#8adbe8", badgeBg: "rgba(32,128,141,0.32)", badgeBorder: "rgba(138,219,232,0.58)", solid: "#20808d", onSolid: "#ffffff" },
  nvidia: { key: "nvidia", dark: true, bg: "linear-gradient(138deg, #0f2400 0%, #24470a 52%, #4c7a10 100%)", glow: "#76b900", glow2: "#30d158", accent: "#b8e986", badgeBg: "rgba(118,185,0,0.28)", badgeBorder: "rgba(184,233,134,0.58)", solid: "#76b900", onSolid: "#1a2e00" },
  meta: { key: "meta", dark: true, bg: "linear-gradient(138deg, #04163a 0%, #0a3a8a 52%, #0082fb 100%)", glow: "#0082fb", glow2: "#32ade6", accent: "#9cc8ff", badgeBg: "rgba(0,130,251,0.30)", badgeBorder: "rgba(156,200,255,0.60)", solid: "#0082fb", onSolid: "#1d1d1f" },
  other: { key: "other", dark: true, bg: "linear-gradient(150deg, #101014 0%, #1b1b21 55%, #26262e 100%)", glow: "#48484f", glow2: "#32323a", accent: "#c7c7cc", badgeBg: "rgba(255,255,255,0.14)", badgeBorder: "rgba(255,255,255,0.32)", solid: "#3a3a3f", onSolid: "#ffffff" },
};

/* ===== 工具函数（空间源码同名同逻辑） ===== */

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtDateTime(ms) {
  if (ms == null) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

function fmtDate(ms) {
  /* 无日期（null/0/非法）返回空串，绝不格式化成 1970/1/1 */
  if (ms == null || !(ms > 0)) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).format(d);
}

function domainOf(url) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function fmtCountdown(ms) {
  if (ms <= 0) return "已到期";
  const totalMin = Math.floor(ms / 60000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分钟`;
}

function tzParts(tz, date) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const parts = dtf.formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
  return { y: Number(get("year")), m: Number(get("month")), d: Number(get("day")), weekday: get("weekday") };
}

function tzOffsetMs(tz, date) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function zonedMidnightUtc(tz, y, m, d) {
  const guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  const off = tzOffsetMs(tz, new Date(guess));
  return guess - off;
}

function nextResetMs(reset, now) {
  const tz = reset.tz || "Asia/Shanghai";
  const p = tzParts(tz, new Date(now));
  if (reset.cycle === "daily") {
    return zonedMidnightUtc(tz, p.y, p.m, p.d + 1);
  }
  if (reset.cycle === "weekly") {
    const order = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const idx = order.indexOf(p.weekday);
    const delta = ((8 - idx) % 7) || 7;
    return zonedMidnightUtc(tz, p.y, p.m, p.d + delta);
  }
  if (reset.cycle === "monthly") {
    return zonedMidnightUtc(tz, p.y, p.m + 1, 1);
  }
  return null;
}

function nextScanMs(now) {
  const tz = "Asia/Shanghai";
  const p = tzParts(tz, new Date(now));
  const todayNoon = zonedMidnightUtc(tz, p.y, p.m, p.d) + 12 * 3600 * 1000;
  if (now < todayNoon) return todayNoon;
  return zonedMidnightUtc(tz, p.y, p.m, p.d + 1) + 12 * 3600 * 1000;
}

function brandFor(vendor, label = "") {
  const hit = BRANDS[vendor];
  if (hit) return hit;
  const s = vendor || label || "other";
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const color = BRAND_PALETTE[h % BRAND_PALETTE.length] ?? "#5e5ce6";
  return { bg: color, fg: "#ffffff", glyph: (label || vendor || "?").slice(0, 1).toUpperCase(), accent: color };
}

function brandKeyForLabel(label) {
  const l = String(label ?? "").toLowerCase();
  if (l.includes("github")) return "github";
  if (l.includes("google") || l.includes("gemini")) return "google";
  if (l.includes("openai") || l.includes("chatgpt") || l.includes("codex")) return "openai";
  if (l.includes("anthropic") || l.includes("claude")) return "anthropic";
  if (l.includes("moonshot") || l.includes("kimi")) return "moonshot";
  if (l.includes("deepseek")) return "deepseek";
  if (l.includes("豆包") || l.includes("doubao") || l.includes("字节")) return "doubao";
  if (l.includes("通义") || l.includes("千问") || l.includes("qwen") || l.includes("百炼")) return "qwen";
  if (l.includes("智谱") || l.includes("glm") || l.includes("zhipu") || l.includes("autoclaw") || l.includes("z.ai")) return "zhipu";
  if (l.includes("腾讯") || l.includes("混元") || l.includes("tokenhub") || l.includes("tencent")) return "tencent";
  if (l.includes("minimax")) return "minimax";
  if (l.includes("文心") || l.includes("百度") || l.includes("baidu")) return "baidu";
  if (l.includes("harness")) return "harness";
  if (l.includes("cursor")) return "cursor";
  if (l.includes("perplexity")) return "perplexity";
  if (l.includes("xai") || l.includes("grok")) return "xai";
  if (l.includes("microsoft") || l.includes("copilot")) return "microsoft";
  if (l.includes("meta")) return "meta";
  if (l.includes("mistral")) return "mistral";
  if (l.includes("nvidia")) return "nvidia";
  return "other";
}

function dealBrand(deal) {
  const text = `${deal.title ?? ""} ${deal.vendor_label} ${deal.source_name ?? ""}`;
  const direct = BRANDS[deal.vendor];
  let brand;
  if (direct) {
    brand = direct;
  } else {
    const key = brandKeyForLabel(text);
    brand = BRANDS[key] ?? brandFor(deal.vendor, deal.vendor_label);
  }
  if (/gemini/i.test(text) && brand.icon === "google") {
    return { ...brand, icon: "gemini" };
  }
  return brand;
}

function dealVendorLabel(deal) {
  const raw = (deal.vendor_label ?? "").trim();
  if (raw && raw !== "其他") return raw;
  const key = brandKeyForLabel(`${deal.title ?? ""} ${deal.source_name ?? ""} ${deal.vendor}`);
  return VENDOR_LABELS[key] ?? VENDOR_LABELS[deal.vendor] ?? (raw || "其他");
}

function newsVendorLabel(item) {
  const raw = (item.vendor_label ?? "").trim();
  if (raw && raw !== "其他") return raw;
  const key = brandKeyForLabel(`${item.title ?? ""} ${item.vendor_label}`);
  return VENDOR_LABELS[key] ?? raw;
}

function resetVendorLabel(reset) {
  const raw = (reset.vendor_label ?? "").trim();
  if (raw && raw !== "其他") return raw;
  const key = brandKeyForLabel(`${reset.service ?? ""} ${reset.vendor}`);
  return VENDOR_LABELS[key] ?? VENDOR_LABELS[reset.vendor] ?? (raw || "其他");
}

function vendorThemeForKey(key) {
  return VENDOR_THEMES[key] ?? VENDOR_THEMES.other;
}

function dealTheme(deal) {
  if (BRANDS[deal.vendor]) return vendorThemeForKey(deal.vendor);
  const key = brandKeyForLabel(`${deal.title ?? ""} ${deal.vendor_label} ${deal.source_name ?? ""}`);
  return vendorThemeForKey(key);
}

function newsTheme(item) {
  const raw = (item.vendor_label ?? "").trim();
  const key =
    raw && raw !== "其他"
      ? brandKeyForLabel(item.vendor_label)
      : brandKeyForLabel(`${item.title ?? ""} ${item.vendor_label}`);
  return vendorThemeForKey(key);
}

let geminiGid = 0;
function brandMark(brand, size, color) {
  if (brand.icon === "google") {
    const paths = GOOGLE_G_PATHS.map((p) => `<path d="${p.d}" fill="${p.fill}"/>`).join("");
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" style="display:block">${paths}</svg>`;
  }
  if (brand.icon === "microsoft") {
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" style="display:block"><rect x="0" y="0" width="11.408" height="11.408" fill="#f25022"/><rect x="12.594" y="0" width="11.408" height="11.408" fill="#7fba00"/><rect x="0" y="12.594" width="11.408" height="11.408" fill="#00a4ef"/><rect x="12.594" y="12.594" width="11.408" height="11.408" fill="#ffb900"/></svg>`;
  }
  if (brand.icon === "gemini") {
    const gid = `gem${++geminiGid}`;
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" style="display:block"><defs><linearGradient id="${gid}" x1="0%" y1="100%" x2="100%" y2="0%"><stop offset="0%" stop-color="#1ba0fb"/><stop offset="100%" stop-color="#a06bff"/></linearGradient></defs><path d="${GEMINI_PATH}" fill="${color ?? `url(#${gid})`}"/></svg>`;
  }
  const d = brand.icon ? BRAND_ICON_PATHS[brand.icon] : undefined;
  if (!d) return "";
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" style="display:block"><path d="${d}" fill="${color ?? brand.iconColor ?? brand.fg}"/></svg>`;
}

function vendorBlock(brand, size = 44) {
  const r = Math.round(size * 0.28);
  if (brand.icon) {
    const lightTile = brand.icon === "google" || brand.icon === "microsoft" || brand.icon === "meta";
    const geminiTile = brand.icon === "gemini";
    const bg = geminiTile
      ? "linear-gradient(135deg, #1a56db 0%, #4285f4 100%)"
      : lightTile
        ? "#ffffff"
        : brand.bg;
    const border = lightTile ? "border:1px solid rgba(60,60,67,0.14);" : "";
    return `<span class="vendor-block" style="width:${size}px;height:${size}px;border-radius:${r}px;background:${bg};${border}" aria-hidden="true">${brandMark(brand, Math.round(size * 0.64), geminiTile ? "#ffffff" : undefined)}</span>`;
  }
  return `<span class="vendor-block" style="width:${size}px;height:${size}px;border-radius:${r}px;background:${brand.bg};color:${brand.fg};font-size:${Math.round(size * 0.44)}px" aria-hidden="true">${esc(brand.glyph)}</span>`;
}

function cardX(label, dark, attrs) {
  return `<button type="button" class="card-x${dark ? " on-dark" : ""}" ${attrs} aria-label="${esc(label)}"><span class="card-x-dot" aria-hidden="true"><svg viewBox="0 0 12 12" width="12" height="12"><path d="M2.6 2.6 L9.4 9.4 M9.4 2.6 L2.6 9.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg></span></button>`;
}

function favBadge() {
  return `<span class="fav-badge" aria-label="已收藏"><svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path d="${STAR_PATH}" fill="currentColor"/></svg>已收藏</span>`;
}

/* 金色蛋图标（蛋仓等级卡，与空间版一致：金色渐变蛋 30px） */
function goldEggSvg(size = 30) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" style="display:block;flex:none"><defs><linearGradient id="goldEggGrad" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#ffe9a8"/><stop offset="45%" stop-color="#ffc93c"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient></defs><path d="M12 2.2c-3.4 0-6.8 5.4-6.8 10.1a6.8 6.8 0 0 0 13.6 0C18.8 7.6 15.4 2.2 12 2.2Z" fill="url(#goldEggGrad)"/><ellipse cx="9.2" cy="8.6" rx="1.7" ry="2.6" fill="rgba(255,255,255,0.55)" transform="rotate(-18 9.2 8.6)"/></svg>`;
}

function checkToggle(checked, ariaLabel, action, key) {
  return `<span class="check-toggle"><input type="checkbox" class="check-toggle-input" ${checked ? "checked" : ""} data-action="${action}" data-key="${esc(key)}" aria-label="${esc(ariaLabel)}"/><svg class="check-toggle-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.8 L10 17.4 L19 7.2"/></svg></span>`;
}

/* iOS 滑动开关（51×31，绿色开启态；蛋仓关注区与空间版一致） */
function iosSwitch(checked, ariaLabel, action, key) {
  return `<span class="ios-switch"><input type="checkbox" class="ios-switch-input" ${checked ? "checked" : ""} data-action="${action}" data-key="${esc(key)}" aria-label="${esc(ariaLabel)}"/><span class="ios-switch-knob" aria-hidden="true"></span></span>`;
}

/* 蛋仓关注列表的厂商集合与顺序（与空间版一致，共 19 家，含 Harness / 其他） */
const SPACE_VENDOR_ORDER = ["openai", "google", "anthropic", "xai", "microsoft", "perplexity", "cursor", "github", "mistral", "doubao", "deepseek", "moonshot", "qwen", "zhipu", "minimax", "baidu", "harness", "tencent", "other"];


/* ===== 状态 ===== */

const SWIPE_OPEN_EVENT = "ai-discover-swipe-open";
const SWIPE_ACTION_W = 92;
/* 吸附阈值 ≈ 吸附宽 40%（终验 #21/22：慢速短距滑动易回弹）；松手判定叠加速度投影，见 initSwipe */
const SWIPE_OPEN_THRESHOLD = 36;

const state = {
  data: null,
  loading: true,
  loadFailed: false,
  tab: "radar",
  tabDir: 1,
  sort: "deadline",
  vendorFilter: null,
  deferredVendor: null,
  showNormalNews: false,
  showExpired: false,
  showReadZone: false,
  keywordError: "",
  now: Date.now(),
  toast: "",
  undo: null,
  askPanel: null,
  askLeaving: false,
  detail: null,
  remindersLeaving: false,
  remindersOverride: false,
  resetOpen: new Set(),
  dealsExpanded: false,
  newsExpanded: false,
  scan: { phase: "idle", stage: 0, newCount: 0 },
};

let pollTimer = null;
let toastTimer = null;
let undoTimer = null;
let askFadeTimer = null;
let askCloseTimer = null;
let scanDoneTimer = null;
let scanStageTimer = null;
let scanBase = null;
let scanWasActive = false;
const followPending = new Map();
const followRollback = new Map();
let followTimer = null;
const subPending = new Map();
const subRollback = new Map();
let subTimer = null;

function isReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isExpired(deal) {
  return deal.expires_at != null && deal.expires_at < state.now;
}

/* ===== API ===== */

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/* 标题规范化（与后端 dedupeKey 同口径）：NFKC 折叠全角、去日期前缀、去空白/标点/符号 */
function normTitleKey(title) {
  return String(title ?? "")
    .normalize("NFKC")
    .replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*/, "")
    .replace(/^[A-Z][a-z]+ \d{1,2}, \d{4}\s*[·\-—:：]?\s*/, "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

function sourceHostOf(item) {
  try {
    return new URL(item.source_url || item.claim_link || "").hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/* 展示层去重兜底：同规范化标题且（同厂商或同来源站）的条目只留一条，
   保留信息更全的那条——扫描中途/后端残留重复时，列表与计数都不翻倍 */
function dedupeItems(items, bodyOf) {
  const groups = new Map();
  for (const item of items) {
    const k = normTitleKey(item.title);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(item);
  }
  const drop = new Set();
  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    const clusters = [];
    for (const item of group) {
      const host = sourceHostOf(item);
      const hit = clusters.find(
        (c) => c.some((x) => x.vendor === item.vendor || (host && sourceHostOf(x) === host)),
      );
      if (hit) hit.push(item);
      else clusters.push([item]);
    }
    for (const cluster of clusters) {
      if (cluster.length <= 1) continue;
      const best = [...cluster].sort(
        (a, b) => bodyOf(b).length - bodyOf(a).length || (a.discovered_at ?? 0) - (b.discovered_at ?? 0),
      )[0];
      for (const item of cluster) if (item !== best) drop.add(item);
    }
  }
  return items.filter((x) => !drop.has(x));
}

function normalizeData(payload) {
  /* cleared 条目永不展示（与空间服务端一致：清除后从数据里消失） */
  payload.deals = dedupeItems(
    (payload.deals ?? []).filter((d) => d.state !== "cleared"),
    (d) => d.description ?? "",
  );
  payload.news = dedupeItems(
    (payload.news ?? []).filter((n) => n.state !== "cleared"),
    (n) => n.summary ?? "",
  );
  return payload;
}

async function loadData() {
  state.loading = true;
  try {
    state.data = normalizeData(await api("/api/radar"));
    state.loadFailed = false;
    afterData();
  } catch {
    state.loadFailed = true;
  } finally {
    state.loading = false;
    render();
  }
}

async function refresh() {
  try {
    state.data = normalizeData(await api("/api/radar"));
    afterData();
  } catch {
    /* 静默 */
  }
  render();
}

function afterData() {
  const d = state.data;
  if (!d) return;
  /* 详情条目消失（被忽略/清除）时面板自动关闭 */
  if (state.detail) {
    const found =
      state.detail.type === "deal"
        ? d.deals.some((x) => x.id === state.detail.id)
        : d.news.some((x) => x.id === state.detail.id);
    if (!found) unmountSheet();
  }
  if (d.scan_in_progress) {
    scanWasActive = true;
    if (state.scan.phase !== "scanning" && state.scan.phase !== "failed") {
      state.scan.phase = "scanning";
    }
    startPolling();
  } else if (scanWasActive && state.scan.phase === "scanning") {
    scanWasActive = false;
    const total = d.deals.length + d.news.length;
    state.scan.newCount = scanBase ? Math.max(0, total - scanBase.total) : 0;
    if (d.scan_progress.partial) {
      state.scan.phase = "partial";
    } else {
      const changed =
        scanBase != null && d.last_scan_at != null && d.last_scan_at !== scanBase.lastScan;
      if (changed || scanBase == null) {
        state.scan.phase = "done";
        if (scanDoneTimer) clearTimeout(scanDoneTimer);
        scanDoneTimer = setTimeout(() => {
          state.scan.phase = "idle";
          render();
        }, 2400);
      } else {
        state.scan.phase = "idle";
      }
    }
    stopPolling();
  }
  syncScanStageTimer();
}

let lastDataFp = "";
function dataFingerprint(data) {
  const s = JSON.stringify(data ?? {});
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${h}:${s.length}`;
}
let pendingPollRender = false;
function deferredPollRender() {
  if (document.hidden || isInteractionBusy()) {
    if (!pendingPollRender) {
      pendingPollRender = true;
      const retry = () => {
        if (document.hidden || isInteractionBusy()) { setTimeout(retry, 600); return; }
        pendingPollRender = false;
        render();
      };
      setTimeout(retry, 600);
    }
    return;
  }
  render();
}
function startPolling() {
  if (pollTimer != null) return;
  pollTimer = setInterval(async () => {
    if (document.hidden) return;
    try {
      const fresh = normalizeData(await api("/api/radar"));
      const fp = dataFingerprint(fresh);
      if (fp === lastDataFp) return;
      lastDataFp = fp;
      state.data = fresh;
      afterData();
      deferredPollRender();
    } catch {
      /* 继续轮询 */
    }
  }, 4000);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.data) loadData();
});

function stopPolling() {
  if (pollTimer != null) clearInterval(pollTimer);
  pollTimer = null;
}

function syncScanStageTimer() {
  if (state.scan.phase === "scanning") {
    if (scanStageTimer == null) {
      scanStageTimer = setInterval(() => {
        state.scan.stage += 1;
        const el = document.getElementById("scan-sub");
        if (el && state.data) el.textContent = scanSubText();
      }, 2600);
    }
  } else if (scanStageTimer != null) {
    clearInterval(scanStageTimer);
    scanStageTimer = null;
  }
}

function scanSubText() {
  const d = state.data;
  const phase = state.scan.phase;
  if (phase === "done") return "结果已更新到下面";
  if (phase === "failed") return "网络或服务异常，再试一次";
  if (phase === "partial")
    return `未完成：${(d?.scan_progress.pending_labels ?? []).join("、") || "个别来源"} · 已到达的结果已上屏`;
  if (phase === "scanning") {
    const p = d?.scan_progress;
    const stage = SCAN_STAGES[state.scan.stage % SCAN_STAGES.length];
    /* 首帧防矛盾：本地已进入扫描但后端新会话还没回传时，进度按 0 组算，
       不沿用上一轮的 4/4（否则会出现「已完成 4/4 组 · 正在扫描」） */
    const total = p && p.total > 0 ? p.total : 4;
    const done = p && p.active ? p.done : 0;
    return `已完成 ${done}/${total} 组 · ${stage}`;
  }
  return d?.last_scan_at != null ? `上次扫描 ${fmtDateTime(d.last_scan_at)}` : "点一下，雷达立刻联网核查";
}

async function startScan() {
  if (state.scan.phase === "scanning") return;
  if (scanDoneTimer) clearTimeout(scanDoneTimer);
  scanBase = {
    total: (state.data?.deals.length ?? 0) + (state.data?.news.length ?? 0),
    lastScan: state.data?.last_scan_at ?? null,
  };
  state.scan.phase = "scanning";
  state.scan.stage = 0;
  /* 本地进度清零：新会话回传前显示 0/4 进行中，不沿用上一轮完成态 */
  if (state.data?.scan_progress) {
    state.data.scan_progress = {
      ...state.data.scan_progress,
      active: true,
      finished: false,
      done: 0,
      groups: (state.data.scan_progress.groups ?? []).map((g) => ({ ...g, done: false })),
    };
  }
  syncScanStageTimer();
  render();
  try {
    const res = await api("/api/scan", {});
    if (!res.started) throw new Error("not started");
    startPolling();
    refresh();
  } catch {
    state.scan.phase = "failed";
    syncScanStageTimer();
    render();
  }
}

async function cancelScan() {
  try {
    await api("/api/scan/cancel", {});
    scanWasActive = false;
    state.scan.phase = "idle";
    showToast("已取消扫描，先到的结果已经保留在列表里");
  } catch {
    showToast("取消没成功，再试一次");
  }
  syncScanStageTimer();
  await refresh();
}

async function retryScan() {
  try {
    const res = await api("/api/scan/retry", {});
    if (res.started) {
      scanBase = {
        total: (state.data?.deals.length ?? 0) + (state.data?.news.length ?? 0),
        lastScan: state.data?.last_scan_at ?? null,
      };
      state.scan.phase = "scanning";
      state.scan.stage = 0;
      syncScanStageTimer();
      startPolling();
    } else {
      state.scan.phase = "idle";
    }
  } catch {
    showToast("重试没启动成功，再试一次");
  }
  await refresh();
}

/* ===== 派生（与空间 App 同口径） ===== */

function derived() {
  const data = state.data;
  const now = state.now;
  if (!data) return null;
  const d = {};
  d.visibleDeals = data.deals.filter((x) => data.follows[x.vendor] !== false);
  const pending = d.visibleDeals.filter((x) => !isExpired(x) && x.state === "pending");
  const sorted = [...pending];
  if (state.sort === "deadline") {
    sorted.sort((a, b) => (a.expires_at ?? Infinity) - (b.expires_at ?? Infinity) || b.points - a.points);
  } else if (state.sort === "value") {
    sorted.sort((a, b) => b.points - a.points);
  } else {
    sorted.sort((a, b) => b.discovered_at - a.discovered_at);
  }
  d.pendingDeals = sorted;
  d.snoozedDeals = d.visibleDeals.filter((x) => !isExpired(x) && x.state === "snoozed");
  d.claimedDeals = d.visibleDeals.filter((x) => x.state === "claimed");
  d.dismissedDeals = d.visibleDeals.filter((x) => x.state === "dismissed");
  d.expiredDeals = d.visibleDeals.filter((x) => isExpired(x) && x.state !== "claimed" && x.state !== "read");
  d.readDeals = d.visibleDeals.filter((x) => x.state === "read").sort((a, b) => (b.read_at ?? 0) - (a.read_at ?? 0));
  d.urgentDeals = d.pendingDeals.filter(
    (x) => x.expires_at != null && x.expires_at - now <= 3 * 86400e3 && x.expires_at > now
  );
  d.upcomingResets = data.resets
    .filter((r) => data.subscribed.includes(r.key))
    .map((r) => ({ r, next: nextResetMs(r, now) }))
    .filter((x) => x.next != null)
    .sort((a, b) => a.next - b.next);
  d.unreadNews = data.news.filter((x) => x.state === "pending");
  d.readNews = data.news.filter((x) => x.state === "read").sort((a, b) => (b.read_at ?? 0) - (a.read_at ?? 0));
  d.dismissedNews = data.news.filter((x) => x.state === "dismissed").sort((a, b) => (b.read_at ?? 0) - (a.read_at ?? 0));
  d.favDeals = d.visibleDeals.filter((x) => x.favorite);
  d.favNews = data.news.filter((x) => x.favorite);
  d.mainNews = d.unreadNews.filter((x) => x.level !== "normal");
  d.normalNews = d.unreadNews.filter((x) => x.level === "normal");
  d.readCount = d.readDeals.length + d.readNews.length + d.dismissedNews.length;
  const pts = data.total_points ?? 0;
  let level = LEVELS[0];
  for (const l of LEVELS) if (pts >= l.min) level = l;
  d.level = { ...level, pts };
  /* 厂商过滤（延迟值驱动列表） */
  const f = state.deferredVendor;
  d.fPending = f ? d.pendingDeals.filter((x) => x.vendor === f) : d.pendingDeals;
  /* 精选最多 5 张（与空间版一致）：超出精选进待领取列表，保证折叠计数与展开栏口径一致（终验 #18） */
  d.featuredDeals = d.fPending
    .filter((x) => x.featured)
    .sort((a, b) => b.featured_score - a.featured_score)
    .slice(0, 5);
  d.listDeals = d.fPending.filter((x) => !d.featuredDeals.some((fd) => fd.id === x.id));
  d.fExpired = f ? d.expiredDeals.filter((x) => x.vendor === f) : d.expiredDeals;
  const newsMatch = (n) => !f || brandKeyForLabel(n.vendor_label) === f;
  d.fMainNews = d.mainNews.filter(newsMatch);
  d.fNormalNews = d.normalNews.filter(newsMatch);
  /* 重置日历全列（终验 #24）：不受 follows 过滤（空间版 38 条全列），仅厂商筛选芯片可收窄 */
  d.visibleResets = data.resets.filter((r) => !f || r.vendor === f);
  /* 提醒中心：关闭后 4 小时重现；只有「新紧急项」才提前重现。
     关闭时间以 localStorage 为准（服务端 meta 为兜底），切页/刷新不丢。 */
  d.hasReminders = d.urgentDeals.length > 0 || d.upcomingResets.length > 0 || d.snoozedDeals.length > 0;
  d.remindersCount = d.urgentDeals.length + Math.min(d.upcomingResets.length, 3) + d.snoozedDeals.length;
  const dismissedAt = remindersDismissedAt(data);
  /* 新紧急 = 紧急项本身在关闭之后才出现：关闭后新发现的紧急福利，
     或关闭之后才进入 3 天截止窗口的福利。普通新福利不算，避免刚关就弹回。 */
  const newUrgent =
    dismissedAt != null &&
    d.urgentDeals.some(
      (x) => x.discovered_at > dismissedAt || (x.expires_at != null && x.expires_at - 3 * 86400e3 > dismissedAt),
    );
  const timeUp = dismissedAt == null || now - dismissedAt >= 4 * 3600e3;
  d.showRemindersPanel =
    d.hasReminders && (state.remindersOverride || timeUp || newUrgent || state.remindersLeaving);
  return d;
}

/* ===== 提示与撤销 ===== */

function showToast(text) {
  state.toast = text;
  render();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = "";
    render();
  }, 3500);
}

function showUndoPrompt(kind, count) {
  if (undoTimer) clearTimeout(undoTimer);
  state.undo = { kind, count };
  render();
  undoTimer = setTimeout(() => {
    state.undo = null;
    render();
  }, 5000);
}

function dismissUndoPrompt() {
  if (undoTimer) clearTimeout(undoTimer);
  state.undo = null;
  render();
}

async function doUndo() {
  const undo = state.undo;
  if (!undo) return;
  dismissUndoPrompt();
  try {
    const res = await api("/api/undo-mark-all", { kind: undo.kind });
    if (res.restored > 0) showToast(`已撤销：${res.restored} 条恢复为未读，回到原来的列表里了`);
    else showToast("这批已经不在可撤销范围内了");
  } catch {
    showToast("撤销没成功，再试一次");
  }
  await refresh();
}

/* ===== 变更 ===== */

/* 卡片离开动效：量高 → .card-leaving 收缩 250ms → 260ms 后落状态（空间 useLeave 同款） */
function leaveCard(articleEl, fn) {
  if (isReducedMotion() || !articleEl) {
    fn();
    return;
  }
  articleEl.style.height = `${articleEl.offsetHeight}px`;
  requestAnimationFrame(() => articleEl.classList.add("card-leaving"));
  setTimeout(fn, 260);
}

async function setDealState(id, next) {
  const deal = state.data?.deals.find((x) => x.id === id);
  try {
    await api("/api/deals/state", { id, state: next });
  } catch {
    return;
  }
  if (next === "claimed" && deal) showToast(`领到啦！+${deal.points} 分，蛋仓又满了一格`);
  if (next === "read") showToast("已标为已读，收进页面最后的「已读」区，随时能捡回来领");
  await refresh();
}

async function setNewsState(id, next) {
  try {
    await api("/api/news/state", { id, state: next });
  } catch {
    return;
  }
  await refresh();
}

async function toggleFavorite(kind, id) {
  const data = state.data;
  if (!data) return;
  const item = kind === "deal" ? data.deals.find((x) => x.id === id) : data.news.find((x) => x.id === id);
  const next = !item?.favorite;
  try {
    await api("/api/favorite", { kind, id, favorite: next });
    showToast(next ? "已收藏 · +2 分，在「我的蛋仓 · 我的收藏」里随时看" : "已取消收藏 · 扣回 2 分");
  } catch {
    showToast("收藏没成功，再试一次");
  }
  await refresh();
}

async function flushFollows() {
  followTimer = null;
  const batch = new Map(followPending);
  followPending.clear();
  let failed = false;
  for (const [vendor, followed] of batch) {
    try {
      await api("/api/follow", { vendor, follow: followed });
      followRollback.delete(vendor);
    } catch {
      failed = true;
      const back = followRollback.get(vendor);
      followRollback.delete(vendor);
      if (back !== undefined && state.data) state.data.follows[vendor] = back;
    }
  }
  if (followPending.size > 0) return flushFollows();
  if (failed) showToast("关注设置没保存上，已恢复，稍后再试。");
  await refresh();
}

function toggleFollow(vendor, followed) {
  const data = state.data;
  if (!data) return;
  if (!followPending.has(vendor)) followRollback.set(vendor, data.follows[vendor] !== false);
  data.follows[vendor] = followed;
  followPending.set(vendor, followed);
  if (followTimer) clearTimeout(followTimer);
  followTimer = setTimeout(flushFollows, 300);
  render();
}

async function flushSubs() {
  subTimer = null;
  const batch = new Map(subPending);
  subPending.clear();
  let failed = false;
  for (const [key, next] of batch) {
    try {
      await api("/api/subscribed", { key, subscribed: next });
      subRollback.delete(key);
    } catch {
      failed = true;
      const back = subRollback.get(key);
      subRollback.delete(key);
      if (back !== undefined && state.data) {
        const has = state.data.subscribed.includes(key);
        if (back !== has) {
          state.data.subscribed = back
            ? [...state.data.subscribed, key]
            : state.data.subscribed.filter((k) => k !== key);
        }
      }
    }
  }
  if (subPending.size > 0) return flushSubs();
  if (failed) showToast("订阅设置没保存上，已恢复，稍后再试。");
  await refresh();
}

function toggleSubscribed(key, next) {
  const data = state.data;
  if (!data) return;
  const has = data.subscribed.includes(key);
  if (!subPending.has(key)) subRollback.set(key, has);
  if (next !== has) {
    data.subscribed = next ? [...data.subscribed, key] : data.subscribed.filter((k) => k !== key);
  }
  subPending.set(key, next);
  if (subTimer) clearTimeout(subTimer);
  subTimer = setTimeout(flushSubs, 300);
  render();
}

async function markAll(kind) {
  try {
    const res = await api("/api/mark-all", { kind });
    if (res.marked > 0) showUndoPrompt(kind, res.marked);
    else showToast(kind === "deal" ? "没有未读的福利了" : "没有未读的大事了");
  } catch {
    return;
  }
  await refresh();
}

/* 提醒中心关闭时间：localStorage 持久化（切页/刷新/重开都不丢），服务端 meta 同步一份 */
const REMINDERS_DISMISSED_KEY = "ai-discover-reminders-dismissed-at";

function remindersDismissedAt(data) {
  let local = null;
  try {
    const raw = localStorage.getItem(REMINDERS_DISMISSED_KEY);
    const n = raw == null ? NaN : Number(raw);
    if (Number.isFinite(n) && n > 0) local = n;
  } catch {
    /* localStorage 不可用时只用服务端值 */
  }
  const server = data?.reminders_dismissed_at ?? null;
  if (local == null) return server;
  if (server == null) return local;
  return Math.max(local, server);
}

function persistRemindersDismissed(at) {
  try {
    if (at == null) localStorage.removeItem(REMINDERS_DISMISSED_KEY);
    else localStorage.setItem(REMINDERS_DISMISSED_KEY, String(at));
  } catch {
    /* 忽略 */
  }
}

function closeReminders() {
  state.remindersOverride = false;
  /* 先落本地时间戳：动画期间切页也不会让面板弹回 */
  persistRemindersDismissed(Date.now());
  const doDismiss = async () => {
    try {
      await api("/api/reminders/dismiss", {});
    } catch {
      /* 忽略 */
    }
    await refresh();
  };
  if (isReducedMotion()) {
    render();
    doDismiss();
    return;
  }
  const el = document.getElementById("reminderCenter");
  if (el) {
    el.style.height = `${el.offsetHeight}px`;
    void el.offsetHeight;
  }
  state.remindersLeaving = true;
  render();
  setTimeout(async () => {
    state.remindersLeaving = false;
    /* 立即渲染移除面板（本地时间戳已落，derived 会隐藏），不等网络往返 */
    render();
    await doDismiss();
  }, 260);
}

async function openReminders() {
  state.remindersOverride = true;
  persistRemindersDismissed(null);
  try {
    await api("/api/reminders/show", {});
  } catch {
    /* 忽略 */
  }
  switchTab("radar");
  await refresh();
}

async function addKeyword(keyword) {
  try {
    await api("/api/keywords", { keyword });
    state.keywordError = "";
    const input = document.getElementById("keywordInput");
    if (input) input.value = "";
  } catch {
    state.keywordError = "添加没成功，再试一次。";
    render();
    return;
  }
  await refresh();
}

async function removeKeyword(keyword) {
  try {
    await fetch("/api/keywords", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keyword }),
    });
  } catch {
    /* 忽略 */
  }
  await refresh();
}

/* ===== 问 AI ===== */

function clearAskTimers() {
  if (askFadeTimer) clearTimeout(askFadeTimer);
  if (askCloseTimer) clearTimeout(askCloseTimer);
  askFadeTimer = null;
  askCloseTimer = null;
}

function closeAskPanel() {
  clearAskTimers();
  state.askPanel = null;
  state.askLeaving = false;
  render();
}

function showAskPanel(panel) {
  clearAskTimers();
  state.askLeaving = false;
  state.askPanel = panel;
  const visibleMs = panel.copied ? 2800 : 15000;
  askFadeTimer = setTimeout(() => {
    state.askLeaving = true;
    render();
  }, visibleMs);
  askCloseTimer = setTimeout(() => {
    state.askPanel = null;
    state.askLeaving = false;
    render();
  }, visibleMs + 350);
  render();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function askAbout(kind, id) {
  let question;
  try {
    const res = await api("/api/ask", { kind, id });
    question = res.question;
  } catch {
    showToast("生成问题没成功，再试一次。");
    return;
  }
  const copied = await copyText(question);
  showAskPanel({ question, copied });
}

async function copyAskAgain() {
  if (!state.askPanel) return;
  const copied = await copyText(state.askPanel.question);
  if (copied) showAskPanel({ question: state.askPanel.question, copied: true });
  else showToast("自动复制被浏览器拦了，长按下面这段文字手动复制也行。");
}

/* ===== 详情面板开关（渲染在 renderSheet） ===== */

let sheetState = { entering: false, leaving: false, dragLeaving: false, dragging: false };
let sheetUnmountTimer = null;
let sheetEnterTimer = null;

function openSheet(type, id) {
  state.detail = { type, id };
  sheetState = { entering: !isReducedMotion(), leaving: false, dragLeaving: false, dragging: false };
  document.body.style.overflow = "hidden";
  document.body.classList.add("sheet-open");
  renderSheet();
  if (sheetEnterTimer) clearTimeout(sheetEnterTimer);
  sheetEnterTimer = setTimeout(() => {
    if (sheetState.entering) {
      sheetState.entering = false;
      renderSheet(true);
    }
  }, 320);
}

function requestCloseSheet() {
  if (!state.detail || sheetState.leaving || sheetState.dragLeaving) return;
  if (isReducedMotion()) {
    unmountSheet();
    return;
  }
  sheetState.entering = false;
  sheetState.leaving = true;
  renderSheet(true);
  if (sheetUnmountTimer) clearTimeout(sheetUnmountTimer);
  sheetUnmountTimer = setTimeout(unmountSheet, 250);
}

function unmountSheet() {
  state.detail = null;
  sheetState = { entering: false, leaving: false, dragLeaving: false, dragging: false };
  document.body.style.overflow = "";
  document.body.classList.remove("sheet-open");
  renderSheet();
}

function sheetDealState(id, next) {
  setDealState(id, next);
  if (next === "dismissed" || next === "cleared") requestCloseSheet();
}

function sheetNewsState(id, next) {
  setNewsState(id, next);
  if (next === "dismissed") requestCloseSheet();
}

/* ===== 导航 ===== */

function switchTab(next) {
  if (next === state.tab) return;
  const dist = Math.abs(TAB_ORDER.indexOf(next) - TAB_ORDER.indexOf(state.tab));
  tabPillStretch = 1 + Math.min(0.19, 0.055 + dist * 0.045);
  state.tabDir = TAB_ORDER.indexOf(next) >= TAB_ORDER.indexOf(state.tab) ? 1 : -1;
  state.tab = next;
  window.scrollTo(0, 0);
  render();
}

function selectVendor(key) {
  const vendors = state.data?.vendors ?? [];
  const order = ["__all__", ...vendors.map((v) => v.key)];
  const cur = order.indexOf(state.vendorFilter ?? "__all__");
  const nxt = order.indexOf(key ?? "__all__");
  const dist = Math.abs(nxt - cur);
  if (dist > 0) animateChipPillTo(key, dist);
  state.vendorFilter = key;
  updateChipActiveStyles();
  /* 列表过滤走延迟值：胶囊先动，列表随后平滑更新 */
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      state.deferredVendor = state.vendorFilter;
      renderTabContent();
    });
  });
}

/* ===== 组件：雷达徽章与扫描控件 ===== */

function radarBadge(size = 74) {
  return `<div class="radar-badge" style="width:${size}px;height:${size}px" aria-hidden="true">
    <svg viewBox="0 0 80 80" width="${size}" height="${size}">
      <circle cx="40" cy="40" r="37" fill="rgba(255,255,255,0.5)" stroke="rgba(255,255,255,0.85)" stroke-width="1"/>
      <circle cx="40" cy="40" r="28" fill="none" stroke="rgba(0,113,227,0.28)" stroke-width="1"/>
      <circle cx="40" cy="40" r="18" fill="none" stroke="rgba(0,113,227,0.22)" stroke-width="1"/>
      <circle cx="40" cy="40" r="8" fill="none" stroke="rgba(0,113,227,0.18)" stroke-width="1"/>
      <g class="radar-sweep">
        <path d="M40 40 L40 4 A36 36 0 0 1 71 22 Z" fill="rgba(0,113,227,0.20)"/>
        <line x1="40" y1="40" x2="40" y2="4" stroke="rgba(0,113,227,0.55)" stroke-width="1.4"/>
      </g>
      <circle cx="40" cy="40" r="2.6" fill="#0071e3"/>
      <circle cx="58" cy="30" r="2" fill="#af52de" opacity="0.8"/>
      <circle cx="27" cy="52" r="1.7" fill="#32ade6" opacity="0.8"/>
    </svg>
  </div>`;
}

function scanControlHtml() {
  const phase = state.scan.phase;
  const scanning = phase === "scanning";
  const partial = phase === "partial";
  const icon =
    phase === "done"
      ? `<svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true"><circle cx="20" cy="20" r="17" fill="rgba(52,199,89,0.18)" stroke="rgba(52,199,89,0.5)"/><path d="M13 20.5 L18 25 L27.5 15" fill="none" stroke="#1f7a33" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : phase === "failed"
        ? `<svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true"><circle cx="20" cy="20" r="17" fill="rgba(255,59,48,0.12)" stroke="rgba(255,59,48,0.45)"/><line x1="20" y1="12" x2="20" y2="23" stroke="#d70015" stroke-width="2.6" stroke-linecap="round"/><circle cx="20" cy="27.5" r="1.8" fill="#d70015"/></svg>`
        : `<svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
            <circle cx="20" cy="20" r="16.5" fill="rgba(255,255,255,0.55)" stroke="rgba(0,113,227,0.35)"/>
            <circle cx="20" cy="20" r="10.5" fill="none" stroke="rgba(0,113,227,0.3)" stroke-width="1"/>
            <circle cx="20" cy="20" r="4.5" fill="none" stroke="rgba(0,113,227,0.25)" stroke-width="1"/>
            ${scanning ? `<circle class="scan-ripple" cx="20" cy="20" r="13" fill="none" stroke="rgba(0,113,227,0.5)" stroke-width="1.2"/><circle class="scan-ripple r2" cx="20" cy="20" r="13" fill="none" stroke="rgba(94,92,230,0.45)" stroke-width="1.2"/>` : ""}
            <g class="${scanning ? "scan-sweep" : "radar-sweep"}">
              <path d="M20 20 L20 4.5 A15.5 15.5 0 0 1 33 12 Z" fill="rgba(0,113,227,${scanning ? "0.32" : "0.20"})"/>
              <line x1="20" y1="20" x2="20" y2="4.5" stroke="rgba(0,113,227,0.6)" stroke-width="1.3"/>
            </g>
            <circle cx="20" cy="20" r="2" fill="#0071e3"/>
          </svg>`;
  const label =
    phase === "done"
      ? state.scan.newCount > 0
        ? `扫描完成 · 新增 ${state.scan.newCount} 条`
        : "扫描完成 · 暂无新福利"
      : phase === "failed"
        ? "扫描失败，点此重试"
        : partial
          ? "部分来源未完成"
          : scanning
            ? "扫描中…"
            : "立刻扫一遍";
  return `<div class="flex items-stretch gap-2">
    <button type="button" ${scanning || !state.data ? "disabled" : ""} data-action="scan-start" class="scan-btn liquid flex min-h-[52px] flex-1 items-center gap-3 rounded-full py-2 pl-3 pr-5 text-left disabled:opacity-70 ${phase === "done" ? "is-done" : ""} ${phase === "failed" || partial ? "is-failed" : ""}" style="border-radius:999px" aria-label="${phase === "failed" ? "扫描失败，点此重试" : "立刻扫一遍"}" aria-live="polite">
      <span class="shrink-0">${icon}</span>
      <span class="min-w-0">
        <span class="block truncate text-[15px] font-semibold leading-tight tx-text">${esc(label)}</span>
        <span class="mt-0.5 block truncate text-xs leading-tight tx-dim" id="scan-sub">${esc(scanSubText())}</span>
      </span>
    </button>
    ${scanning ? `<button type="button" data-action="scan-cancel" class="btn-base shrink-0 self-center" style="min-height:40px" aria-label="取消正在进行的扫描">取消</button>` : ""}
    ${partial ? `<button type="button" data-action="scan-retry" class="btn-base btn-restore shrink-0 self-center" style="min-height:40px" aria-label="只重试未完成的扫描来源">重试未完成</button>` : ""}
  </div>${scanGroupsHtml()}`;
}

/* 分组标记与后端 status 同源：done 全 ✓；扫描中未到组 ◐；结束仍未完成组 ✗ */
function scanGroupsHtml() {
  const p = state.data?.scan_progress;
  const groups = p?.groups ?? [];
  if (!groups.length || (!p.active && state.scan.phase !== "scanning")) return "";
  /* 本地刚启动扫描、后端新会话未回传时：全部组按进行中（◐）显示，不沿用上一轮的 ✓ */
  const justStarted = state.scan.phase === "scanning" && !p.active;
  const items = groups
    .map((g) => {
      const done = justStarted ? false : g.done;
      const mark = done ? "✓" : p.active || justStarted ? "◐" : "✗";
      const color = done ? "#1f7a33" : p.active || justStarted ? "#0071e3" : "#d70015";
      return `<span class="glass-chip" style="font-size:11px"><span style="color:${color};font-weight:800" aria-hidden="true">${mark}</span> ${esc(g.label)}</span>`;
    })
    .join("");
  return `<div class="mt-2 flex flex-wrap items-center gap-1.5" role="status" aria-label="扫描分组进度">${items}</div>`;
}

/* ===== 组件：Hero ===== */

let prevPendingCount = null;

function heroHtml(d) {
  const data = state.data;
  const pendingCount = d ? d.pendingDeals.length : 0;
  const urgentCount = d ? d.urgentDeals.length : 0;
  const unreadCount = d ? d.unreadNews.length : 0;
  const numAnim = prevPendingCount !== pendingCount;
  prevPendingCount = pendingCount;
  const scanning = !!data?.scan_in_progress || state.scan.phase === "scanning";
  const nextScan =
    data?.last_scan_at != null && nextScanMs(state.now) <= data.last_scan_at
      ? data.last_scan_at + 24 * 3600 * 1000
      : nextScanMs(state.now);
  return `<section class="hero-panel rise mt-4 px-6 pb-6 pt-6 sm:px-8">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <p class="eyebrow">AI Discover · 今日扫描</p>
        <h1 class="hero-title mt-3">${pendingCount > 0 ? `今日有 <span style="white-space:nowrap"><span class="hero-num${numAnim ? " num-in" : ""}">${pendingCount}</span> 个鸡蛋</span>` : "鸡蛋都领完啦"}</h1>
        <p class="mt-3 max-w-md text-sm leading-relaxed tx-dim">${urgentCount > 0 ? `其中 ${urgentCount} 个 3 天内截止，先领快过期的` : "暂时没有临近截止的，放心慢慢挑"} · 上次扫描 ${fmtDateTime(data?.last_scan_at ?? null)}</p>
      </div>
      ${radarBadge(74)}
    </div>
    <div class="mt-5 flex flex-wrap gap-2">
      <button type="button" class="glass-chip" data-action="goto-tab" data-tab="radar" aria-label="跳到今日发现看待领取福利"><span class="chip-dot" style="background:var(--sys-blue)"></span>待领取 <span class="tnum font-bold">${pendingCount}</span></button>
      <button type="button" class="glass-chip" data-action="goto-tab" data-tab="radar" aria-label="跳到今日发现看临近截止的福利"><span class="chip-dot" style="background:var(--sys-orange)"></span>快截止 <span class="tnum font-bold">${urgentCount}</span></button>
      <button type="button" class="glass-chip" data-action="goto-tab" data-tab="news" aria-label="跳到 AI 大事"><span class="chip-dot" style="background:var(--sys-purple)"></span>未读大事 <span class="tnum font-bold">${unreadCount}</span></button>
    </div>
    <p class="mt-4 flex items-center gap-2 text-xs tx-dim">
      <span class="breath-dot h-2 w-2 shrink-0 rounded-full" style="background:var(--sys-green)" aria-hidden="true"></span>
      ${scanning ? "雷达扫描中 · 结果马上就来" : `雷达运行中 · 下次扫描 ${fmtDateTime(nextScan)}`}
      <span class="hidden sm:inline">· 每日中午自动扫描，有新蛋会在主聊天和微信里喊你</span>
    </p>
    <div class="mt-4">${scanControlHtml()}</div>
    ${state.toast ? `<p class="glass-panel mx-auto mt-4 max-w-md px-4 py-2.5 text-center text-sm font-medium tx-text" style="border-radius:16px" role="status">${esc(state.toast)}</p>` : ""}
  </section>`;
}

/* ===== 组件：厂商筛选胶囊 ===== */

let chipPillLive = false;
let chipPillGeom = null;
let chipStretching = false;

/* 近黑厂商胶囊真黑：明度 ≤20% 的 solid 先压到 ≤11%，再叠玻璃高光后
   最亮段仍 ≤17%，与「立刻扫一遍」黑按钮同等黑，不再银灰 */
function hexLightness(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255;
}
function darkenToLightness(hex, target) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const l = (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255;
  if (l <= target || l === 0) return hex;
  const f = target / l;
  const c = (v) => Math.round(v * f).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}
function pillSolid(hex) {
  return hexLightness(hex) <= 0.2 ? darkenToLightness(hex, 0.11) : hex;
}
function isDarkPill(hex) {
  return hexLightness(hex) <= 0.2;
}

function chipPillColor() {
  if (!state.vendorFilter) return "#1d1d1f";
  return pillSolid(vendorThemeForKey(state.vendorFilter).solid);
}

function chipButtonHtml(key, label, brand, theme) {
  const active = state.vendorFilter === key;
  const onSolid = theme ? theme.onSolid : "#ffffff";
  const solid = pillSolid(theme ? theme.solid : "#1d1d1f");
  const activeStyle = active
    ? chipPillLive
      ? ` style="background:transparent;border-color:transparent;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none"`
      : ` style="background:${esc(solid)};color:${esc(onSolid)};border-color:${solid === "#ffffff" ? "rgba(60,60,67,0.28)" : "transparent"}"`
    : "";
  const iconHtml = brand ? `<span class="chip-icon">${vendorBlock(brand, 18)}</span>` : "";
  const iconTop = brand
    ? `<span class="chip-icon" style="box-shadow:${onSolid === "#ffffff" ? "0 0 0 1.5px rgba(255,255,255,0.65)" : "0 0 0 1.5px rgba(29,29,31,0.35)"}">${vendorBlock(brand, 18)}</span>`
    : "";
  return `<button type="button" data-chip-key="${esc(key ?? "__all__")}" data-action="vendor-chip" data-key="${esc(key ?? "__all__")}" class="glass-chip${active ? " is-active" : ""}" aria-pressed="${active}" aria-label="${key === null ? "显示全部厂商" : active ? `取消按 ${esc(label)} 筛选` : `只看 ${esc(label)}`}"${activeStyle}>
    <span class="chip-stack">
      <span class="chip-layer chip-layer-base">${iconHtml}<span>${esc(label)}</span></span>
      <span class="chip-layer chip-layer-top" style="color:${esc(onSolid)}" aria-hidden="true">${iconTop}<span>${esc(label)}</span></span>
    </span>
  </button>`;
}

function chipsHtml() {
  const data = state.data;
  if (!data || state.tab === "mine" || data.vendors.length <= 1) return "";
  const buttons = [chipButtonHtml(null, "全部厂商", null, null)];
  for (const v of data.vendors) {
    buttons.push(chipButtonHtml(v.key, v.label, brandFor(v.key, v.label), vendorThemeForKey(v.key)));
  }
  const color = chipPillColor();
  return `<div class="chip-dock -mx-5">
    <div class="chip-scroll px-5" role="group" aria-label="按厂商筛选">
      <div id="chipRow" class="chip-row relative flex w-max items-center gap-2 pb-1">
        <span id="chipPill" aria-hidden="true" class="chip-pill${chipStretching ? " is-stretch" : ""}${isDarkPill(color) ? " is-dark-pill" : ""}" style="background-color:${esc(color)};border-color:${color === "#ffffff" ? "rgba(60,60,67,0.28)" : "transparent"};opacity:${chipPillLive ? 1 : 0}"></span>
        ${buttons.join("")}
      </div>
    </div>
  </div>`;
}

/* ===== 组件：今日精选 ===== */

function featuredCardHtml(deal) {
  const theme = dealTheme(deal);
  const brand = dealBrand(deal);
  const dk = theme.dark;
  const remain = deal.expires_at != null ? deal.expires_at - state.now : null;
  const claimed = deal.state === "claimed";
  const urgent = remain != null && remain > 0 && remain <= 3 * 86400e3;
  const txMain = dk ? "#ffffff" : "var(--text)";
  const txSub = dk ? "rgba(255,255,255,0.55)" : "var(--dim)";
  const txBody = dk ? "rgba(255,255,255,0.84)" : "rgba(29,29,31,0.86)";
  const bClaim = dk ? "btn-pill pill-claim-f" : "btn-pill pill-claim";
  const bHC = "btn-pill pill-neutral";
  const watermark = brand.icon
    ? `<span style="opacity:0.16;display:block">${brandMark(brand, 118, dk ? "#ffffff" : theme.solid)}</span>`
    : esc(brand.glyph);
  const fBtns = [];
  if (deal.claim_link && !claimed) fBtns.push(`<a class="${bClaim}" href="${esc(deal.claim_link)}" target="_blank" rel="noreferrer" aria-label="去官方页领取今日精选：${esc(deal.title)}">去领取</a>`);
  if (claimed) {
    fBtns.push(`<button type="button" class="${bHC}" data-action="featured-state" data-id="${deal.id}" data-next="pending" aria-label="撤销已领取：${esc(deal.title)}">撤销已领取</button>`);
  } else {
    fBtns.push(`<button type="button" class="${bHC} pill-claimed" data-action="featured-state" data-id="${deal.id}" data-next="claimed" aria-label="标记已领取：${esc(deal.title)}"><span class="pill-check">✓</span>已领取</button>`);
    fBtns.push(`<button type="button" class="${bHC} pill-snooze" data-action="featured-state" data-id="${deal.id}" data-next="snoozed" aria-label="稍后提醒：${esc(deal.title)}">稍后</button>`);
  }
  fBtns.push(`<button type="button" class="btn-pill pill-ask" data-action="ask" data-kind="deal" data-id="${deal.id}" aria-label="问 AI 分析今日精选：${esc(deal.title)}">问 AI</button>`);
  const fReadBtn = !claimed ? `<button type="button" class="${bHC} pill-read" data-action="featured-state" data-id="${deal.id}" data-next="read" aria-label="标记已读（看过但不领）：${esc(deal.title)}">已读</button>` : "";
  return `<article class="editorial-card featured-card" data-featured-card="${deal.id}" data-open="deal" data-id="${deal.id}" style="background:${esc(theme.bg)};cursor:pointer" aria-label="今日精选：${esc(deal.title)}">
    <div class="featured-art" data-depth="0.6" aria-hidden="true">
      <span class="glow" style="width:190px;height:190px;right:-30px;top:-80px;background:${esc(theme.glow)};opacity:0.55"></span>
      <span class="glow" style="width:130px;height:130px;left:30%;bottom:-80px;background:${esc(theme.glow2)};opacity:0.34;animation-delay:1.4s"></span>
      <span style="position:absolute;right:16px;bottom:-26px;font-size:118px;font-weight:800;line-height:1;color:${dk ? "rgba(255,255,255,0.13)" : "rgba(29,29,31,0.10)"};letter-spacing:-0.04em">${watermark}</span>
    </div>
    <span class="featured-sheen" data-sheen aria-hidden="true"></span>
    <span class="featured-sweep" aria-hidden="true"></span>
    <div class="featured-body" data-depth="1">
      <h3 class="featured-title${deal.title.length > 22 ? " is-long" : ""}">${esc(deal.title)}</h3>
      <div class="featured-sub">
        <span class="truncate">${esc(dealVendorLabel(deal))} · ${esc(KIND_LABEL[deal.kind] ?? deal.kind)}</span>
        ${deal.featured_reason ? `<span class="glass-chip shrink-0" style="color:${dk ? "#ffffff" : esc(theme.accent)};background:${dk ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.55)"};font-size:11.5px">${esc(deal.featured_reason)}</span>` : ""}
        ${deal.favorite ? favBadge() : ""}
        ${deal.source_url ? `<a class="featured-source-link" style="color:${dk ? "#8ab8ff" : "var(--link)"};margin-left:auto" href="${esc(deal.source_url)}" target="_blank" rel="noreferrer">来源 →</a>` : ""}
      </div>
      <p class="featured-desc" style="color:${txBody}">${esc(deal.description)}</p>
      ${deal.eligibility ? `<p class="featured-elig" style="color:${txSub}">领取条件：${esc(deal.eligibility)}</p>` : `<p class="featured-elig" aria-hidden="true">&nbsp;</p>`}
      <div class="featured-bottom">
        <div class="pill-row featured-actions">
          ${fBtns.join("")}
          ${fReadBtn}
        </div>
        <div class="featured-valuerow">
          <p class="featured-status" style="color:${claimed ? (dk ? "#8df0a8" : "var(--green)") : txSub}">${claimed ? `✓ 已领取 · +${deal.points} 分` : "待领取"}</p>
          <div class="featured-value">
            ${deal.value_label ? `<span class="featured-value-badge tnum" style="background:${esc(theme.badgeBg)};border-color:${esc(theme.badgeBorder)}"><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="${BOLT_PATH}" fill="${esc(theme.accent)}"/></svg>${esc(deal.value_label)}</span>` : ""}
            ${remain != null && remain > 0
              ? `<span class="featured-value-sub tnum" style="color:${urgent ? (dk ? "#ffc46b" : "#b64400") : dk ? "rgba(255,255,255,0.72)" : "var(--dim)"}">◷ 剩 ${fmtCountdown(remain)} 截止</span>`
              : remain == null
                ? `<span class="featured-value-sub">◷ 长期有效</span>`
                : `<span class="featured-value-sub">已到期</span>`}
          </div>
        </div>
      </div>
    </div>
  </article>`;
}

function featuredHtml(d) {
  const deals = d.featuredDeals;
  if (deals.length === 0) {
    if (!state.deferredVendor && d.pendingDeals.length > 0) {
      return `<section class="apple-card mt-6 flex items-center gap-4 p-5" aria-label="今日精选">
        ${radarBadge(52)}
        <div class="min-w-0">
          <h2 class="card-title">今日暂无特别精选</h2>
          <p class="caption mt-1">今天的福利都比较常规，没有达到精选门槛的——下面列表里照样能领，雷达明天继续挑。</p>
        </div>
      </section>`;
    }
    return "";
  }
  const slides = deals
    .map(
      (deal, i) =>
        `<div class="featured-slide${i === carousel.active ? " is-active-slide" : ""}"><div class="featured-inner" data-featured-inner="${i}">${featuredCardHtml(deal)}</div></div>`
    )
    .join("");
  const dots =
    deals.length > 1
      ? `<div class="carousel-dots" aria-label="精选页码">${deals
          .map(
            (deal, i) =>
              `<button type="button" class="carousel-dot-btn" data-action="featured-dot" data-idx="${i}" aria-label="跳到第 ${i + 1} 条精选：${esc(deal.title)}" ${i === carousel.active ? 'aria-current="true"' : ""}><span class="carousel-dot" data-dot="${i}" style="width:${i === carousel.active ? 20 : 7}px;background:${i === carousel.active ? "var(--text)" : "rgba(29,29,31,0.22)"};transition:none"></span></button>`
          )
          .join("")}</div>`
      : "";
  return `<section class="group mt-6 featured-section" aria-label="今日精选">
    <div class="flex items-center justify-between gap-3">
      <h2 class="featured-head"><span class="featured-head-main">今日精选</span><span class="featured-head-sub"> · 编辑推荐</span></h2>
      ${deals.length > 1 ? `<div class="hidden gap-2 opacity-0 transition-opacity duration-300 group-hover:opacity-100 md:flex">
        <button type="button" class="carousel-arrow" data-action="featured-prev" ${carousel.active === 0 ? "disabled" : ""} aria-label="上一条精选"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M14.5 5 L8 12 L14.5 19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <button type="button" class="carousel-arrow" data-action="featured-next" ${carousel.active === deals.length - 1 ? "disabled" : ""} aria-label="下一条精选"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9.5 5 L16 12 L9.5 19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>` : ""}
    </div>
    <div id="featuredViewport" class="featured-viewport" role="region" aria-roledescription="轮播" aria-label="今日精选轮播，可左右滑动" tabindex="0">
      <div id="featuredTrack" class="featured-track3d">${slides}</div>
    </div>
    ${dots}
  </section>`;
}

/* ===== 组件：滑动包裹（左滑删除 / 右滑收藏） ===== */

function swipeWrapHtml(kind, id, radius, canDismiss, canFav, favorited, innerHtml) {
  if (!canDismiss && !canFav) return innerHtml;
  const trashSvg = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 7h16 M9.5 7V4.8A.8.8 0 0 1 10.3 4h3.4a.8.8 0 0 1 .8.8V7 M6.5 7l.9 12.2A1 1 0 0 0 8.4 20h7.2a1 1 0 0 0 1-.9L17.5 7 M10 11v5.5 M14 11v5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const starSvg = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="${STAR_PATH}" fill="${favorited ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  const favBlock = canFav
    ? `<div class="swipe-under-fav" data-swipe-fav-under style="border-top-left-radius:${radius}px;border-bottom-left-radius:${radius}px;border-top-right-radius:0;border-bottom-right-radius:0">
        <span class="swipe-under-btn" data-swipe-fav-btn aria-hidden="true"><span class="swipe-under-inner"><span class="swipe-under-icon" data-swipe-fav-icon>${starSvg}</span><span class="swipe-under-label">${favorited ? "取消收藏" : "收藏"}</span></span></span>
      </div>`
    : "";
  const delBlock = canDismiss
    ? `<div class="swipe-under" data-swipe-under style="border-top-right-radius:${radius}px;border-bottom-right-radius:${radius}px;border-top-left-radius:0;border-bottom-left-radius:0">
        <span class="swipe-under-btn" data-swipe-btn aria-hidden="true"><span class="swipe-under-inner"><span class="swipe-under-icon" data-swipe-icon>${trashSvg}</span><span class="swipe-under-label">删除</span></span></span>
      </div>`
    : "";
  return `<div class="swipe-wrap" data-swipe data-kind="${kind}" data-id="${id}" data-radius="${radius}" data-can-dismiss="${canDismiss ? 1 : 0}" data-can-fav="${canFav ? 1 : 0}">
    ${favBlock}${delBlock}
    <div class="swipe-front" data-swipe-front>${innerHtml}</div>
  </div>`;
}

/* ===== 组件：福利卡片 ===== */

function dealCardHtml(deal, opts = {}) {
  const theme = dealTheme(deal);
  const brand = dealBrand(deal);
  const dk = theme.dark;
  const expired = isExpired(deal);
  const claimed = deal.state === "claimed";
  const isRead = deal.state === "read";
  const isUnread = deal.state === "pending";
  const remain = deal.expires_at != null ? deal.expires_at - state.now : null;
  const urgent = remain != null && remain > 0 && remain <= 3 * 86400e3;
  const txDk = dk ? "#ffffff" : undefined;
  const tdDk = dk ? "rgba(255,255,255,0.60)" : undefined;
  const bHC = "btn-pill pill-neutral";
  const bPrimary = "btn-pill pill-claim";
  const statusText = expired
    ? "已过期"
    : claimed
      ? `✓ 已领取 · +${deal.points} 分`
      : isRead
        ? "已读 · 没领"
        : deal.state === "snoozed"
          ? "稍后提醒中"
          : "待领取";
  /* 状态行（每张福利卡都有）：左=状态（待领取/已领取/已读…），右=价值徽章
     （右下角，内含价值文案）+ 截止标签（长期有效/剩 X 截止）在其旁，与空间版一致 */
  /* 倒计时独立一行（空间版）：摘要下方左对齐小字，不与价值胶囊同排 */
  const countdownLine = expired
    ? `<p class="deal-countdown" style="color:${tdDk ?? "var(--dim)"}">已到期</p>`
    : remain != null && remain > 0
      ? `<p class="deal-countdown tnum" style="color:${urgent ? (dk ? "#ffc46b" : "#b64400") : txDk ?? "var(--text)"}">剩 ${fmtCountdown(remain)}</p>`
      : `<p class="deal-countdown" style="color:${tdDk ?? "var(--dim)"}">长期有效 · 无固定截止</p>`;
  const valueFooter = `<div class="deal-valuefooter" style="border-color:${dk ? "rgba(255,255,255,0.16)" : "var(--border)"}">
        <p class="deal-status" style="color:${claimed ? (dk ? "#7ee2a0" : "var(--green)") : tdDk ?? "var(--dim)"}">${esc(statusText)}</p>
        <div class="deal-valueblock">
          <span class="deal-value-eyebrow" style="color:${tdDk ?? "var(--dim)"}">价值</span>
          ${deal.value_label ? `<span class="deal-value-pill tnum" style="background:${esc(theme.badgeBg)};border-color:${esc(theme.badgeBorder)}"><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="${BOLT_PATH}" fill="currentColor"/></svg>${esc(deal.value_label)}</span>` : ""}
        </div>
      </div>`;
  const showClearX = !!opts.clear && expired && !claimed && !isRead;
  const showDismissX = !showClearX && !!opts.dismiss && !claimed && !isRead;
  const swipeEnabled = showDismissX && !expired;
  const glows = dk
    ? `<span class="glow" aria-hidden="true" style="position:absolute;width:150px;height:150px;right:-40px;top:-80px;border-radius:999px;filter:blur(38px);background:${esc(theme.glow)};opacity:0.4;animation:glow-drift 9s ease-in-out infinite alternate"></span>
       <span class="glow" aria-hidden="true" style="position:absolute;width:110px;height:110px;left:-30px;bottom:-70px;border-radius:999px;filter:blur(38px);background:${esc(theme.glow2)};opacity:0.22;animation:glow-drift 11s ease-in-out infinite alternate"></span>`
    : "";
  const xBtn = showClearX
    ? cardX(`清除这条已过期福利（不再显示）：${deal.title}`, dk, `data-action="deal-x" data-id="${deal.id}" data-next="cleared"`)
    : showDismissX
      ? cardX(`忽略这条福利：${deal.title}`, dk, `data-action="deal-x" data-id="${deal.id}" data-next="dismissed"`)
      : "";
  const metaRow = `<div class="deal-meta-row relative mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span class="card-meta-detail" style="color:${tdDk ?? "var(--dim)"}">${fmtDate(deal.verified_at) ? `核实于 ${fmtDate(deal.verified_at)} · ` : ""}${esc(deal.source_name ?? "")}</span>
      ${deal.source_url ? `<a class="card-meta-detail font-medium" style="color:${dk ? esc(theme.accent) : "var(--link)"}" href="${esc(deal.source_url)}" target="_blank" rel="noreferrer">来源</a>` : ""}
    </div>`;
  /* 操作行规整网格（btn-grid 按按钮数等分）；忽略按钮已删，忽略走 ✕ 与左滑删除 */
  let actions = "";
  if (isRead) {
    const btns = [];
    if (deal.claim_link && !expired) btns.push(`<a class="${bPrimary}" href="${esc(deal.claim_link)}" target="_blank" rel="noreferrer" aria-label="去官方页领取：${esc(deal.title)}">去领取 →</a>`);
    if (!expired) btns.push(`<button type="button" class="${bHC} pill-claimed" data-action="deal-state" data-id="${deal.id}" data-next="claimed" aria-label="标记已领取：${esc(deal.title)}"><span class="pill-check">✓</span>已领取</button>`);
    btns.push(`<button type="button" class="${bHC}" data-action="deal-state" data-id="${deal.id}" data-next="pending" aria-label="恢复为待领取：${esc(deal.title)}">恢复待领取</button>`);
    btns.push(`<button type="button" class="btn-pill pill-ask" data-action="ask" data-kind="deal" data-id="${deal.id}" aria-label="问 AI 分析这条福利：${esc(deal.title)}">问 AI</button>`);
    actions = `<div class="pill-row deal-actions">${btns.join("")}</div>`;
  } else if (!expired) {
    const btns = [];
    if (deal.claim_link && !claimed) btns.push(`<a class="${bPrimary}" href="${esc(deal.claim_link)}" target="_blank" rel="noreferrer" aria-label="去官方页领取：${esc(deal.title)}">去领取 →</a>`);
    if (claimed) {
      btns.push(`<span class="btn-pill pill-claimed is-done"><span class="pill-check">✓</span>已领取 · +${deal.points} 分</span>`);
      btns.push(`<button type="button" class="${bHC}" data-action="deal-state" data-id="${deal.id}" data-next="pending" aria-label="撤销已领取：${esc(deal.title)}">撤销</button>`);
    } else {
      btns.push(`<button type="button" class="${bHC} pill-claimed" data-action="deal-state" data-id="${deal.id}" data-next="claimed" aria-label="标记已领取：${esc(deal.title)}"><span class="pill-check">✓</span>已领取</button>`);
      btns.push(`<button type="button" class="${bHC} pill-snooze" data-action="deal-state" data-id="${deal.id}" data-next="snoozed" aria-label="稍后提醒：${esc(deal.title)}">稍后</button>`);
    }
    btns.push(`<button type="button" class="btn-pill pill-ask" data-action="ask" data-kind="deal" data-id="${deal.id}" aria-label="问 AI 分析这条福利：${esc(deal.title)}">问 AI</button>`);
    if (!claimed) btns.push(`<button type="button" class="${bHC} pill-read" data-action="deal-state" data-id="${deal.id}" data-next="read" aria-label="标记已读（看过但不领）：${esc(deal.title)}">已读</button>`);
    actions = `<div class="pill-row deal-actions">${btns.join("")}</div>`;
  }
  const expiredActions =
    expired && !isRead
      ? `<div class="pill-row deal-actions"><button type="button" class="btn-pill pill-ask" data-action="ask" data-kind="deal" data-id="${deal.id}" aria-label="问 AI 分析这条福利：${esc(deal.title)}">问 AI</button></div>`
      : "";
  const inner = `<article class="${dk ? "editorial-card" : "apple-card"} card-pad ${expired || isRead ? "opacity-60" : ""} cursor-pointer" data-open="deal" data-id="${deal.id}" style="background:${esc(theme.bg)}${dk ? ";color:#ffffff" : ""}">
    ${glows}
    <span class="brand-band" style="background:linear-gradient(90deg, ${esc(brand.accent)}, transparent 78%)" aria-hidden="true"></span>
    ${xBtn}
    <div class="relative flex items-center gap-3 ${showClearX || showDismissX ? "pr-11" : ""}">
      ${vendorBlock(brand, 46)}
      <div class="min-w-0 flex-1">
        <p class="flex items-center gap-1.5 text-[16px] font-semibold" style="color:${txDk ?? "var(--text)"}">
          ${isUnread ? `<span class="h-2 w-2 shrink-0 rounded-full" style="background:var(--sys-blue)" aria-label="未读"></span>` : ""}
          <span class="truncate">${esc(dealVendorLabel(deal))}</span>
        </p>
        <p class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px]">
          <span class="font-medium" style="color:${dk ? esc(theme.accent) : esc(brand.accent)}">${esc(KIND_LABEL[deal.kind] ?? deal.kind)}</span>
          ${deal.favorite ? favBadge() : ""}
          ${isRead ? `<span style="color:${tdDk ?? "var(--dim)"}">· 已读 · 没领</span>` : ""}
          ${deal.has_update ? `<span class="glass-chip" style="color:#b64400;background:rgba(255,149,0,0.16)">有更新</span>` : ""}
        </p>
      </div>
    </div>
    <h3 class="deal-title relative" style="color:${txDk ?? "var(--text)"}">${esc(deal.title)}</h3>
    <p class="deal-desc relative" style="color:${txDk ?? "var(--text)"}">${esc(deal.description)}</p>
    ${countdownLine}
    ${actions}
    ${expiredActions}
    ${valueFooter}
  </article>`;
  return swipeWrapHtml("deal", deal.id, dk ? 28 : 22, swipeEnabled, !!opts.favoriteSwipe, !!deal.favorite, inner);
}

/* ===== 组件：大事卡片 ===== */

function newsCardHtml(item, opts = {}) {
  const theme = newsTheme(item);
  const dark = theme.dark;
  const badge =
    item.level === "major"
      ? { text: "重磅", style: `color:#ffffff;background:${esc(theme.badgeBg)};border:1px solid ${esc(theme.badgeBorder)}` }
      : item.level === "notable"
        ? dark
          ? { text: "值得看", style: "color:#8ab8ff;background:rgba(66,133,244,0.25);border:1px solid rgba(138,184,255,0.42)" }
          : { text: "值得看", style: "color:var(--link);background:rgba(0,113,227,0.12)" }
        : dark
          ? { text: "普通更新", style: "color:rgba(255,255,255,0.78);background:rgba(255,255,255,0.14);border:1px solid rgba(255,255,255,0.22)" }
          : { text: "普通更新", style: "color:var(--dim);background:rgba(120,120,128,0.13)" };
  const isRead = item.state === "read";
  const isDismissed = item.state === "dismissed";
  const brandBase = brandFor(brandKeyForLabel(item.vendor_label), item.vendor_label);
  const brand = /gemini/i.test(item.vendor_label) && brandBase.icon === "google" ? { ...brandBase, icon: "gemini" } : brandBase;
  const subColor = dark ? "rgba(255,255,255,0.55)" : "var(--dim)";
  const showX = !!opts.dismiss && !isRead && !isDismissed;
  const showClearX = !!opts.clear && (isRead || isDismissed);
  const stateChipStyle = dark ? "color:rgba(255,255,255,0.8);background:rgba(255,255,255,0.14)" : "color:var(--dim)";
  const glows = dark
    ? `<span class="glow" aria-hidden="true" style="position:absolute;width:150px;height:150px;right:-40px;top:-80px;border-radius:999px;filter:blur(38px);background:${esc(theme.glow)};opacity:0.4;animation:glow-drift 9s ease-in-out infinite alternate"></span>
       <span class="glow" aria-hidden="true" style="position:absolute;width:110px;height:110px;left:-30px;bottom:-70px;border-radius:999px;filter:blur(38px);background:${esc(theme.glow2)};opacity:0.22;animation:glow-drift 11s ease-in-out infinite alternate"></span>`
    : `<span class="brand-band" style="background:linear-gradient(90deg, ${esc(brand.accent)}, transparent 78%)" aria-hidden="true"></span>`;
  const inner = `<article class="${dark ? "editorial-card" : "apple-card"} card-pad ${isRead || isDismissed ? "opacity-60" : ""} cursor-pointer" data-open="news" data-id="${item.id}" style="background:${esc(theme.bg)}">
    ${showX ? cardX(`忽略这条大事：${item.title}`, dark, `data-action="news-x" data-id="${item.id}" data-next="dismissed"`) : ""}
    ${showClearX ? cardX(`清除这条大事（不再显示）：${item.title}`, dark, `data-action="news-x" data-id="${item.id}" data-next="cleared"`) : ""}
    ${glows}
    <div class="relative">
      <div class="flex items-center gap-2 ${showX || showClearX ? "pr-9" : ""}">
        ${vendorBlock(brand, 46)}
        <div class="news-meta">
          ${!isRead && !isDismissed ? `<span class="h-2 w-2 shrink-0 rounded-full" style="background:${dark ? "#64d2ff" : "var(--sys-blue)"}" aria-label="未读"></span>` : ""}
          <span class="glass-chip shrink-0" style="${badge.style}">${badge.text}</span>
          ${item.favorite ? favBadge() : ""}
          ${item.vendor_label ? `<span class="news-vendor" style="color:${subColor}">${esc(newsVendorLabel(item))}</span>` : ""}
          <span class="tnum shrink-0" style="color:${subColor}">${esc(item.event_date)}</span>
          ${isRead ? `<span class="glass-chip shrink-0" style="${stateChipStyle}">已读</span>` : ""}
          ${isDismissed ? `<span class="glass-chip shrink-0" style="${stateChipStyle}">已忽略</span>` : ""}
        </div>
      </div>
      <h3 class="news-title" style="color:${dark ? "#ffffff" : "var(--text)"}">${esc(item.title)}</h3>
      <p class="news-summary" style="color:${dark ? "rgba(255,255,255,0.85)" : "var(--text)"};opacity:${dark ? 1 : 0.92}">${esc(item.summary)}</p>
      <div class="news-actions">
        ${item.has_update ? `<span class="news-update-chip">有更新</span>` : ""}
        ${item.source_url ? `<a class="news-source" style="color:${dark ? "rgba(255,255,255,0.85)" : "var(--link)"}" href="${esc(item.source_url)}" target="_blank" rel="noreferrer">来源：${esc(item.source_name || "原文")}${/\d{4}/.test(item.source_name || "") ? "" : ` (${esc(item.event_date)})`} →</a>` : ""}
        ${isRead || isDismissed ? `<button type="button" class="btn-pill pill-neutral" data-action="news-state" data-id="${item.id}" data-next="pending" aria-label="恢复为未读：${esc(item.title)}">恢复未读</button>` : ""}
        <button type="button" class="btn-pill pill-ask" data-action="ask" data-kind="news" data-id="${item.id}" aria-label="问 AI 分析这条大事：${esc(item.title)}">问 AI</button>
        ${!isRead && !isDismissed ? `<button type="button" class="btn-pill pill-neutral pill-read" data-action="news-state" data-id="${item.id}" data-next="read" aria-label="标记已读：${esc(item.title)}">已读</button>` : ""}
      </div>
    </div>
  </article>`;
  return swipeWrapHtml("news", item.id, dark ? 28 : 22, showX, !!opts.favoriteSwipe, !!item.favorite, inner);
}

/* ===== 组件：提醒中心 ===== */

function remindersHtml(d) {
  const urgentRows = d.urgentDeals
    .map(
      (x) =>
        `<li class="rounded-xl px-3 py-2" style="background:rgba(255,149,0,0.13)"><span class="font-semibold tabular-nums" style="color:#b64400">剩 ${fmtCountdown((x.expires_at ?? state.now) - state.now)}</span> 过期：${esc(x.title)}</li>`
    )
    .join("");
  const resetRows = d.upcomingResets
    .slice(0, 3)
    .map(
      (x) =>
        `<li class="rounded-xl px-3 py-2" style="background:rgba(0,113,227,0.08)"><span class="font-semibold tabular-nums" style="color:var(--link)">${fmtCountdown((x.next ?? state.now) - state.now)}后重置</span> ${esc(x.r.service)}（${esc(x.r.plan)}）</li>`
    )
    .join("");
  const snoozedRows = d.snoozedDeals
    .map(
      (x) =>
        `<li class="rounded-xl px-3 py-2 tx-dim" style="background:rgba(120,120,128,0.10)">你搁置了「${esc(x.title)}」，在「我的蛋仓」里可以捡回来。</li>`
    )
    .join("");
  return `<section id="reminderCenter" class="apple-card mt-5 p-5 ${state.remindersLeaving ? "card-leaving" : "fade-in-soft"}" aria-label="提醒中心">
    ${cardX("关闭提醒中心", false, `data-action="reminders-close"`)}
    <h2 class="pr-11 text-sm font-semibold tx-text">提醒中心</h2>
    <ul class="mt-2.5 space-y-2 text-sm leading-relaxed">${urgentRows}${resetRows}${snoozedRows}</ul>
  </section>`;
}

/* ===== 组件：重置卡片 ===== */

function resetBrand(reset) {
  const base = BRANDS[reset.vendor]
    ? brandFor(reset.vendor, reset.vendor_label)
    : brandFor(brandKeyForLabel(`${reset.service} ${reset.vendor_label}`), reset.vendor_label);
  return /gemini/i.test(`${reset.service} ${reset.vendor_label}`) && base.icon === "google"
    ? { ...base, icon: "gemini" }
    : base;
}

/* 重置周期徽章：同名多行（同服务不同周期/计划）靠它一眼区分（终验 #4）。
   ChatGPT/Codex 同名对须可区分：共享池 key 显示「共享额度池」，
   5 小时窗口 key 显示「滚动 5 小时」（复验第二轮） */
function resetCycleLabel(reset) {
  const cycle = reset.cycle;
  if (/shared/.test(reset.key || "")) return "共享额度池";
  return cycle === "daily"
    ? "每日重置"
    : cycle === "weekly"
      ? "每周重置"
      : cycle === "monthly"
        ? "每月重置"
        : cycle === "rolling_5h"
          ? "滚动 5 小时"
          : cycle === "one_time"
            ? "一次性额度"
            : "滚动窗口";
}

/* 无固定钟点的右上徽章：按规则语义区分，同名对不许同文案 */
function resetNoClockLabel(reset) {
  if (reset.cycle === "one_time") return "一次性额度 · 不重置";
  if (/shared/.test(reset.key || "")) return "共享额度池";
  if (reset.cycle === "rolling_5h") return "滚动 5 小时 · 无固定钟点";
  return "滚动窗口 · 无固定钟点";
}

function resetCardHtml(reset) {
  const data = state.data;
  const now = state.now;
  const next = nextResetMs(reset, now);
  const subscribed = data.subscribed.includes(reset.key);
  const open = state.resetOpen.has(reset.key);
  const brand = resetBrand(reset);
  const near = next != null && next - now > 0 && next - now <= 6 * 3600e3;
  const cycleMs =
    reset.cycle === "daily" ? 86400e3 : reset.cycle === "weekly" ? 7 * 86400e3 : reset.cycle === "monthly" ? 30 * 86400e3 : null;
  const elapsedPct =
    next != null && cycleMs != null ? Math.min(100, Math.max(0, (1 - (next - now) / cycleMs) * 100)) : null;
  const rightTop =
    next != null
      ? `<p class="reset-countdown tnum shrink-0" style="color:${near ? "#b64400" : "var(--text)"}">${fmtCountdown(next - now)}</p>`
      : `<span class="glass-chip shrink-0" style="color:var(--dim)">${resetNoClockLabel(reset)}</span>`;
  return `<article class="apple-card reset-card${open ? " is-open" : ""}" data-reset-card="${esc(reset.key)}" style="background:linear-gradient(135deg, ${esc(brand.accent)}40 0%, ${esc(brand.accent)}1f 44%, rgba(255,255,255,0.22) 100%);--vaccA:${esc(brand.accent)}59;--vaccB:${esc(brand.accent)}2e;border:2px solid #1b7bff${subscribed ? ";box-shadow:0 10px 30px rgba(0,0,0,0.05)" : ""}">
    <div class="flex items-start gap-3">
      ${vendorBlock(brand, 46)}
      <div class="min-w-0 flex-1">
        <div class="flex items-center justify-between gap-2">
          <p class="caption reset-vendor font-medium">${esc(resetVendorLabel(reset))}</p>
          ${rightTop}
        </div>
        <h3 class="reset-service mt-0.5 tx-text">${esc(reset.service)}${reset.plan && reset.plan !== reset.service ? `<span class="ml-2 reset-plan">${esc(reset.plan)}</span>` : ""}</h3>
      </div>
    </div>
    <div class="reset-preview-row">
      <p class="reset-preview">${open ? "完整规则已展开 · 点此收起" : esc(reset.rule_text)}</p>
      <button type="button" class="reset-chevron-btn" data-action="reset-toggle" data-key="${esc(reset.key)}" aria-expanded="${open}" aria-label="${open ? `收起 ${esc(reset.service)} 的完整规则` : `展开 ${esc(reset.service)} 的完整规则`}"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" style="transform:${open ? "rotate(180deg)" : "none"};transition:transform 0.25s ease"><path d="M5 9.5 L12 16.5 L19 9.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    </div>
    <div class="reset-detail">
      <div class="reset-detail-head">
        <span class="text-xs font-semibold tx-dim">完整规则</span>
        <button type="button" class="reset-shrink-btn" data-action="reset-shrink" data-key="${esc(reset.key)}" aria-label="收起 ${esc(reset.service)} 的完整规则"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M9 4 L4 9 M4 5.5 L4 9 L7.5 9 M15 20 L20 15 M20 18.5 L20 15 L16.5 15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>
      <p class="body-text mt-2 tx-text opacity-90">${esc(reset.rule_text)}</p>
      <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs tx-dim">
        <span>${fmtDate(reset.verified_at) ? `核实于 ${fmtDate(reset.verified_at)} · ` : ""}规则会变，以官方为准</span>
        ${reset.rule_source_url ? `<a class="font-medium" style="color:var(--link)" href="${esc(reset.rule_source_url)}" target="_blank" rel="noreferrer">规则来源</a>` : ""}
        ${reset.usage_url ? `<a class="font-medium" style="color:var(--link)" href="${esc(reset.usage_url)}" target="_blank" rel="noreferrer">查看我的额度</a>` : ""}
      </div>
      <label class="mt-3 flex min-h-9 cursor-pointer items-center gap-2 text-sm tx-text">
        ${checkToggle(subscribed, `我订阅了 ${reset.service}`, "subscribed", reset.key)}
        我订阅了这项 · 在提醒里高亮
      </label>
    </div>
  </article>`;
}

/* ===== 组件：蛋仓 ===== */

let levelSweeping = false;

function levelPanelHtml(d) {
  const data = state.data;
  const level = d.level;
  const pct = Math.min(100, level.next === Infinity ? 100 : (level.pts / level.next) * 100);
  const chips = LEVELS.map(
    (l) => `<span class="level-chip ${level.pts >= l.min ? "is-on" : ""}">${l.min} 分 · ${esc(l.name)}</span>`
  ).join("");
  return `<div class="level-card p-5${levelSweeping ? " do-sweep" : ""}">
    <span aria-hidden="true" style="position:absolute;width:170px;height:170px;right:-50px;top:-90px;border-radius:999px;filter:blur(42px);background:#5e5ce6;opacity:0.45"></span>
    <div class="relative">
      <div class="flex items-baseline justify-between">
        <h2 class="level-name" style="color:#ffffff">${esc(level.name)}</h2>
        <p class="tnum text-lg font-bold" style="color:#ffffff">${level.pts} 分</p>
      </div>
      <div class="mt-3 h-2.5 overflow-hidden rounded-full" style="background:rgba(255,255,255,0.14)">
        <div class="h-full rounded-full transition-all" style="background:linear-gradient(90deg, #32ade6, #5e5ce6, #af52de);width:${pct}%"></div>
      </div>
      <p class="mt-2 text-xs" style="color:rgba(255,255,255,0.62)">${level.next === Infinity ? "已是最高等级，雷达站长本蛋。" : `再领 ${level.next - level.pts} 分升级 · 已领取 ${data.claimed_count} 项福利`} · 收藏 ${data.favorite_count} 条（每条 +2 分）</p>
      <div class="mt-3 flex flex-wrap gap-1.5">${chips}</div>
    </div>
    <span class="level-sweep" aria-hidden="true"></span>
  </div>`;
}

function restoreRowHtml(deal) {
  return `<li class="glass-row flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5" data-restore-row="${deal.id}">
    <span class="min-w-0 truncate text-sm">${esc(deal.title)}<span class="ml-2 text-xs tx-dim">${deal.state === "snoozed" ? "稍后提醒" : "已忽略"}</span></span>
    <button type="button" class="${BTN_RESTORE} shrink-0" data-action="restore-deal" data-id="${deal.id}" aria-label="恢复待领取：${esc(deal.title)}">捡回来</button>
  </li>`;
}

function vaultHtml(d) {
  const data = state.data;
  const favDeals = d.favDeals.map((x) => dealCardHtml(x, { favoriteSwipe: true })).join("");
  const favNews = d.favNews.map((x) => newsCardHtml(x, { favoriteSwipe: true })).join("");
  const claimed = d.claimedDeals.map((x) => dealCardHtml(x, {})).join("");
  const restoreRows = [...d.snoozedDeals, ...d.dismissedDeals].map(restoreRowHtml).join("");
  const follows = SPACE_VENDOR_ORDER.map((key) => data.vendors.find((v) => v.key === key))
    .filter(Boolean)
    .map(
      (v) =>
        `<label class="glass-row follow-row flex cursor-pointer items-center gap-3 rounded-2xl text-[16px]">${checkToggle(data.follows[v.key] !== false, `关注 ${v.label}`, "follow", v.key)}<span class="min-w-0 flex-1 truncate">${esc(v.label)}</span></label>`
    )
    .join("");
  const keywords = data.keywords
    .map(
      (k) =>
        `<span class="glass-chip" style="font-size:13px;padding-right:4px">${esc(k)}<button type="button" class="min-h-8 min-w-8 rounded-full tx-dim transition active:scale-[0.97]" data-action="keyword-remove" data-key="${esc(k)}" aria-label="删除关键词 ${esc(k)}">✕</button></span>`
    )
    .join("");
  return `<section class="mt-5 space-y-7">
    ${levelPanelHtml(d)}
    <div>
      <h3 class="card-title">我的收藏（${d.favDeals.length + d.favNews.length}）</h3>
      ${d.favDeals.length + d.favNews.length === 0
        ? `<p class="mt-3 text-sm leading-relaxed tx-dim">还没有收藏——在「今日发现」的福利卡或「AI 大事」的新闻卡上向右滑，点蓝色「收藏」块（或打开详情点「☆ 收藏」），就会存到这里慢慢看。</p>`
        : `<div class="mt-3 space-y-5">
            ${d.favDeals.length ? `<div><h4 class="text-sm font-semibold tx-dim">收藏的福利（${d.favDeals.length}）</h4><div class="stagger mt-3 space-y-4">${favDeals}</div></div>` : ""}
            ${d.favNews.length ? `<div><h4 class="text-sm font-semibold tx-dim">收藏的大事（${d.favNews.length}）</h4><div class="stagger mt-3 space-y-4">${favNews}</div></div>` : ""}
          </div>`}
    </div>
    <div>
      <h3 class="card-title">已领取收藏（${d.claimedDeals.length}）</h3>
      <div class="stagger mt-3 space-y-4">
        ${claimed}
        ${d.claimedDeals.length === 0 ? `<p class="text-sm tx-dim">还没有领过蛋——去「今日发现」挑一个吧。</p>` : ""}
      </div>
    </div>
    ${d.snoozedDeals.length || d.dismissedDeals.length ? `<div><h3 class="card-title">搁置与忽略</h3><ul class="mt-3 space-y-2">${restoreRows}</ul></div>` : ""}
    <div>
      <h3 class="card-title">关注的厂商</h3>
      <p class="caption mt-1">关掉的厂商，雷达就不再扫它，卡片也会隐藏。</p>
      <div class="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">${follows}</div>
    </div>
    <div>
      <h3 class="card-title">自定义关注关键词</h3>
      <p class="caption mt-1">比如某个小众工具名、学校合作计划——每日扫描会额外留意。</p>
      <div class="mt-3 flex flex-wrap gap-2">${keywords}</div>
      <form class="mt-3 flex gap-2" id="keywordForm">
        <input id="keywordInput" type="text" placeholder="输入关键词，如 TouchDesigner" aria-label="新关键词" class="glass-input min-h-11 flex-1 rounded-full px-4 text-sm tx-text placeholder-faint"/>
        <button type="submit" class="min-h-11 shrink-0 rounded-full bg-accent px-5 text-sm font-semibold text-white transition hover-bg-accent-hover active:scale-[0.97]" aria-label="添加关键词">添加</button>
      </form>
      ${state.keywordError ? `<p class="mt-1.5 text-xs tx-danger">${esc(state.keywordError)}</p>` : ""}
    </div>
    <div class="apple-card p-5 text-sm leading-relaxed tx-dim">
      <h3 class="text-sm font-semibold tx-text">这个雷达怎么工作</h3>
      <p class="mt-2">网站是面板，推送在外面：每天中午雷达自动联网扫描一遍关注的厂商，把新福利、快到期的活动和 AI 大事摆到这里；真有值得领的蛋或重磅消息时，Muse 会另外在主聊天和微信里提醒你，不用天天自己来刷。</p>
    </div>
  </section>`;
}

/* ===== 组件：已读区 ===== */

function readZoneHtml(d) {
  const open = state.showReadZone;
  const deals = d.readDeals.map((x) => dealCardHtml(x, {})).join("");
  const news = d.readNews.map((x) => newsCardHtml(x, { clear: true })).join("");
  const dismissed = d.dismissedNews.map((x) => newsCardHtml(x, { clear: true })).join("");
  return `<section class="mt-12 pt-6" style="border-top:1px solid var(--border)" aria-label="已读区" data-anim-section="read">
    <button type="button" data-action="read-toggle" data-section-header aria-expanded="${open}" class="glass-row flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl px-4 text-left transition active:scale-[0.99]">
      <span class="card-title">已读（${d.readCount}）<span class="ml-2 text-xs font-medium tx-dim">看过、知道，但没领的都在这儿</span></span>
      <span class="shrink-0 text-sm font-semibold" style="color:var(--link)">${open ? "收起 ▾" : "展开 ▸"}</span>
    </button>
    ${open
      ? `<div class="mt-4 space-y-7" data-section-body>
          ${d.readCount === 0 ? `<p class="apple-card p-6 text-center text-sm tx-dim">还没有已读的——在福利卡或大事卡上点「已读」，就会收进这里，以后想领了随时回来点。</p>` : ""}
          ${d.readDeals.length ? `<div><h3 class="text-sm font-semibold tx-dim">已读福利（${d.readDeals.length}）· 按已读时间从新到旧</h3><div class="stagger mt-3 space-y-4">${deals}</div></div>` : ""}
          ${d.readNews.length ? `<div><h3 class="text-sm font-semibold tx-dim">已读大事（${d.readNews.length}）· 按已读时间从新到旧</h3><div class="stagger mt-3 space-y-4">${news}</div></div>` : ""}
          ${d.dismissedNews.length ? `<div><h3 class="text-sm font-semibold tx-dim">已忽略大事（${d.dismissedNews.length}）· 点「恢复未读」可以捡回来</h3><div class="stagger mt-3 space-y-4">${dismissed}</div></div>` : ""}
        </div>`
      : ""}
  </section>`;
}

/* ===== 组件：各分区 ===== */

const FOLD_DEALS_LIMIT = 6;
const FOLD_NEWS_LIMIT = 8;

function foldBarHtml(kind, expanded, remain) {
  return `<button type="button" class="fold-bar${expanded ? " is-open" : ""}" data-action="fold-toggle" data-kind="${kind}" data-fold-bar="${kind}" aria-expanded="${expanded}" aria-label="${expanded ? "收起列表" : `展开全部，还有 ${remain} 条`}"><span>${expanded ? "收起" : `展开全部 · 还有 ${remain} 条`}</span><svg class="fold-chev" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M5 9.5 L12 16.5 L19 9.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
}

function radarTabHtml(d) {
  const totalDeals = d.listDeals.length;
  const shownDeals = state.dealsExpanded ? d.listDeals : d.listDeals.slice(0, FOLD_DEALS_LIMIT);
  const list = shownDeals.map((x) => dealCardHtml(x, { dismiss: true, favoriteSwipe: true })).join("");
  const expired = d.fExpired.map((x) => dealCardHtml(x, { dismiss: true, clear: true })).join("");
  return `<div>
    ${featuredHtml(d)}
    ${d.showRemindersPanel ? remindersHtml(d) : ""}
    <div class="mt-7 flex flex-wrap items-center justify-between gap-2">
      <h2 class="section-title">待领取的蛋</h2>
      <div class="flex items-center gap-2">
        ${d.pendingDeals.length > 0 ? `<button type="button" class="${BTN_READALL}" data-action="mark-all" data-kind="deal" aria-label="把待领取福利全部标为已读">全部已读<span class="count-badge">${d.pendingDeals.length}</span></button>` : ""}
        <label class="flex items-center gap-2 text-xs tx-dim">排序
          <select id="sortSelect" class="glass-input min-h-9 rounded-full px-3 text-sm tx-text" aria-label="福利排序方式">
            <option value="deadline" ${state.sort === "deadline" ? "selected" : ""}>快截止优先</option>
            <option value="value" ${state.sort === "value" ? "selected" : ""}>价值高优先</option>
            <option value="new" ${state.sort === "new" ? "selected" : ""}>新上架优先</option>
          </select>
        </label>
      </div>
    </div>
    <div class="stagger mt-4 space-y-4" data-fold-list="deals">
      ${list}
      ${d.pendingDeals.length === 0 ? `<p class="apple-card p-6 text-center text-sm tx-dim">暂时没有待领取的福利——雷达每天中午会再扫一遍，有新蛋会第一时间摆在这里。</p>` : ""}
      ${d.pendingDeals.length > 0 && d.fPending.length === 0 ? `<p class="apple-card p-6 text-center text-sm tx-dim">这家厂商暂时没有待领取的福利，点上方「全部厂商」看全部。</p>` : ""}
    </div>
    ${totalDeals > FOLD_DEALS_LIMIT ? foldBarHtml("deals", state.dealsExpanded, totalDeals - FOLD_DEALS_LIMIT) : ""}
    ${d.fExpired.length > 0
      ? `<section class="mt-7" data-anim-section="expired">
          <button type="button" data-action="expired-toggle" data-section-header aria-expanded="${state.showExpired}" class="min-h-9 text-sm font-semibold tx-dim transition active:scale-[0.97]">${state.showExpired ? "▾" : "▸"} 已过期（${d.fExpired.length}）</button>
          ${state.showExpired ? `<div class="stagger mt-3 space-y-4" data-section-body>${expired}</div>` : ""}
        </section>`
      : ""}
    <p class="mt-7 text-xs leading-relaxed tx-dim">福利信息以官方页面为准，领取前请再核对条件与地区限制。本雷达不收集你的账号密码，也不会替你领取——按钮只会把你送到官方页面。</p>
  </div>`;
}

function calendarTabHtml(d) {
  return `<section class="mt-5">
    <h2 class="section-title">额度重置日历</h2>
    <p class="mt-1.5 text-sm leading-relaxed tx-dim">勾选你订阅的服务，提醒中心会优先盯着它们。滚动窗口（如 5 小时）从你开始用起算，没有固定钟点，所以不编造倒计时。</p>
    <div class="stagger mt-4 space-y-4">${d.visibleResets.map(resetCardHtml).join("")}</div>
  </section>`;
}

function newsTabHtml(d) {
  const totalMain = d.fMainNews.length;
  const shownMain = state.newsExpanded ? d.fMainNews : d.fMainNews.slice(0, FOLD_NEWS_LIMIT);
  const main = shownMain.map((x) => newsCardHtml(x, { dismiss: true, favoriteSwipe: true })).join("");
  const normal = d.fNormalNews.map((x) => newsCardHtml(x, { dismiss: true, favoriteSwipe: true })).join("");
  return `<section class="mt-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="section-title">AI 圈大事</h2>
      ${d.unreadNews.length > 0 ? `<button type="button" class="${BTN_READALL}" data-action="mark-all" data-kind="news" aria-label="把 AI 大事全部标为已读">全部已读<span class="count-badge">${d.unreadNews.length}</span></button>` : ""}
    </div>
    <div class="stagger mt-4 space-y-4" data-fold-list="news">
      ${main}
      ${d.mainNews.length === 0 ? `<p class="apple-card p-6 text-center text-sm tx-dim">${d.readNews.length > 0 ? "未读的大事都看完啦，已读的在页面最后的「已读」区里。" : "最近没有值得专门说的 AI 大事，雷达持续盯着。"}</p>` : ""}
      ${d.mainNews.length > 0 && d.fMainNews.length === 0 ? `<p class="apple-card p-6 text-center text-sm tx-dim">这家厂商暂时没有未读大事，点上方「全部厂商」看全部。</p>` : ""}
    </div>
    ${totalMain > FOLD_NEWS_LIMIT ? foldBarHtml("news", state.newsExpanded, totalMain - FOLD_NEWS_LIMIT) : ""}
    ${d.fNormalNews.length > 0
      ? `<div class="mt-5" data-anim-section="normal">
          <button type="button" data-action="normal-toggle" data-section-header aria-expanded="${state.showNormalNews}" class="min-h-9 text-sm font-semibold tx-dim transition active:scale-[0.97]">${state.showNormalNews ? "▾" : "▸"} 普通更新（${d.fNormalNews.length}）</button>
          ${state.showNormalNews ? `<div class="stagger mt-3 space-y-4" data-section-body>${normal}</div>` : ""}
        </div>`
      : ""}
  </section>`;
}

/* ===== 组件：顶部小栏与底部标签栏 ===== */

function tabIcon(tab, active) {
  const line = `fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"`;
  if (tab === "radar") {
    return `<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><circle cx="12" cy="12" r="8.6" ${line}/><circle cx="12" cy="12" r="4.6" ${line} opacity="0.55"/>${active ? `<path d="M12 12 L12 3.4 A8.6 8.6 0 0 1 18.4 5.6 Z" fill="currentColor" opacity="0.30" stroke="none"/>` : ""}<path d="M12 12 L17.6 6.4" ${line}/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="16.6" cy="15" r="1.15" fill="currentColor" stroke="none" opacity="${active ? 1 : 0.5}"/></svg>`;
  }
  if (tab === "calendar") {
    return `<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><rect x="3.4" y="5" width="17.2" height="15.6" rx="3" ${line}/><path d="M3.4 9.7 H20.6" ${line}/><path d="M7.7 3.1 V6.5 M16.3 3.1 V6.5" ${line}/><path d="M15.6 13.1a3.35 3.35 0 1 1 -0.9 2.3" ${line}/><path d="M15.75 10.55 V13.2 H13.1" ${line}/>${active ? `<circle cx="12" cy="15.35" r="1.05" fill="currentColor" stroke="none"/>` : ""}</svg>`;
  }
  if (tab === "news") {
    return `<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><rect x="3.2" y="4.2" width="13.4" height="15.6" rx="2" ${line}/><path d="M16.6 9.2 H18.9 A1.9 1.9 0 0 1 20.8 11.1 V17.8 A2 2 0 0 1 18.8 19.8 H16.6" ${line}/>${active ? `<rect x="5.9" y="7.3" width="4.8" height="3.8" rx="0.9" fill="currentColor" stroke="none"/>` : `<rect x="5.9" y="7.3" width="4.8" height="3.8" rx="0.9" ${line}/>`}<path d="M12.3 8.1 H14 M12.3 10.3 H14" ${line} opacity="0.7"/><path d="M5.9 13.9 H14 M5.9 16.7 H14" ${line}/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><path d="M12 3.1c2.95 0 5.95 4.35 5.95 8.65 0 3.4-2.65 5.75-5.95 5.75s-5.95-2.35-5.95-5.75C6.05 7.45 9.05 3.1 12 3.1Z" ${line} fill="${active ? "currentColor" : "none"}" fill-opacity="${active ? 0.92 : 0}"/>${active ? `<path d="M9.1 10.6 L10.9 12.2 L12.6 10.8 L14.6 12.3" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` : ""}<path d="M4.8 20.7c2.3 1 4.7 1.5 7.2 1.5s4.9-.5 7.2-1.5" ${line}/></svg>`;
}

let tabPillStretch = null;
let tabPillStretching = false;

function tabBarHtml(d) {
  const tabs = [
    { key: "radar", label: "今日发现", badge: d && d.pendingDeals.length ? d.pendingDeals.length : undefined },
    { key: "calendar", label: "重置日历" },
    { key: "news", label: "AI 大事", badge: d && d.unreadNews.length ? d.unreadNews.length : undefined },
    { key: "mine", label: "我的蛋仓" },
  ];
  const items = tabs
    .map((t) => {
      const active = state.tab === t.key;
      return `<button type="button" data-action="goto-tab" data-tab="${t.key}" aria-pressed="${active}" aria-label="${t.badge != null ? `${t.label}，${t.badge} 条待处理` : t.label}" class="tabbar-item${active ? " is-active" : ""}"><span class="tabbar-icon">${tabIcon(t.key, active)}${t.badge != null ? `<span class="tabbar-badge tnum">${t.badge}</span>` : ""}</span><span class="tabbar-label">${t.label}</span></button>`;
    })
    .join("");
  return `<nav class="tabbar" aria-label="雷达分区">
    <div class="tabbar-track" id="tabTrack">
      <span id="tabPill" aria-hidden="true" class="tabbar-pill${tabPillStretching ? " is-stretch is-sliding" : ""}" style="transform:translateX(${TAB_ORDER.indexOf(state.tab) * 100}%)${tabPillStretch != null ? `;--stretch:${tabPillStretch}` : ""}"></span>
      ${items}
    </div>
  </nav>`;
}

function miniHeaderHtml(d) {
  /* 有厂商筛选行时顶栏与筛选行合成一块连续玻璃（has-chips 去顶栏底边） */
  const hasChips = !!(d && state.tab !== "mine" && state.data?.vendors?.length > 1);
  return `<div class="mini-header${hasChips ? " has-chips" : ""}" id="miniHeader" aria-hidden="true">
    <div class="mini-header-inner">
      <span class="mini-header-title" id="miniTitle">${esc(TAB_TITLES[state.tab])}</span>
      ${d && d.pendingDeals.length > 0 ? `<span class="mini-header-count">今日 <b>${d.pendingDeals.length}</b> 个鸡蛋</span>` : ""}
    </div>
  </div>`;
}

/* ===== 组件：问 AI 面板与撤销条 ===== */

function askPanelHtml() {
  const ask = state.askPanel;
  if (!ask) return "";
  return `<div class="fixed inset-x-0 bottom-0 z-20 px-4 transition-opacity duration-300 ${state.askLeaving ? "pointer-events-none opacity-0" : "opacity-100"}" style="padding-bottom:calc(88px + env(safe-area-inset-bottom, 0px))" role="dialog" aria-label="问 AI 问题已生成">
    <div class="glass-panel mx-auto w-full max-w-3xl p-5">
      <p class="text-sm font-semibold tx-text">${ask.copied ? "已复制，去主对话粘贴发送，我马上分析" : "问题已生成，去主对话粘贴发送，我马上分析"}</p>
      <p class="mt-2 max-h-28 overflow-y-auto text-xs leading-relaxed tx-dim">${esc(ask.question)}</p>
      <div class="mt-3.5 flex flex-wrap gap-2">
        <button type="button" data-action="ask-copy" class="min-h-10 rounded-full bg-accent px-5 text-sm font-semibold text-white transition hover-bg-accent-hover active:scale-[0.97]" aria-label="复制这条问 AI 的问题">${ask.copied ? "再复制一次" : "点此复制"}</button>
        <button type="button" data-action="ask-close" class="min-h-10 rounded-full bg-surface-2 px-5 text-sm font-medium tx-text transition active:scale-[0.97]" aria-label="关闭问 AI 提示">关闭</button>
      </div>
    </div>
  </div>`;
}

function undoHtml() {
  const undo = state.undo;
  if (!undo) return "";
  return `<div class="undo-toast" role="status">
    <span>已把 ${undo.count} 条${undo.kind === "deal" ? "福利" : "大事"}标为已读</span>
    <button type="button" class="undo-toast-btn" data-action="undo" aria-label="撤销全部已读，恢复为未读">撤销</button>
    <button type="button" class="undo-toast-close" data-action="undo-dismiss" aria-label="关闭撤销提示">✕</button>
  </div>`;
}

/* ===== 组件：详情面板 ===== */

function sheetPanelStyle(theme) {
  const dk = theme.dark;
  if (dk) {
    return `background:radial-gradient(430px 210px at 85% -5%, ${theme.glow}59, rgba(0,0,0,0) 60%), radial-gradient(390px 230px at 0% 0%, ${theme.glow2}40, rgba(0,0,0,0) 55%), ${theme.bg};color:#ffffff;--sheet-accent:${theme.accent}`;
  }
  return `background:radial-gradient(430px 210px at 85% -5%, ${theme.glow}30, rgba(0,0,0,0) 60%), ${theme.bg}`;
}

function sheetDealHtml(deal) {
  const theme = dealTheme(deal);
  const brand = dealBrand(deal);
  const dk = theme.dark;
  const tx = dk ? "#ffffff" : "var(--text)";
  const td = dk ? "rgba(255,255,255,0.68)" : "var(--dim)";
  const chipDk = dk ? "color:#ffffff;background:rgba(255,255,255,0.15);border-color:rgba(255,255,255,0.28)" : "";
  const expired = isExpired(deal);
  const remain = deal.expires_at != null ? deal.expires_at - state.now : null;
  const urgent = remain != null && remain > 0 && remain <= 3 * 86400e3;
  const claimed = deal.state === "claimed";
  const isRead = deal.state === "read";
  const stateText = expired ? "已过期" : claimed ? "已领取" : isRead ? "已读 · 没领" : deal.state === "snoozed" ? "稍后提醒中" : "待领取";
  const primaryUrl = !expired && deal.claim_link ? deal.claim_link : "";
  const fallbackUrl = !primaryUrl ? deal.source_url : "";
  const bHC = hcClass(theme);
  const body = `<div class="flex items-center gap-3 pr-14">
      ${vendorBlock(brand, 46)}
      <div class="min-w-0 flex-1">
        <p class="truncate text-[15px] font-semibold" style="color:${tx}">${esc(dealVendorLabel(deal))}</p>
        <p class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
          <span class="font-medium" style="color:${dk ? esc(theme.accent) : esc(brand.accent)}">${esc(KIND_LABEL[deal.kind] ?? deal.kind)}</span>
          <span class="glass-chip" style="font-size:11px;${chipDk}">${stateText}</span>
          ${deal.favorite ? favBadge() : ""}
          ${deal.featured_reason ? `<span class="glass-chip" style="font-size:11px;${chipDk}">${esc(deal.featured_reason)}</span>` : ""}
          ${deal.has_update ? `<span class="glass-chip" style="font-size:11px;color:${dk ? "#ffb38a" : "#b64400"};background:rgba(255,149,0,0.16)">有更新</span>` : ""}
        </p>
      </div>
    </div>
    <h2 class="mt-4 text-[21px] font-bold leading-snug tracking-[-0.01em]" style="color:${tx}">${esc(deal.title)}</h2>
    <div class="mt-3.5 flex flex-wrap items-center gap-2">
      ${deal.value_label ? `<span class="tnum inline-flex items-center gap-1" style="border-radius:999px;padding:0.45rem 0.85rem;font-size:15px;font-weight:800;line-height:1.25;color:${dk ? "#ffffff" : esc(brand.accent)};background:${dk ? esc(theme.badgeBg) : `${esc(brand.accent)}1f`};border:1px solid ${dk ? esc(theme.badgeBorder) : `${esc(brand.accent)}59`}"><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="${BOLT_PATH}" fill="currentColor"/></svg>${esc(deal.value_label)}</span>` : ""}
      <span class="glass-chip" style="${chipDk}">领取 +${deal.points} 分</span>
      ${expired
        ? `<span class="glass-chip" style="${chipDk};color:${dk ? "#ff9d97" : "var(--danger)"}">已过期</span>`
        : remain != null
          ? `<span class="glass-chip tnum" style="${urgent ? `color:${dk ? "#ffb38a" : "#b64400"};background:rgba(255,149,0,0.16)` : chipDk}">◷ 剩 ${fmtCountdown(remain)}截止</span>`
          : `<span class="glass-chip" style="${chipDk}">长期有效 · 无固定截止</span>`}
    </div>
    <p class="mt-4 text-[15px] leading-[1.75]" style="color:${tx}">${esc(deal.description)}</p>
    ${deal.eligibility ? `<div class="mt-4 rounded-2xl px-4 py-3" style="background:${dk ? "rgba(255,255,255,0.10)" : "rgba(120,120,128,0.09)"}"><p class="text-xs font-semibold" style="color:${td}">领取条件</p><p class="mt-1 text-sm leading-relaxed" style="color:${tx}">${esc(deal.eligibility)}</p></div>` : ""}
    <div class="mt-5 space-y-1.5 border-t pt-4 text-[13px] leading-relaxed" style="border-color:${dk ? "rgba(255,255,255,0.16)" : "var(--border)"};color:${td}">
      <p>来源：${esc(deal.source_name || "—")}${deal.source_url ? ` · <a class="font-medium" style="color:${dk ? esc(theme.accent) : "var(--link)"}" href="${esc(deal.source_url)}" target="_blank" rel="noreferrer">${esc(domainOf(deal.source_url))} →</a>` : ""}</p>
      <p>${fmtDate(deal.verified_at) ? `核实于 ${fmtDate(deal.verified_at)} · ` : ""}上架于 ${fmtDate(deal.discovered_at)}</p>
      <p>截止：${deal.expires_at != null ? fmtDateTime(deal.expires_at) : "长期有效，无固定截止"}</p>
    </div>`;
  const primary = primaryUrl
    ? `<a class="sheet-primary${dk ? " on-dark" : ""}" href="${esc(primaryUrl)}" target="_blank" rel="noreferrer" aria-label="去官方页领取：${esc(deal.title)}">去领取 →</a><p class="sheet-domain" ${dk ? 'style="color:rgba(255,255,255,0.6)"' : ""}>将打开 ${esc(domainOf(primaryUrl))}</p>`
    : fallbackUrl
      ? `<a class="sheet-primary${dk ? " on-dark" : ""}" href="${esc(fallbackUrl)}" target="_blank" rel="noreferrer" aria-label="打开来源页看这条福利：${esc(deal.title)}">去来源页看看 →<span class="rounded-full px-2 py-0.5 text-[11px] font-bold" style="background:${dk ? "rgba(0,0,0,0.16)" : "rgba(255,255,255,0.28)"}">来源页</span></a><p class="sheet-domain" ${dk ? 'style="color:rgba(255,255,255,0.6)"' : ""}>这条没有公开领取页 · 将打开来源页 ${esc(domainOf(fallbackUrl))}</p>`
      : `<p class="sheet-domain" style="margin-top:0${dk ? ";color:rgba(255,255,255,0.6)" : ""}">来源：${esc(deal.source_name || "暂无链接")}</p>`;
  /* 忽略按钮已删（2026-12-03）：忽略走列表卡 ✕ 与左滑删除，稍后是唯一入口保留。
     按钮按规整网格排布（btn-grid n{数}）：5 个时第一行三等分、第二行收藏/已读两等分 */
  const pN = "btn-pill pill-neutral";
  const sheetBtns = [];
  if (isRead) {
    if (!expired) sheetBtns.push(`<button type="button" class="${pN} pill-claimed" data-action="sheet-deal-state" data-id="${deal.id}" data-next="claimed" aria-label="标记已领取：${esc(deal.title)}"><span class="pill-check">✓</span>已领取</button>`);
    sheetBtns.push(`<button type="button" class="${pN}" data-action="sheet-deal-state" data-id="${deal.id}" data-next="pending" aria-label="恢复为待领取：${esc(deal.title)}">恢复待领取</button>`);
  } else if (claimed) {
    sheetBtns.push(`<button type="button" class="${pN}" data-action="sheet-deal-state" data-id="${deal.id}" data-next="pending" aria-label="撤销已领取：${esc(deal.title)}">撤销已领取</button>`);
  } else if (expired) {
    sheetBtns.push(`<button type="button" class="${pN}" data-action="sheet-deal-state" data-id="${deal.id}" data-next="cleared" aria-label="清除这条已过期福利：${esc(deal.title)}">清除这条</button>`);
  } else {
    sheetBtns.push(`<button type="button" class="${pN} pill-claimed" data-action="sheet-deal-state" data-id="${deal.id}" data-next="claimed" aria-label="标记已领取：${esc(deal.title)}"><span class="pill-check">✓</span>已领取</button>`);
    sheetBtns.push(deal.state === "snoozed"
      ? `<button type="button" class="${pN}" data-action="sheet-deal-state" data-id="${deal.id}" data-next="pending" aria-label="恢复为待领取：${esc(deal.title)}">恢复待领取</button>`
      : `<button type="button" class="${pN} pill-snooze" data-action="sheet-deal-state" data-id="${deal.id}" data-next="snoozed" aria-label="稍后提醒：${esc(deal.title)}">稍后</button>`);
  }
  sheetBtns.push(`<button type="button" class="btn-pill pill-ask" data-action="ask" data-kind="deal" data-id="${deal.id}" aria-label="问 AI 分析这条福利：${esc(deal.title)}">问 AI</button>`);
  sheetBtns.push(`<button type="button" class="btn-pill pill-fav${deal.favorite ? " is-on" : ""}" data-action="favorite" data-kind="deal" data-id="${deal.id}" aria-label="${deal.favorite ? "取消收藏" : "收藏"}这条福利：${esc(deal.title)}" aria-pressed="${!!deal.favorite}">☆ ${deal.favorite ? "已收藏" : "收藏"}</button>`);
  if (!isRead && !claimed && !expired) {
    sheetBtns.push(`<button type="button" class="${pN} pill-read" data-action="sheet-deal-state" data-id="${deal.id}" data-next="read" aria-label="标记已读：${esc(deal.title)}">已读</button>`);
  }
  const actions = `${primary}
    <div class="pill-row sheet-btn-row">${sheetBtns.join("")}</div>`;
  return { body, actions, theme, dk, label: `福利详情：${deal.title}` };
}

function sheetNewsHtml(item) {
  const theme = newsTheme(item);
  const dk = theme.dark;
  const tx = dk ? "#ffffff" : "var(--text)";
  const td = dk ? "rgba(255,255,255,0.68)" : "var(--dim)";
  const chipDk = dk ? "color:#ffffff;background:rgba(255,255,255,0.15);border-color:rgba(255,255,255,0.28)" : "";
  const brandBase = brandFor(brandKeyForLabel(item.vendor_label), item.vendor_label);
  const brand = /gemini/i.test(item.vendor_label) && brandBase.icon === "google" ? { ...brandBase, icon: "gemini" } : brandBase;
  const levelText = item.level === "major" ? "重磅" : item.level === "notable" ? "值得看" : "普通更新";
  const isRead = item.state === "read";
  const isDismissed = item.state === "dismissed";
  const bHC = hcClass(theme);
  const body = `<div class="flex items-center gap-3 pr-14">
      ${vendorBlock(brand, 46)}
      <div class="min-w-0 flex-1">
        <p class="truncate text-[15px] font-semibold" style="color:${tx}">${esc(newsVendorLabel(item) || "AI 圈")}</p>
        <p class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
          <span class="glass-chip" style="font-size:11px;${chipDk}">${levelText}</span>
          ${item.favorite ? favBadge() : ""}
          <span class="tnum" style="color:${td}">${esc(item.event_date)}</span>
          ${isRead ? `<span class="glass-chip" style="font-size:11px;${chipDk}">已读</span>` : ""}
          ${isDismissed ? `<span class="glass-chip" style="font-size:11px;${chipDk}">已忽略</span>` : ""}
          ${item.has_update ? `<span class="glass-chip" style="font-size:11px;color:${dk ? "#ffb38a" : "#b64400"};background:rgba(255,149,0,0.16)">有更新</span>` : ""}
        </p>
      </div>
    </div>
    <h2 class="mt-4 text-[21px] font-bold leading-snug tracking-[-0.01em]" style="color:${tx}">${esc(item.title)}</h2>
    <p class="mt-3.5 text-[15px] leading-[1.75]" style="color:${tx}">${esc(item.summary)}</p>
    <div class="mt-5 space-y-1.5 border-t pt-4 text-[13px] leading-relaxed" style="border-color:${dk ? "rgba(255,255,255,0.16)" : "var(--border)"};color:${td}">
      <p>来源：${esc(item.source_name || "—")}</p>
      <p>事件日期：${esc(item.event_date)}</p>
    </div>`;
  const primary = item.source_url
    ? `<a class="sheet-primary${dk ? " on-dark" : ""}" href="${esc(item.source_url)}" target="_blank" rel="noreferrer" aria-label="查看原文：${esc(item.title)}">查看原文 →</a><p class="sheet-domain" ${dk ? 'style="color:rgba(255,255,255,0.6)"' : ""}>将打开 ${esc(domainOf(item.source_url))}</p>`
    : `<p class="sheet-domain" style="margin-top:0${dk ? ";color:rgba(255,255,255,0.6)" : ""}">来源：${esc(item.source_name || "暂无链接")}</p>`;
  /* 忽略按钮已删（2026-12-03）：忽略走列表卡 ✕ 与左滑删除 */
  const pN = "btn-pill pill-neutral";
  const sheetBtns = [];
  if (isRead || isDismissed) {
    sheetBtns.push(`<button type="button" class="${pN}" data-action="sheet-news-state" data-id="${item.id}" data-next="pending" aria-label="恢复为未读：${esc(item.title)}">恢复未读</button>`);
  } else {
  }
  sheetBtns.push(`<button type="button" class="btn-pill pill-ask" data-action="ask" data-kind="news" data-id="${item.id}" aria-label="问 AI 分析这条大事：${esc(item.title)}">问 AI</button>`);
  sheetBtns.push(`<button type="button" class="btn-pill pill-fav${item.favorite ? " is-on" : ""}" data-action="favorite" data-kind="news" data-id="${item.id}" aria-label="${item.favorite ? "取消收藏" : "收藏"}这条大事：${esc(item.title)}" aria-pressed="${!!item.favorite}">☆ ${item.favorite ? "已收藏" : "收藏"}</button>`);
  if (!isRead && !isDismissed) {
    sheetBtns.push(`<button type="button" class="${pN} pill-read" data-action="sheet-news-state" data-id="${item.id}" data-next="read" aria-label="标记已读：${esc(item.title)}">已读</button>`);
  }
  const actions = `${primary}
    <div class="pill-row sheet-btn-row">${sheetBtns.join("")}</div>`;
  return { body, actions, theme, dk, label: `大事详情：${item.title}` };
}

/* ===== 渲染 ===== */

let lastTabRendered = null;
let lastSignature = "";
let lastTabIdx = 0;
let lastRemindersVisible = false;
let levelSweepPlayed = false;

function headerDateText() {
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    weekday: "long",
  }).formatToParts(new Date(state.now));
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("month")}月${get("day")}日 ${get("weekday")}`;
}

function tabContentHtml(d) {
  switch (state.tab) {
    case "calendar":
      return calendarTabHtml(d);
    case "news":
      return newsTabHtml(d);
    case "mine":
      return vaultHtml(d);
    default:
      return radarTabHtml(d);
  }
}

function computeSignature(d) {
  if (!d) return "nodata";
  const ids = (arr) => arr.map((x) => `${x.id}:${x.state}:${x.favorite ? 1 : 0}:${x.has_update ? 1 : 0}`).join(",");
  const data = state.data;
  const sp = data?.scan_progress;
  return [
    state.tab,
    state.deferredVendor ?? "",
    ids(d.featuredDeals),
    ids(d.listDeals),
    ids(d.fExpired),
    ids(d.fMainNews),
    ids(d.fNormalNews),
    d.visibleResets.map((r) => r.key).join(","),
    ids(d.favDeals),
    ids(d.favNews),
    ids(d.claimedDeals),
    ids(d.readDeals),
    ids(d.readNews),
    ids(d.dismissedNews),
    ids(d.snoozedDeals ?? []),
    ids(d.dismissedDeals ?? []),
    d.showRemindersPanel ? d.remindersCount : 0,
    state.sort,
    state.dealsExpanded ? 1 : 0,
    state.newsExpanded ? 1 : 0,
    state.showReadZone ? 1 : 0,
    state.showExpired ? 1 : 0,
    [...state.resetOpen].sort().join(","),
    state.scan.phase,
    sp ? `${sp.done}/${sp.total}/${sp.active ? 1 : 0}` : "",
    data?.last_scan_at ?? "",
    data?.total_points ?? "",
    JSON.stringify(data?.follows ?? {}),
    (data?.subscribed ?? []).join(","),
    (data?.keywords ?? []).join(","),
    state.undo ? state.undo.text : "",
    state.ask ? `${state.ask.kind}:${state.ask.id}` : "",
    state.remindersLeaving ? 1 : 0,
    state.loading ? 1 : 0,
    state.loadFailed ? 1 : 0,
    Math.floor(state.now / 60000),
  ].join(";");
}

function suppressRemindersReplay(d) {
  const rc = document.getElementById("reminderCenter");
  if (rc && lastRemindersVisible && !state.remindersLeaving) rc.style.animation = "none";
  lastRemindersVisible = !!(d && d.showRemindersPanel);
}

function render() {
  const root = document.getElementById("root");
  if (!root) return;
  const d = state.data ? derived() : null;
  const tabChanged = state.tab !== lastTabRendered;
  const sig = computeSignature(d);
  /* 指纹未变不重建 DOM（轮询/周期渲染防卡顿）：倒计时按分钟粒度已含在指纹里 */
  if (!tabChanged && sig === lastSignature && lastSignature !== "") {
    if (state.detail && !sheetState.entering && !sheetState.leaving && !sheetState.dragLeaving && !sheetState.dragging) renderSheet(true);
    return;
  }
  const staticStagger = !tabChanged && sig === lastSignature;
  const scrollY = window.scrollY;
  const titleStyle = tabChanged ? "" : ` style="animation:none"`;
  root.innerHTML = `<div class="min-h-screen tx-text">
    <div class="ambient" aria-hidden="true"><span class="orb orb-blue"></span><span class="orb orb-purple"></span><span class="orb orb-cyan"></span></div>
    ${miniHeaderHtml(d)}
    <main class="mx-auto w-full max-w-3xl px-5" style="padding-bottom:calc(150px + env(safe-area-inset-bottom, 0px))">
      <header class="rise mt-5 px-1">
        <p class="page-eyebrow">${headerDateText()}</p>
        <h1 class="page-title"${titleStyle}>${esc(TAB_TITLES[state.tab])}</h1>
      </header>
      ${d ? heroHtml(d) : ""}
      ${d ? chipsHtml() : ""}
      ${state.loading && !state.data ? `<p class="py-10 text-center text-sm tx-dim">雷达预热中…</p>` : ""}
      ${state.loadFailed && !state.data ? `<p class="py-10 text-center text-sm tx-danger">雷达暂时没连上，下拉或稍后再打开试试。</p>` : ""}
      <div id="tabContent" class="${state.tabDir >= 0 ? "tab-enter-right" : "tab-enter-left"}"${tabChanged ? "" : ` style="animation:none"`}>${d ? tabContentHtml(d) : ""}</div>
      <div id="readZoneWrap">${d ? readZoneHtml(d) : ""}</div>
    </main>
    ${tabBarHtml(d)}
    ${askPanelHtml()}
    ${undoHtml()}
  </div>`;
  if (staticStagger) root.querySelectorAll(".stagger").forEach((el) => el.classList.add("stagger-static"));
  suppressRemindersReplay(d);
  if (!tabChanged) root.querySelectorAll(".rise").forEach((el) => { el.style.animation = "none"; });
  if (!tabChanged) {
    const icon = root.querySelector(".tabbar-item.is-active .tabbar-icon");
    if (icon) icon.style.animation = "none";
    const mt = document.getElementById("miniTitle");
    if (mt) mt.style.animation = "none";
  }
  postRender(tabChanged);
  if (tabChanged) {
    /* 切分区回顶部（与空间版一致）：DOM 替换后强制回顶，rAF 再补一次防锚定/布局后被拉回 */
    window.scrollTo(0, 0);
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      updateMiniHeader();
    });
  } else if (scrollY > 0) {
    /* 同分区操作（展开/筛选/状态变更）保持滚动位置不动 */
    window.scrollTo(0, scrollY);
  }
  lastTabRendered = state.tab;
  lastSignature = sig;
  if (state.detail && !sheetState.entering && !sheetState.leaving && !sheetState.dragLeaving && !sheetState.dragging) {
    renderSheet(true);
  }
}

function renderTabContent() {
  const tc = document.getElementById("tabContent");
  if (!tc || !state.data) {
    render();
    return;
  }
  const d = derived();
  const sig = computeSignature(d);
  const staticStagger = sig === lastSignature;
  tc.innerHTML = tabContentHtml(d);
  const rz = document.getElementById("readZoneWrap");
  if (rz) rz.innerHTML = readZoneHtml(d);
  if (staticStagger) {
    tc.querySelectorAll(".stagger").forEach((el) => el.classList.add("stagger-static"));
    if (rz) rz.querySelectorAll(".stagger").forEach((el) => el.classList.add("stagger-static"));
  }
  suppressRemindersReplay(d);
  /* 后置初始化异常不得中断调用方的动画流程（复验第二轮：折叠展开曾因
     渲染后步骤异常而整段跳过高度动画、瞬时切换） */
  try { initCarousel(); } catch (err) { console.warn("initCarousel failed", err); }
  try { bindSwipes(); } catch (err) { console.warn("bindSwipes failed", err); }
  lastSignature = sig;
}

function postRender(tabChanged) {
  /* 切页进入今日发现须重播精选光扫（空间版规格）：切页即清已播标记，
     initCarousel 在雷达页重新触发；离开雷达页同样清标记保证下次进入重播 */
  if (tabChanged) carousel.sweepPlayed = false;
  updateMiniHeader();
  animateTabPill(tabChanged);
  snapChipPill();
  initCarousel();
  bindSwipes();
  bindTabbarDrag();
  if (state.tab === "mine") {
    if (!levelSweepPlayed && !isReducedMotion()) {
      levelSweepPlayed = true;
      const card = document.querySelector(".level-card");
      if (card) {
        setTimeout(() => card.classList.add("do-sweep"), 90);
        setTimeout(() => card.classList.remove("do-sweep"), 1850);
      }
    }
  } else {
    levelSweepPlayed = false;
  }
}

/* ===== 详情面板渲染与拖拽 ===== */

function renderSheet(preserveScroll = false) {
  const root = document.getElementById("sheetRoot");
  if (!root) return;
  if (!state.detail || !state.data) {
    root.innerHTML = "";
    return;
  }
  const item =
    state.detail.type === "deal"
      ? state.data.deals.find((x) => x.id === state.detail.id)
      : state.data.news.find((x) => x.id === state.detail.id);
  if (!item) {
    root.innerHTML = "";
    return;
  }
  const prevScroll = preserveScroll ? root.querySelector(".sheet-scroll")?.scrollTop ?? 0 : 0;
  const built = state.detail.type === "deal" ? sheetDealHtml(item) : sheetNewsHtml(item);
  const animating = sheetState.entering || sheetState.leaving || sheetState.dragLeaving || sheetState.dragging;
  const panelCls = `sheet-panel${sheetState.entering ? " is-entering" : ""}${sheetState.leaving ? " is-leaving is-closing" : ""}${sheetState.dragging ? " is-dragging" : ""}${animating ? " is-animating" : ""}${built.dk ? " is-dark" : ""}`;
  root.innerHTML = `<div class="sheet-backdrop${sheetState.leaving || sheetState.dragLeaving ? " is-leaving" : ""}" data-action="sheet-close" aria-hidden="true"></div>
  <div class="sheet-wrap">
    <div class="${panelCls}" id="sheetPanel" role="dialog" aria-modal="true" aria-label="${esc(built.label)}" style="${sheetPanelStyle(built.theme)}">
      <div data-sheet-handle style="touch-action:none;cursor:grab;flex:none"><div class="sheet-handle"${built.dk ? ` style="background:rgba(255,255,255,0.38)"` : ""}></div></div>
      <button type="button" class="sheet-close${built.dk ? " on-dark" : ""}" data-action="sheet-close" aria-label="收起详情，回到列表"><span class="sheet-close-dot"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M6 9.5 L12 15.5 L18 9.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span></button>
      <div class="sheet-scroll px-5 pb-5 pt-1 sm:px-6">${built.body}</div>
      <div class="sheet-actions"${built.dk ? ` style="background:transparent;border-top-color:rgba(255,255,255,0.18);backdrop-filter:none;-webkit-backdrop-filter:none"` : ""}>${built.actions}</div>
    </div>
  </div>`;
  if (preserveScroll) {
    const sc = root.querySelector(".sheet-scroll");
    if (sc) sc.scrollTop = prevScroll;
  }
  bindSheetDrag();
}

function bindSheetDrag() {
  const handle = document.querySelector("[data-sheet-handle]");
  const panel = document.getElementById("sheetPanel");
  if (!handle || !panel) return;
  let drag = null;
  handle.addEventListener("pointerdown", (e) => {
    if (sheetState.leaving || sheetState.dragLeaving) return;
    if (e.button != null && e.button !== 0) return;
    drag = { startY: e.clientY, dy: 0, raf: 0, pointerId: e.pointerId };
    sheetState.dragging = true;
    sheetState.entering = false;
    panel.classList.add("is-dragging", "is-animating");
    panel.classList.remove("is-entering");
    panel.style.transition = "none";
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {}
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag) return;
    drag.dy = Math.max(0, e.clientY - drag.startY);
    if (!drag.raf) {
      drag.raf = requestAnimationFrame(() => {
        drag.raf = 0;
        if (!drag) return;
        panel.style.transform = `translateY(${drag.dy}px)`;
        panel.style.opacity = String(1 - Math.min(0.35, drag.dy / 700));
      });
    }
  });
  const end = () => {
    if (!drag) return;
    const dy = drag.dy;
    drag = null;
    if (dy > 88) {
      sheetState.dragLeaving = true;
      panel.style.transition = "transform 0.24s cubic-bezier(0.22,1,0.36,1), opacity 0.24s ease-out";
      panel.style.transform = "translateY(105%)";
      panel.style.opacity = "0";
      const bd = document.querySelector(".sheet-backdrop");
      if (bd) bd.classList.add("is-leaving");
      setTimeout(unmountSheet, 255);
    } else {
      sheetState.dragging = false;
      panel.style.transition = "transform 0.32s cubic-bezier(0.22,1,0.36,1), opacity 0.25s ease-out";
      panel.style.transform = "translateY(0)";
      panel.style.opacity = "1";
      setTimeout(() => {
        panel.classList.remove("is-dragging", "is-animating");
        panel.style.transition = "";
        panel.style.transform = "";
        panel.style.opacity = "";
      }, 340);
    }
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

/* ===== 厂商胶囊滑动 ===== */

function chipEls() {
  const row = document.getElementById("chipRow");
  if (!row) return null;
  return { row, pill: document.getElementById("chipPill"), buttons: [...row.querySelectorAll("[data-chip-key]")] };
}

function activeChipBtn(buttons) {
  const k = state.vendorFilter ?? "__all__";
  return buttons.find((b) => b.dataset.chipKey === k) ?? buttons[0];
}

function placeChipPill(btn, animate) {
  const els = chipEls();
  if (!els || !els.pill || !btn) return;
  const pill = els.pill;
  if (!animate) pill.style.transition = "none";
  pill.style.width = `${btn.offsetWidth}px`;
  pill.style.height = `${btn.offsetHeight}px`;
  pill.style.transform = `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`;
  chipPillGeom = { x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight };
  if (!animate) {
    void pill.offsetWidth;
    pill.style.transition = "";
  }
}

function syncChipClips(animate) {
  const els = chipEls();
  if (!els || !chipPillGeom) return;
  const { x, y, w, h } = chipPillGeom;
  for (const btn of els.buttons) {
    const stack = btn.querySelector(".chip-stack");
    const top = btn.querySelector(".chip-layer-top");
    if (!stack || !top) continue;
    const sx = btn.offsetLeft + stack.offsetLeft;
    const sy = btn.offsetTop + stack.offsetTop;
    const sw = stack.offsetWidth;
    const sh = stack.offsetHeight;
    const ix = Math.max(sx, x);
    const iy = Math.max(sy, y);
    const ix2 = Math.min(sx + sw, x + w);
    const iy2 = Math.min(sy + sh, y + h);
    if (!animate) top.style.transition = "none";
    if (ix2 <= ix || iy2 <= iy) {
      /* +1：offsetWidth 取整会留 0.x px 白字细缝，多裁 1px 保证全隐 */
      top.style.clipPath = `inset(0px 0px 0px ${sw + 1}px)`;
    } else {
      top.style.clipPath = `inset(${iy - sy}px ${sx + sw - ix2}px ${sy + sh - iy2}px ${ix - sx}px)`;
    }
    if (!animate) {
      void top.offsetWidth;
      top.style.transition = "";
    }
  }
}

function snapChipPill() {
  const els = chipEls();
  if (!els || !els.pill) return;
  const btn = activeChipBtn(els.buttons);
  if (!btn) return;
  placeChipPill(btn, false);
  els.pill.style.opacity = "1";
  chipPillLive = true;
  /* 胶囊就位后立刻规范化按钮行内样式：首屏渲染时 pill 未就位，选中
     chip 带行内实色样式（含 color:#ffffff 兜底）；不清理的话，切换厂商
     后该 chip 的行内白色会残留，底层文字变白字压浅底、整颗消失，
     直到切页重渲染才恢复（2026-12-04 真机 bug 根因）。 */
  updateChipActiveStyles();
  syncChipClips(false);
}

/* 胶囊滑动期间逐帧按胶囊真实矩形裁剪双层文字：CSS clip-path 过渡与
   transform 过渡同曲线只能近似跟随（裁剪边界斜率与胶囊位移斜率不同，
   胶囊宽度点击瞬间跳变也会造成一帧错位）；rAF 每帧读胶囊实际矩形
   （含拉伸 scale）算交集写裁剪，揭示边界与胶囊边缘逐帧严丝合缝，
   任何一帧白字只出现在胶囊覆盖处、深字只出现在未覆盖处。快速连点
   时 token 作废旧循环，新循环按当前矩形继续跟随。循环结束（或 420ms
   兜底超时）落定到几何终值，保证静止态精确。 */
let chipClipDriveToken = 0;

function syncChipClipsFromPillRect() {
  const els = chipEls();
  if (!els || !els.pill) return;
  const pr = els.pill.getBoundingClientRect();
  for (const btn of els.buttons) {
    const stack = btn.querySelector(".chip-stack");
    const top = btn.querySelector(".chip-layer-top");
    if (!stack || !top) continue;
    const sr = stack.getBoundingClientRect();
    const ix = Math.max(sr.left, pr.left);
    const iy = Math.max(sr.top, pr.top);
    const ix2 = Math.min(sr.right, pr.right);
    const iy2 = Math.min(sr.bottom, pr.bottom);
    top.style.transition = "none";
    if (ix2 <= ix || iy2 <= iy) {
      top.style.clipPath = `inset(0px 0px 0px ${sr.width}px)`;
    } else {
      top.style.clipPath = `inset(${iy - sr.top}px ${sr.right - ix2}px ${sr.bottom - iy2}px ${ix - sr.left}px)`;
    }
  }
}

function driveChipClips() {
  const token = ++chipClipDriveToken;
  syncChipClipsFromPillRect();
  const t0 = performance.now();
  const step = () => {
    if (token !== chipClipDriveToken) return;
    syncChipClipsFromPillRect();
    if (performance.now() - t0 < 360) {
      requestAnimationFrame(step);
    } else {
      syncChipClips(false);
    }
  };
  requestAnimationFrame(step);
  setTimeout(() => {
    if (token === chipClipDriveToken) syncChipClips(false);
  }, 420);
}

function animateChipPillTo(key, dist) {
  const els = chipEls();
  if (!els || !els.pill) return;
  const btn = els.buttons.find((b) => b.dataset.chipKey === (key ?? "__all__"));
  if (!btn) return;
  const pill = els.pill;
  chipPillLive = true;
  pill.style.opacity = "1";
  const color = key ? pillSolid(vendorThemeForKey(key).solid) : "#1d1d1f";
  pill.style.backgroundColor = color;
  pill.classList.toggle("is-dark-pill", isDarkPill(color));
  pill.style.borderColor = color === "#ffffff" ? "rgba(60,60,67,0.28)" : "transparent";
  pill.style.setProperty("--stretch", String(1 + Math.min(0.12, 0.03 + dist * 0.02)));
  pill.classList.add("is-stretch");
  chipStretching = true;
  setTimeout(() => {
    pill.classList.remove("is-stretch");
    chipStretching = false;
  }, 320);
  placeChipPill(btn, true);
  driveChipClips();
}

function updateChipActiveStyles() {
  const els = chipEls();
  if (!els) return;
  const activeKey = state.vendorFilter ?? "__all__";
  for (const btn of els.buttons) {
    const isActive = btn.dataset.chipKey === activeKey;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
    if (isActive && chipPillLive) {
      btn.style.background = "transparent";
      btn.style.borderColor = "transparent";
      btn.style.boxShadow = "none";
      btn.style.backdropFilter = "none";
      btn.style.webkitBackdropFilter = "none";
      /* 文字色归双层裁剪管，按钮行内 color 必须清掉：首屏兜底样式
         写入的 color:#ffffff 若残留，胶囊移走后底层文字仍是白字
         压浅底（2026-12-04「全部厂商」文字消失 bug）。 */
      btn.style.color = "";
    } else if (!isActive) {
      btn.style.background = "";
      btn.style.borderColor = "";
      btn.style.boxShadow = "";
      btn.style.backdropFilter = "";
      btn.style.webkitBackdropFilter = "";
      btn.style.color = "";
    }
  }
}

/* ===== 底部标签栏胶囊与拖拽 ===== */

let tabbarSuppressUntil = 0;

function animateTabPill(tabChanged) {
  const pill = document.getElementById("tabPill");
  const idx = TAB_ORDER.indexOf(state.tab);
  if (pill && tabChanged) {
    pill.style.transition = "none";
    pill.style.transform = `translateX(${lastTabIdx * 100}%)`;
    pill.classList.add("is-sliding");
    void pill.offsetWidth;
    pill.style.transition = "";
    pill.style.transform = `translateX(${idx * 100}%)`;
    if (tabPillStretch != null) {
      pill.style.setProperty("--stretch", String(tabPillStretch));
      pill.classList.add("is-stretch");
      tabPillStretching = true;
    }
    setTimeout(() => {
      pill.classList.remove("is-stretch", "is-sliding");
      tabPillStretching = false;
    }, 500);
  }
  lastTabIdx = idx;
}

function bindTabbarDrag() {
  const track = document.getElementById("tabTrack");
  const pill = document.getElementById("tabPill");
  if (!track || !pill) return;
  let drag = null;
  track.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    const rect = track.getBoundingClientRect();
    drag = {
      startX: e.clientX,
      itemW: rect.width / 4,
      captured: false,
      idx: TAB_ORDER.indexOf(state.tab),
      nearest: TAB_ORDER.indexOf(state.tab),
      pointerId: e.pointerId,
    };
    pill.classList.add("is-pressed");
  });
  track.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (!drag.captured && Math.abs(dx) > 7) {
      drag.captured = true;
      pill.classList.add("is-dragging");
      pill.classList.remove("is-pressed");
      try {
        track.setPointerCapture(drag.pointerId);
      } catch {}
    }
    if (!drag.captured) return;
    const pos = Math.max(0, Math.min(drag.itemW * 3, drag.idx * drag.itemW + dx));
    const scaleX = 1 + Math.min(0.1, (Math.abs(dx) / drag.itemW) * 0.07);
    pill.style.transform = `translateX(${pos}px) scale(${scaleX}, 0.95)`;
    drag.nearest = Math.round(pos / drag.itemW);
    track.querySelectorAll(".tabbar-item").forEach((el, i) => el.classList.toggle("is-active", i === drag.nearest));
  });
  const end = () => {
    if (!drag) return;
    pill.classList.remove("is-pressed");
    if (drag.captured) {
      tabbarSuppressUntil = Date.now() + 350;
      pill.classList.remove("is-dragging");
      const target = TAB_ORDER[drag.nearest];
      if (target === state.tab) {
        pill.style.transform = `translateX(${drag.idx * 100}%)`;
        setTimeout(() => {
          pill.style.transform = `translateX(${TAB_ORDER.indexOf(state.tab) * 100}%)`;
        }, 480);
      } else {
        pill.style.transform = "";
        switchTab(target);
      }
    }
    drag = null;
  };
  track.addEventListener("pointerup", end);
  track.addEventListener("pointercancel", end);
}

/* ===== 今日精选轮播（左右滑只翻页，无删除/收藏手势） ===== */

const carousel = {
  pos: 0,
  active: 0,
  idsKey: "",
  width: 0,
  n: 0,
  springRaf: 0,
  v: 0,
  target: 0,
  drag: null,
  suppressUntil: 0,
  wheelLockUntil: 0,
  sweepPlayed: false,
  els: null,
};

function carouselApply() {
  const c = carousel;
  if (!c.els) return;
  const { track, inners, dots, slides, arrows } = c.els;
  const p = c.pos;
  track.style.transform = `translate3d(${-p * c.width}px,0,0)`;
  const reduced = isReducedMotion();
  inners.forEach((inner, i) => {
    const d = i - p;
    const ad = Math.min(1, Math.abs(d));
    const dc = Math.max(-1, Math.min(1, d));
    inner.style.transform = reduced ? "" : `rotateY(${dc * 8}deg) translateZ(${-ad * 70}px) scale(${1 - ad * 0.06})`;
    inner.style.opacity = String(reduced ? 1 - ad * 0.35 : 1 - ad * 0.22);
    inner.querySelectorAll("[data-depth]").forEach((el) => {
      const depth = parseFloat(el.dataset.depth || "0");
      el.style.transform = `translateX(${-d * depth * 22 * (1 - ad)}px)`;
    });
    const sheen = inner.querySelector("[data-sheen]");
    if (sheen) {
      sheen.style.transform = `translateX(${dc * -62}%)`;
      sheen.style.opacity = String(ad * (1 - ad) * 1.7);
    }
    if (slides[i]) slides[i].classList.toggle("is-active-slide", i === Math.round(p));
  });
  dots.forEach((dot, i) => {
    const closeness = Math.max(0, 1 - Math.abs(i - p));
    dot.style.width = `${7 + closeness * 13}px`;
    dot.style.background = `rgba(29,29,31,${0.22 + closeness * 0.78})`;
  });
  c.active = Math.max(0, Math.min(c.n - 1, Math.round(p)));
  if (arrows.prev) arrows.prev.disabled = c.active === 0;
  if (arrows.next) arrows.next.disabled = c.active === c.n - 1;
}

function carouselSpringTo(target) {
  const c = carousel;
  if (!c.els) return;
  c.target = Math.max(0, Math.min(c.n - 1, target));
  cancelAnimationFrame(c.springRaf);
  const viewport = c.els.viewport;
  viewport.classList.add("is-sliding");
  if (isReducedMotion()) {
    c.pos = c.target;
    c.v = 0;
    carouselApply();
    viewport.classList.remove("is-sliding");
    return;
  }
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(34, Math.max(1, now - last)) / 16.667;
    last = now;
    const force = (c.target - c.pos) * 0.028 - c.v * 0.19;
    c.v += force * dt;
    c.pos += c.v * dt;
    carouselApply();
    if (Math.abs(c.target - c.pos) < 0.0015 && Math.abs(c.v) < 0.0015) {
      c.pos = c.target;
      c.v = 0;
      carouselApply();
      viewport.classList.remove("is-sliding");
      return;
    }
    c.springRaf = requestAnimationFrame(step);
  };
  c.springRaf = requestAnimationFrame(step);
}

function carouselGoTo(i) {
  carouselSpringTo(i);
}

function carouselDragMove() {
  const dr = carousel.drag;
  if (!dr || !carousel.width) return;
  const dx = dr.pendingX - dr.startX;
  const now = performance.now();
  dr.samples.push({ x: dr.pendingX, t: now });
  if (dr.samples.length > 8) dr.samples.shift();
  let raw = dr.startPos - dx / carousel.width;
  const max = carousel.n - 1;
  if (raw < 0) raw *= 0.35;
  else if (raw > max) raw = max + (raw - max) * 0.35;
  carousel.pos = raw;
  carouselApply();
}

function initCarousel() {
  const viewport = document.getElementById("featuredViewport");
  if (!viewport) {
    carousel.els = null;
    return;
  }
  const track = document.getElementById("featuredTrack");
  const slides = [...viewport.querySelectorAll(".featured-slide")];
  const inners = [...viewport.querySelectorAll("[data-featured-inner]")];
  const dots = [...document.querySelectorAll("[data-dot]")];
  const arrows = {
    prev: document.querySelector('[data-action="featured-prev"]'),
    next: document.querySelector('[data-action="featured-next"]'),
  };
  const idsKey = slides.map((s) => s.querySelector("[data-featured-card]")?.dataset.featuredCard ?? "").join(",");
  if (idsKey !== carousel.idsKey) {
    carousel.idsKey = idsKey;
    carousel.pos = 0;
    carousel.active = 0;
    carousel.v = 0;
    carousel.sweepPlayed = false;
  }
  carousel.n = slides.length;
  carousel.width = slides[0]?.offsetWidth ?? 0;
  carousel.els = { viewport, track, slides, inners, dots, arrows };
  carouselApply();
  if (!carousel.sweepPlayed && !isReducedMotion()) {
    carousel.sweepPlayed = true;
    setTimeout(() => {
      viewport.classList.remove("do-sweep");
      void viewport.offsetWidth;
      viewport.classList.add("do-sweep");
    }, 90);
    setTimeout(() => viewport.classList.remove("do-sweep"), 1850);
  }
  viewport.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    cancelAnimationFrame(carousel.springRaf);
    carousel.drag = {
      startX: e.clientX,
      startY: e.clientY,
      startPos: carousel.pos,
      captured: false,
      pointerId: e.pointerId,
      samples: [{ x: e.clientX, t: performance.now() }],
      raf: 0,
      pendingX: e.clientX,
    };
  });
  viewport.addEventListener("pointermove", (e) => {
    const dr = carousel.drag;
    if (!dr) return;
    const dx = e.clientX - dr.startX;
    if (!dr.captured && Math.abs(dx) > 6) {
      dr.captured = true;
      window.getSelection()?.removeAllRanges();
      viewport.classList.add("is-sliding");
      try {
        viewport.setPointerCapture(dr.pointerId);
      } catch {}
    }
    if (!dr.captured) return;
    /* 拖动中阻止默认行为：不选中卡内文字、不触发图片/链接拖拽 */
    e.preventDefault();
    dr.pendingX = e.clientX;
    if (!dr.raf) {
      dr.raf = requestAnimationFrame(() => {
        dr.raf = 0;
        carouselDragMove();
      });
    }
  });
  const endDrag = (e) => {
    const dr = carousel.drag;
    if (!dr) return;
    carousel.drag = null;
    if (!dr.captured) return;
    const dx = e.clientX - dr.startX;
    const now = performance.now();
    const samples = dr.samples.filter((s) => now - s.t <= 100);
    let vel = 0;
    if (samples.length > 1) {
      const first = samples[0];
      const lastS = samples[samples.length - 1];
      const dt = lastS.t - first.t;
      if (dt > 0) vel = (lastS.x - first.x) / dt;
    }
    let target = Math.round(carousel.pos);
    if (dx <= -carousel.width * 0.2 || vel <= -0.45) target = Math.min(carousel.n - 1, Math.floor(carousel.pos) + 1);
    else if (dx >= carousel.width * 0.2 || vel >= 0.45) target = Math.max(0, Math.ceil(carousel.pos) - 1);
    carousel.suppressUntil = now + 150;
    carouselSpringTo(target);
  };
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);
  /* 原生拖拽（图片/链接）一律禁止，避免拖动翻页时拖出幽灵图或选中文字 */
  viewport.addEventListener("dragstart", (e) => e.preventDefault());
  viewport.addEventListener(
    "click",
    (e) => {
      if (performance.now() < carousel.suppressUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );
  viewport.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) >= 24) {
        e.preventDefault();
        const now = performance.now();
        if (now < carousel.wheelLockUntil) return;
        carousel.wheelLockUntil = now + 650;
        carouselGoTo(carousel.active + (e.deltaX > 0 ? 1 : -1));
      }
    },
    { passive: false }
  );
  viewport.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      carouselGoTo(carousel.active - 1);
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      carouselGoTo(carousel.active + 1);
    }
  });
}

function featuredStateAction(id, next) {
  const card = document.querySelector(`[data-featured-card="${id}"]`);
  if (!card || card.dataset.leaving || isReducedMotion()) {
    setDealState(id, next);
    return;
  }
  card.dataset.leaving = "1";
  card.classList.add("is-leaving");
  setTimeout(() => setDealState(id, next), 250);
}

/* ===== 卡片滑动手势（仅列表卡：左滑删除 / 右滑收藏） ===== */

const swipeInstances = new Map();
let swipeSeq = 0;

function bindSwipes() {
  swipeInstances.clear();
  document.querySelectorAll("[data-swipe]").forEach((wrap) => initSwipe(wrap));
}

function initSwipe(wrap) {
  const front = wrap.querySelector("[data-swipe-front]");
  const under = wrap.querySelector("[data-swipe-under]");
  const underFav = wrap.querySelector("[data-swipe-fav-under]");
  if (!front) return;
  const radius = parseInt(wrap.dataset.radius || "22", 10);
  const canDismiss = wrap.dataset.canDismiss === "1";
  const canFav = wrap.dataset.canFav === "1";
  const kind = wrap.dataset.kind;
  const id = Number(wrap.dataset.id);
  const instId = `sw-${++swipeSeq}`;
  const inst = { wrap, front, x: 0, side: null, drag: null, suppress: false, instId, dispTimer: null, close: null };
  swipeInstances.set(instId, inst);

  function setBtn(side, active) {
    const container = side === "del" ? under : underFav;
    if (!container) return;
    const cur = container.querySelector(".swipe-under-btn");
    if (!cur) return;
    if (active && cur.tagName !== "BUTTON") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swipe-under-btn";
      btn.innerHTML = cur.innerHTML;
      btn.setAttribute("aria-label", side === "del" ? "删除这条" : "收藏这条");
      btn.style.width = cur.style.width;
      btn.style.opacity = cur.style.opacity;
      btn.style.pointerEvents = "auto";
      cur.replaceWith(btn);
      btn.addEventListener("click", onBtnClick);
    } else if (!active && cur.tagName === "BUTTON") {
      const span = document.createElement("span");
      span.className = "swipe-under-btn";
      span.setAttribute("aria-hidden", "true");
      span.innerHTML = cur.innerHTML;
      cur.replaceWith(span);
    }
  }

  function onBtnClick(e) {
    e.stopPropagation();
    if (inst.side === "del") {
      setX(-wrap.offsetWidth * 1.05, "out");
      front.style.opacity = "0";
      setTimeout(() => {
        if (kind === "deal") setDealState(id, "dismissed");
        else setNewsState(id, "dismissed");
      }, 210);
    } else if (inst.side === "fav") {
      closeSwipe();
      toggleFavorite(kind, id);
    }
  }

  function setX(x, mode) {
    inst.x = x;
    const ax = Math.abs(x);
    const prog = Math.min(1, ax / SWIPE_ACTION_W);
    const reduced = isReducedMotion();
    const transition =
      mode === "spring"
        ? reduced
          ? "transform 0.16s ease"
          : "transform 0.55s cubic-bezier(0.34,1.45,0.4,1)"
        : mode === "out"
          ? "transform 0.22s ease-in, opacity 0.22s ease-in"
          : "none";
    front.style.transition = transition;
    front.style.transform = `translateX(${x}px)`;
    front.style.filter = x !== 0 ? "drop-shadow(0 10px 22px rgba(29,29,31,0.18))" : "";
    if (x !== 0) {
      wrap.classList.add("is-displaced");
      if (inst.dispTimer) clearTimeout(inst.dispTimer);
    } else if (mode === "spring") {
      inst.dispTimer = setTimeout(() => wrap.classList.remove("is-displaced"), 620);
    }
    const wrapW = wrap.offsetWidth || 0;
    const underW = Math.min(ax + radius, wrapW);
    const btnW = Math.min(ax, SWIPE_ACTION_W);
    const op = Math.min(1, prog / 0.3);
    const iconScale = reduced ? 1 : 0.7 + 0.45 * prog;
    const widthTransition = transition === "none" ? "none" : transition.replace("transform", "width");
    const apply = (container, iconSel) => {
      if (!container) return;
      container.style.transition = widthTransition;
      container.style.width = `${underW}px`;
      /* 容器 CSS 默认 opacity:0，必须显式点亮，否则色块整体不可见 */
      container.style.opacity = ax > 0 ? "1" : "0";
      const btn = container.querySelector(".swipe-under-btn");
      if (btn) {
        btn.style.transition = widthTransition;
        btn.style.width = `${btnW}px`;
        btn.style.opacity = String(op);
        btn.style.pointerEvents = ax > 30 ? "auto" : "none";
      }
      const icon = container.querySelector(iconSel);
      if (icon) icon.style.transform = `scale(${iconScale})`;
    };
    if (x < 0) {
      apply(under, "[data-swipe-icon]");
      if (underFav) { underFav.style.width = "0px"; underFav.style.opacity = "0"; }
    } else if (x > 0) {
      apply(underFav, "[data-swipe-fav-icon]");
      if (under) { under.style.width = "0px"; under.style.opacity = "0"; }
    } else {
      if (under) { under.style.width = "0px"; under.style.opacity = "0"; }
      if (underFav) { underFav.style.width = "0px"; underFav.style.opacity = "0"; }
    }
  }

  function closeSwipe() {
    inst.side = null;
    setBtn("del", false);
    setBtn("fav", false);
    setX(0, "spring");
  }

  function dock(side) {
    inst.side = side;
    setX(side === "del" ? -SWIPE_ACTION_W : SWIPE_ACTION_W, "spring");
    setBtn(side, true);
    document.dispatchEvent(new CustomEvent(SWIPE_OPEN_EVENT, { detail: instId }));
  }

  inst.close = closeSwipe;

  front.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    inst.drag = { startX: e.clientX, startY: e.clientY, startPos: inst.x, locked: false, dead: false, pointerId: e.pointerId, samples: [] };
  });
  front.addEventListener("pointermove", (e) => {
    const dr = inst.drag;
    if (!dr || dr.dead) return;
    const dx = e.clientX - dr.startX;
    const dy = e.clientY - dr.startY;
    if (!dr.locked) {
      if (Math.abs(dx) > 9 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        dr.locked = true;
        window.getSelection()?.removeAllRanges();
        try {
          front.setPointerCapture(dr.pointerId);
        } catch {}
      } else if (Math.abs(dy) > 9) {
        dr.dead = true;
        return;
      } else {
        return;
      }
    }
    /* 横滑已锁定：阻止默认行为，拖动不选中文字 */
    e.preventDefault();
    const raw = dr.startPos + dx;
    const a = Math.abs(raw);
    let x = a <= SWIPE_ACTION_W ? raw : Math.sign(raw) * (SWIPE_ACTION_W + Math.min(24, (a - SWIPE_ACTION_W) * 0.3));
    if (!canFav && x > 0) x = 0;
    if (!canDismiss && x < 0) x = 0;
    setX(x);
    /* 记录最近位移采样，松手时算速度（终验 #21/22 吸附优化） */
    const tNow = performance.now();
    dr.samples.push({ x, t: tNow });
    while (dr.samples.length > 2 && tNow - dr.samples[0].t > 120) dr.samples.shift();
  });
  const end = (e) => {
    const dr = inst.drag;
    if (!dr) return;
    inst.drag = null;
    if (dr.locked) {
      inst.suppress = true;
      /* 吸附判定（复验第二轮）：位移优先——松手位移 ≥36px（吸附宽 92 的约 40%）
         确定性吸附，与速度无关；速度投影只可降低阈值（短距甩动吸附）、
         永不抬高（慢拖末段的速度噪声/回弹采样曾把投影压回阈值下导致
         50px 慢拖不吸附、80/85px 不稳定）。往回方向的速度一律按 0 计。 */
      const s = dr.samples;
      if (e && typeof e.clientX === "number") s.push({ x: inst.x, t: performance.now() });
      let vOpen = 0;
      if (s.length >= 2) {
        const b0 = s[s.length - 1];
        let a0 = s[0];
        for (let i = s.length - 2; i >= 0; i--) {
          if (b0.t - s[i].t >= 30) { a0 = s[i]; break; }
        }
        if (b0.t > a0.t) {
          const v = (b0.x - a0.x) / (b0.t - a0.t);
          const dir = inst.x !== 0 ? Math.sign(inst.x) : Math.sign(b0.x || v);
          vOpen = dir !== 0 && Math.sign(v) === dir ? Math.abs(v) : 0;
        }
      }
      const ax = Math.abs(inst.x);
      const projected = ax + vOpen * 140;
      const shouldDock = ax >= SWIPE_OPEN_THRESHOLD || (ax > 16 && projected >= SWIPE_OPEN_THRESHOLD);
      if (canDismiss && inst.x < 0 && shouldDock) dock("del");
      else if (canFav && inst.x > 0 && shouldDock) dock("fav");
      else closeSwipe();
    }
  };
  front.addEventListener("pointerup", end);
  front.addEventListener("pointercancel", end);
  wrap.addEventListener(
    "click",
    (e) => {
      if (inst.suppress) {
        inst.suppress = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (inst.side && !e.target.closest(".swipe-under-btn,button,a,input,label,select,textarea")) {
        e.preventDefault();
        e.stopPropagation();
        closeSwipe();
      }
    },
    true
  );
  setX(0);
}

/* ===== 重置卡展开/收起 =====
   原地 DOM 切换 + 高度平滑动画，不走全量 render()：
   全量重建会重放入场动画、看起来像整页刷新（空间版 React 只重渲染该卡） */

function resetCardEl(key) {
  return document.querySelector(`[data-reset-card="${CSS.escape(key)}"]`);
}

/* 收起卡顿根治（2026-12-03）：旧版对 .reset-detail 与 .reset-progress 各挂一条
   height transition，且收尾靠 transitionend 清 inline 与固定 300ms 定时器摘
   .is-open 两只不同步的钟赛跑——transition 先结束时清 inline 把高度恢复成
   auto、详情整块闪回再被 display:none 拍掉；定时器先到时尾帧被截断，且
   .reset-progress 的 14px 上边距不参与高度动画、随 display:none 一帧消失
   （真机「收起卡一下」；采样实证末帧高度 116.3→100.8、预览行 78.8→64.8
   同帧跳变）。快速连点时旧定时器还会摘掉新一轮的 .is-open 把卡拍死。
   新版：只动画卡片自身高度一条（WAAPI），预览行与详情用 transform 跟随
   进度条腾出的位移（FLIP），进度条/详情只淡出不改布局；展开/收起的最终
   高度与位移量用离屏克隆实测（含全部 margin 折叠），动画结束在同一帧内
   切换 display 并清 inline，终点高度与自然高度严丝合缝、无跳变。 */
const resetAnimState = new WeakMap();
let resetAnimSeq = 0;

/* 离屏克隆实测展开/收起两种自然布局：卡高 + 预览行顶位置。
   克隆同帧插入-读取-移除，不产生绘制；克隆已清 transform/动画，读数即纯布局值。 */
function measureResetCardMetrics(card) {
  try {
    return measureResetCardMetricsInner(card);
  } catch {
    return null;
  }
}

function measureResetCardMetricsInner(card) {
  const parent = card.parentNode;
  if (!parent) return null;
  const clone = card.cloneNode(true);
  clone.classList.remove("is-animating");
  clone.style.height = "";
  clone.style.overflow = "";
  clone.style.width = `${card.offsetWidth}px`;
  clone.style.position = "absolute";
  clone.style.left = "-10000px";
  clone.style.top = "0";
  clone.style.visibility = "hidden";
  clone.style.pointerEvents = "none";
  clone.style.contentVisibility = "visible";
  clone.style.animation = "none";
  clone.querySelectorAll(".reset-preview-row,.reset-detail,.reset-progress").forEach((el) => {
    el.style.transform = "";
    el.style.opacity = "";
  });
  parent.appendChild(clone);
  const preview = clone.querySelector(".reset-preview-row");
  const read = (isOpen) => {
    clone.classList.toggle("is-open", isOpen);
    const cr = clone.getBoundingClientRect();
    return {
      height: cr.height,
      previewTop: preview ? preview.getBoundingClientRect().top - cr.top : 0,
    };
  };
  const closed = read(false);
  const opened = read(true);
  clone.remove();
  return { closed, opened };
}

function animateResetDetail(card, open) {
  /* 任何异常都不能让点击无反应（复验第二轮）：测量/WAAPI 出错时直接落到目标态 */
  try {
    animateResetDetailInner(card, open);
  } catch {
    card.classList.toggle("is-open", open);
    card.classList.remove("is-animating");
    card.style.height = "";
    card.style.overflow = "";
  }
}

function animateResetDetailInner(card, open) {
  const detail = card.querySelector(".reset-detail");
  const progress = card.querySelector(".reset-progress");
  const preview = card.querySelector(".reset-preview-row");
  const token = ++resetAnimSeq;
  const prev = resetAnimState.get(card);

  /* ---- 读阶段：批量测量全部在写样式之前，一次布局读完 ---- */
  const fromH = card.getBoundingClientRect().height;
  const layoutWasOpen = card.classList.contains("is-open");
  const readShift = (el) => {
    if (!el) return 0;
    const t = getComputedStyle(el).transform;
    if (!t || t === "none") return 0;
    const m = t.match(/matrix\(([^)]+)\)/);
    return m ? parseFloat(m[1].split(",")[5]) || 0 : 0;
  };
  const readOpacity = (el) => (el ? parseFloat(getComputedStyle(el).opacity) : 1);
  const previewShift0 = readShift(preview);
  const detailShift0 = readShift(detail);
  const detailOpacity0 = readOpacity(detail);
  const progressOpacity0 = readOpacity(progress);
  const metrics = measureResetCardMetrics(card);

  /* ---- 写阶段 ---- */
  if (prev) prev.anims.forEach((a) => a.cancel());
  const clearInline = () => {
    card.classList.remove("is-animating");
    card.style.height = "";
    card.style.overflow = "";
    if (preview) preview.style.transform = "";
    if (detail) {
      detail.style.transform = "";
      detail.style.opacity = "";
    }
    if (progress) progress.style.opacity = "";
  };
  const finish = () => {
    busyDel(`reset-${token}`);
    const st = resetAnimState.get(card);
    if (!st || st.token !== token) return;
    if (st.watchdog) clearTimeout(st.watchdog);
    resetAnimState.delete(card);
    /* display 切换与清 inline 同帧完成：此刻卡高已等于目标自然高度、
       预览行已位移到目标位置，摘 .is-open 后自然布局与动画终点重合；
       最后 cancel 全部动画撤掉 fill:forwards 的终点填充（不清会让
       预览行的 translateY 残留在自然布局上叠加错位） */
    if (!open) card.classList.remove("is-open");
    clearInline();
    st.anims.forEach((a) => a.cancel());
  };
  const toH = metrics ? (open ? metrics.opened.height : metrics.closed.height) : fromH;
  if (!metrics || typeof card.animate !== "function" || isReducedMotion() || Math.abs(toH - fromH) < 0.5) {
    resetAnimState.set(card, { token, anims: [], fromH, toH });
    card.classList.toggle("is-open", open);
    finish();
    return;
  }

  /* 进度条出现/消失让预览行（及其下的详情）上下移动的距离，实测含边距折叠 */
  const shiftDelta = metrics.opened.previewTop - metrics.closed.previewTop;
  const shiftStart = layoutWasOpen ? previewShift0 : -shiftDelta;
  const detailShiftStart = layoutWasOpen ? detailShift0 : -shiftDelta;
  const shiftEnd = open ? 0 : -shiftDelta;
  const detailOpacityStart = layoutWasOpen ? detailOpacity0 : 0;
  const progressOpacityStart = layoutWasOpen ? progressOpacity0 : 0;
  const opacityEnd = open ? 1 : 0;

  /* 中途反向：按剩余距离等比缩短时长，保持速度连续；新展开/收起用满时长 */
  const baseDuration = open ? 320 : 280;
  const baseOpacity = open ? 250 : 200;
  let fraction = 1;
  if (prev && Math.abs(prev.toH - prev.fromH) > 0.5) {
    fraction = Math.min(1, Math.max(0.3, Math.abs(toH - fromH) / Math.abs(prev.toH - prev.fromH)));
  }
  const duration = Math.round(baseDuration * fraction);
  const opacityDuration = Math.max(60, Math.round(baseOpacity * fraction));

  card.classList.add("is-animating");
  card.style.height = `${fromH}px`;
  card.style.overflow = "hidden";
  if (open) card.classList.add("is-open");
  if (preview) preview.style.transform = `translateY(${shiftStart}px)`;
  if (detail) {
    detail.style.transform = `translateY(${detailShiftStart}px)`;
    detail.style.opacity = String(detailOpacityStart);
  }
  if (progress) progress.style.opacity = String(progressOpacityStart);

  const timing = { duration, easing: "ease", fill: "forwards" };
  const fadeTiming = { duration: opacityDuration, easing: "ease", fill: "forwards" };
  const anims = [
    card.animate([{ height: `${fromH}px` }, { height: `${toH}px` }], timing),
  ];
  if (preview) {
    anims.push(preview.animate(
      [{ transform: `translateY(${shiftStart}px)` }, { transform: `translateY(${shiftEnd}px)` }],
      timing
    ));
  }
  if (detail) {
    anims.push(detail.animate(
      [{ transform: `translateY(${detailShiftStart}px)` }, { transform: `translateY(${shiftEnd}px)` }],
      timing
    ));
    anims.push(detail.animate(
      [{ opacity: detailOpacityStart }, { opacity: opacityEnd }],
      fadeTiming
    ));
  }
  if (progress) {
    anims.push(progress.animate(
      [{ opacity: progressOpacityStart }, { opacity: opacityEnd }],
      fadeTiming
    ));
  }
  resetAnimState.set(card, { token, anims, fromH, toH });
  busyAdd(`reset-${token}`);
  anims[0].onfinish = finish;
  /* 看门狗：动画时间已推进但高度仍停在起点（WAAPI 被回收/抑制）才落目标态；
     帧率低导致 currentTime 未推进时延后复查，不误杀正常动画（复验第二轮） */
  const watchdogCheck = (stage) => {
    const st = resetAnimState.get(card);
    if (!st || st.token !== token) return;
    const h = card.getBoundingClientRect().height;
    if (Math.abs(h - fromH) >= 1) return;
    const ct = anims[0] && typeof anims[0].currentTime === "number" ? anims[0].currentTime : 0;
    if (stage === 0 && ct < 60) {
      st.watchdog = setTimeout(() => watchdogCheck(1), 320);
      return;
    }
    if (Math.abs(toH - fromH) > 2) {
      card.classList.toggle("is-open", open);
      finish();
    }
  };
  resetAnimState.get(card).watchdog = setTimeout(() => watchdogCheck(0), 180);
  /* WAAPI 被浏览器异常回收时的兜底收尾（token 校验保证不误伤新一轮动画） */
  setTimeout(finish, duration + 150);
}

function setResetCardDom(card, key, open) {
  const r = state.data?.resets.find((x) => x.key === key);
  const preview = card.querySelector(".reset-preview");
  if (preview && r) preview.textContent = open ? "完整规则已展开 · 点此收起" : r.rule_text;
  const btn = card.querySelector(".reset-expand-btn");
  if (btn) {
    btn.setAttribute("aria-expanded", String(open));
    if (r) btn.setAttribute("aria-label", open ? `收起 ${r.service} 的完整规则` : `展开 ${r.service} 的完整规则`);
    const svg = btn.querySelector("svg");
    if (svg) svg.style.transform = open ? "rotate(180deg)" : "none";
  }
  animateResetDetail(card, open);
}

function toggleReset(key) {
  const willOpen = !state.resetOpen.has(key);
  for (const k of [...state.resetOpen]) {
    if (k === key) continue;
    state.resetOpen.delete(k);
    const c = resetCardEl(k);
    if (c) setResetCardDom(c, k, false);
  }
  if (willOpen) state.resetOpen.add(key);
  else state.resetOpen.delete(key);
  const card = resetCardEl(key);
  if (card) setResetCardDom(card, key, willOpen);
  if (state.data) lastSignature = computeSignature(derived());
}

function closeResetsDom() {
  if (state.resetOpen.size === 0) return;
  for (const k of [...state.resetOpen]) {
    const c = resetCardEl(k);
    if (c) setResetCardDom(c, k, false);
  }
  state.resetOpen.clear();
  if (state.data) lastSignature = computeSignature(derived());
}

/* ===== 长列表折叠/展开（待领取前 6 条、大事前 8 条）=====
   展开：先渲染全部，再用 WAAPI 把列表高度从折叠高平滑长到自然高，
   新露出的卡片依次淡入上浮；收起：先把高度收回折叠高（多余卡片淡出），
   再渲染折叠态并把展开栏带回点击时的屏幕位置，不跳页顶。
   与重置收起同一套平滑标准：单次高度动画、终点与自然高度严丝合缝。 */
/* 交互忙碌守卫（复验第二轮）：20 秒定时 render() 全量重建 DOM 会打断进行中的
   高度动画（元素被替换、动画丢失）并重置已吸附的滑动状态。动画/滑动/拖拽
   期间推迟定时重渲染，忙碌解除后再渲染（最长推迟 60 秒防倒计时长期不刷新）。 */
const uiBusyTokens = new Set();
function busyAdd(t) { uiBusyTokens.add(t); }
function busyDel(t) { uiBusyTokens.delete(t); }
let lastScrollAt = 0;
window.addEventListener("scroll", () => { lastScrollAt = Date.now(); }, { passive: true });
function isInteractionBusy() {
  if (Date.now() - lastScrollAt < 180) return true;
  if (uiBusyTokens.size > 0) return true;
  for (const inst of swipeInstances.values()) if (inst.side || inst.drag) return true;
  if (sheetState.dragging || sheetState.dragLeaving || sheetState.entering || sheetState.leaving) return true;
  if (carousel.drag) return true;
  return false;
}

let foldAnimSeq = 0;

/* 克隆实测自然高度（复验第二轮）：克隆强制 content-visibility:visible 后量高，
   不受屏外估算（contain-intrinsic-size）影响，避免量到估算值误判零位移。
   mutate 可在测量前改克隆（如只留前 N 个子元素量折叠高）。 */
function measureNaturalHeight(el, mutate) {
  const parent = el.parentNode;
  if (!parent) return null;
  try {
    const clone = el.cloneNode(true);
    clone.style.width = `${el.offsetWidth}px`;
    clone.style.height = "";
    clone.style.overflow = "";
    clone.style.position = "absolute";
    clone.style.left = "-10000px";
    clone.style.top = "0";
    clone.style.visibility = "hidden";
    clone.style.pointerEvents = "none";
    clone.style.animation = "none";
    clone.style.transform = "";
    clone.querySelectorAll("*").forEach((n) => {
      n.style.contentVisibility = "visible";
      n.style.animation = "none";
    });
    if (mutate) mutate(clone);
    parent.appendChild(clone);
    const h = clone.getBoundingClientRect().height;
    clone.remove();
    return h;
  } catch {
    return null;
  }
}

/* 高度动画看门狗：动画时间已推进（currentTime≥60ms）但高度仍停在起点，
   才判定 WAAPI 被抑制/回收并直接落终态；帧率低导致 currentTime 未推进时
   延后复查，不误杀慢帧环境下的正常动画（复验第二轮） */
function heightAnimWatchdog(el, fromH, toH, anim, isCurrent, onStuck) {
  let timer = null;
  const check = (stage) => {
    if (!isCurrent()) return;
    const h = el.getBoundingClientRect().height;
    if (Math.abs(h - fromH) >= 1) return;
    const ct = anim && typeof anim.currentTime === "number" ? anim.currentTime : 0;
    if (stage === 0 && ct < 60) {
      timer = setTimeout(() => check(1), 320);
      return;
    }
    if (Math.abs(toH - fromH) > 2) onStuck();
  };
  timer = setTimeout(() => check(0), 180);
  return { clear: () => clearTimeout(timer) };
}

function toggleFold(kind) {
  const isDeals = kind === "deals";
  const key = isDeals ? "dealsExpanded" : "newsExpanded";
  const limit = isDeals ? FOLD_DEALS_LIMIT : FOLD_NEWS_LIMIT;
  const listEl = document.querySelector(`[data-fold-list="${kind}"]`);
  const bar = document.querySelector(`[data-action="fold-toggle"][data-kind="${kind}"]`);
  const expanding = !state[key];
  const token = ++foldAnimSeq;
  if (!listEl || isReducedMotion() || typeof listEl.animate !== "function") {
    state[key] = expanding;
    renderTabContent();
    return;
  }
  busyAdd(`fold-${token}`);
  if (expanding) {
    const fromH = listEl.getBoundingClientRect().height;
    state[key] = true;
    renderTabContent();
    const el = document.querySelector(`[data-fold-list="${kind}"]`);
    if (!el || token !== foldAnimSeq) { busyDel(`fold-${token}`); return; }
    /* 克隆实测展开自然高（不受 content-visibility 估算影响）；
       量不到时回退到强制可见后的实测 */
    el.classList.add("is-fold-anim");
    const toH = measureNaturalHeight(el) ?? (() => { void el.offsetHeight; return el.getBoundingClientRect().height; })();
    if (Math.abs(toH - fromH) < 1) {
      [...el.children].slice(limit).forEach((c, i) => {
        c.animate(
          [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 380, delay: Math.min(i * 35, 320), easing: "cubic-bezier(0.22,1,0.36,1)", fill: "backwards" }
        );
      });
      el.classList.remove("is-fold-anim");
      busyDel(`fold-${token}`);
      return;
    }
    /* 先把高度钉在折叠高并强制布局，下一帧再启动 WAAPI：
       首帧必为折叠高，随后逐帧长到自然高，帧采样可观测中间高度 */
    el.style.overflow = "hidden";
    el.style.height = `${fromH}px`;
    void el.offsetHeight;
    const duration = Math.min(720, Math.max(480, 320 + (toH - fromH) * 0.09));
    requestAnimationFrame(() => {
      if (token !== foldAnimSeq || !el.isConnected) { busyDel(`fold-${token}`); return; }
      const anim = el.animate(
        [{ height: `${fromH}px` }, { height: `${toH}px` }],
        { duration, easing: "cubic-bezier(0.4,0,0.2,1)", fill: "forwards" }
      );
      [...el.children].slice(limit).forEach((c, i) => {
        c.animate(
          [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 380, delay: Math.min(i * 35, 320), easing: "cubic-bezier(0.22,1,0.36,1)", fill: "backwards" }
        );
      });
      let doneCalled = false;
      const done = () => {
        busyDel(`fold-${token}`);
        if (doneCalled || token !== foldAnimSeq) return;
        doneCalled = true;
        watchdog.clear();
        el.style.height = "";
        el.style.overflow = "";
        el.classList.remove("is-fold-anim");
        anim.cancel();
      };
      const watchdog = heightAnimWatchdog(el, fromH, toH, anim, () => token === foldAnimSeq, done);
      anim.onfinish = done;
      setTimeout(done, duration + 200);
    });
  } else {
    const fromH = listEl.getBoundingClientRect().height;
    /* 克隆只留前 limit 张量折叠高（真实布局，含间距），收起终点与折叠态严丝合缝 */
    const toH = measureNaturalHeight(listEl, (clone) => {
      [...clone.children].slice(limit).forEach((c) => c.remove());
    }) ?? fromH;
    [...listEl.children].slice(limit).forEach((c) => {
      c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: "ease", fill: "forwards" });
    });
    listEl.classList.add("is-fold-anim");
    listEl.style.overflow = "hidden";
    listEl.style.height = `${fromH}px`;
    void listEl.offsetHeight;
    const duration = Math.min(760, Math.max(460, 320 + (fromH - toH) * 0.1));
    requestAnimationFrame(() => {
      if (token !== foldAnimSeq) { busyDel(`fold-${token}`); return; }
      if (!listEl.isConnected) {
        busyDel(`fold-${token}`);
        state[key] = false;
        renderTabContent();
        return;
      }
      const anim = listEl.animate(
        [{ height: `${fromH}px` }, { height: `${toH}px` }],
        { duration, easing: "cubic-bezier(0.4,0,0.2,1)", fill: "forwards" }
      );
      let finished = false;
      const done = () => {
        busyDel(`fold-${token}`);
        if (finished || token !== foldAnimSeq) return;
        finished = true;
        watchdog.clear();
        state[key] = false;
        renderTabContent();
        /* 收起后把展开栏平滑带回视口中部（终验 #18，与空间版一致）：
           content-visibility 卡片陆续渲染会让栏位漂移，连续几帧校准到稳定 */
        const settleBar = (tries) => {
          if (token !== foldAnimSeq) return;
          const newBar = document.querySelector(`[data-action="fold-toggle"][data-kind="${kind}"]`);
          if (!newBar) return;
          const targetTop = Math.round(window.innerHeight * 0.45);
          const delta = newBar.getBoundingClientRect().top - targetTop;
          if (Math.abs(delta) >= 2) {
            window.scrollTo({ top: window.scrollY + delta, behavior: tries >= 3 ? "smooth" : "auto" });
          }
          if (tries > 0) setTimeout(() => settleBar(tries - 1), 120);
        };
        requestAnimationFrame(() => settleBar(3));
      };
      const watchdog = heightAnimWatchdog(listEl, fromH, toH, anim, () => token === foldAnimSeq, done);
      anim.onfinish = done;
      setTimeout(done, duration + 200);
    });
  }
}

/* ===== 分区展开/收起高度动画（已读区 / 已过期 / 普通更新）=====
   与折叠列表同一平滑标准：展开 320ms、收起 280ms 单次高度动画，
   内容淡入淡出；收起先动画到只剩标题行的高度再渲染收起态，终点严丝合缝（终验 #19） */
let sectionAnimSeq = 0;

function toggleSectionAnimated(getSection, isOpen, setOpen) {
  const token = ++sectionAnimSeq;
  const section = getSection();
  if (!section || isReducedMotion() || typeof section.animate !== "function") {
    setOpen(!isOpen());
    renderTabContent();
    return;
  }
  if (!isOpen()) {
    const fromH = section.getBoundingClientRect().height;
    setOpen(true);
    renderTabContent();
    const el = getSection();
    if (!el || token !== sectionAnimSeq) return;
    el.classList.add("is-section-anim");
    /* 克隆实测展开自然高（已读区/已过期/普通更新同一标准，复验第二轮） */
    const toH = measureNaturalHeight(el) ?? (() => { void el.offsetHeight; return el.getBoundingClientRect().height; })();
    if (Math.abs(toH - fromH) < 1) {
      el.classList.remove("is-section-anim");
      return;
    }
    el.style.overflow = "hidden";
    el.style.height = `${fromH}px`;
    void el.offsetHeight;
    requestAnimationFrame(() => {
      if (token !== sectionAnimSeq) return;
      busyAdd(`section-${token}`);
      const anim = el.animate(
        [{ height: `${fromH}px` }, { height: `${toH}px` }],
        { duration: 400, easing: "cubic-bezier(0.4,0,0.2,1)", fill: "forwards" }
      );
      const body = el.querySelector("[data-section-body]");
      if (body) {
        body.animate(
          [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 300, easing: "ease", fill: "backwards" }
        );
      }
      let doneCalled = false;
      const done = () => {
        busyDel(`section-${token}`);
        if (doneCalled || token !== sectionAnimSeq) return;
        doneCalled = true;
        watchdog.clear();
        el.style.height = "";
        el.style.overflow = "";
        el.classList.remove("is-section-anim");
        anim.cancel();
      };
      const watchdog = heightAnimWatchdog(el, fromH, toH, anim, () => token === sectionAnimSeq, done);
      anim.onfinish = done;
      setTimeout(done, 600);
    });
  } else {
    const fromH = section.getBoundingClientRect().height;
    /* 克隆去掉 body 量收起高（标题行+内边距+边框实测，终点严丝合缝） */
    const toH = measureNaturalHeight(section, (clone) => {
      clone.querySelector("[data-section-body]")?.remove();
    }) ?? (() => {
      const header = section.querySelector("[data-section-header]");
      const cs = getComputedStyle(section);
      return (header ? header.getBoundingClientRect().height : 44) +
        parseFloat(cs.paddingTop || "0") + parseFloat(cs.paddingBottom || "0") +
        parseFloat(cs.borderTopWidth || "0") + parseFloat(cs.borderBottomWidth || "0");
    })();
    section.classList.add("is-section-anim");
    section.style.overflow = "hidden";
    section.style.height = `${fromH}px`;
    void section.offsetHeight;
    requestAnimationFrame(() => {
      if (token !== sectionAnimSeq) return;
      busyAdd(`section-${token}`);
      const body = section.querySelector("[data-section-body]");
      if (body) body.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: "ease", fill: "forwards" });
      const anim = section.animate(
        [{ height: `${fromH}px` }, { height: `${toH}px` }],
        { duration: 340, easing: "cubic-bezier(0.4,0,0.2,1)", fill: "forwards" }
      );
      let finished = false;
      const done = () => {
        busyDel(`section-${token}`);
        if (finished || token !== sectionAnimSeq) return;
        finished = true;
        watchdog.clear();
        setOpen(false);
        renderTabContent();
      };
      const watchdog = heightAnimWatchdog(section, fromH, toH, anim, () => token === sectionAnimSeq, done);
      anim.onfinish = done;
      setTimeout(done, 540);
    });
  }
}

/* ===== 全局事件 ===== */

function findCardEl(el) {
  return el.closest("article") ?? el.closest("li") ?? el;
}

document.addEventListener("click", (e) => {
  const actionEl = e.target.closest("[data-action]");
  if (actionEl) {
    const a = actionEl.dataset.action;
    const id = actionEl.dataset.id ? Number(actionEl.dataset.id) : null;
    switch (a) {
      case "goto-tab":
        if (Date.now() < tabbarSuppressUntil) return;
        switchTab(actionEl.dataset.tab);
        return;
      case "reminders-open":
        openReminders();
        return;
      case "reminders-close":
        closeReminders();
        return;
      case "scan-start":
        startScan();
        return;
      case "scan-cancel":
        cancelScan();
        return;
      case "scan-retry":
        retryScan();
        return;
      case "vendor-chip": {
        const k = actionEl.dataset.key;
        selectVendor(k === "__all__" ? null : k);
        return;
      }
      case "mark-all":
        markAll(actionEl.dataset.kind);
        return;
      case "undo":
        doUndo();
        return;
      case "undo-dismiss":
        dismissUndoPrompt();
        return;
      case "deal-state":
      case "deal-x":
        leaveCard(findCardEl(actionEl), () => setDealState(id, actionEl.dataset.next));
        return;
      case "news-state":
      case "news-x":
        leaveCard(findCardEl(actionEl), () => setNewsState(id, actionEl.dataset.next));
        return;
      case "featured-state":
        featuredStateAction(id, actionEl.dataset.next);
        return;
      case "featured-prev":
        carouselGoTo(carousel.active - 1);
        return;
      case "featured-next":
        carouselGoTo(carousel.active + 1);
        return;
      case "featured-dot":
        carouselGoTo(Number(actionEl.dataset.idx));
        return;
      case "ask":
        askAbout(actionEl.dataset.kind, id);
        return;
      case "ask-copy":
        copyAskAgain();
        return;
      case "ask-close":
        closeAskPanel();
        return;
      case "expired-toggle":
        toggleSectionAnimated(
          () => document.querySelector('[data-anim-section="expired"]'),
          () => state.showExpired,
          (v) => { state.showExpired = v; }
        );
        return;
      case "normal-toggle":
        toggleSectionAnimated(
          () => document.querySelector('[data-anim-section="normal"]'),
          () => state.showNormalNews,
          (v) => { state.showNormalNews = v; }
        );
        return;
      case "read-toggle":
        toggleSectionAnimated(
          () => document.querySelector('[data-anim-section="read"]'),
          () => state.showReadZone,
          (v) => { state.showReadZone = v; }
        );
        return;
      case "restore-deal":
        leaveCard(findCardEl(actionEl), () => setDealState(id, "pending"));
        return;
      case "reset-toggle":
        toggleReset(actionEl.dataset.key);
        return;
      case "reset-shrink":
        toggleReset(actionEl.dataset.key);
        return;
      case "fold-toggle":
        toggleFold(actionEl.dataset.kind);
        return;
      case "keyword-remove":
        removeKeyword(actionEl.dataset.key);
        return;
      case "sheet-close":
        requestCloseSheet();
        return;
      case "sheet-deal-state":
        sheetDealState(id, actionEl.dataset.next);
        return;
      case "sheet-news-state":
        sheetNewsState(id, actionEl.dataset.next);
        return;
      case "favorite":
        toggleFavorite(actionEl.dataset.kind, id);
        return;
      default:
        break;
    }
  }
  const resetCard = e.target.closest("[data-reset-card]");
  /* 整卡点击展开/收起不限宽度（终验 #19：宽屏此前被宽度条件挡住，点击无反应） */
  if (resetCard && !e.target.closest("a,button,label,input")) {
    toggleReset(resetCard.dataset.resetCard);
    return;
  }
  const openEl = e.target.closest("[data-open]");
  if (openEl && !e.target.closest("a,button,input,label,select,textarea")) {
    openSheet(openEl.dataset.open, Number(openEl.dataset.id));
  }
});

document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "sortSelect") {
    state.sort = t.value;
    renderTabContent();
    return;
  }
  if (t.matches && t.matches('input[data-action="follow"]')) {
    toggleFollow(t.dataset.key, t.checked);
  } else if (t.matches && t.matches('input[data-action="subscribed"]')) {
    toggleSubscribed(t.dataset.key, t.checked);
  }
});

document.addEventListener("submit", (e) => {
  if (e.target.id === "keywordForm") {
    e.preventDefault();
    const input = document.getElementById("keywordInput");
    if (input) addKeyword(input.value);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.detail) requestCloseSheet();
});

document.addEventListener("pointerdown", (e) => {
  if (state.resetOpen.size === 0) return;
  if (e.target.closest("[data-reset-card]")) return;
  closeResetsDom();
});

document.addEventListener(SWIPE_OPEN_EVENT, (e) => {
  swipeInstances.forEach((inst) => {
    if (inst.instId !== e.detail && inst.side) inst.close();
  });
});

/* ===== 滚动效果与启动 ===== */

let scrollEndTimer = null;

function updateMiniHeader() {
  const mh = document.getElementById("miniHeader");
  if (mh) mh.classList.toggle("is-shown", window.scrollY > 96);
  /* 筛选行吸顶贴合顶栏时，整块顶栏只用筛选行的一面玻璃（CSS .topbar-docked）：
     两面独立玻璃在接缝处模糊边缘采样不一致会露出色阶/透色缝，一面玻璃无接缝 */
  const cs = document.querySelector(".chip-dock");
  /* 用 offsetHeight（布局高，不受滑入 transform 影响）判贴合：滑入动画中途
     getBoundingClientRect 的底边还没到位，会误判未贴合且停滚后不再纠正 */
  const docked = !!(mh && cs && cs.getBoundingClientRect().top <= mh.offsetHeight + 0.5);
  document.documentElement.classList.toggle("topbar-docked", docked);
}

function onScroll() {
  const y = window.scrollY;
  updateMiniHeader();
  document.body.classList.add("is-scrolling");
  if (scrollEndTimer) clearTimeout(scrollEndTimer);
  scrollEndTimer = setTimeout(() => document.body.classList.remove("is-scrolling"), 160);
  const rootEl = document.documentElement;
  rootEl.style.setProperty("--scroll-glass", String(Math.min(1, y / 180)));
  rootEl.style.setProperty("--my", `${-20 + Math.min(30, y / 14)}%`);
}

window.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener(
  "pointermove",
  (e) => {
    document.documentElement.style.setProperty("--mx", `${(e.clientX / window.innerWidth) * 100}%`);
  },
  { passive: true }
);
window.addEventListener("resize", () => {
  snapChipPill();
  if (carousel.els) {
    carousel.width = carousel.els.slides[0]?.offsetWidth ?? carousel.width;
    carouselApply();
  }
});

let renderDeferSince = 0;
function schedulePeriodicRender() {
  setTimeout(() => {
    if (document.hidden) { schedulePeriodicRender(); return; }
    state.now = Date.now();
    if (state.data && isInteractionBusy() && (renderDeferSince === 0 || Date.now() - renderDeferSince < 60000)) {
      if (!renderDeferSince) renderDeferSince = Date.now();
      schedulePeriodicRenderRetry();
      return;
    }
    renderDeferSince = 0;
    if (state.data) render();
    schedulePeriodicRender();
  }, 20000);
}
function schedulePeriodicRenderRetry() {
  setTimeout(() => {
    state.now = Date.now();
    if (state.data && isInteractionBusy() && (renderDeferSince === 0 || Date.now() - renderDeferSince < 60000)) {
      schedulePeriodicRenderRetry();
      return;
    }
    renderDeferSince = 0;
    if (state.data) render();
    schedulePeriodicRender();
  }, 2000);
}
schedulePeriodicRender();

render();
loadData();
if (document.fonts?.ready) document.fonts.ready.then(() => snapChipPill());
