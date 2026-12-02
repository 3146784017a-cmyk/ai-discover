/**
 * AI Discover Worker 入口：API 路由 + Cron 定时扫描。
 *
 * API（骨架）：
 * - GET  /api/deals?vendor=        福利列表（精选按 score 排序）
 * - GET  /api/news                 AI 大事列表
 * - GET  /api/resets               重置日历
 * - POST /api/scan                 触发扫描（限流：同一时间只跑一轮）
 * - GET  /api/scan/:id             扫描进度
 * - POST /api/state                登录用户状态（已读/收藏等）— TODO 接入鉴权
 */

import { runScan, type Env } from "./scan";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function handleApi(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === "/api/deals" && req.method === "GET") {
    const vendor = url.searchParams.get("vendor");
    const q = vendor
      ? env.DB.prepare(
          "SELECT * FROM deals WHERE status='active' AND vendor_id=? ORDER BY score DESC, deadline ASC",
        ).bind(vendor)
      : env.DB.prepare(
          "SELECT * FROM deals WHERE status='active' ORDER BY score DESC, deadline ASC",
        );
    const { results } = await q.all();
    return json({ deals: results });
  }

  if (path === "/api/news" && req.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT * FROM news_items ORDER BY created_at DESC LIMIT 100",
    ).all();
    return json({ news: results });
  }

  if (path === "/api/resets" && req.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT * FROM reset_rules ORDER BY vendor_id, product",
    ).all();
    return json({ resets: results });
  }

  if (path === "/api/scan" && req.method === "POST") {
    // 限流：已有一轮在跑则直接返回其进度，不重复启动
    const running = await env.DB.prepare(
      "SELECT id FROM scan_runs WHERE status='running' ORDER BY id DESC LIMIT 1",
    ).first<{ id: number }>();
    if (running) return json({ runId: running.id, alreadyRunning: true });
    const p = await runScan(env, "manual");
    return json({ runId: p.runId, ...p });
  }

  const scanMatch = path.match(/^\/api\/scan\/(\d+)$/);
  if (scanMatch && req.method === "GET") {
    const row = await env.DB.prepare("SELECT * FROM scan_runs WHERE id=?")
      .bind(Number(scanMatch[1]))
      .first();
    return row ? json(row) : json({ error: "not found" }, 404);
  }

  if (path === "/api/state" && req.method === "POST") {
    // TODO: 接入登录鉴权（邮箱验证码 / OAuth）后按 user_id 写 user_states
    return json({ error: "auth not implemented yet" }, 501);
  }

  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return handleApi(req, env);
    // 静态资源由 [assets] 托管；SPA 回退到 index.html
    return new Response(null, { status: 404 });
  },

  /** Cron：每天 04:00 UTC（12:00 Asia/Shanghai）自动扫描。 */
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await runScan(env, "cron");
  },
};
