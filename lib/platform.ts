import "server-only";
import crypto from "crypto";
import { and, count, desc, eq, gt, gte, isNull, lt, max } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  classSessions,
  errorLogs,
  locations,
  memberships,
  packages,
  users,
  zellePayments,
} from "@/db/schema";
import { SCHOOL_TABLES_SQL } from "@/db/schoolTables";
import { allSchools, forgetSchools, isHomeSchool, registrySql, runAsSchool, schoolBaseUrl, type School } from "./tenant";
import { getSettings } from "./settings";
import { getLocationLedgers, studioYear } from "./financeLedger";
import { stripeKeysFor } from "./stripe";

/** Everything the Platform dashboard shows about one school, read inside that school. */
export type SchoolOverview = {
  school: School;
  url: string;
  setUp: boolean;
  displayName: string;
  contactEmail: string | null;
  timezone: string | null;
  currency: string;
  admins: { id: number; name: string; email: string }[];
  customers: number;
  instructors: number;
  activeMemberships: number;
  studios: number;
  packages: number;
  upcomingClasses: number;
  pendingPayments: number;
  revenueThisYearCents: number;
  expensesThisYearCents: number;
  lastActivity: Date | null;
  errors7d: number;
  stripeConnected: boolean;
  error?: string;
};

export async function schoolOverview(school: School): Promise<SchoolOverview> {
  const url = schoolBaseUrl(school);
  const base: SchoolOverview = {
    school,
    url,
    setUp: false,
    displayName: school.name,
    contactEmail: null,
    timezone: null,
    currency: "USD",
    admins: [],
    customers: 0,
    instructors: 0,
    activeMemberships: 0,
    studios: 0,
    packages: 0,
    upcomingClasses: 0,
    pendingPayments: 0,
    revenueThisYearCents: 0,
    expensesThisYearCents: 0,
    lastActivity: null,
    errors7d: 0,
    stripeConnected: stripeKeysFor(school) !== null,
  };
  try {
    return await runAsSchool(school, async () => {
      const now = new Date();
      const in30 = new Date(now.getTime() + 30 * 86_400_000);
      const ago7 = new Date(now.getTime() - 7 * 86_400_000);
      const [settings, admins, roleCounts, active, studios, pkgs, upcoming, pending, last, errs] = await Promise.all([
        getSettings(),
        db.query.users.findMany({ where: eq(users.role, "admin"), columns: { id: true, name: true, email: true } }),
        db.select({ role: users.role, n: count() }).from(users).groupBy(users.role),
        db.select({ n: count() }).from(memberships).where(and(eq(memberships.status, "active"), gt(memberships.endsAt, now))),
        db.select({ n: count() }).from(locations).where(and(eq(locations.active, true), isNull(locations.archivedAt))),
        db.select({ n: count() }).from(packages).where(eq(packages.active, true)),
        db
          .select({ n: count() })
          .from(classSessions)
          .where(and(gte(classSessions.startsAt, now), lt(classSessions.startsAt, in30), eq(classSessions.canceled, false))),
        db.select({ n: count() }).from(zellePayments).where(eq(zellePayments.status, "pending")),
        db.select({ at: max(auditLogs.createdAt) }).from(auditLogs),
        db.select({ n: count() }).from(errorLogs).where(gte(errorLogs.createdAt, ago7)),
      ]);
      const year = studioYear(now);
      const ledgers = admins.length > 0 ? await getLocationLedgers() : [];
      let revenue = 0;
      let expenses = 0;
      for (const l of ledgers) {
        for (const r of l.ledger) {
          if (studioYear(r.date) !== year) continue;
          if (r.type === "Revenue" && !r.carryOver) revenue += r.amountCents;
          if (r.type === "Expense") expenses -= r.amountCents;
        }
      }
      const byRole = new Map(roleCounts.map((r) => [r.role, Number(r.n)]));
      return {
        ...base,
        setUp: admins.length > 0,
        displayName: settings.name === "Studio" && admins.length === 0 ? school.name : settings.name,
        contactEmail: settings.contactEmail,
        timezone: settings.timezone,
        currency: settings.currency || "USD",
        admins,
        customers: byRole.get("customer") ?? 0,
        instructors: byRole.get("instructor") ?? 0,
        activeMemberships: Number(active[0]?.n ?? 0),
        studios: Number(studios[0]?.n ?? 0),
        packages: Number(pkgs[0]?.n ?? 0),
        upcomingClasses: Number(upcoming[0]?.n ?? 0),
        pendingPayments: Number(pending[0]?.n ?? 0),
        revenueThisYearCents: revenue,
        expensesThisYearCents: expenses,
        lastActivity: last[0]?.at ?? null,
        errors7d: Number(errs[0]?.n ?? 0),
      };
    });
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function allSchoolOverviews(): Promise<SchoolOverview[]> {
  forgetSchools();
  const schools = await allSchools();
  // One at a time keeps database connections low.
  const out: SchoolOverview[] = [];
  for (const s of schools) out.push(await schoolOverview(s));
  return out;
}

export async function schoolBySlug(slug: string): Promise<School | null> {
  forgetSchools();
  return (await allSchools()).find((s) => s.slug === slug) ?? null;
}

/** Recent activity inside one school (its own audit log). */
export async function schoolRecentActivity(school: School, limit = 25) {
  return runAsSchool(school, () =>
    db.query.auditLogs.findMany({ orderBy: [desc(auditLogs.createdAt)], limit })
  );
}

export async function schoolRecentErrors(school: School, limit = 10) {
  return runAsSchool(school, () =>
    db.query.errorLogs.findMany({ orderBy: [desc(errorLogs.createdAt)], limit })
  );
}

// ---------- changes ----------

export const SLUG_RE = /^[a-z][a-z0-9-]{1,40}$/;
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

export function parseDomains(raw: string): string[] | null {
  const list = [...new Set(raw.split(/[\s,]+/).map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean))];
  return list.every((d) => DOMAIN_RE.test(d)) ? list : null;
}

const newToken = () => crypto.randomBytes(18).toString("base64url");
const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

/** Creates a school with every table in its own schema. Returns its setup link token. */
export async function createSchool(input: { slug: string; name: string; domains: string[]; listed: boolean }): Promise<
  { ok: true; token: string } | { ok: false; error: string }
> {
  const sql = registrySql();
  const dbSchema = `school_${input.slug.replaceAll("-", "_")}`;
  const token = newToken();
  try {
    await sql.begin(async (tx) => {
      const [taken] = await tx`select slug from platform.schools where slug = ${input.slug} or db_schema = ${dbSchema}`;
      if (taken) throw new Error(`A school with the short name "${input.slug}" already exists.`);
      for (const d of input.domains) {
        const [clash] = await tx`select slug from platform.schools where ${d} = any(domains)`;
        if (clash) throw new Error(`${d} already belongs to ${clash.slug}.`);
      }
      await tx.unsafe(`CREATE SCHEMA "${dbSchema}"`);
      await tx.unsafe(`SET LOCAL search_path TO "${dbSchema}"`);
      await tx.unsafe(SCHOOL_TABLES_SQL);
      await tx.unsafe(`SET LOCAL search_path TO public`);
      await tx`
        insert into platform.schools (slug, name, db_schema, domains, listed, setup_token_hash)
        values (${input.slug}, ${input.name}, ${dbSchema}, ${input.domains}, ${input.listed}, ${hashToken(token)})`;
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    forgetSchools();
  }
  return { ok: true, token };
}

export async function updateSchool(
  school: School,
  values: { name?: string; domains?: string[]; listed?: boolean; active?: boolean }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sql = registrySql();
  if (values.active === false && isHomeSchool(school)) return { ok: false, error: "The original school can't be suspended." };
  if (values.domains) {
    for (const d of values.domains) {
      const [clash] = await sql`select slug from platform.schools where ${d} = any(domains) and id <> ${school.id}`;
      if (clash) return { ok: false, error: `${d} already belongs to ${clash.slug}.` };
    }
  }
  const row: Record<string, unknown> = {};
  if (values.name !== undefined) row.name = values.name;
  if (values.domains !== undefined) row.domains = values.domains;
  if (values.listed !== undefined) row.listed = values.listed;
  if (values.active !== undefined) row.active = values.active;
  const keys = Object.keys(row);
  if (keys.length) await sql`update platform.schools set ${sql(row as never, keys as never)} where id = ${school.id}`;
  forgetSchools();
  return { ok: true };
}

/** A fresh setup link — only while the school has no admin yet. */
export async function newSetupLink(school: School): Promise<string> {
  const token = newToken();
  await registrySql()`update platform.schools set setup_token_hash = ${hashToken(token)} where id = ${school.id}`;
  forgetSchools();
  return token;
}
