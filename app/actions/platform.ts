"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  endPlatformSession,
  makeEnterToken,
  platformAudit,
  platformSignIn,
  requirePlatformAdmin,
  setPlatformPassword,
} from "@/lib/platformAuth";
import { createSchool, newSetupLink, parseDomains, schoolBySlug, schoolOverview, SLUG_RE, updateSchool } from "@/lib/platform";
import { schoolBaseUrl } from "@/lib/tenant";

/**
 * A new setup link is shown once on the school's page. It's handed over in a
 * private cookie that lasts a minute (never in the address bar or history);
 * the database keeps only its fingerprint.
 */
function flashSetupLink(slug: string, token: string) {
  cookies().set("platform_setup_link", JSON.stringify({ slug, token }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/platform",
    maxAge: 60,
  });
}

export async function platformLogin(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const result = await platformSignIn(email, password);
  if (result === "locked") redirect("/platform/login?error=locked");
  if (result !== "ok") redirect("/platform/login?error=invalid");
  redirect("/platform");
}

export async function platformLogout() {
  endPlatformSession();
  redirect("/platform/login");
}

export async function platformSetPassword(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("password2") ?? "");
  const back = `/platform/set-password?token=${encodeURIComponent(token)}`;
  if (password.length < 12) redirect(`${back}&error=short`);
  if (password !== confirm) redirect(`${back}&error=mismatch`);
  if (!(await setPlatformPassword(token, password))) redirect("/platform/login?error=link");
  redirect("/platform");
}

export async function platformCreateSchool(formData: FormData) {
  const admin = await requirePlatformAdmin();
  const name = String(formData.get("name") ?? "").trim().slice(0, 200);
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const domains = parseDomains(String(formData.get("domains") ?? ""));
  const listed = formData.get("listed") === "on";
  if (!name) redirect("/platform/schools/new?error=name");
  if (!SLUG_RE.test(slug)) redirect("/platform/schools/new?error=slug");
  if (!domains) redirect("/platform/schools/new?error=domain");
  const result = await createSchool({ slug, name, domains, listed });
  if (!result.ok) redirect(`/platform/schools/new?error=custom&msg=${encodeURIComponent(result.error)}`);
  await platformAudit(admin.email, "create_school", slug, { name, domains, listed });
  revalidatePath("/platform");
  flashSetupLink(slug, result.token);
  redirect(`/platform/schools/${slug}?created=1`);
}

async function loadSchool(formData: FormData) {
  const admin = await requirePlatformAdmin();
  const school = await schoolBySlug(String(formData.get("slug") ?? ""));
  if (!school) redirect("/platform?error=missing");
  return { admin, school };
}

export async function platformUpdateSchool(formData: FormData) {
  const { admin, school } = await loadSchool(formData);
  const page = `/platform/schools/${school.slug}`;
  const name = String(formData.get("name") ?? "").trim().slice(0, 200);
  const domains = parseDomains(String(formData.get("domains") ?? ""));
  const listed = formData.get("listed") === "on";
  if (!name) redirect(`${page}?error=name`);
  if (!domains) redirect(`${page}?error=domain`);
  const result = await updateSchool(school, { name, domains, listed });
  if (!result.ok) redirect(`${page}?error=custom&msg=${encodeURIComponent(result.error)}`);
  await platformAudit(admin.email, "update_school", school.slug, {
    before: { name: school.name, domains: school.domains, listed: school.listed },
    after: { name, domains, listed },
  });
  revalidatePath("/platform");
  redirect(`${page}?saved=1`);
}

export async function platformSetActive(formData: FormData) {
  const { admin, school } = await loadSchool(formData);
  const page = `/platform/schools/${school.slug}`;
  const active = formData.get("active") === "1";
  const result = await updateSchool(school, { active });
  if (!result.ok) redirect(`${page}?error=custom&msg=${encodeURIComponent(result.error)}`);
  await platformAudit(admin.email, active ? "reactivate_school" : "suspend_school", school.slug, {});
  revalidatePath("/platform");
  redirect(`${page}?saved=${active ? "active" : "suspended"}`);
}

export async function platformNewSetupLink(formData: FormData) {
  const { admin, school } = await loadSchool(formData);
  const page = `/platform/schools/${school.slug}`;
  const overview = await schoolOverview(school);
  if (overview.setUp) redirect(`${page}?error=already_set_up`);
  const token = await newSetupLink(school);
  await platformAudit(admin.email, "new_setup_link", school.slug, {});
  flashSetupLink(school.slug, token);
  redirect(`${page}?saved=link`);
}

/** Signs the platform owner in as one of a school's admins, on that school's own address. */
export async function platformOpenAsAdmin(formData: FormData) {
  const { admin, school } = await loadSchool(formData);
  const page = `/platform/schools/${school.slug}`;
  if (!school.active) redirect(`${page}?error=suspended`);
  const userId = Number(formData.get("userId"));
  const overview = await schoolOverview(school);
  const target = overview.admins.find((a) => a.id === userId);
  if (!target) redirect(`${page}?error=no_admin`);
  const token = await makeEnterToken(school.slug, target.id, admin.email);
  await platformAudit(admin.email, "open_as_admin", school.slug, { userId: target.id, email: target.email });
  redirect(`${schoolBaseUrl(school)}/api/platform/enter?token=${encodeURIComponent(token)}`);
}
