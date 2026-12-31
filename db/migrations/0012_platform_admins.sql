-- People who run the platform itself (all schools), separate from any
-- school's own accounts, plus their activity log. Safe to run more than once.
CREATE TABLE IF NOT EXISTS platform.admins (
  id serial PRIMARY KEY,
  email varchar(255) NOT NULL UNIQUE,
  name varchar(120),
  password_hash varchar(255),
  setup_token_hash varchar(64),
  setup_expires_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.audit_logs (
  id serial PRIMARY KEY,
  admin_email varchar(255) NOT NULL,
  action varchar(80) NOT NULL,
  school_slug varchar(60),
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
