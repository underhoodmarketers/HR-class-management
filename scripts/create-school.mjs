// Adds a new school to the shared app:
//   node --env-file=.env scripts/create-school.mjs --slug starlight --name "Starlight Ballet" [--domain portal.starlightballet.com] [--unlisted] [--yes]
//
// Creates the school's own schema with every table (db/school-tables.sql),
// registers it, and prints the one-time setup link for the school's owner.
// Without --yes it only shows what it would do.
import crypto from "crypto";
import fs from "fs";
import postgres from "postgres";

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? null : args[i + 1] ?? null;
};
const slug = (arg("slug") || "").toLowerCase();
const name = (arg("name") || "").trim();
const domains = args.flatMap((a, i) => (a === "--domain" && args[i + 1] ? [args[i + 1].toLowerCase()] : []));
const listed = !args.includes("--unlisted");
const apply = args.includes("--yes");

if (!/^[a-z][a-z0-9-]{1,40}$/.test(slug) || !name) {
  console.error('Usage: --slug <lowercase-letters-numbers-dashes> --name "<School name>" [--domain host] [--unlisted] [--yes]');
  process.exit(1);
}
const dbSchema = `school_${slug.replaceAll("-", "_")}`;
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set.");
const host = new URL(url.replace(/^postgres(ql)?:/, "http:")).hostname;

const platformHosts = (process.env.PLATFORM_HOSTS || "").split(",").map((h) => h.trim()).filter(Boolean);
const address = domains[0] || (platformHosts[0] ? `${slug}.${platformHosts[0]}` : `${slug}.localhost:3000`);
const scheme = address.includes("localhost") ? "http" : "https";
const shownAddress = address.includes("localhost") && !address.includes(":") ? `${address}:3000` : address;

console.log(`Database:   ${host}`);
console.log(`School:     ${name} (${slug})`);
console.log(`Schema:     ${dbSchema}`);
console.log(`Addresses:  ${[...domains, platformHosts[0] ? `${slug}.${platformHosts[0]}` : null].filter(Boolean).join(", ") || "(none yet)"}`);
console.log(`In finder:  ${listed ? "yes" : "no"}`);
if (!apply) {
  console.log("\nDry run — add --yes to create it.");
  process.exit(0);
}

const sql = postgres(url, { max: 1, onnotice: () => {} });
const ddl = fs.readFileSync(new URL("../db/school-tables.sql", import.meta.url), "utf8");
const token = crypto.randomBytes(18).toString("base64url");
const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

try {
  await sql.begin(async (tx) => {
    const [taken] = await tx`select slug from platform.schools where slug = ${slug} or db_schema = ${dbSchema}`;
    if (taken) throw new Error(`A school called "${slug}" already exists.`);
    for (const d of domains) {
      const [clash] = await tx`select slug from platform.schools where ${d} = any(domains)`;
      if (clash) throw new Error(`${d} already belongs to ${clash.slug}.`);
    }
    await tx.unsafe(`CREATE SCHEMA "${dbSchema}"`);
    await tx.unsafe(`SET LOCAL search_path TO "${dbSchema}"`);
    await tx.unsafe(ddl);
    await tx.unsafe(`SET LOCAL search_path TO public`);
    await tx`
      insert into platform.schools (slug, name, db_schema, domains, listed, setup_token_hash)
      values (${slug}, ${name}, ${dbSchema}, ${domains}, ${listed}, ${tokenHash})
    `;
  });
} finally {
  await sql.end();
}

console.log(`\nCreated ${name}.`);
console.log(`Setup link (send it privately to the school's owner; it works until their admin account exists):`);
console.log(`  ${scheme}://${shownAddress}/setup?token=${token}`);
