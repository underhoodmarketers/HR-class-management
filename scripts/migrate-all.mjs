// Applies one migration file to EVERY school (Holistic Rhythm's "public"
// schema and each school_* schema), each in its own transaction:
//   node --env-file=.env scripts/migrate-all.mjs db/migrations/0012_example.sql [--yes]
//
// Write migrations unqualified and re-runnable (IF NOT EXISTS), so they land
// in whichever school's schema they run in. Data steps meant only for
// Holistic Rhythm don't belong in these files. Without --yes it only lists
// the schools.
import fs from "fs";
import postgres from "postgres";

const file = process.argv[2];
const apply = process.argv.includes("--yes");
if (!file || !fs.existsSync(file)) {
  console.error("Usage: scripts/migrate-all.mjs <file.sql> [--yes]");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set.");
const ddl = fs.readFileSync(file, "utf8");

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  const schools = await sql`select slug, db_schema from platform.schools order by id`;
  console.log(`${file} → ${schools.map((s) => `${s.slug} (${s.db_schema})`).join(", ")}`);
  if (!apply) {
    console.log("Dry run — add --yes to apply.");
  } else {
    for (const s of schools) {
      if (!/^[a-z_][a-z0-9_]{0,62}$/.test(s.db_schema)) throw new Error(`Bad schema ${s.db_schema}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL search_path TO "${s.db_schema}"`);
        await tx.unsafe(ddl);
        await tx`insert into audit_logs (actor_name, action, target_type, details) values ('Claude Code (requested by admin)', 'apply_migration', 'database', ${sql.json({ migration: file })})`;
      });
      console.log(`  ✓ ${s.slug}`);
    }
  }
} finally {
  await sql.end();
}
