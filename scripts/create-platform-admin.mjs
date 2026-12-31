// Adds (or re-invites) a Platform owner — someone who can see and manage
// every school — and prints a one-time "set your password" link, valid for
// 48 hours. Nobody but the person sets the password.
//   node --env-file=.env scripts/create-platform-admin.mjs --email you@example.com --url https://my-portal.example.com [--yes]
import crypto from "crypto";
import postgres from "postgres";

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf(`--${n}`); return i === -1 ? null : args[i + 1] ?? null; };
const email = (arg("email") || "").trim().toLowerCase();
const base = (arg("url") || "http://localhost:3000").replace(/\/$/, "");
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error("Usage: --email <address> --url <app address> [--yes]"); process.exit(1); }
const db = new URL(process.env.DATABASE_URL.replace(/^postgres(ql)?:/, "http:")).hostname;
console.log(`Database: ${db}\nPlatform owner: ${email}`);
if (!args.includes("--yes")) { console.log("Dry run — add --yes to create the invite."); process.exit(0); }

const token = crypto.randomBytes(24).toString("base64url");
const hash = crypto.createHash("sha256").update(token).digest("hex");
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
try {
  await sql`
    insert into platform.admins (email, setup_token_hash, setup_expires_at)
    values (${email}, ${hash}, now() + interval '48 hours')
    on conflict (email) do update set setup_token_hash = excluded.setup_token_hash, setup_expires_at = excluded.setup_expires_at`;
  await sql`insert into platform.audit_logs (admin_email, action, details) values ('Claude Code (requested by owner)', 'invite_platform_admin', ${sql.json({ email })})`;
} finally {
  await sql.end();
}
console.log(`\nSet-password link (48 hours, one use — open it yourself, don't share it):\n  ${base}/platform/set-password?token=${token}`);
