CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  mode TEXT NOT NULL,
  flavor TEXT NOT NULL COLLATE NOCASE,
  region TEXT NOT NULL,
  regionId TEXT NOT NULL,
  zone TEXT NOT NULL COLLATE NOCASE,
  cpu INTEGER,
  ram INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'unknown',
  confirmed TEXT,
  checkedAt INTEGER,
  detail TEXT NOT NULL DEFAULT '',
  createdAt INTEGER NOT NULL,
  lease TEXT,
  leaseUntil INTEGER NOT NULL DEFAULT 0,
  UNIQUE(scope, mode, flavor, regionId, zone)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS monitor_schedule ON monitors(mode, enabled, checkedAt);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  mode TEXT NOT NULL,
  flavor TEXT NOT NULL,
  region TEXT NOT NULL,
  zone TEXT NOT NULL,
  status TEXT NOT NULL,
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS events_recent ON events(scope, mode, at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
