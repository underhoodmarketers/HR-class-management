-- Time zone, currency and number format become school settings.
-- Null = the copy's NEXT_PUBLIC_* defaults. Holistic Rhythm is filled in
-- with what it already uses, so nothing changes for it. Additive only.
ALTER TABLE studio_settings
  ADD COLUMN IF NOT EXISTS timezone varchar(64),
  ADD COLUMN IF NOT EXISTS currency varchar(3),
  ADD COLUMN IF NOT EXISTS locale varchar(20);
UPDATE studio_settings
SET timezone = COALESCE(timezone, 'America/Chicago'),
    currency = COALESCE(currency, 'USD'),
    locale = COALESCE(locale, 'en-US');
