/**
 * 扫描流水线（骨架）：fetch → extract → dedupe → score → link-check → upsert。
 *
 * 设计要点：
 * - 19 家厂商并行抓取，单家失败不影响其他家；先完成的先落库，前端可增量刷新。
 * - 每条候选必须带 sourceUrl 与 evidence，否则丢弃（真实性门槛）。
 * - 落库前做链接存活检测（HEAD 请求），死链不发布。
 * - 密钥（如提取模型 API key）从环境变量读取，禁止写死在代码里。
 */

import { VENDORS, type VendorDef } from "./sources";

export interface Env {
  DB: D1Database;
  SCAN_TIMEZONE: string;
  /** 提取/分类模型 API key（wrangler secret 注入，可选） */
  EXTRACT_API_KEY?: string;
}

export interface CandidateDeal {
  vendorId: string;
  title: string;
  summary: string;
  valueLabel?: string;
  claimUrl?: string;
  sourceUrl: string;
  evidence: string;
  deadline?: string;
}

export interface ScanProgress {
  runId: number;
  vendorsDone: number;
  vendorsTotal: number;
  dealsNew: number;
  dealsUpdated: number;
  newsNew: number;
}

/** 抓取单个来源的原始内容（RSS 直接解析 XML，page 取 HTML 文本）。 */
async function fetchSource(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "AI-Discover-Bot/0.1 (+https://example.com/about)" },
  });
  if (!res.ok) throw new Error(`fetch ${url} -> ${res.status}`);
  return res.text();
}

/**
 * 从原始内容提取候选福利/新闻。
 * TODO: 接入提取模型（EXTRACT_API_KEY）做结构化抽取；
 * 骨架阶段仅做关键词预筛，命中「免费/额度/限时/活动」等词的段落进入候选池待人工/AI 复核。
 */
async function extractCandidates(
  _env: Env,
  _vendor: VendorDef,
  _raw: string,
): Promise<CandidateDeal[]> {
  // TODO: 实现结构化提取，产出带 evidence 的候选条目
  return [];
}

/** 去重键：厂商 + 规范化标题。同一事件多源合并为一条。 */
export function dedupeKey(vendorId: string, title: string): string {
  const norm = title.toLowerCase().replace(/[\s\p{P}]/gu, "");
  return `${vendorId}:${norm}`;
}

/** 精选评分 0-100：价值（额度大小）+ 时效（临近截止）+ 稀缺（限量/首发）。 */
export function scoreDeal(d: CandidateDeal): number {
  let score = 40;
  if (d.valueLabel) score += 20;
  if (d.deadline) {
    const days = (Date.parse(d.deadline) - Date.now()) / 86_400_000;
    if (days >= 0 && days <= 7) score += 20;
    else if (days > 7 && days <= 30) score += 10;
  }
  return Math.min(100, score);
}

/** 链接存活检测：HEAD 失败则尝试 GET；超时或 4xx/5xx 视为死链。 */
export async function linkAlive(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "follow" });
    if (res.ok) return true;
    const res2 = await fetch(url, { method: "GET", redirect: "follow" });
    return res2.ok;
  } catch {
    return false;
  }
}

async function upsertDeal(env: Env, d: CandidateDeal): Promise<"new" | "updated"> {
  const key = dedupeKey(d.vendorId, d.title);
  const now = new Date().toISOString();
  const existing = await env.DB.prepare("SELECT id FROM deals WHERE dedupe_key = ?")
    .bind(key)
    .first<{ id: number }>();
  if (existing) {
    await env.DB.prepare(
      `UPDATE deals SET summary=?, value_label=?, claim_url=?, evidence=?, deadline=?,
         score=?, fetched_at=?, updated_at=? WHERE id=?`,
    )
      .bind(d.summary, d.valueLabel ?? null, d.claimUrl ?? null, d.evidence,
        d.deadline ?? null, scoreDeal(d), now, now, existing.id)
      .run();
    return "updated";
  }
  await env.DB.prepare(
    `INSERT INTO deals (vendor_id, title, summary, value_label, claim_url, source_url,
       evidence, deadline, score, dedupe_key, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(d.vendorId, d.title, d.summary, d.valueLabel ?? null, d.claimUrl ?? null,
      d.sourceUrl, d.evidence, d.deadline ?? null, scoreDeal(d), key, now)
    .run();
  return "new";
}

/** 过期下架：deadline 已过的 active 福利置为 expired。 */
async function expireDeals(env: Env): Promise<void> {
  await env.DB.prepare(
    "UPDATE deals SET status='expired' WHERE status='active' AND deadline IS NOT NULL AND deadline < datetime('now')",
  ).run();
}

/**
 * 执行一轮扫描。trigger: manual（用户点扫描）| cron（定时）| ci（GitHub Actions 备份）。
 * onProgress 可选：供 API 层推送进度（SSE/轮询 scan_runs 表）。
 */
export async function runScan(
  env: Env,
  trigger: "manual" | "cron" | "ci",
  onProgress?: (p: ScanProgress) => void,
): Promise<ScanProgress> {
  const run = await env.DB.prepare(
    "INSERT INTO scan_runs (trigger, vendors_total) VALUES (?, ?) RETURNING id",
  )
    .bind(trigger, VENDORS.length)
    .first<{ id: number }>();
  const progress: ScanProgress = {
    runId: run!.id,
    vendorsDone: 0,
    vendorsTotal: VENDORS.length,
    dealsNew: 0,
    dealsUpdated: 0,
    newsNew: 0,
  };

  await Promise.allSettled(
    VENDORS.map(async (vendor) => {
      for (const src of vendor.sources) {
        const raw = await fetchSource(src.url);
        const candidates = await extractCandidates(env, vendor, raw);
        for (const c of candidates) {
          if (!c.sourceUrl || !c.evidence) continue; // 真实性门槛
          if (!(await linkAlive(c.claimUrl ?? c.sourceUrl))) continue;
          const r = await upsertDeal(env, c);
          if (r === "new") progress.dealsNew++;
          else progress.dealsUpdated++;
        }
      }
      progress.vendorsDone++;
      onProgress?.({ ...progress });
      await env.DB.prepare(
        "UPDATE scan_runs SET vendors_done=?, deals_new=?, deals_updated=? WHERE id=?",
      )
        .bind(progress.vendorsDone, progress.dealsNew, progress.dealsUpdated, progress.runId)
        .run();
    }),
  );

  await expireDeals(env);
  await env.DB.prepare(
    "UPDATE scan_runs SET status='done', finished_at=datetime('now') WHERE id=?",
  )
    .bind(progress.runId)
    .run();
  return progress;
}
