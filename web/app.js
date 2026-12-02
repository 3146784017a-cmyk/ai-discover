/**
 * AI Discover 前端（原生 JS，无构建步骤）— 与 Muse 空间版一致的体验：
 * 四分区 + 液态玻璃底部标签栏、精选横滑轮播、厂商筛选胶囊（双层文字裁剪）、
 * 苹果邮件式左右滑（左滑红删点块执行 / 右滑蓝藏）、展开面板、玻璃光扫 0.9s、
 * 已读/收藏/忽略/关注状态存 localStorage、扫描进度轮询。
 */

const VENDORS = [
  { id: "all", name: "全部厂商", color: "#050505" },
  { id: "openai", name: "OpenAI / Codex", color: "#0a0a0a" },
  { id: "gemini", name: "Google Gemini", color: "#1a73e8" },
  { id: "claude", name: "Anthropic Claude", color: "#d97757" },
  { id: "microsoft", name: "Microsoft Copilot", color: "#f2f2f2" },
  { id: "cursor", name: "Cursor", color: "#111111" },
  { id: "copilot", name: "GitHub Copilot", color: "#24292f" },
  { id: "perplexity", name: "Perplexity", color: "#20808d" },
  { id: "kimi", name: "Kimi / Moonshot", color: "#000000" },
  { id: "deepseek", name: "DeepSeek", color: "#3b5bdb" },
  { id: "doubao", name: "豆包 / 字节跳动", color: "#3370ff" },
  { id: "qwen", name: "通义千问 Qwen", color: "#6c3ce9" },
  { id: "glm", name: "智谱 GLM", color: "#3859ff" },
  { id: "minimax", name: "MiniMax", color: "#111111" },
  { id: "ernie", name: "文心一言 / 百度", color: "#315efb" },
  { id: "hunyuan", name: "腾讯混元", color: "#0052d9" },
  { id: "mistral", name: "Mistral", color: "#ff7000" },
  { id: "meta", name: "Meta", color: "#0082fb" },
  { id: "nvidia", name: "NVIDIA", color: "#76b900" },
  { id: "grok", name: "xAI Grok", color: "#000000" },
];
const REAL_VENDORS = VENDORS.slice(1);

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* 厂商官方图标（内嵌 SVG 路径，来源 simple-icons / LobeHub Icons 开源集；商标归各厂商所有） */
const ICONS = {
  all: "<path d=\"M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z\"/>",
  openai: "<path d=\"M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z\"/>",
  gemini: "<path d=\"M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81\"/>",
  claude: "<path d=\"M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z\"/>",
  microsoft: "<path d=\"M0 0v11.408h11.408V0zm12.594 0v11.408H24V0zM0 12.594V24h11.408V12.594zm12.594 0V24H24V12.594z\"/>",
  cursor: "<path d=\"M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23\"/>",
  copilot: "<path d=\"M23.922 16.997C23.061 18.492 18.063 22.02 12 22.02 5.937 22.02.939 18.492.078 16.997A.641.641 0 0 1 0 16.741v-2.869a.883.883 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.098 10.098 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952C7.255 2.937 9.248 1.98 11.978 1.98c2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.841.841 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256Zm-11.75-5.992h-.344a4.359 4.359 0 0 1-.355.508c-.77.947-1.918 1.492-3.508 1.492-1.725 0-2.989-.359-3.782-1.259a2.137 2.137 0 0 1-.085-.104L4 11.746v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.359 4.359 0 0 1-.355-.508Zm2.328 3.25c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm-5 0c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm3.313-6.185c.136 1.057.403 1.913.878 2.497.442.544 1.134.938 2.344.938 1.573 0 2.292-.337 2.657-.751.384-.435.558-1.15.558-2.361 0-1.14-.243-1.847-.705-2.319-.477-.488-1.319-.862-2.824-1.025-1.487-.161-2.192.138-2.533.529-.269.307-.437.808-.438 1.578v.021c0 .265.021.562.063.893Zm-1.626 0c.042-.331.063-.628.063-.894v-.02c-.001-.77-.169-1.271-.438-1.578-.341-.391-1.046-.69-2.533-.529-1.505.163-2.347.537-2.824 1.025-.462.472-.705 1.179-.705 2.319 0 1.211.175 1.926.558 2.361.365.414 1.084.751 2.657.751 1.21 0 1.902-.394 2.344-.938.475-.584.742-1.44.878-2.497Z\"/>",
  perplexity: "<path d=\"M22.3977 7.0896h-2.3106V.0676l-7.5094 6.3542V.1577h-1.1554v6.1966L4.4904 0v7.0896H1.6023v10.3976h2.8882V24l6.932-6.3591v6.2005h1.1554v-6.0469l6.9318 6.1807v-6.4879h2.8882V7.0896zm-3.4657-4.531v4.531h-5.355l5.355-4.531zm-13.2862.0676 4.8691 4.4634H5.6458V2.6262zM2.7576 16.332V8.245h7.8476l-6.1149 6.1147v1.9723H2.7576zm2.8882 5.0404v-3.8852h.0001v-2.6488l5.7763-5.7764v7.0111l-5.7764 5.2993zm12.7086.0248-5.7766-5.1509V9.0618l5.7766 5.7766v6.5588zm2.8882-5.0652h-1.733v-1.9723L13.3948 8.245h7.8478v8.087z\"/>",
  kimi: "<path d=\"M21.765.351C22.998.351 24 1.353 24 2.586S22.998 4.82 21.765 4.82h-1.974c-.15 0-.26-.12-.26-.26V2.586A2.237 2.237 0 0 1 21.765.35M9.41 13.388l8.447-8.377c.16-.16.07-.471-.14-.471h-4.55s-.1.02-.14.06l-9.099 9.029c-.14.14-.35.02-.35-.21V4.81c0-.15-.1-.27-.221-.27H.22c-.12 0-.22.12-.22.27v18.57c0 .15.1.27.22.27h3.137c.12 0 .22-.12.22-.27v-3.79c0-.08.03-.16.08-.21l2.826-2.796c.07-.07.16-.08.241-.03l7.546 5.551a8.9 8.9 0 0 0 4.018 1.493c.12.01.23-.11.23-.27V19.76c0-.14-.08-.25-.19-.26a5.8 5.8 0 0 1-2.355-.942l-6.533-4.73c-.14-.09-.15-.32-.03-.441\"/>",
  deepseek: "<path d=\"M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45\"/>",
  doubao: "<path d=\"M19.8772 1.4685L24 2.5326v18.9426l-4.1228 1.0563V1.4685zm-13.3481 9.428l4.115 1.0641v8.9786l-4.115 1.0642v-11.107zM0 2.572l4.115 1.0642v16.7354L0 21.428V2.572zm17.4553 5.6205v11.107l-4.1228-1.0642V9.2568l4.1228-1.0642z\"/>",
  qwen: "<path d=\"M23.919 14.545 20.817 9.17l1.47-2.544a.56.56 0 0 0 0-.566l-1.633-2.83a.57.57 0 0 0-.49-.283h-6.207L12.487.402a.57.57 0 0 0-.49-.284H8.732a.56.56 0 0 0-.49.284L5.139 5.775h-2.94a.56.56 0 0 0-.49.284L.077 8.887a.56.56 0 0 0 0 .567L3.18 14.83l-1.47 2.545a.56.56 0 0 0 0 .566l1.634 2.83a.57.57 0 0 0 .49.283h6.205l1.47 2.545a.57.57 0 0 0 .49.284h3.266a.57.57 0 0 0 .49-.284l3.104-5.375h2.94a.57.57 0 0 0 .49-.283l1.634-2.828a.55.55 0 0 0-.004-.568M8.733.686l1.634 2.828-1.634 2.828H21.8L20.164 9.17H7.425L5.63 6.06Zm1.306 19.801-6.205-.002 1.634-2.83h3.265L2.201 6.344h3.267q3.182 5.517 6.367 11.032zm10.124-5.66L18.53 12l-6.532 11.315-1.634-2.83c2.129-3.673 4.25-7.351 6.373-11.028h3.592l3.102 5.374z\"/>",
  glm: "<path d=\"M11.991 23.503a.24.24 0 00-.244.248.24.24 0 00.244.249.24.24 0 00.245-.249.24.24 0 00-.22-.247l-.025-.001zM9.671 5.365a1.697 1.697 0 011.099 2.132l-.071.172-.016.04-.018.054c-.07.16-.104.32-.104.498-.035.71.47 1.279 1.186 1.314h.366c1.309.053 2.338 1.173 2.286 2.523-.052 1.332-1.152 2.38-2.478 2.327h-.174c-.715.018-1.274.64-1.239 1.368 0 .124.018.23.053.337.209.373.54.658.96.8.75.23 1.517-.125 1.9-.782l.018-.035c.402-.64 1.17-.96 1.92-.711.854.284 1.378 1.226 1.099 2.167a1.661 1.661 0 01-2.077 1.102 1.711 1.711 0 01-.907-.711l-.017-.035c-.2-.323-.463-.58-.851-.711l-.056-.018a1.646 1.646 0 00-1.954.746 1.66 1.66 0 01-1.065.764 1.677 1.677 0 01-1.989-1.279c-.209-.906.332-1.83 1.257-2.043a1.51 1.51 0 01.296-.035h.018c.68-.071 1.151-.622 1.116-1.333a1.307 1.307 0 00-.227-.693 2.515 2.515 0 01-.366-1.403 2.39 2.39 0 01.366-1.208c.14-.195.21-.444.227-.693.018-.71-.506-1.261-1.186-1.332l-.07-.018a1.43 1.43 0 01-.299-.07l-.05-.019a1.7 1.7 0 01-1.047-2.114 1.68 1.68 0 012.094-1.101zm-5.575 10.11c.26-.264.639-.367.994-.27.355.096.633.379.728.74.095.362-.007.748-.267 1.013-.402.41-1.053.41-1.455 0a1.062 1.062 0 010-1.482zm14.845-.294c.359-.09.738.024.992.297.254.274.344.665.237 1.025-.107.36-.396.634-.756.718-.551.128-1.1-.22-1.23-.781a1.05 1.05 0 01.757-1.26zm-.064-4.39c.314.32.49.753.49 1.206 0 .452-.176.886-.49 1.206-.315.32-.74.5-1.185.5-.444 0-.87-.18-1.184-.5a1.727 1.727 0 010-2.412 1.654 1.654 0 012.369 0zm-11.243.163c.364.484.447 1.128.218 1.691a1.665 1.665 0 01-2.188.923c-.855-.36-1.26-1.358-.907-2.228a1.68 1.68 0 011.33-1.038c.593-.08 1.183.169 1.547.652zm11.545-4.221c.368 0 .708.2.892.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.892.524c-.568 0-1.03-.47-1.03-1.048 0-.579.462-1.048 1.03-1.048zm-14.358 0c.368 0 .707.2.891.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.891.524c-.569 0-1.03-.47-1.03-1.048 0-.579.461-1.048 1.03-1.048zm10.031-1.475c.925 0 1.675.764 1.675 1.706s-.75 1.705-1.675 1.705-1.674-.763-1.674-1.705c0-.942.75-1.706 1.674-1.706zm-2.626-.684c.362-.082.653-.356.761-.718a1.062 1.062 0 00-.238-1.028 1.017 1.017 0 00-.996-.294c-.547.14-.881.7-.752 1.257.13.558.675.907 1.225.783zm0 16.876c.359-.087.644-.36.75-.72a1.062 1.062 0 00-.237-1.019 1.018 1.018 0 00-.985-.301 1.037 1.037 0 00-.762.717c-.108.361-.017.754.239 1.028.245.263.606.377.953.305l.043-.01zM17.19 3.5a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64a.631.631 0 00-.628.64c0 .355.28.64.628.64zm-10.38 0a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64a.631.631 0 00-.628.64c0 .355.279.64.628.64zm-5.182 7.852a.631.631 0 00-.628.64c0 .354.28.639.628.639a.63.63 0 00.627-.606l.001-.034a.62.62 0 00-.628-.64zm5.182 9.13a.631.631 0 00-.628.64c0 .355.279.64.628.64a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm10.38.018a.631.631 0 00-.628.64c0 .355.28.64.628.64a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64zm5.182-9.148a.631.631 0 00-.628.64c0 .354.279.639.628.639a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm-.384-4.992a.24.24 0 00.244-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249c0 .142.122.249.244.249zM11.991.497a.24.24 0 00.245-.248A.24.24 0 0011.99 0a.24.24 0 00-.244.249c0 .133.108.236.223.247l.021.001zM2.011 6.36a.24.24 0 00.245-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249.24.24 0 00.244.249zm0 11.263a.24.24 0 00-.243.248.24.24 0 00.244.249.24.24 0 00.244-.249.252.252 0 00-.244-.248zm19.995-.018a.24.24 0 00-.245.248.24.24 0 00.245.25.24.24 0 00.244-.25.252.252 0 00-.244-.248z\" fill-rule=\"nonzero\"></path>",
  minimax: "<path d=\"M11.43 3.92a.86.86 0 1 0-1.718 0v14.236a1.999 1.999 0 0 1-3.997 0V9.022a.86.86 0 1 0-1.718 0v3.87a1.999 1.999 0 0 1-3.997 0V11.49a.57.57 0 0 1 1.139 0v1.404a.86.86 0 0 0 1.719 0V9.022a1.999 1.999 0 0 1 3.997 0v9.134a.86.86 0 0 0 1.719 0V3.92a1.998 1.998 0 1 1 3.996 0v11.788a.57.57 0 1 1-1.139 0zm10.572 3.105a2 2 0 0 0-1.999 1.997v7.63a.86.86 0 0 1-1.718 0V3.923a1.999 1.999 0 0 0-3.997 0v16.16a.86.86 0 0 1-1.719 0V18.08a.57.57 0 1 0-1.138 0v2a1.998 1.998 0 0 0 3.996 0V3.92a.86.86 0 0 1 1.719 0v12.73a1.999 1.999 0 0 0 3.996 0V9.023a.86.86 0 1 1 1.72 0v6.686a.57.57 0 0 0 1.138 0V9.022a2 2 0 0 0-1.998-1.997\"/>",
  ernie: "<path d=\"M9.154 0C7.71 0 6.54 1.658 6.54 3.707c0 2.051 1.171 3.71 2.615 3.71 1.446 0 2.614-1.659 2.614-3.71C11.768 1.658 10.6 0 9.154 0zm7.025.594C14.86.58 13.347 2.589 13.2 3.927c-.187 1.745.25 3.487 2.179 3.735 1.933.25 3.175-1.806 3.422-3.364.252-1.555-.995-3.364-2.362-3.674a1.218 1.218 0 0 0-.261-.03zM3.582 5.535a2.811 2.811 0 0 0-.156.008c-2.118.19-2.428 3.24-2.428 3.24-.287 1.41.686 4.425 3.297 3.864 2.617-.561 2.262-3.68 2.183-4.362-.125-1.018-1.292-2.773-2.896-2.75zm16.534 1.753c-2.308 0-2.617 2.119-2.617 3.616 0 1.43.121 3.425 2.988 3.362 2.867-.063 2.553-3.238 2.553-3.988 0-.745-.62-2.99-2.924-2.99zm-8.264 2.478c-1.424.014-2.708.925-3.323 1.947-1.118 1.868-2.863 3.05-3.112 3.363-.25.309-3.61 2.116-2.864 5.42.746 3.301 3.365 3.237 3.365 3.237s1.93.19 4.171-.31c2.24-.495 4.17.123 4.17.123s5.233 1.748 6.665-1.616c1.43-3.364-.808-5.109-.808-5.109s-2.99-2.306-4.736-4.798c-1.072-1.665-2.348-2.268-3.528-2.257zm-2.234 3.84l1.542.024v8.197H7.758c-1.47-.291-2.055-1.292-2.13-1.462-.072-.173-.488-.976-.268-2.343.635-2.049 2.447-2.196 2.447-2.196h1.81zm3.964 2.39v3.881c.096.413.612.488.612.488h1.614v-4.343h1.689v5.782h-3.915c-1.517-.39-1.59-1.465-1.59-1.465v-4.317zm-5.458 1.147c-.66.197-.978.708-1.05.928-.076.22-.247.78-.1 1.269.294 1.095 1.248 1.144 1.248 1.144h1.37v-3.34z\"/>",
  hunyuan: "<path d=\"M12 0c6.627 0 12 5.373 12 12s-5.373 12-12 12S0 18.627 0 12 5.373 0 12 0zm1.652 1.123l-.01-.001c.533.097 1.023.233 1.41.404 6.084 2.683 7.396 9.214 1.601 14.338a3.781 3.781 0 01-5.337-.328 3.654 3.654 0 01-.884-3.044c-1.934.6-3.295 2.305-3.524 4.45-.204 1.912.324 4.044 2.056 5.634l.245.067C10.1 22.876 11.036 23 12 23c6.075 0 11-4.925 11-11 0-5.513-4.056-10.08-9.348-10.877zM2.748 6.21c-.178.269-.348.536-.51.803l-.235.394.078-.167A10.957 10.957 0 001 12c0 4.919 3.228 9.083 7.682 10.49l.214.065C3.523 18.528 2.84 14.149 6.47 8.68A2.234 2.234 0 102.748 6.21zm10.157-5.172c4.408 1.33 3.61 5.41 2.447 6.924-.86 1.117-2.922 1.46-3.708 2.238-.666.657-1.077 1.462-1.212 2.291A5.303 5.303 0 0112 12.258a5.672 5.672 0 001.404-11.169 10.51 10.51 0 00-.5-.052z\"></path>",
  mistral: "<path d=\"M17.143 3.429v3.428h-3.429v3.429h-3.428V6.857H6.857V3.43H3.43v13.714H0v3.428h10.286v-3.428H6.857v-3.429h3.429v3.429h3.429v-3.429h3.428v3.429h-3.428v3.428H24v-3.428h-3.43V3.429z\"/>",
  meta: "<path d=\"M6.915 4.03c-1.968 0-3.683 1.28-4.871 3.113C.704 9.208 0 11.883 0 14.449c0 .706.07 1.369.21 1.973a6.624 6.624 0 0 0 .265.86 5.297 5.297 0 0 0 .371.761c.696 1.159 1.818 1.927 3.593 1.927 1.497 0 2.633-.671 3.965-2.444.76-1.012 1.144-1.626 2.663-4.32l.756-1.339.186-.325c.061.1.121.196.183.3l2.152 3.595c.724 1.21 1.665 2.556 2.47 3.314 1.046.987 1.992 1.22 3.06 1.22 1.075 0 1.876-.355 2.455-.843a3.743 3.743 0 0 0 .81-.973c.542-.939.861-2.127.861-3.745 0-2.72-.681-5.357-2.084-7.45-1.282-1.912-2.957-2.93-4.716-2.93-1.047 0-2.088.467-3.053 1.308-.652.57-1.257 1.29-1.82 2.05-.69-.875-1.335-1.547-1.958-2.056-1.182-.966-2.315-1.303-3.454-1.303zm10.16 2.053c1.147 0 2.188.758 2.992 1.999 1.132 1.748 1.647 4.195 1.647 6.4 0 1.548-.368 2.9-1.839 2.9-.58 0-1.027-.23-1.664-1.004-.496-.601-1.343-1.878-2.832-4.358l-.617-1.028a44.908 44.908 0 0 0-1.255-1.98c.07-.109.141-.224.211-.327 1.12-1.667 2.118-2.602 3.358-2.602zm-10.201.553c1.265 0 2.058.791 2.675 1.446.307.327.737.871 1.234 1.579l-1.02 1.566c-.757 1.163-1.882 3.017-2.837 4.338-1.191 1.649-1.81 1.817-2.486 1.817-.524 0-1.038-.237-1.383-.794-.263-.426-.464-1.13-.464-2.046 0-2.221.63-4.535 1.66-6.088.454-.687.964-1.226 1.533-1.533a2.264 2.264 0 0 1 1.088-.285z\"/>",
  nvidia: "<path d=\"M8.948 8.798v-1.43a6.7 6.7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964c-.37 0-.733-.035-1.095-.097v1.325c.3.035.61.062.91.062 3.957 0 6.82-2.023 9.593-4.408.459.371 2.34 1.263 2.73 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936z\"/>",
  grok: "<path d=\"M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815\"></path>",
};

