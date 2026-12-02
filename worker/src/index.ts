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

// 幂等建表：与 db/schema.sql 保持一致，冷启动时执行一次。
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS vendors (id TEXT PRIMARY KEY, name TEXT NOT NULL, brand_color TEXT NOT NULL, icon_key TEXT, homepage TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS deals (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT NOT NULL REFERENCES vendors(id), title TEXT NOT NULL, summary TEXT NOT NULL, value_label TEXT, claim_url TEXT, source_url TEXT NOT NULL, evidence TEXT, deadline TEXT, score INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', dedupe_key TEXT NOT NULL UNIQUE, fetched_at TEXT NOT NULL, first_seen_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_deals_vendor_status ON deals(vendor_id, status);
CREATE INDEX IF NOT EXISTS idx_deals_score ON deals(score DESC);
CREATE TABLE IF NOT EXISTS news_items (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT REFERENCES vendors(id), title TEXT NOT NULL, summary TEXT NOT NULL, importance TEXT NOT NULL DEFAULT 'normal', source_url TEXT NOT NULL, evidence TEXT, published_at TEXT, dedupe_key TEXT NOT NULL UNIQUE, fetched_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_news_created ON news_items(created_at DESC);
CREATE TABLE IF NOT EXISTS reset_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, vendor_id TEXT NOT NULL REFERENCES vendors(id), product TEXT NOT NULL, rule_text TEXT NOT NULL, reset_cycle TEXT NOT NULL, reset_time TEXT, quota_label TEXT, source_url TEXT NOT NULL, verified_at TEXT NOT NULL, UNIQUE(vendor_id, product));
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, display_name TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS user_states (user_id INTEGER NOT NULL REFERENCES users(id), item_type TEXT NOT NULL, item_id INTEGER NOT NULL, state TEXT NOT NULL, favorite INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (user_id, item_type, item_id));
CREATE TABLE IF NOT EXISTS vendor_follows (user_id INTEGER NOT NULL REFERENCES users(id), vendor_id TEXT NOT NULL REFERENCES vendors(id), PRIMARY KEY (user_id, vendor_id));
CREATE TABLE IF NOT EXISTS scan_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, trigger TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', vendors_done INTEGER NOT NULL DEFAULT 0, vendors_total INTEGER NOT NULL DEFAULT 0, deals_new INTEGER NOT NULL DEFAULT 0, deals_updated INTEGER NOT NULL DEFAULT 0, news_new INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT, error TEXT);
`;

let schemaReady: Promise<void> | null = null;
function ensureSchema(env: Env): Promise<void> {
  if (!schemaReady) {
    schemaReady = env.DB.exec(SCHEMA_SQL).then(() => undefined);
  }
  return schemaReady;
}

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
    if (url.pathname.startsWith("/api/")) {
      await ensureSchema(env);
      return handleApi(req, env);
    }
    // 静态资源由 [assets] 托管；SPA 回退到 index.html
    return new Response(null, { status: 404 });
  },

  /** Cron：每天 04:00 UTC（12:00 Asia/Shanghai）自动扫描。 */
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await ensureSchema(env);
    await runScan(env, "cron");
  },
};
