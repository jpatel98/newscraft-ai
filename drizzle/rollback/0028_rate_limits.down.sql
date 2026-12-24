-- Reverses 0028_rate_limits. The app falls back to per-instance counters.
--   psql -X -v ON_ERROR_STOP=1 -f drizzle/rollback/0028_rate_limits.down.sql
BEGIN;
SET LOCAL search_path = public;
SET LOCAL lock_timeout = '15s';
SELECT pg_advisory_xact_lock(hashtext('newscraft-ai:schema'));
DROP TABLE IF EXISTS public.rate_limits;
DELETE FROM public.newscraft_schema_migrations WHERE version = '0028_rate_limits';
COMMIT;