function isLight(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (r * 299 + g * 587 + b * 114) / 1000 > 185;
}

/* ---------------- 本地状态（localStorage） ---------------- */
const LS_KEY = "ai-discover-state-v1";
const local = loadLocal();
function loadLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    return {
      read: raw.read || {},          // key -> 1
      claimed: raw.claimed || {},
      snoozed: raw.snoozed || {},
      dismissed: raw.dismissed || {},
      favorites: raw.favorites || {}, // key -> 1
      follows: raw.follows || {},     // vendor_id -> 0/1（缺省=关注）
      points: raw.points || 0,
      awarded: raw.awarded || {},     // key -> 已计分标记，防重复加分
    };
  } catch {
    return { read: {}, claimed: {}, snoozed: {}, dismissed: {}, favorites: {}, follows: {}, points: 0, awarded: {} };
  }
}
function saveLocal() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(local)); } catch {}
}
const keyOf = (type, item) => `${type}:${item.id ?? item.dedupe_key ?? item.title}`;
const isFollowed = (vid) => local.follows[vid] !== 0;

function award(key, pts) {
  if (local.awarded[key]) return;
  local.awarded[key] = 1;
  local.points += pts;
  saveLocal();
  renderVaultLevel();
}

/* ---------------- 全局数据 ---------------- */
const state = { vendor: "all", deals: [], news: [], resets: [], page: "discover" };

