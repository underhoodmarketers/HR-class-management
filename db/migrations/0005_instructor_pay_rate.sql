-- Per-instructor pay per class. Null = use the school default
-- (studio_settings.instructor_rate_cents). Additive only.
ALTER TABLE users ADD COLUMN IF NOT EXISTS pay_rate_cents integer;
