-- Request counters shared by every app instance. Vercel runs several at once,
-- so counters kept in memory never add up. Keys are hashed: no email address
-- or IP address is stored here.
CREATE TABLE IF NOT EXISTS rate_limits (
 key text PRIMARY KEY,
 count integer NOT NULL CHECK (count > 0),
 reset_at bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rate_limits_reset_idx ON rate_limits(reset_at);
--> statement-breakpoint
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