function vendorOf(item) {
  const base = VENDORS.find((v) => v.id === item?.vendor_id) || REAL_VENDORS[0];
  return {
    id: item?.vendor_id || base.id,
    name: item?.vendor_name || base.name,
    color: item?.brand_color || base.color,
  };
}
function vendorSvg(v, cls = "v-svg") {
  const inner = ICONS[v.id];
  if (!inner) return `<span class="v-letter" style="--vendor-color:${esc(v.color)}">${esc(v.name.slice(0, 1))}</span>`;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${inner}</svg>`;
}
function vendorIcon(v) {
  return `<span class="v-tile${isLight(v.color) ? " is-light" : ""}" style="--vendor-color:${esc(v.color)}">${vendorSvg(v)}</span>`;
}

/* 厂商宝石色卡：以品牌色为基准生成同色系深浅渐变（同色调），全站一致。
   深色卡占多数；厂商色优先——只调明度不换色相，不把 OpenAI/Gemini 改白。 */
function hexToHsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return { h: 220, s: 12, l: 14 };
  const n = parseInt(m[1], 16);
  let r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s: s * 100, l: l * 100 };
}
const hsl = (h, s, l) => `hsl(${h.toFixed(0)} ${Math.max(0, Math.min(100, s)).toFixed(0)}% ${Math.max(0, Math.min(100, l)).toFixed(0)}%)`;
function gemStyle(color) {
  const { h, s, l } = hexToHsl(color);
  if (isLight(color)) {
    // 浅色厂商（Microsoft 白）：同色系浅宝石，深字
    return `--vendor-color:${color};--gem-shine:.5;--gem-a:${hsl(h, Math.max(s, 4), 99)};--gem-b:${hsl(h, Math.max(s, 5), 95)};--gem-c:${hsl(h, Math.max(s, 7), 88)};--gem-d:${hsl(h, Math.max(s, 9), 80)};--gem-deep:${hsl(h, Math.max(s, 8), 84)}`;
  }
  // 深色宝石：基准明度压到 ≤46% 保证白字对比，色相不变
  const base = Math.min(l, 46);
  const sat = Math.min(s * 1.06 + 4, 96);
  // 近黑厂商（全部厂商/OpenAI/Kimi/Cursor/MiniMax/GitHub Copilot 等 l≤20）：渐变保持近黑，
  // 最亮段不超过深灰（≤17%），玻璃高光同步压低，与「立刻扫一遍」黑按钮同等黑，不再银灰金属
  const dark = l <= 20;
  const aL = dark ? Math.min(base + 9, 17) : Math.min(base + 17, 62);
  const cL = dark ? Math.max(base - 3, 2) : Math.max(base - 11, 6);
  const dL = dark ? Math.max(base - 5, 1) : Math.max(base - 20, 3);
  const deepL = dark ? Math.max(base - 2, 3) : Math.max(base - 7, 5);
  const shine = dark ? .16 : .5;
  return `--vendor-color:${color};--gem-shine:${shine};--gem-a:${hsl(h, sat, aL)};--gem-b:${hsl(h, sat, base)};--gem-c:${hsl(h, sat, cL)};--gem-d:${hsl(h, sat, dL)};--gem-deep:${hsl(h, sat, deepL)}`;
}
function deadlineInfo(d) {
  if (!d) return { text: "长期有效", urgent: false };
  const days = Math.ceil((new Date(d).getTime() - Date.now()) / 86400000);
  if (Number.isNaN(days)) return { text: `截止 ${String(d).slice(0, 10)}`, urgent: false };
  if (days < 0) return { text: "已截止", urgent: true };
  if (days === 0) return { text: "今天截止", urgent: true };
  return { text: `还剩 ${days} 天`, urgent: days <= 3 };
}

/* ---------------- 光扫 ---------------- */
function sweep(el) {
  if (!el) return;
  el.classList.remove("sweeping");
  void el.offsetWidth;
  el.classList.add("sweeping");
  setTimeout(() => el.classList.remove("sweeping"), 950);
}

/* ---------------- 轻提示 / 撤销 ---------------- */
let toastTimer = null;
let undoFn = null;
function toast(msg, onUndo) {
  const t = $("#toast");
  $("#toastText").textContent = msg;
  undoFn = onUndo || null;
  $("#toastUndo").hidden = !onUndo;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, onUndo ? 5000 : 2600);
}
function hideToast() {
  const t = $("#toast");
  t.classList.remove("show");
  setTimeout(() => { t.hidden = true; }, 260);
  undoFn = null;
}
$("#toastUndo").addEventListener("click", () => { if (undoFn) undoFn(); hideToast(); });

/* ---------------- 分区切换 + 底部胶囊 ---------------- */
const tabs = [...document.querySelectorAll(".tab")];
function moveTabCapsule(tab) {
  const cap = $("#tabCapsule");
  cap.style.width = `${tab.offsetWidth}px`;
  cap.style.transform = `translateX(${tab.offsetLeft - 6}px)`;
}
function switchPage(page) {
  state.page = page;
  tabs.forEach((t) => t.classList.toggle("is-active", t.dataset.page === page));
  document.querySelectorAll(".page").forEach((p) => { p.hidden = p.id !== `page-${page}`; });
  const title = document.querySelector(`#page-${page}`).dataset.title;
  $("#topbarTitle").textContent = title;
  moveTabCapsule(tabs.find((t) => t.dataset.page === page));
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  onScroll();
  if (page === "discover") sweepFeatured();
  if (page === "vault") { renderVaultLevel(); sweep($("#vaultLevel")); }
}
tabs.forEach((t) => t.addEventListener("click", () => switchPage(t.dataset.page)));
window.addEventListener("resize", () => {
  moveTabCapsule(tabs.find((t) => t.dataset.page === state.page));
  positionChipCapsule(false);
});

