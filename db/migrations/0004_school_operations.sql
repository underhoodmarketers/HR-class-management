-- Stage 3: how the school runs. Additive only.
--  * packages.is_drop_in replaces recognising the Drop-In by its exact name
--    "Drop-In (1 Class)"; the existing package is flagged.
--  * Instructor pay rate and ClassPass / Gympass switches move into settings.
--    Holistic Rhythm keeps $25 per class and both partners on; new schools
--    start with partners off.
ALTER TABLE packages ADD COLUMN IF NOT EXISTS is_drop_in boolean NOT NULL DEFAULT false;
UPDATE packages SET is_drop_in = true WHERE name = 'Drop-In (1 Class)';

ALTER TABLE studio_settings
  ADD COLUMN IF NOT EXISTS instructor_rate_cents integer NOT NULL DEFAULT 2500,
  ADD COLUMN IF NOT EXISTS classpass_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gympass_enabled boolean NOT NULL DEFAULT false;
UPDATE studio_settings SET classpass_enabled = true, gympass_enabled = true
WHERE name = 'Holistic Rhythm';
