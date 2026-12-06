CREATE TABLE IF NOT EXISTS journal_accounts (
  id uuid PRIMARY KEY,
  username text UNIQUE NOT NULL CHECK (username ~ '^[a-z0-9_]{3,32}$'),
  password_hash text NOT NULL,
  recovery_hash text NOT NULL,
  session_version integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS journal_sessions (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES journal_accounts(id) ON DELETE CASCADE,
  session_version integer NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS journal_sessions_expiry ON journal_sessions(expires_at);

CREATE TABLE IF NOT EXISTS journal_rate_limits (
  key text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS journal_rate_limits_expiry ON journal_rate_limits(expires_at);
