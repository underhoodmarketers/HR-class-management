-- School settings: one row holding the school's name, logo, colours,
-- contact details and email identity. Additive only (new table + one row);
-- the app falls back to built-in defaults until this has been applied.
CREATE TABLE IF NOT EXISTS studio_settings (
  id serial PRIMARY KEY,
  name varchar(160) NOT NULL,
  tagline varchar(200),
  logo_data_url text,
  brand_color varchar(7) NOT NULL DEFAULT '#C2185B',
  accent_color varchar(7) NOT NULL DEFAULT '#FF7B00',
  contact_email varchar(255),
  contact_phone varchar(40),
  website_url text,
  email_from_name varchar(160),
  reply_to_email varchar(255),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO studio_settings (name, tagline, brand_color, accent_color, contact_email, website_url, email_from_name, reply_to_email)
SELECT 'Holistic Rhythm', 'Bollywood dance fitness', '#C2185B', '#FF7B00',
       'team@myholisticrhythm.com', 'https://myholisticrhythm.com', 'Holistic Rhythm', 'team@myholisticrhythm.com'
WHERE NOT EXISTS (SELECT 1 FROM studio_settings);
