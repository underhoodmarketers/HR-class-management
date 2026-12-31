// Regenerates db/school-tables.sql — the tables every new school starts
// with — from db/schema.ts. Run after any schema change:
//   node scripts/gen-school-tables.mjs
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "school-ddl-"));
const config = "drizzle.ddl.config.ts";
fs.writeFileSync(config, `export default { schema: "./db/schema.ts", out: ${JSON.stringify(tmp)}, dialect: "postgresql" };\n`);
try {
  execFileSync("npx", ["drizzle-kit", "generate", "--config", config, "--name", "school_tables"], { stdio: "inherit" });
} finally {
  fs.rmSync(config);
}
const file = fs.readdirSync(tmp).find((f) => f.endsWith(".sql"));
const ddl = fs
  .readFileSync(path.join(tmp, file), "utf8")
  // Unqualified, so it lands in whichever school schema it's run in.
  .replaceAll('"public".', "");
fs.writeFileSync(
  "db/school-tables.sql",
  `-- Every table a school starts with, generated from db/schema.ts by\n-- scripts/gen-school-tables.mjs. Run inside a school's own schema\n-- (search_path), never directly. Do not edit by hand.\n\n${ddl}`
);
fs.rmSync(tmp, { recursive: true });
console.log("wrote db/school-tables.sql");
