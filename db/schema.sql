-- AI Discover 数据库结构（D1 / SQLite）
-- 真实性原则：每条可发布内容必须有 source_url（官方来源）与 fetched_at（抓取时间）。

PRAGMA foreign_keys = ON;

-- 厂商
CREATE TABLE IF NOT EXISTS vendors (
  id          TEXT PRIMARY KEY,           -- slug，如 'openai'、'gemini'
  name        TEXT NOT NULL,              -- 显示名，如 'OpenAI / Codex'
  brand_color TEXT NOT NULL,              -- 品牌定色（hex），全站统一
  icon_key    TEXT,                       -- 前端图标键
  homepage    TEXT,                       -- 官方主页
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 福利（可领取的鸡蛋）
CREATE TABLE IF NOT EXISTS deals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  vendor_id     TEXT NOT NULL REFERENCES vendors(id),
  title         TEXT NOT NULL,
  summary       TEXT NOT NULL,
  value_label   TEXT,                     -- 价值徽章文案，如「最高15万元API额度」
  claim_url     TEXT,                     -- 官方领取页（无公开领取页时回退 source_url）
  source_url    TEXT NOT NULL,            -- 官方信息来源（必填，真实性门槛）
  evidence      TEXT,                     -- 证据摘要（来源页关键句）
  deadline      TEXT,                     -- 截止时间（ISO 8601），可空=长期
  score         INTEGER NOT NULL DEFAULT 0, -- 精选评分 0-100
  status        TEXT NOT NULL DEFAULT 'active', -- active | expired | removed
  dedupe_key    TEXT NOT NULL UNIQUE,     -- 去重键（vendor + 规范化标题/活动 id）
  fetched_at    TEXT NOT NULL,            -- 本轮抓取核实时间
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_deals_vendor_status ON deals(vendor_id, status);
CREATE INDEX IF NOT EXISTS idx_deals_score ON deals(score DESC);

-- AI 大事
CREATE TABLE IF NOT EXISTS news_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  vendor_id     TEXT REFERENCES vendors(id), -- 可空=行业综合
  title         TEXT NOT NULL,
  summary       TEXT NOT NULL,
  importance    TEXT NOT NULL DEFAULT 'normal', -- major | normal
  source_url    TEXT NOT NULL,
  evidence      TEXT,
  published_at  TEXT,                     -- 来源发布时间
  dedupe_key    TEXT NOT NULL UNIQUE,
  fetched_at    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_news_created ON news_items(created_at DESC);

-- 额度重置规则
CREATE TABLE IF NOT EXISTS reset_rules (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  vendor_id     TEXT NOT NULL REFERENCES vendors(id),
  product       TEXT NOT NULL,            -- 产品/计划名
  rule_text     TEXT NOT NULL,            -- 规则说明
  reset_cycle   TEXT NOT NULL,            -- daily | weekly | monthly | one_time
  reset_time    TEXT,                     -- 重置时刻（本地时区说明）
  quota_label   TEXT,                     -- 额度量，如「每日 200 万 tokens」
  source_url    TEXT NOT NULL,            -- 官方规则出处
  verified_at   TEXT NOT NULL,            -- 最近核实时间
  UNIQUE(vendor_id, product)
);

-- 用户（收藏/已读同步需要；浏览免登录）
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  display_name  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 用户对条目的状态（已读/已领取/稍后/忽略/收藏）
CREATE TABLE IF NOT EXISTS user_states (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  item_type   TEXT NOT NULL,              -- deal | news
  item_id     INTEGER NOT NULL,
  state       TEXT NOT NULL,              -- read | claimed | snoozed | dismissed
  favorite    INTEGER NOT NULL DEFAULT 0, -- 0/1 收藏独立于 state
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, item_type, item_id)
);

-- 厂商关注（蛋仓订阅开关）
CREATE TABLE IF NOT EXISTS vendor_follows (
  user_id   INTEGER NOT NULL REFERENCES users(id),
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  PRIMARY KEY (user_id, vendor_id)
);

-- 扫描记录
CREATE TABLE IF NOT EXISTS scan_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger       TEXT NOT NULL,            -- manual | cron | ci
  status        TEXT NOT NULL DEFAULT 'running', -- running | done | failed
  vendors_done  INTEGER NOT NULL DEFAULT 0,
  vendors_total INTEGER NOT NULL DEFAULT 0,
  deals_new     INTEGER NOT NULL DEFAULT 0,
  deals_updated INTEGER NOT NULL DEFAULT 0,
  news_new      INTEGER NOT NULL DEFAULT 0,
  started_at    TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at   TEXT,
  error         TEXT,
  step_claimed_at TEXT                    -- 批次认领锁时间戳（防重复推进）
);
