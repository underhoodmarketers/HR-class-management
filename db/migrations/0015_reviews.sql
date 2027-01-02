-- Customer reviews, shown on the website, and where to ask people to post them.
CREATE TABLE IF NOT EXISTS "reviews" (
  "id" serial PRIMARY KEY,
  "user_id" integer NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "rating" integer NOT NULL,
  "body" text NOT NULL,
  "display_name" varchar(80) NOT NULL,
  "allow_on_website" boolean NOT NULL DEFAULT true,
  "hidden" boolean NOT NULL DEFAULT false,
  "hidden_reason" varchar(200),
  "shared_to" text[] NOT NULL DEFAULT '{}',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
-- Answers to the two extra questions (joined with body into the posted review).
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "energy" text;
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "instructor" text;
ALTER TABLE "studio_settings" ADD COLUMN IF NOT EXISTS "google_review_url" text;
ALTER TABLE "studio_settings" ADD COLUMN IF NOT EXISTS "facebook_review_url" text;
ALTER TABLE "studio_settings" ADD COLUMN IF NOT EXISTS "yelp_url" text;
ALTER TABLE "studio_settings" ADD COLUMN IF NOT EXISTS "instagram_handle" varchar(60);
