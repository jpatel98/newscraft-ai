-- Stations: several people in one workspace. A station is an organization.
-- Each account keeps its own personal organization (org_<account id>); it is
-- that account's station until they join someone else's with an invite link.
-- Chats, ledgers, transcripts and folders stay owned by one account.
CREATE TABLE IF NOT EXISTS organization_invites (
 id text PRIMARY KEY,
 org_id text NOT NULL REFERENCES organizations(id) ON DELETE cascade,
 token_hash text NOT NULL,
 role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
 label text NOT NULL DEFAULT '' CHECK (length(label) <= 80),
 created_by text REFERENCES accounts(id) ON DELETE set null,
 created_at bigint NOT NULL,
 expires_at bigint NOT NULL,
 accepted_by text REFERENCES accounts(id) ON DELETE set null,
 accepted_at bigint,
 revoked_at bigint
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS organization_invites_token_hash_unique ON organization_invites (token_hash);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS organization_invites_org_idx ON organization_invites (org_id, created_at);
--> statement-breakpoint
ALTER TABLE organization_invites ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Everyone owns their personal organization. Older sign-ups were recorded as
-- 'member' of their own.
UPDATE organization_members
SET role = 'owner'
WHERE org_id = 'org_' || account_id AND role <> 'owner';
