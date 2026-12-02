/**
 * AI Discover 前端（原生 JS，无构建步骤）— 与 Muse 空间版一致的体验：
 * 四分区 + 液态玻璃底部标签栏、精选横滑轮播、厂商筛选胶囊（双层文字裁剪）、
 * 苹果邮件式左右滑（左滑红删点块执行 / 右滑蓝藏）、展开面板、玻璃光扫 0.9s、
 * 已读/收藏/忽略/关注状态存 localStorage、扫描进度轮询。
 */

const VENDORS = [
  { id: "all", name: "全部厂商", color: "#1d1d1f", domain: "" },
  { id: "openai", name: "OpenAI / Codex", color: "#0a0a0a", domain: "openai.com" },
  { id: "gemini", name: "Google Gemini", color: "#1a73e8", domain: "gemini.google.com" },
  { id: "claude", name: "Anthropic Claude", color: "#d97757", domain: "anthropic.com" },
  { id: "microsoft", name: "Microsoft", color: "#f2f2f2", domain: "microsoft.com" },
  { id: "cursor", name: "Cursor", color: "#111111", domain: "cursor.com" },
  { id: "copilot", name: "GitHub Copilot", color: "#24292f", domain: "github.com" },
  { id: "perplexity", name: "Perplexity", color: "#20808d", domain: "perplexity.ai" },
  { id: "kimi", name: "Kimi", color: "#000000", domain: "moonshot.cn" },
  { id: "deepseek", name: "DeepSeek", color: "#0b3d91", domain: "deepseek.com" },
  { id: "doubao", name: "豆包", color: "#3370ff", domain: "doubao.com" },
  { id: "qwen", name: "通义千问", color: "#6c3ce9", domain: "tongyi.aliyun.com" },
  { id: "glm", name: "智谱 GLM", color: "#3859ff", domain: "zhipuai.cn" },
  { id: "minimax", name: "MiniMax", color: "#111111", domain: "minimax.io" },
  { id: "ernie", name: "文心一言", color: "#315efb", domain: "yiyan.baidu.com" },
  { id: "hunyuan", name: "腾讯混元", color: "#0052d9", domain: "hunyuan.tencent.com" },
  { id: "mistral", name: "Mistral", color: "#ff7000", domain: "mistral.ai" },
  { id: "meta", name: "Meta", color: "#0082fb", domain: "meta.com" },
  { id: "nvidia", name: "NVIDIA", color: "#76b900", domain: "nvidia.com" },
  { id: "grok", name: "xAI Grok", color: "#000000", domain: "x.ai" },
];
const REAL_VENDORS = VENDORS.slice(1);

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const favicon = (domain) => (domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=64` : "");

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
    domain: base.domain,
  };
}
function vendorIcon(v, cls = "v-ico") {
  if (v.domain) return `<img class="${cls}" src="${favicon(v.domain)}" alt="" loading="lazy" onerror="this.outerHTML='<span class=\\'v-letter\\'>${esc(v.name.slice(0, 1))}</span>'" />`;
  return `<span class="v-letter">${esc(v.name.slice(0, 1))}</span>`;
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
    const inner = `${v.domain ? `<img class="chip-ico" src="${favicon(v.domain)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}<span>${esc(v.name)}</span>`;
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
  cap.style.setProperty("--capsule-color", v.color);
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
    // 色块宽度 = 露出量 + 圆角垫层（22px），垫在卡片圆角下方，无白缝；玻璃高光随卡片一起动（高光在卡片内）
    if (x < 0) { delBtn.style.width = `${-x + 22}px`; favBtn.style.width = "0px"; }
    else if (x > 0) { favBtn.style.width = `${x + 22}px`; delBtn.style.width = "0px"; }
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
  const fav = !!local.favorites[key];
  const claimed = !!local.claimed[key];
  const snoozed = !!local.snoozed[key];
  wrap.innerHTML = `${actionBlocks()}
    <article class="card sweep-host${isLight(v.color) ? " is-light" : ""}${local.read[key] ? " is-read" : ""}${snoozed ? " is-snoozed" : ""}" style="--vendor-color:${esc(v.color)}" tabindex="0">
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
    <article class="card sweep-host${isLight(v.color) ? " is-light" : ""}${n.importance === "major" ? " is-major" : ""}${local.read[key] ? " is-read" : ""}" style="--vendor-color:${esc(v.color)}" tabindex="0">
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
      row.style.setProperty("--vendor-color", v.color);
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
  panel.style.setProperty("--vendor-color", v.color);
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

/* ---------------- 扫描 ---------------- */
let scanning = false;
async function startScan() {
  if (scanning) return;
  scanning = true;
  const btn = $("#scanBtn");
  btn.disabled = true;
  btn.textContent = "扫描中…";
  $("#scanProgress").hidden = false;
  $("#scanProgressBar").style.width = "4%";
  const prevFeatured = featuredSig;
  try {
    const res = await fetch("/api/scan", { method: "POST" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    const runId = data.runId ?? data.id;
    if (data.alreadyRunning) $("#scanMeta").textContent = "已有一轮扫描在跑，正在跟进进度…";
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      const p = await fetchJson(`/api/scan/${runId}`, null);
      if (!p) {
        if (attempts > 40) { finishScan(null, prevFeatured); return; }
        setTimeout(poll, 1500); return;
      }
      const pct = p.vendors_total ? Math.round((p.vendors_done / p.vendors_total) * 100) : 0;
      $("#scanProgressBar").style.width = `${Math.max(pct, 4)}%`;
      $("#scanMeta").textContent = `已查 ${p.vendors_done ?? 0}/${p.vendors_total ?? 19} 家 · 新增福利 ${p.deals_new ?? 0} 条 · 大事 ${p.news_new ?? 0} 条`;
      if (p.status === "done" || p.status === "failed") {
        finishScan(p, prevFeatured);
      } else setTimeout(poll, 1500);
    };
    if (runId) poll(); else finishScan({ status: "done", deals_new: 0, news_new: 0 }, prevFeatured);
  } catch {
    finishScan(null, prevFeatured);
  }
}
async function finishScan(p, prevFeatured) {
  scanning = false;
  const btn = $("#scanBtn");
  btn.disabled = false;
  btn.textContent = "立刻扫一遍";
  $("#scanProgress").hidden = true;
  if (!p) { $("#scanMeta").textContent = "扫描接口暂不可用，请稍后再试"; return; }
  await loadData();
  const now = new Date();
  $("#scanMeta").textContent = `上次扫描 ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  if (p.status === "failed") toast("扫描未完成，已显示现有数据");
  else if ((p.deals_new ?? 0) + (p.news_new ?? 0) > 0) toast(`扫描完成，新增 ${(p.deals_new ?? 0) + (p.news_new ?? 0)} 条`);
  else toast("扫描完成，暂无新条目");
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
