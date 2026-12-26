-- P1 #9: pin SSH host key fingerprints per saved server.
-- Safe to run before or after deploying the new backend code, but it MUST
-- run before the new code serves connect requests: Sequelize will select
-- host_key_fingerprint on every saved_servers query.
-- Idempotent: safe to run more than once.
ALTER TABLE public.saved_servers
  ADD COLUMN IF NOT EXISTS host_key_fingerprint VARCHAR(255);
