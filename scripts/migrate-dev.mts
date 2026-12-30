// Runs a SQL migration file against the DEVELOPMENT database only.
// It reads DATABASE_URL from .env.development.local and refuses to run
// if that points at the same host as the production DATABASE_URL in .env.
//   npx tsx scripts/migrate-dev.mts db/migrations/0001_school_settings.sql
import fs from "node:fs";
import postgres from "postgres";

function readEnv(file: string): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs.readFileSync(file, "utf8").split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
      })
  );
}

const file = process.argv[2];
if (!file) throw new Error("Usage: npx tsx scripts/migrate-dev.mts <file.sql>");
const devUrl = readEnv(".env.development.local").DATABASE_URL;
const prodUrl = readEnv(".env").DATABASE_URL;
if (!devUrl) throw new Error("Put the dev branch's DATABASE_URL in .env.development.local first.");
const host = (u: string) => new URL(u).hostname.replace("-pooler", "");
if (prodUrl && host(devUrl) === host(prodUrl)) {
  throw new Error("Refusing: .env.development.local points at the production database.");
}

const sql = postgres(devUrl, { max: 1 });
await sql.begin((tx) => tx.unsafe(fs.readFileSync(file, "utf8")));
console.log(`Applied ${file} to ${host(devUrl)}`);
await sql.end();
