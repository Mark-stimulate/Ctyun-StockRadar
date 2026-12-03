ALTER TABLE monitors ADD COLUMN notifyRestock INTEGER NOT NULL DEFAULT 0 CHECK (notifyRestock IN (0,1));
--> statement-breakpoint
CREATE TABLE wecom_outbox (
  id TEXT PRIMARY KEY,
  monitorId TEXT,
  nextAttemptAt INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  leaseUntil INTEGER NOT NULL DEFAULT 0,
  completedAt INTEGER,
  outcome TEXT
);
--> statement-breakpoint
CREATE INDEX wecom_outbox_ready ON wecom_outbox(nextAttemptAt) WHERE completedAt IS NULL;
--> statement-breakpoint
CREATE INDEX wecom_outbox_monitor ON wecom_outbox(monitorId) WHERE completedAt IS NULL;
