/**
 * AI Discover 前端骨架（原生 JS，无构建步骤，可直接静态托管）。
 *
 * 已接线：
 * - 四板块切换（底部标签栏）
 * - 厂商筛选胶囊（液态玻璃滑动，胶囊垫在文字层之下）
 * - 数据拉取 /api/deals /api/news /api/resets，API 不可用时回退示例数据
 * - 扫描按钮：POST /api/scan + 轮询进度
 * - 卡片展开面板（去领取直达官方链接）
 *
 * 待实现（TODO）：
 * - 左右滑手势（左滑删除 / 右滑收藏，苹果邮件式物理：色块随位移伸缩、橡皮筋、吸附）
 * - 登录与状态同步（已读/收藏/关注走 /api/state）
 * - 精选轮播 3D 滑动
 */

const VENDORS = [
  { id: "all", name: "全部厂商", color: "#111111" },
  { id: "openai", name: "OpenAI / Codex", color: "#0a0a0a" },
  { id: "gemini", name: "Google Gemini", color: "#1a73e8" },
  { id: "claude", name: "Anthropic Claude", color: "#d97757" },
  { id: "microsoft", name: "Microsoft", color: "#f2f2f2" },
  { id: "cursor", name: "Cursor", color: "#111111" },
  { id: "copilot", name: "GitHub Copilot", color: "#24292f" },
  { id: "perplexity", name: "Perplexity", color: "#20808d" },
  { id: "kimi", name: "Kimi", color: "#000000" },
  { id: "deepseek", name: "DeepSeek", color: "#0b3d91" },
  { id: "doubao", name: "豆包", color: "#3370ff" },
  { id: "qwen", name: "通义千问", color: "#6c3ce9" },
  { id: "glm", name: "智谱 GLM", color: "#3859ff" },
  { id: "minimax", name: "MiniMax", color: "#111111" },
  { id: "ernie", name: "文心一言", color: "#315efb" },
  { id: "hunyuan", name: "腾讯混元", color: "#0052d9" },
  { id: "mistral", name: "Mistral", color: "#ff7000" },
  { id: "meta", name: "Meta", color: "#0082fb" },
  { id: "nvidia", name: "NVIDIA", color: "#76b900" },
  { id: "grok", name: "xAI Grok", color: "#000000" },
];

const $ = (s) => document.querySelector(s);
const state = { vendor: "all", deals: [], news: [], resets: [] };

/* ---------------- 板块切换 ---------------- */
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("is-active", t === tab));
    document.querySelectorAll(".page").forEach((p) => {
      p.hidden = p.id !== `page-${tab.dataset.page}`;
    });
    $("#sectionTitle").textContent = document.querySelector(`#page-${tab.dataset.page}`).dataset.title;
  });
});

/* ---------------- 厂商胶囊 ---------------- */
function renderChips() {
  const wrap = $("#vendorChips");
  VENDORS.forEach((v) => {
    const btn = document.createElement("button");
    btn.className = "chip";
    btn.type = "button";
    btn.textContent = v.name;
    btn.dataset.vendor = v.id;
    btn.addEventListener("click", () => selectVendor(v, btn));
    wrap.appendChild(btn);
  });
  const first = wrap.querySelector(".chip");
  if (first) moveCapsule(first, VENDORS[0].color);
}

function moveCapsule(chip, color) {
  const capsule = $("#chipCapsule");
  capsule.style.setProperty("--capsule-color", color);
  capsule.style.width = `${chip.offsetWidth}px`;
  capsule.style.transform = `translateX(${chip.offsetLeft}px)`;
  // 选中文字对比色：深底白字、浅底深字（点击同帧套用，无过渡延迟）
  document.querySelectorAll(".chip").forEach((c) => {
    const active = c === chip;
    c.style.color = active ? (isLight(color) ? "#1d1d1f" : "#fff") : "";
    c.style.background = active ? "transparent" : "";
  });
}

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (r * 299 + g * 587 + b * 114) / 1000 > 180;
}

function selectVendor(v, btn) {
  state.vendor = v.id;
  moveCapsule(btn, v.color);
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
}

function vendorOf(id) {
  return VENDORS.find((v) => v.id === id) ?? VENDORS[0];
}

function dealCard(d, featured = false) {
  const v = vendorOf(d.vendor_id);
  const el = document.createElement("article");
  el.className = `card${isLight(v.color) ? " is-light" : ""}`;
  el.style.setProperty("--vendor-color", v.color);
  el.innerHTML = `
    <div class="meta-row"><span>${v.name}</span>${d.deadline ? `<span>截止 ${d.deadline.slice(0, 10)}</span>` : ""}</div>
    <h3>${d.title}</h3>
    <p class="summary">${d.summary}</p>
    ${featured ? '<div class="spacer"></div>' : ""}
    <div class="actions">
      <button class="pill primary" data-act="claim">去领取</button>
      <button class="pill" data-act="claimed">✓ 已领取</button>
      <button class="pill" data-act="snooze">稍后</button>
      <button class="pill" data-act="ask">问 AI</button>
      <button class="pill read" data-act="read">已读</button>
    </div>
    <div class="meta-row" style="margin-top:12px">
      <span>待领取</span>
      ${d.value_label ? `<span class="value-badge">⚡ ${d.value_label}</span>` : ""}
    </div>`;
  el.addEventListener("click", () => openPanel(d));
  return el;
}

