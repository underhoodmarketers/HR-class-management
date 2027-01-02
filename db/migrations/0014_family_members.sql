-- Family members: children a parent adds to their own account.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "parent_user_id" integer REFERENCES "users"("id") ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS "users_parent_user_id_idx" ON "users" ("parent_user_id");
