-- One app for many schools. Each school's data lives in its own Postgres
-- schema (Holistic Rhythm's is "public"); this registry maps web addresses
-- to schools. Safe to run more than once.
CREATE SCHEMA IF NOT EXISTS platform;

CREATE TABLE IF NOT EXISTS platform.schools (
  id serial PRIMARY KEY,
  slug varchar(60) NOT NULL UNIQUE,
  name varchar(200) NOT NULL,
  db_schema varchar(63) NOT NULL UNIQUE,
  domains text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  listed boolean NOT NULL DEFAULT true,
  setup_token_hash varchar(64),
  email_from_address varchar(200),
  stripe_secret_key text,
  stripe_publishable_key text,
  stripe_webhook_secret text,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO platform.schools (slug, name, db_schema, domains)
VALUES ('holistic-rhythm', 'Holistic Rhythm', 'public',
        ARRAY['my-portal.myholisticrhythm.com', 'hr-class-management-yrtx.vercel.app'])
ON CONFLICT (slug) DO NOTHING;