function renderDeals() {
  const list = $("#dealList");
  const feat = $("#featured");
  list.innerHTML = "";
  feat.innerHTML = "";
  const filtered = state.deals.filter(
    (d) => state.vendor === "all" || d.vendor_id === state.vendor,
  );
  $("#eggCount").textContent = `今日 ${state.deals.length} 个鸡蛋`;
  // 精选：评分 ≥50 取前 5（宁缺毋滥）
  filtered.filter((d) => (d.score ?? 0) >= 50).slice(0, 5)
    .forEach((d) => feat.appendChild(dealCard(d, true)));
  filtered.forEach((d) => list.appendChild(dealCard(d)));
  if (!filtered.length) list.innerHTML = '<p class="empty-hint">暂无数据，点「立刻扫一遍」试试。</p>';
}

function renderNews() {
  const list = $("#newsList");
  list.innerHTML = "";
  state.news.forEach((n) => {
    const v = vendorOf(n.vendor_id);
    const el = document.createElement("article");
    el.className = `card${isLight(v.color) ? " is-light" : ""}`;
    el.style.setProperty("--vendor-color", v.color);
    el.innerHTML = `<div class="meta-row"><span>${v.name}</span><span>${n.importance === "major" ? "重磅" : ""}</span></div>
      <h3>${n.title}</h3><p class="summary">${n.summary}</p>
      <div class="actions"><a class="pill primary" href="${n.source_url}" target="_blank" rel="noopener">来源 →</a>
      <button class="pill read">已读</button></div>`;
    list.appendChild(el);
  });
  if (!state.news.length) list.innerHTML = '<p class="empty-hint">暂无大事，扫描后更新。</p>';
}

function renderResets() {
  const list = $("#resetList");
  list.innerHTML = "";
  state.resets.forEach((r) => {
    const v = vendorOf(r.vendor_id);
    const el = document.createElement("article");
    el.className = `card${isLight(v.color) ? " is-light" : ""}`;
    el.style.setProperty("--vendor-color", v.color);
    el.innerHTML = `<div class="meta-row"><span>${v.name}</span><span>${r.reset_cycle}</span></div>
      <h3>${r.product}</h3><p class="summary">${r.rule_text}</p>
      <div class="meta-row"><span>${r.quota_label ?? ""}</span><span>${r.reset_time ?? ""}</span></div>`;
    list.appendChild(el);
  });
  if (!state.resets.length) list.innerHTML = '<p class="empty-hint">暂无重置规则数据。</p>';
}

function renderAll() {
  renderDeals();
  renderNews();
  renderResets();
}

/* ---------------- 展开面板 ---------------- */
function openPanel(d) {
  const v = vendorOf(d.vendor_id);
  const panel = $("#panel");
  panel.style.setProperty("--vendor-color", v.color);
  $("#panelBody").innerHTML = `
    <div class="meta-row"><span>${v.name}</span><span>${d.deadline ? `截止 ${d.deadline.slice(0, 10)}` : "长期有效"}</span></div>
    <h3 style="font-size:22px">${d.title}</h3>
    <p style="line-height:1.7">${d.summary}</p>
    ${d.evidence ? `<p style="opacity:.8;font-size:13px">来源证据：${d.evidence}</p>` : ""}
    <p style="font-size:13px;opacity:.8">信息来源：<a href="${d.source_url}" target="_blank" rel="noopener" style="color:inherit">${d.source_url}</a></p>`;
  $("#panelClaim").href = d.claim_url || d.source_url;
  panel.hidden = false;
  $("#panelScrim").hidden = false;
}
function closePanel() {
  $("#panel").hidden = true;
  $("#panelScrim").hidden = true;
}
$("#panelClose").addEventListener("click", closePanel);
$("#panelScrim").addEventListener("click", closePanel);

/* ---------------- 扫描 ---------------- */
$("#scanBtn").addEventListener("click", async () => {
  const btn = $("#scanBtn");
  btn.disabled = true;
  btn.textContent = "扫描中…";
  $("#scanProgress").hidden = false;
  try {
    const res = await fetch("/api/scan", { method: "POST" });
    const { runId } = await res.json();
    // 轮询进度，先查到的先刷新列表
    const timer = setInterval(async () => {
      const p = await fetchJson(`/api/scan/${runId}`, null);
      if (!p) return;
      const pct = p.vendors_total ? Math.round((p.vendors_done / p.vendors_total) * 100) : 0;
      $("#scanProgressBar").style.width = `${pct}%`;
      $("#scanMeta").textContent = `已查 ${p.vendors_done}/${p.vendors_total} 家 · 新增 ${p.deals_new} 条`;
      if (p.status === "done" || p.status === "failed") {
        clearInterval(timer);
        btn.disabled = false;
        btn.textContent = "立刻扫一遍";
        $("#scanProgress").hidden = true;
        await loadData();
      }
    }, 1500);
  } catch {
    btn.disabled = false;
    btn.textContent = "立刻扫一遍";
    $("#scanMeta").textContent = "扫描接口暂不可用（本地骨架未部署后端）";
  }
});

/* ---------------- 启动 ---------------- */
renderChips();
loadData();
