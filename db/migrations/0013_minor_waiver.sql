-- A separate waiver for minors, signed by a parent or guardian.
ALTER TABLE "waiver_template" ADD COLUMN IF NOT EXISTS "kind" varchar(16) NOT NULL DEFAULT 'adult';
ALTER TABLE "waiver_signatures" ADD COLUMN IF NOT EXISTS "kind" varchar(16) NOT NULL DEFAULT 'adult';
ALTER TABLE "waiver_signatures" ADD COLUMN IF NOT EXISTS "guardian_relationship" varchar(60);