/* 滚动后顶栏小标题（左对齐四字） */
function onScroll() {
  $("#topbar").classList.toggle("scrolled", window.scrollY > 46);
}
window.addEventListener("scroll", onScroll, { passive: true });

/* ---------------- 厂商筛选胶囊（双层文字裁剪） ---------------- */
let chipAnim = null;
function renderChips() {
  const wrap = $("#vendorChips");
  wrap.querySelectorAll(".chip").forEach((c) => c.remove());
  VENDORS.forEach((v) => {
    const btn = document.createElement("button");
    btn.className = "chip";
    btn.type = "button";
    btn.dataset.vendor = v.id;
    // 浅色厂商（Microsoft 白）图标在浅色胶囊上用深色字形，与蛋仓列表一致，避免白底白图不可见
    const iconColor = isLight(v.color) ? "#1d1d1f" : v.color;
    const inner = `<span class="chip-ico" style="color:${esc(iconColor)}">${vendorSvg(v, "chip-svg")}</span><span>${esc(v.name)}</span>`;
    btn.innerHTML = `<span class="chip-label" style="display:inline-flex;align-items:center;gap:7px">${inner}</span>
      <span class="chip-label-top" aria-hidden="true">${inner}</span>`;
    btn.addEventListener("click", () => selectVendor(v.id));
    wrap.appendChild(btn);
  });
  positionChipCapsule(false);
}
function positionChipCapsule(animate = true) {
  const wrap = $("#vendorChips");
  const chip = wrap.querySelector(`.chip[data-vendor="${state.vendor}"]`);
  if (!chip) return;
  const v = VENDORS.find((x) => x.id === state.vendor);
  const cap = $("#chipCapsule");
  cap.style.cssText = gemStyle(v.color);
  cap.style.width = `${chip.offsetWidth}px`;
  cap.style.transform = `translateX(${chip.offsetLeft}px)`;
  // 顶层文字颜色 = 胶囊底色上的对比色
  const topColor = isLight(v.color) ? "#1d1d1f" : "#fff";
  wrap.querySelectorAll(".chip-label-top").forEach((el) => { el.style.color = topColor; });
  if (animate) animateChipClip();
  else updateChipClip();
}
function updateChipClip() {
  const wrap = $("#vendorChips");
  const cap = $("#chipCapsule");
  const capRect = cap.getBoundingClientRect();
  wrap.querySelectorAll(".chip").forEach((chip) => {
    const top = chip.querySelector(".chip-label-top");
    const r = chip.getBoundingClientRect();
    const left = Math.max(0, capRect.left - r.left);
    const right = Math.max(0, r.right - capRect.right);
    const covered = capRect.right > r.left && capRect.left < r.right;
    top.style.clipPath = covered ? `inset(0 ${right}px 0 ${left}px)` : "inset(0 100% 0 0)";
  });
}
function animateChipClip() {
  cancelAnimationFrame(chipAnim);
  const start = performance.now();
  const step = (now) => {
    updateChipClip();
    if (now - start < 380) chipAnim = requestAnimationFrame(step);
    else updateChipClip();
  };
  chipAnim = requestAnimationFrame(step);
}
function selectVendor(id) {
  if (state.vendor === id) return;
  state.vendor = id;
  positionChipCapsule(true);
  const chip = document.querySelector(`.chip[data-vendor="${id}"]`);
  chip?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  renderDeals();
}

/* ---------------- 数据 ---------------- */
async function fetchJson(path, fallback) {
  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(res.status);
    return await res.json();
  } catch {
    return fallback;
  }
}
async function loadData() {
  const [deals, news, resets] = await Promise.all([
    fetchJson("/api/deals", { deals: [] }),
    fetchJson("/api/news", { news: [] }),
    fetchJson("/api/resets", { resets: [] }),
  ]);
  state.deals = deals.deals ?? [];
  state.news = news.news ?? [];
  state.resets = resets.resets ?? [];
  renderAll();
  sweepFeatured();
}

/* ---------------- 左右滑手势（苹果邮件式物理） ---------------- */
const SWIPE_OPEN = 92;
const SWIPE_MAX_EXTRA = 24;
function rubber(dx) {
  const a = Math.abs(dx);
  if (a <= SWIPE_OPEN) return dx;
  return Math.sign(dx) * (SWIPE_OPEN + Math.min((a - SWIPE_OPEN) * 0.3, SWIPE_MAX_EXTRA));
}
function attachSwipe(wrap, card, { onDelete, onFavorite }) {
  const delBtn = wrap.querySelector(".swipe-action.delete");
  const favBtn = wrap.querySelector(".swipe-action.favorite");
  let startX = 0, startY = 0, dx = 0, base = 0, dragging = false, decided = false, moved = false;

  function apply(x) {
    card.style.transform = `translateX(${x}px)`;
    // 色块宽度 = 露出量 + 圆角垫层（普通卡 22px / 精选卡 28px），垫在卡片圆角下方，无白缝；玻璃高光随卡片一起动（高光在卡片内）
    const pad = Number(wrap.dataset.pad || 22);
    if (x < 0) { delBtn.style.width = `${-x + pad}px`; favBtn.style.width = "0px"; }
    else if (x > 0) { favBtn.style.width = `${x + pad}px`; delBtn.style.width = "0px"; }
    else { delBtn.style.width = "0px"; favBtn.style.width = "0px"; }
  }
  function snap(x) {
    card.classList.remove("dragging");
    dx = x;
    apply(x);
  }
  card.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, a")) return;
    startX = e.clientX; startY = e.clientY; base = dx;
    dragging = true; decided = false; moved = false;
    card.setPointerCapture(e.pointerId);
  });
  card.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const mx = e.clientX - startX, my = e.clientY - startY;
    if (!decided) {
      if (Math.abs(my) > Math.abs(mx) && Math.abs(my) > 8) { dragging = false; return; }
      if (Math.abs(mx) > 8) { decided = true; card.classList.add("dragging"); }
      else return;
    }
    moved = true;
    dx = rubber(base + mx);
    apply(dx);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    if (decided) {
      if (dx <= -SWIPE_OPEN / 2) snap(-SWIPE_OPEN);
      else if (dx >= SWIPE_OPEN / 2) snap(SWIPE_OPEN);
      else snap(0);
    }
    if (moved) { card.dataset.swiped = "1"; setTimeout(() => delete card.dataset.swiped, 80); }
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
  delBtn.addEventListener("click", () => { snap(0); onDelete(); });
  favBtn.addEventListener("click", () => { snap(0); onFavorite(); });
  wrap._closeSwipe = () => snap(0);
  return wrap;
}
document.addEventListener("pointerdown", (e) => {
  document.querySelectorAll(".swipe-wrap").forEach((w) => {
    if (!w.contains(e.target)) w._closeSwipe?.();
  });
});

