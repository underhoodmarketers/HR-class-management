-- Logo display size (percent of default) for the Settings "Logo size" slider.
ALTER TABLE studio_settings ADD COLUMN IF NOT EXISTS logo_scale integer NOT NULL DEFAULT 100;
