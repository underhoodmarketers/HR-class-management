import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession } from "@/lib/auth";
import { readEnterToken, useEnterToken } from "@/lib/platformAuth";
import { currentBaseUrl, currentSchool } from "@/lib/tenant";
import { logAudit } from "@/lib/logging";

export const dynamic = "force-dynamic";

/**
 * The Platform dashboard's "Open as admin": a 2-minute, one-time pass that
 * signs the platform owner in as one of this school's admins, on the
 * school's own address (logins are per address). Logged in the school's own
 * activity log too.
 */
export async function GET(req: NextRequest) {
  // Redirects use the school's own address (req.url can carry the server's internal host).
  const base = await currentBaseUrl();
  const fail = () => NextResponse.redirect(`${base}/login`);
  const pass = await readEnterToken(req.nextUrl.searchParams.get("token") ?? "");
  if (!pass) return fail();
  const school = await currentSchool();
  if (pass.school !== school.slug) return fail();
  const user = await db.query.users.findFirst({ where: eq(users.id, pass.userId) });
  if (!user || user.role !== "admin") return fail();
  if (!(await useEnterToken(pass.jti))) return fail();
  await createSession({ userId: user.id, role: "admin", name: user.name, email: user.email });
  await logAudit({
    actorId: user.id,
    actorName: `Platform owner (${pass.by})`,
    action: "platform_open_as_admin",
    targetType: "user",
    targetId: user.id,
    details: { by: pass.by },
  });
  return NextResponse.redirect(`${base}/admin`);
}