/* ---------------- 卡片构建 ---------------- */
function actionBlocks() {
  return `
    <button class="swipe-action favorite" type="button" aria-label="收藏">
      <span class="act-inner"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.9-10-9.3C.4 8.6 2.3 5 5.7 5c2 0 3.4 1.1 4.3 2.4h4c.9-1.3 2.3-2.4 4.3-2.4 3.4 0 5.3 3.6 3.7 6.7C19.5 16.1 12 21 12 21z" transform="scale(.92) translate(1 0)"/></svg>收藏</span>
    </button>
    <button class="swipe-action delete" type="button" aria-label="删除">
      <span class="act-inner"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/></svg>删除</span>
    </button>`;
}

function dealCard(d, { featured = false } = {}) {
  const v = vendorOf(d);
  const key = keyOf("deal", d);
  const dl = deadlineInfo(d.deadline);
  const wrap = document.createElement("div");
  wrap.className = "swipe-wrap";
  if (featured) wrap.dataset.pad = "28";
  const fav = !!local.favorites[key];
  const claimed = !!local.claimed[key];
  const snoozed = !!local.snoozed[key];
  wrap.innerHTML = `${actionBlocks()}
    <article class="card sweep-host${isLight(v.color) ? " is-light" : ""}${local.read[key] ? " is-read" : ""}${snoozed ? " is-snoozed" : ""}" style="${gemStyle(v.color)}" tabindex="0">
      <div class="meta-row">
        <span class="vendor-tag">${vendorIcon(v)}${esc(v.name)}</span>
        <span class="deadline-tag${dl.urgent ? " urgent" : ""}">${esc(dl.text)}</span>
      </div>
      <h3>${esc(d.title)}</h3>
      <p class="summary">${esc(d.summary)}</p>
      ${featured ? '<div class="spacer"></div>' : ""}
      <div class="actions">
        <a class="pill primary" href="${esc(d.claim_url || d.source_url || "#")}" target="_blank" rel="noopener" data-act="claim">去领取</a>
        <button class="pill" type="button" data-act="claimed">${claimed ? "已领取 ✓" : "已领取"}</button>
        <button class="pill" type="button" data-act="snooze">${snoozed ? "已稍后" : "稍后"}</button>
        <button class="pill" type="button" data-act="ask">💬 问 AI</button>
        ${featured ? "" : '<button class="pill" type="button" data-act="dismiss" aria-label="忽略">✕</button>'}
        <button class="pill read" type="button" data-act="read">${local.read[key] ? "恢复未读" : "已读"}</button>
      </div>
      <div class="foot-row">
        <span class="status-tag">${claimed ? '<span class="badge-claimed">已领取</span>' : fav ? '<span class="badge-fav">★ 已收藏</span>' : "待领取"}</span>
        ${d.value_label ? `<span class="value-badge">⚡ ${esc(d.value_label)}</span>` : ""}
      </div>
    </article>`;
  const card = wrap.querySelector(".card");
  attachSwipe(wrap, card, {
    onDelete: () => dismissItem("deal", d, wrap),
    onFavorite: () => toggleFavorite("deal", d),
  });
  card.addEventListener("click", (e) => {
    if (card.dataset.swiped) return;
    const actEl = e.target.closest("[data-act]");
    if (actEl) {
      const act = actEl.dataset.act;
      if (act === "claim") { markClaimed("deal", d); return; }
      e.preventDefault();
      if (act === "claimed") markClaimed("deal", d);
      else if (act === "snooze") toggleSnooze("deal", d);
      else if (act === "ask") askAI("deal", d);
      else if (act === "dismiss") dismissItem("deal", d, wrap);
      else if (act === "read") toggleRead("deal", d);
      return;
    }
    openPanel("deal", d);
  });
  card.addEventListener("keydown", (e) => { if (e.key === "Enter") openPanel("deal", d); });
  return wrap;
}

function newsCard(n) {
  const v = vendorOf(n);
  const key = keyOf("news", n);
  const wrap = document.createElement("div");
  wrap.className = "swipe-wrap";
  const fav = !!local.favorites[key];
  wrap.innerHTML = `${actionBlocks()}
    <article class="card sweep-host${isLight(v.color) ? " is-light" : ""}${n.importance === "major" ? " is-major" : ""}${local.read[key] ? " is-read" : ""}" style="${gemStyle(v.color)}" tabindex="0">
      <div class="meta-row">
        <span class="vendor-tag">${vendorIcon(v)}${esc(v.name)}</span>
        ${n.importance === "major" ? '<span class="badge-major">重磅</span>' : `<span class="deadline-tag">${esc((n.published_at || n.created_at || "").slice(0, 10))}</span>`}
      </div>
      <h3>${esc(n.title)}</h3>
      <p class="summary">${esc(n.summary)}</p>
      <div class="actions">
        <a class="pill primary" href="${esc(n.source_url || "#")}" target="_blank" rel="noopener" data-act="source">看来源</a>
        <button class="pill" type="button" data-act="ask">💬 问 AI</button>
        <button class="pill" type="button" data-act="dismiss" aria-label="忽略">✕</button>
        <button class="pill read" type="button" data-act="read">${local.read[key] ? "恢复未读" : "已读"}</button>
      </div>
      <div class="foot-row">
        <span class="status-tag">${fav ? '<span class="badge-fav">★ 已收藏</span>' : n.importance === "major" ? "重大动态" : "行业动态"}</span>
      </div>
    </article>`;
  const card = wrap.querySelector(".card");
  attachSwipe(wrap, card, {
    onDelete: () => dismissItem("news", n, wrap),
    onFavorite: () => toggleFavorite("news", n),
  });
  card.addEventListener("click", (e) => {
    if (card.dataset.swiped) return;
    const actEl = e.target.closest("[data-act]");
    if (actEl) {
      const act = actEl.dataset.act;
      if (act === "source") return;
      e.preventDefault();
      if (act === "ask") askAI("news", n);
      else if (act === "dismiss") dismissItem("news", n, wrap);
      else if (act === "read") toggleRead("news", n);
      return;
    }
    openPanel("news", n);
  });
  card.addEventListener("keydown", (e) => { if (e.key === "Enter") openPanel("news", n); });
  return wrap;
}

/* ---------------- 状态操作 ---------------- */
function toggleRead(type, item) {
  const key = keyOf(type, item);
  if (local.read[key]) delete local.read[key];
  else { local.read[key] = 1; award(`read:${key}`, 1); }
  saveLocal(); renderAll();
}
function markClaimed(type, item) {
  const key = keyOf(type, item);
  if (!local.claimed[key]) {
    local.claimed[key] = 1;
    award(`claimed:${key}`, 10);
    toast("已标记领取，+10 积分");
  }
  saveLocal(); renderAll();
}
function toggleSnooze(type, item) {
  const key = keyOf(type, item);
  if (local.snoozed[key]) delete local.snoozed[key]; else local.snoozed[key] = 1;
  saveLocal(); renderAll();
}
function toggleFavorite(type, item) {
  const key = keyOf(type, item);
  if (local.favorites[key]) {
    delete local.favorites[key];
    toast("已取消收藏");
  } else {
    local.favorites[key] = 1;
    award(`fav:${key}`, 2);
    toast("已收藏，+2 积分");
  }
  saveLocal(); renderAll();
}
function dismissItem(type, item, wrap) {
  const key = keyOf(type, item);
  local.dismissed[key] = 1;
  saveLocal();
  if (wrap) {
    wrap.style.transition = "height .3s ease, opacity .3s ease, margin .3s ease";
    wrap.style.height = `${wrap.offsetHeight}px`;
    requestAnimationFrame(() => { wrap.style.height = "0px"; wrap.style.opacity = "0"; });
    setTimeout(renderAll, 320);
  } else renderAll();
  toast("已忽略", () => { delete local.dismissed[key]; saveLocal(); renderAll(); });
}
function readAll(type) {
  const items = type === "deal" ? visibleDeals() : visibleNews();
  const changed = [];
  items.forEach((it) => {
    const key = keyOf(type, it);
    if (!local.read[key]) { local.read[key] = 1; changed.push(key); }
  });
  if (!changed.length) { toast("没有未读条目"); return; }
  saveLocal(); renderAll();
  toast(`已全部标为已读（${changed.length} 条）`, () => {
    changed.forEach((k) => delete local.read[k]);
    saveLocal(); renderAll();
  });
}
$("#readAllBtn").addEventListener("click", () => readAll("deal"));
$("#readAllNewsBtn").addEventListener("click", () => readAll("news"));

