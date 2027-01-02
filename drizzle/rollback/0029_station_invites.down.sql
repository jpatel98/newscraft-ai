-- Reverses 0029_station_invites. Station memberships made with invites stay
-- in organization_members; the app before 0029 ignores them.
--   psql -X -v ON_ERROR_STOP=1 -f drizzle/rollback/0029_station_invites.down.sql
BEGIN;
SET LOCAL search_path = public;
SET LOCAL lock_timeout = '15s';
SELECT pg_advisory_xact_lock(hashtext('newscraft-ai:schema'));
DROP TABLE IF EXISTS public.organization_invites;
DELETE FROM public.newscraft_schema_migrations WHERE version = '0029_station_invites';
COMMIT;
