/**
 * AI Discover Worker 入口：API 路由 + Cron 定时扫描。
 *
 * API：
 * - GET  /api/deals?vendor=        福利列表（精选按 score 排序，附 vendor_name/brand_color）
 * - GET  /api/news                 AI 大事列表（附 vendor_name/brand_color）
 * - GET  /api/resets               重置日历（附 vendor_name/brand_color）
 * - POST /api/scan                 触发扫描（后台分批跑，返回 runId 供轮询）
 * - POST /api/scan/step            扫描分批链式推进（Worker 自调用）
 * - GET  /api/scan/:id             扫描进度
 * - POST /api/state                登录用户状态（已读/收藏等）— TODO 接入鉴权
 */

import { processScanBatch, SELF_ORIGIN, startScan, type Env } from "./scan";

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
CREATE TABLE IF NOT EXISTS scan_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, trigger TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', vendors_done INTEGER NOT NULL DEFAULT 0, vendors_total INTEGER NOT NULL DEFAULT 0, deals_new INTEGER NOT NULL DEFAULT 0, deals_updated INTEGER NOT NULL DEFAULT 0, news_new INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT, error TEXT, step_claimed_at TEXT);
`;

let schemaReady: Promise<void> | null = null;
function ensureSchema(env: Env): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await env.DB.exec(SCHEMA_SQL);
      // 旧库迁移：补 step_claimed_at 列（批次认领锁）
      const cols = await env.DB.prepare("PRAGMA table_info(scan_runs)").all<{ name: string }>();
      if (!cols.results.some((c) => c.name === "step_claimed_at")) {
        await env.DB.prepare("ALTER TABLE scan_runs ADD COLUMN step_claimed_at TEXT").run();
      }
    })();
  }
  return schemaReady;
}

/** running 超过 5 分钟视为卡死，自动回收为 failed（整轮扫描正常应在 2 分钟内完成） */
const STALE_RUN_MS = 5 * 60_000;

async function failStaleRun(env: Env, runId: number): Promise<void> {
  await env.DB.prepare(
    "UPDATE scan_runs SET status='failed', finished_at=datetime('now'), error=COALESCE(error,'') || ' | stale run auto-failed (exceeded 5min)' WHERE id=? AND status='running'",
  )
    .bind(runId)
    .run();
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function handleApi(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === "/api/deals" && req.method === "GET") {
    const vendor = url.searchParams.get("vendor");
    const base =
      "SELECT d.*, v.name AS vendor_name, v.brand_color AS brand_color FROM deals d LEFT JOIN vendors v ON v.id = d.vendor_id WHERE d.status='active'";
    const q = vendor
      ? env.DB.prepare(`${base} AND d.vendor_id=? ORDER BY d.score DESC, d.deadline ASC`).bind(vendor)
      : env.DB.prepare(`${base} ORDER BY d.score DESC, d.deadline ASC`);
    const { results } = await q.all();
    return json({ deals: results });
  }

  if (path === "/api/news" && req.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT n.*, v.name AS vendor_name, v.brand_color AS brand_color FROM news_items n LEFT JOIN vendors v ON v.id = n.vendor_id ORDER BY COALESCE(n.published_at, n.created_at) DESC LIMIT 100",
    ).all();
    return json({ news: results });
  }

  if (path === "/api/resets" && req.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT r.*, v.name AS vendor_name, v.brand_color AS brand_color FROM reset_rules r LEFT JOIN vendors v ON v.id = r.vendor_id ORDER BY r.vendor_id, r.product",
    ).all();
    return json({ resets: results });
  }

  if (path === "/api/scan" && req.method === "POST") {
    // 限流：已有一轮在跑（5 分钟内）则直接返回其进度，不重复启动
    const running = await env.DB.prepare(
      "SELECT id, started_at FROM scan_runs WHERE status='running' ORDER BY id DESC LIMIT 1",
    ).first<{ id: number; started_at: string }>();
    if (running) {
      const ageMs = Date.now() - Date.parse(`${running.started_at.replace(" ", "T")}Z`);
      if (ageMs < STALE_RUN_MS) return json({ runId: running.id, alreadyRunning: true });
      // 过期未完成的轮次标记失败，允许新扫描（自动回收卡死轮次）
      await failStaleRun(env, running.id);
    }
    const runId = await startScan(env, "manual");
    ctx.waitUntil(processScanBatch(env, runId, 0, url.origin));
    return json({ runId, started: true });
  }

  // 扫描分批链式推进（Worker 自调用；仅当进度与请求批次一致时执行）
  if (path === "/api/scan/step" && req.method === "POST") {
    let body: { run?: number; from?: number } = {};
    try {
      body = await req.json();
    } catch {
      return json({ error: "bad json" }, 400);
    }
    if (!body.run || typeof body.from !== "number") return json({ error: "missing run/from" }, 400);
    const row = await env.DB.prepare("SELECT status, vendors_done, started_at FROM scan_runs WHERE id=?")
      .bind(body.run)
      .first<{ status: string; vendors_done: number; started_at: string }>();
    if (!row || row.status !== "running") {
      return json({ ok: false, reason: "stale step" });
    }
    if (row.vendors_done !== body.from) {
      // 进度已被轮询自愈推进到更后面的批次：本步无需重复执行，按成功处理
      return json({ ok: true, reason: "stale step" });
    }
    if (Date.now() - Date.parse(`${row.started_at.replace(" ", "T")}Z`) > STALE_RUN_MS) {
      await failStaleRun(env, body.run);
      return json({ ok: false, reason: "run exceeded total time budget" });
    }
    ctx.waitUntil(processScanBatch(env, body.run, body.from, url.origin));
    return json({ ok: true });
  }

  const scanMatch = path.match(/^\/api\/scan\/(\d+)$/);
  if (scanMatch && req.method === "GET") {
    const runId = Number(scanMatch[1]);
    let row = await env.DB.prepare("SELECT * FROM scan_runs WHERE id=?")
      .bind(runId)
      .first<{ status: string; started_at: string }>();
    // 轮询时自动回收卡死轮次：前端永远能看到终态，不会无限转圈
    if (
      row &&
      row.status === "running" &&
      Date.now() - Date.parse(`${row.started_at.replace(" ", "T")}Z`) > STALE_RUN_MS
    ) {
      await failStaleRun(env, runId);
      row = await env.DB.prepare("SELECT * FROM scan_runs WHERE id=?")
        .bind(runId)
        .first<{ status: string; started_at: string }>();
    }
    // 自愈推进：轮次仍在跑但批次链断了（invocation 被回收等）时，借轮询推进下一批；
    // processScanBatch 内的认领锁保证同一批次只跑一次。
    if (row && row.status === "running") {
      const full = row as unknown as { vendors_done: number; vendors_total: number };
      const ageMs = Date.now() - Date.parse(`${row.started_at.replace(" ", "T")}Z`);
      if (ageMs > 10_000 && full.vendors_done < full.vendors_total) {
        ctx.waitUntil(processScanBatch(env, runId, full.vendors_done, url.origin));
      }
    }
    return row ? json(row) : json({ error: "not found" }, 404);
  }

  if (path === "/api/state" && req.method === "POST") {
    // TODO: 接入登录鉴权（邮箱验证码 / OAuth）后按 user_id 写 user_states
    return json({ error: "auth not implemented yet" }, 501);
  }

  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      await ensureSchema(env);
      return handleApi(req, env, ctx);
    }
    // 静态资源由 [assets] 托管；SPA 回退到 index.html
    return new Response(null, { status: 404 });
  },

  /** Cron：每天 04:00 UTC（12:00 Asia/Shanghai）自动扫描。 */
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await ensureSchema(env);
    const runId = await startScan(env, "cron");
    await processScanBatch(env, runId, 0, SELF_ORIGIN);
  },
};