/* ---------------- 💬 问 AI：复制自包含问题 ---------------- */
async function askAI(type, item) {
  const v = vendorOf(item);
  const lines = type === "deal"
    ? [
        `请帮我分析这条 AI 福利值不值得领、怎么领、有什么坑：`,
        `标题：${item.title}`,
        `厂商：${v.name}`,
        `摘要：${item.summary}`,
        item.value_label ? `价值：${item.value_label}` : "",
        item.deadline ? `截止：${item.deadline}` : "截止：长期有效",
        `精选评分：${item.score ?? "—"}/100`,
        item.evidence ? `来源证据：${item.evidence}` : "",
        `领取链接：${item.claim_url || item.source_url}`,
        `信息来源：${item.source_url}`,
      ]
    : [
        `请帮我解读这条 AI 大事的影响：`,
        `标题：${item.title}`,
        `厂商：${v.name}`,
        `摘要：${item.summary}`,
        `重要程度：${item.importance === "major" ? "重磅" : "普通"}`,
        item.published_at ? `发布时间：${item.published_at}` : "",
        item.evidence ? `来源证据：${item.evidence}` : "",
        `信息来源：${item.source_url}`,
      ];
  const text = lines.filter(Boolean).join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast("已复制，粘贴到对话里就能问");
  } catch {
    toast("复制失败，请长按卡片查看来源");
  }
}

/* ---------------- 提醒中心（可关闭，4 小时或新紧急条目重现） ---------------- */
const REMIND_KEY = "ai-discover-reminder";
function urgentItems() {
  const soon = state.deals.filter((d) => {
    const key = keyOf("deal", d);
    if (local.dismissed[key] || local.claimed[key] || !d.deadline) return false;
    const days = (new Date(d.deadline).getTime() - Date.now()) / 86400000;
    return days >= 0 && days <= 3;
  });
  const major = state.news.filter((n) => n.importance === "major" && !local.read[keyOf("news", n)] && !local.dismissed[keyOf("news", n)]);
  return { soon, major };
}
function renderReminder() {
  let box = $("#reminderCenter");
  const { soon, major } = urgentItems();
  const total = soon.length + major.length;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(REMIND_KEY) || "{}"); } catch {}
  const sig = [...soon.map((d) => keyOf("deal", d)), ...major.map((n) => keyOf("news", n))].sort().join("|");
  const closedAt = saved.closedAt || 0;
  const hasNew = sig && sig !== saved.sig;
  const expired = Date.now() - closedAt > 4 * 3600 * 1000;
  const show = total > 0 && (hasNew || expired || !closedAt);
  if (!show) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("div");
    box.id = "reminderCenter";
    box.className = "glass-card reminder-center sweep-host";
    const scan = document.querySelector(".scan-card");
    scan.after(box);
  }
  box.innerHTML = `
    <button class="reminder-close" type="button" aria-label="关闭提醒">✕</button>
    <p class="reminder-title">⏰ 提醒中心 · ${total} 条要紧的</p>
    ${soon.map((d) => `<p class="reminder-line">「${esc(d.title)}」${esc(deadlineInfo(d.deadline).text)}，别错过领取。</p>`).join("")}
    ${major.map((n) => `<p class="reminder-line">重磅：${esc(n.title)}</p>`).join("")}`;
  box.querySelector(".reminder-close").addEventListener("click", () => {
    try { localStorage.setItem(REMIND_KEY, JSON.stringify({ closedAt: Date.now(), sig })); } catch {}
    box.remove();
  });
  sweep(box);
}

/* ---------------- 渲染：今日发现 ---------------- */
function visibleDeals() {
  return state.deals.filter((d) => {
    const key = keyOf("deal", d);
    return !local.dismissed[key] && isFollowed(d.vendor_id);
  });
}
function visibleNews() {
  return state.news.filter((n) => !local.dismissed[keyOf("news", n)]);
}

let featuredSig = "";
function renderDeals() {
  const list = $("#dealList");
  const feat = $("#featured");
  const dots = $("#featuredDots");
  list.innerHTML = ""; feat.innerHTML = ""; dots.innerHTML = "";
  const all = visibleDeals();
  const filtered = all.filter((d) => state.vendor === "all" || d.vendor_id === state.vendor);
  const unread = filtered.filter((d) => !local.read[keyOf("deal", d)]);
  const read = filtered.filter((d) => local.read[keyOf("deal", d)]);
  $("#eggCount").textContent = `今日 ${all.filter((d) => !local.read[keyOf("deal", d)]).length} 个鸡蛋`;

  // 精选：score≥50、最多 5、宁缺毋滥；仅在真正重要新信息出现时轮换（签名变化才重排动画）
  const featuredItems = unread.filter((d) => (d.score ?? 0) >= 50).slice(0, 5);
  const sig = featuredItems.map((d) => keyOf("deal", d)).join("|");
  featuredItems.forEach((d) => feat.appendChild(dealCard(d, { featured: true })));
  featuredItems.forEach((_, i) => {
    const s = document.createElement("span");
    if (i === 0) s.className = "on";
    dots.appendChild(s);
  });
  if (!featuredItems.length) {
    feat.innerHTML = `<div class="glass-card empty-card" style="flex:1"><div class="empty-ico">🥚</div><p>今日暂无够格的精选（评分 ≥50 才入选，宁缺毋滥）。<br/>点「立刻扫一遍」抓取最新福利。</p></div>`;
  }
  const rotated = sig !== featuredSig;
  featuredSig = sig;
  if (rotated) sweepFeatured();

  if (!unread.length && !read.length) {
    list.innerHTML = `<div class="glass-card empty-card"><div class="empty-ico">🔍</div><p>${state.deals.length ? "这个厂商暂时没有待领取的蛋。" : "还没有数据。点上方「立刻扫一遍」，我去 19 家厂商的官网抓最新福利。"}<br/>所有条目都带官方来源链接，可核实。</p></div>`;
  } else if (!unread.length) {
    list.innerHTML = `<p class="empty-hint">全部看完啦 🎉 已读的在下面已读区。</p>`;
  } else {
    unread.forEach((d) => list.appendChild(dealCard(d)));
  }

  // 已读区（折叠，可恢复）
  const zone = $("#readZone");
  zone.hidden = !read.length;
  $("#readZoneCount").textContent = read.length ? `· ${read.length} 条` : "";
  const readList = $("#readList");
  readList.innerHTML = "";
  read.forEach((d) => readList.appendChild(dealCard(d)));
  renderReminder();
}
function sweepFeatured() {
  document.querySelectorAll("#featured .card").forEach((c, i) => {
    setTimeout(() => sweep(c), i * 90);
  });
}
$("#featured").addEventListener("scroll", () => {
  const feat = $("#featured");
  const dots = [...$("#featuredDots").children];
  if (!dots.length) return;
  const idx = Math.round(feat.scrollLeft / (feat.firstElementChild?.offsetWidth || 1));
  dots.forEach((d, i) => d.classList.toggle("on", i === Math.min(idx, dots.length - 1)));
}, { passive: true });

function bindReadZone(headId, listId, zoneId) {
  $(headId).addEventListener("click", () => {
    const list = $(listId);
    list.hidden = !list.hidden;
    $(zoneId).classList.toggle("open", !list.hidden);
  });
}
bindReadZone("#readZoneHead", "#readList", "#readZone");
bindReadZone("#newsReadZoneHead", "#newsReadList", "#newsReadZone");

/* ---------------- 渲染：AI 大事 ---------------- */
function renderNews() {
  const list = $("#newsList");
  list.innerHTML = "";
  const all = visibleNews();
  const unread = all.filter((n) => !local.read[keyOf("news", n)]);
  const read = all.filter((n) => local.read[keyOf("news", n)]);
  if (!all.length) {
    list.innerHTML = `<div class="glass-card empty-card"><div class="empty-ico">📰</div><p>暂无 AI 大事。<br/>扫描后这里会更新各厂商的重大动态。</p></div>`;
  } else if (!unread.length) {
    list.innerHTML = `<p class="empty-hint">全部看完啦 🎉</p>`;
  } else {
    unread.forEach((n) => list.appendChild(newsCard(n)));
  }
  const zone = $("#newsReadZone");
  zone.hidden = !read.length;
  $("#newsReadZoneCount").textContent = read.length ? `· ${read.length} 条` : "";
  const readList = $("#newsReadList");
  readList.innerHTML = "";
  read.forEach((n) => readList.appendChild(newsCard(n)));
}

