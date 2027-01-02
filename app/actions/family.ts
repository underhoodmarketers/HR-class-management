"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { userLocations, users, waiverSignatures } from "@/db/schema";
import { requireAccountHolder } from "@/lib/guards";
import { hashPassword } from "@/lib/auth";
import { isValidName } from "@/lib/contact";
import { logAudit } from "@/lib/logging";
import { familyMembersOf, newFamilyEmail, setActingFamilyMember } from "@/lib/family";
import { currentWaiver, isMinorDob } from "@/lib/waiver";

const MAX_FAMILY_MEMBERS = 8;

function safeBack(v: FormDataEntryValue | null) {
  const s = String(v || "");
  return s.startsWith("/portal") && !s.startsWith("//") ? s : "/portal";
}

/** A parent account: a customer who isn't themselves a family member. */
async function requireParent() {
  const session = await requireAccountHolder();
  if (session.role !== "customer") redirect("/portal");
  const me = await db.query.users.findFirst({ where: eq(users.id, session.userId) });
  if (!me || me.parentUserId) redirect("/portal");
  return { session, me };
}

function readLocations(formData: FormData) {
  return formData
    .getAll("locationIds")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
}

/** The portal's "Booking for" switcher. */
export async function switchFamilyMember(formData: FormData) {
  const { session } = await requireParent();
  const back = safeBack(formData.get("back"));
  const raw = String(formData.get("memberId") || "me");
  if (raw === "me") {
    setActingFamilyMember(null);
  } else {
    const id = Number(raw);
    const kids = await familyMembersOf(session.userId);
    if (!kids.some((k) => k.id === id)) redirect(back);
    setActingFamilyMember(id);
  }
  revalidatePath("/portal", "layout");
  redirect(back);
}

/** A parent adds a child and signs the minor waiver for them. */
export async function addFamilyMember(formData: FormData) {
  const { session, me } = await requireParent();
  const page = "/portal/profile";
  const name = String(formData.get("name") || "").trim().slice(0, 160);
  const dob = String(formData.get("dob") || "");
  const signedName = String(formData.get("signedName") || "").trim().slice(0, 200);
  const guardianRelationship = String(formData.get("guardianRelationship") || "").trim().slice(0, 60);
  const locationIds = readLocations(formData);

  if (name.length < 2 || !isValidName(name)) redirect(`${page}?familyError=name#family`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(dob)) || new Date(dob) > new Date()) {
    redirect(`${page}?familyError=dob#family`);
  }
  if (!isMinorDob(dob)) redirect(`${page}?familyError=adult#family`);
  if (locationIds.length === 0) redirect(`${page}?familyError=studio#family`);
  if (formData.get("agree") !== "on" || signedName.length < 2 || !guardianRelationship) {
    redirect(`${page}?familyError=waiver#family`);
  }
  if (signedName.toLowerCase() === name.toLowerCase()) redirect(`${page}?familyError=signer#family`);

  const waiver = await currentWaiver("minor");
  if (!waiver) redirect(`${page}?familyError=no_waiver#family`);
  const kids = await familyMembersOf(session.userId);
  if (kids.length >= MAX_FAMILY_MEMBERS) redirect(`${page}?familyError=too_many#family`);
  if (kids.some((k) => k.name.toLowerCase() === name.toLowerCase() && k.dob === dob)) {
    redirect(`${page}?familyError=duplicate#family`);
  }

  const [child] = await db
    .insert(users)
    .values({
      email: newFamilyEmail(session.userId),
      // No login of its own: a random password nobody knows (login also refuses family members).
      passwordHash: await hashPassword(crypto.randomBytes(24).toString("base64url")),
      name,
      phone: me.phone,
      dob,
      role: "customer",
      parentUserId: session.userId,
    })
    .returning();
  await db.insert(userLocations).values(locationIds.map((locationId) => ({ userId: child.id, locationId })));
  await db.insert(waiverSignatures).values({
    userId: child.id,
    signedName,
    version: waiver.version,
    kind: "minor",
    guardianRelationship,
  });
  await logAudit({
    actorId: session.userId,
    actorName: session.name,
    action: "add_family_member",
    targetType: "customer",
    targetId: child.id,
    details: { name, parentId: session.userId, guardianRelationship },
  });

  revalidatePath("/portal", "layout");
  redirect(`${page}?family=added#family`);
}

/** A parent edits a child's name, date of birth or studios. */
export async function updateFamilyMember(formData: FormData) {
  const { session } = await requireParent();
  const page = "/portal/profile";
  const id = Number(formData.get("id"));
  const name = String(formData.get("name") || "").trim().slice(0, 160);
  const dob = String(formData.get("dob") || "");
  const locationIds = readLocations(formData);
  const child = await db.query.users.findFirst({
    where: and(eq(users.id, id), eq(users.parentUserId, session.userId)),
  });
  if (!child) redirect(page);
  if (name.length < 2 || !isValidName(name)) redirect(`${page}?familyError=name#family`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(dob)) || new Date(dob) > new Date()) {
    redirect(`${page}?familyError=dob#family`);
  }
  if (locationIds.length === 0) redirect(`${page}?familyError=studio#family`);

  await db.update(users).set({ name, dob }).where(eq(users.id, child.id));
  await db.delete(userLocations).where(eq(userLocations.userId, child.id));
  await db.insert(userLocations).values(locationIds.map((locationId) => ({ userId: child.id, locationId })));
  await logAudit({
    actorId: session.userId,
    actorName: session.name,
    action: "update_family_member",
    targetType: "customer",
    targetId: child.id,
    details: { before: { name: child.name, dob: child.dob }, after: { name, dob } },
  });
  revalidatePath("/portal", "layout");
  redirect(`${page}?family=saved#family`);
}
