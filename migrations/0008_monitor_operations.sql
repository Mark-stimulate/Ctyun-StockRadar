ALTER TABLE monitors ADD COLUMN subscribers TEXT;
--> statement-breakpoint
ALTER TABLE monitors ADD COLUMN policy TEXT NOT NULL DEFAULT 'continuous';
--> statement-breakpoint
ALTER TABLE monitors ADD COLUMN cooldown INTEGER NOT NULL DEFAULT 60;
--> statement-breakpoint
ALTER TABLE monitors ADD COLUMN archivedAt INTEGER;
--> statement-breakpoint
ALTER TABLE monitors ADD COLUMN lastSentAt INTEGER;
--> statement-breakpoint
ALTER TABLE monitors ADD COLUMN lastSuccess INTEGER;
--> statement-breakpoint
ALTER TABLE monitors ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE monitors ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE monitors SET lastSuccess=checkedAt WHERE status IN ('available','soldout');
--> statement-breakpoint
ALTER TABLE events ADD COLUMN monitorId TEXT;
--> statement-breakpoint
ALTER TABLE wecom_outbox ADD COLUMN recipients TEXT;
--> statement-breakpoint
ALTER TABLE wecom_outbox ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE wecom_outbox ADD COLUMN lastAttemptAt INTEGER;
--> statement-breakpoint
CREATE TABLE check_log (
  id TEXT PRIMARY KEY,
  monitorId TEXT NOT NULL,
  at INTEGER NOT NULL,
  status TEXT NOT NULL,
  duration INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  reason TEXT
);
--> statement-breakpoint
CREATE INDEX check_log_time ON check_log(at);