/* ---------------- 渲染：重置日历 ---------------- */
function resetCountdown(r) {
  // reset_time 为说明文本时直接展示；能解析为时刻则算下一次重置倒计时
  const cyc = { daily: "每日", weekly: "每周", monthly: "每月", one_time: "一次性" }[r.reset_cycle] || r.reset_cycle || "";
  let cd = "";
  const m = /(\d{1,2}):(\d{2})/.exec(r.reset_time || "");
  if (m && r.reset_cycle === "daily") {
    const now = new Date();
    const next = new Date(now);
    next.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    const diff = next - now;
    const h = Math.floor(diff / 3600000), min = Math.floor((diff % 3600000) / 60000);
    cd = `下次重置约 ${h} 小时 ${min} 分后`;
  }
  return { cyc, cd };
}
function renderResets() {
  const wrap = $("#resetList");
  wrap.innerHTML = "";
  if (!state.resets.length) {
    wrap.innerHTML = `<div class="glass-card empty-card"><div class="empty-ico">🗓️</div><p>暂无重置规则数据。<br/>扫描后会同步各厂商的额度重置规则。</p></div>`;
    return;
  }
  const byVendor = new Map();
  state.resets.forEach((r) => {
    if (!byVendor.has(r.vendor_id)) byVendor.set(r.vendor_id, []);
    byVendor.get(r.vendor_id).push(r);
  });
  byVendor.forEach((rows, vid) => {
    const v = vendorOf(rows[0]);
    const group = document.createElement("div");
    group.className = "reset-group";
    group.innerHTML = `<h2 class="reset-group-head">${vendorIcon(v)}${esc(v.name)}</h2><div class="reset-rows"></div>`;
    const rowsEl = group.querySelector(".reset-rows");
    rows.forEach((r) => {
      const { cyc, cd } = resetCountdown(r);
      const row = document.createElement("div");
      row.className = `reset-row${isLight(v.color) ? " is-light" : ""}`;
      row.style.cssText = gemStyle(v.color);
      row.innerHTML = `
        <button class="reset-row-head" type="button">
          <span class="r-product">${esc(r.product)}</span>
          <span class="r-cycle">${esc(cyc)}${r.quota_label ? ` · ${esc(r.quota_label)}` : ""}</span>
          <span class="r-chev">›</span>
        </button>
        <div class="reset-row-body"><div class="reset-row-body-in">
          <button class="shrink-btn" type="button" aria-label="收起">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 4v5H4M15 20v-5h5M4 9l6-6M20 15l-6 6" transform="rotate(90 12 12)"/></svg>
          </button>
          <p style="margin:0">${esc(r.rule_text)}</p>
          <div class="r-meta">
            ${r.reset_time ? `<span class="value-badge">重置时刻：${esc(r.reset_time)}</span>` : ""}
            ${cd ? `<span class="value-badge">⏳ ${esc(cd)}</span>` : ""}
            ${r.quota_label ? `<span class="value-badge">额度：${esc(r.quota_label)}</span>` : ""}
          </div>
          <p style="margin:0">规则出处：<a href="${esc(r.source_url || "#")}" target="_blank" rel="noopener">官方来源 →</a>${r.verified_at ? ` · 核实于 ${esc(String(r.verified_at).slice(0, 10))}` : ""}</p>
        </div></div>`;
      const body = row.querySelector(".reset-row-body");
      const toggle = (open) => {
        row.classList.toggle("open", open);
        body.style.maxHeight = open ? `${body.scrollHeight}px` : "0px";
      };
      row.querySelector(".reset-row-head").addEventListener("click", () => toggle(!row.classList.contains("open")));
      row.querySelector(".shrink-btn").addEventListener("click", (e) => { e.stopPropagation(); toggle(false); });
      rowsEl.appendChild(row);
    });
    wrap.appendChild(group);
  });
}

/* ---------------- 渲染：我的蛋仓 ---------------- */
const LEVELS = [
  { min: 0, name: "见习猎手" },
  { min: 30, name: "猎手" },
  { min: 80, name: "资深猎手" },
  { min: 150, name: "蛋王" },
];
function renderVaultLevel() {
  const pts = local.points;
  let cur = LEVELS[0], next = null;
  LEVELS.forEach((l, i) => { if (pts >= l.min) { cur = l; next = LEVELS[i + 1] || null; } });
  $("#levelName").textContent = cur.name;
  $("#pointsNum").textContent = pts;
  $("#levelSub").textContent = next ? `再得 ${next.min - pts} 分升「${next.name}」· 收藏 +2 / 领取 +10 / 已读 +1` : "已到最高等级 · 收藏 +2 / 领取 +10 / 已读 +1";
  $("#levelBarFill").style.width = `${Math.min(100, (pts / 150) * 100)}%`;
}
function renderVault() {
  renderVaultLevel();
  const favList = $("#favoriteList");
  favList.innerHTML = "";
  const favDeals = state.deals.filter((d) => local.favorites[keyOf("deal", d)] && !local.dismissed[keyOf("deal", d)]);
  const favNews = state.news.filter((n) => local.favorites[keyOf("news", n)] && !local.dismissed[keyOf("news", n)]);
  const claimedDeals = state.deals.filter((d) => local.claimed[keyOf("deal", d)] && !local.favorites[keyOf("deal", d)]);
  if (!favDeals.length && !favNews.length && !claimedDeals.length) {
    favList.innerHTML = `<p class="empty-hint">还没有收藏。右滑福利或新闻卡片即可收藏（+2 分）。</p>`;
  }
  favDeals.forEach((d) => favList.appendChild(dealCard(d)));
  favNews.forEach((n) => favList.appendChild(newsCard(n)));
  if (claimedDeals.length) {
    const h = document.createElement("h2");
    h.className = "group-label";
    h.style.margin = "18px 2px 10px";
    h.textContent = "已领取的蛋";
    favList.appendChild(h);
    claimedDeals.forEach((d) => favList.appendChild(dealCard(d)));
  }
  // 厂商关注开关（19 家）
  const fl = $("#followList");
  fl.innerHTML = "";
  REAL_VENDORS.forEach((v) => {
    const row = document.createElement("div");
    row.className = "follow-row";
    row.innerHTML = `${vendorIcon(v)}<span class="f-name">${esc(v.name)}</span>
      <button class="switch${isFollowed(v.id) ? " on" : ""}" type="button" role="switch" aria-checked="${isFollowed(v.id)}" aria-label="关注 ${esc(v.name)}"></button>`;
    row.querySelector(".switch").addEventListener("click", (e) => {
      const on = !isFollowed(v.id);
      local.follows[v.id] = on ? 1 : 0;
      saveLocal();
      e.currentTarget.classList.toggle("on", on);
      e.currentTarget.setAttribute("aria-checked", String(on));
      renderDeals();
      toast(on ? `已关注 ${v.name}` : `已取消关注 ${v.name}，其福利不再出现在今日发现`);
    });
    fl.appendChild(row);
  });
}

function renderAll() {
  renderDeals();
  renderNews();
  renderResets();
  renderVault();
}

/* ---------------- 展开面板 ---------------- */
let panelItem = null;
function openPanel(type, item) {
  panelItem = { type, item };
  const v = vendorOf(item);
  const panel = $("#panel");
  const scrim = $("#panelScrim");
  panel.classList.toggle("is-light", isLight(v.color));
  panel.style.cssText = gemStyle(v.color);
  const key = keyOf(type, item);
  if (type === "deal") {
    const dl = deadlineInfo(item.deadline);
    $("#panelBody").innerHTML = `
      <div class="meta-row"><span class="vendor-tag">${vendorIcon(v)}${esc(v.name)}</span><span class="deadline-tag${dl.urgent ? " urgent" : ""}">${esc(dl.text)}</span></div>
      <h3>${esc(item.title)}</h3>
      <p class="p-summary">${esc(item.summary)}</p>
      ${item.value_label ? `<p><span class="value-badge">⚡ ${esc(item.value_label)}</span></p>` : ""}
      ${item.evidence ? `<p class="p-evidence">来源证据：${esc(item.evidence)}</p>` : ""}
      <p class="p-source">精选评分 ${item.score ?? "—"}/100 · 信息来源：<a href="${esc(item.source_url || "#")}" target="_blank" rel="noopener">${esc(item.source_url || "")}</a></p>`;
    $("#panelClaim").textContent = "去领取";
    $("#panelClaim").href = item.claim_url || item.source_url || "#";
  } else {
    $("#panelBody").innerHTML = `
      <div class="meta-row"><span class="vendor-tag">${vendorIcon(v)}${esc(v.name)}</span>${item.importance === "major" ? '<span class="badge-major">重磅</span>' : `<span class="deadline-tag">${esc((item.published_at || "").slice(0, 10))}</span>`}</div>
      <h3>${esc(item.title)}</h3>
      <p class="p-summary">${esc(item.summary)}</p>
      ${item.evidence ? `<p class="p-evidence">来源证据：${esc(item.evidence)}</p>` : ""}
      <p class="p-source">信息来源：<a href="${esc(item.source_url || "#")}" target="_blank" rel="noopener">${esc(item.source_url || "")}</a></p>`;
    $("#panelClaim").textContent = "看来源";
    $("#panelClaim").href = item.source_url || "#";
  }
  $("#panelFav").textContent = local.favorites[key] ? "★ 已收藏" : "收藏";
  $("#panelRead").textContent = local.read[key] ? "恢复未读" : "已读";
  panel.hidden = false;
  scrim.hidden = false;
  requestAnimationFrame(() => { panel.classList.add("show"); scrim.classList.add("show"); });
}
function closePanel() {
  const panel = $("#panel");
  const scrim = $("#panelScrim");
  panel.classList.remove("show");
  scrim.classList.remove("show");
  setTimeout(() => { panel.hidden = true; scrim.hidden = true; }, 300);
  panelItem = null;
}
$("#panelClose").addEventListener("click", closePanel);
$("#panelScrim").addEventListener("click", closePanel);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && panelItem) closePanel(); });
$("#panelClaim").addEventListener("click", () => {
  if (panelItem?.type === "deal") markClaimed("deal", panelItem.item);
});
$("#panelFav").addEventListener("click", () => {
  if (!panelItem) return;
  toggleFavorite(panelItem.type, panelItem.item);
  const key = keyOf(panelItem.type, panelItem.item);
  $("#panelFav").textContent = local.favorites[key] ? "★ 已收藏" : "收藏";
});
$("#panelRead").addEventListener("click", () => {
  if (!panelItem) return;
  toggleRead(panelItem.type, panelItem.item);
  closePanel();
});

/* ---------------- 扫描（与空间版一致：分组进度 + 先出第一批 + 保留状态） ---------------- */
const SCAN_GROUPS = [
  { label: "海外组 · OpenAI/Google/Claude 等", size: 8 },
  { label: "海外组 · Cursor/GitHub/Mistral 等", size: 3 },
  { label: "国产组 · 豆包/Kimi/通义/智谱等", size: 8 },
  { label: "AI 大事组", size: 0 },
];
let scanning = false;
let scanTick = null;
/* 分组状态与后端 status 严格一致：done 才全 ✓；failed/超时时未查完的组标 ✗，
   不再出现「四组全 ✓ 却提示扫描未完成」的语义矛盾 */
function renderScanGroups(done, total, mode) {
  const wrap = $("#scanGroups");
  if (!wrap) return;
  wrap.hidden = false;
  // 后端只给 vendors_done 计数（无逐厂商完成名单）：按组顺序累计近似点亮
  let acc = 0;
  wrap.innerHTML = SCAN_GROUPS.map((g) => {
    let st = "pending";
    if (mode === "done") st = "done";
    else if (mode === "failed") st = g.size > 0 && done >= acc + g.size ? "done" : "failed";
    else if (g.size === 0) st = done > 0 ? "active" : "pending";
    else if (done >= acc + g.size) st = "done";
    else if (done > acc) st = "active";
    acc += g.size;
    const mark = st === "done" ? "✓" : st === "active" ? "◐" : st === "failed" ? "✗" : "○";
    return `<span class="scan-group ${st}">${mark} ${esc(g.label)}</span>`;
  }).join("");
}
async function startScan() {
  if (scanning) return;
  scanning = true;
  const btn = $("#scanBtn");
  btn.disabled = true;
  btn.classList.add("is-scanning");
  btn.textContent = "扫描中…";
  $("#scanProgress").hidden = false;
  $("#scanProgressBar").style.width = "4%";
  renderScanGroups(0, 19, "running");
  const prevFeatured = featuredSig;
  let lastNew = 0;
  let lastP = null;
  const prog = { done: 0, total: 19, deals: 0, news: 0 };
  const pollStart = Date.now();
  const paintMeta = () => {
    const sec = Math.max(1, Math.round((Date.now() - pollStart) / 1000));
    $("#scanMeta").textContent = `已查 ${prog.done}/${prog.total} 家 · 新增福利 ${prog.deals} 条 · 大事 ${prog.news} 条 · 已用时 ${sec} 秒`;
  };
  paintMeta();
  // 已用时心跳：vendors_done 暂时不变时秒数也在走，进度条另有流光动画，不显停滞
  scanTick = setInterval(paintMeta, 500);
  try {
    const res = await fetch("/api/scan", { method: "POST" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    const runId = data.runId ?? data.id;
    if (data.alreadyRunning) $("#scanMeta").textContent = "已有一轮扫描在跑，正在跟进进度…";
    const POLL_LIMIT_MS = 8 * 60_000; // 整轮扫描最长约 5 分钟，轮询必须等到终态
    const poll = async () => {
      const p = await fetchJson(`/api/scan/${runId}`, null);
      if (!p) {
        if (Date.now() - pollStart > POLL_LIMIT_MS) { finishScan(lastP, prevFeatured, true); return; }
        setTimeout(poll, 1000); return;
      }
      lastP = p;
      prog.done = p.vendors_done ?? 0;
      prog.total = p.vendors_total ?? 19;
      prog.deals = p.deals_new ?? 0;
      prog.news = p.news_new ?? 0;
      const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
      $("#scanProgressBar").style.width = `${Math.max(pct, 4)}%`;
      paintMeta();
      renderScanGroups(prog.done, prog.total, "running");
      // 先出第一批：有新条目入库就先刷新列表（已读/已领取状态在 localStorage，刷新不丢）
      const newCount = prog.deals + prog.news;
      if (newCount > lastNew && p.status !== "done") {
        lastNew = newCount;
        await loadData();
      }
      if (p.status === "done" || p.status === "failed") {
        finishScan(p, prevFeatured, false);
      } else if (Date.now() - pollStart > POLL_LIMIT_MS) {
        finishScan(p, prevFeatured, true);
      } else setTimeout(poll, 1000);
    };
    if (runId) poll();
    else finishScan({ status: data.status ?? "done", vendors_done: data.vendors_done ?? 19, vendors_total: data.vendors_total ?? 19, deals_new: data.deals_new ?? 0, news_new: data.news_new ?? 0 }, prevFeatured, false);
  } catch {
    finishScan(null, prevFeatured, false);
  }
}
async function finishScan(p, prevFeatured, timedOut) {
  scanning = false;
  clearInterval(scanTick);
  scanTick = null;
  const btn = $("#scanBtn");
  btn.disabled = false;
  btn.classList.remove("is-scanning");
  btn.textContent = "立刻扫一遍";
  $("#scanProgress").hidden = true;
  if (!p) {
    $("#scanGroups").hidden = true;
    $("#scanMeta").textContent = timedOut ? "扫描超时，请稍后再试" : "扫描接口暂不可用，请稍后再试";
    return;
  }
  const done = !timedOut && p.status === "done";
  // 分组标记与结果提示同源：done 全 ✓ 并报新增条数；failed/超时未查完的组 ✗ 并报未完成
  renderScanGroups(p.vendors_done ?? 0, p.vendors_total ?? 19, done ? "done" : "failed");
  setTimeout(() => { const w = $("#scanGroups"); if (w) w.hidden = true; }, 6000);
  await loadData();
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const added = (p.deals_new ?? 0) + (p.news_new ?? 0);
  if (done) {
    $("#scanMeta").textContent = `上次扫描 ${hhmm}`;
    toast(added > 0 ? `扫描完成，新增 ${added} 条` : "扫描完成，暂无新条目");
  } else {
    $("#scanMeta").textContent = `上次扫描 ${hhmm}（未完成）`;
    toast(timedOut ? "扫描超时，已显示现有数据" : "扫描未完成，已显示现有数据");
  }
  // 精选仅在真正重要新信息（签名变化）时轮换并光扫，loadData 内已处理
  if (featuredSig === prevFeatured) { /* 无重要新信息，精选保持不动 */ }
}
$("#scanBtn").addEventListener("click", startScan);

/* ---------------- 启动 ---------------- */
renderChips();
renderVaultLevel();
loadData();
requestAnimationFrame(() => {
  moveTabCapsule(tabs[0]);
  positionChipCapsule(false);
  onScroll();
});
