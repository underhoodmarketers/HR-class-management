import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { locations } from "@/db/schema";
import { DROP_IN_PACKAGE_NAME } from "./utils";

export type StudioSpots = {
  locationId: number;
  name: string;
  cap: number;
  activeMembers: number;
  spotsRemaining: number;
};

/**
 * Live "spots remaining" per studio for the public website: the studio's
 * registration cap minus its active members — customers whose preferred
 * studios include it and who hold a real package that's current, queued
 * to start, or frozen (they're coming back). Drop-Ins and ClassPass/Gympass
 * visitors don't take a spot. A member registered at two studios counts
 * at both. Only active studios with a cap set are included.
 */
export async function getStudioSpots(): Promise<StudioSpots[]> {
  const rows = await getActiveMemberRows();
  return rows
    .filter((r): r is typeof r & { cap: number } => r.cap !== null && r.cap > 0)
    .map((r) => ({
      locationId: r.locationId,
      name: r.name,
      cap: r.cap,
      activeMembers: r.activeMembers,
      spotsRemaining: Math.max(0, r.cap - r.activeMembers),
    }));
}

/** Active members per active studio (capped or not) — for the admin Studios page. */
export async function getActiveMemberCountsByLocation(): Promise<Map<number, number>> {
  const rows = await getActiveMemberRows();
  return new Map(rows.map((r) => [r.locationId, r.activeMembers]));
}

async function getActiveMemberRows() {
  const rows = await db
    .select({
      locationId: locations.id,
      name: locations.name,
      cap: locations.registrationCap,
      // Written as "locations"."id" explicitly: inside this select drizzle
      // renders the locations.id column as a bare "id", which the subquery
      // would resolve to users.id instead — silently counting 0 everywhere.
      activeMembers: sql<number>`(
        SELECT COUNT(DISTINCT u.id)::int
        FROM user_locations ul
        JOIN users u ON u.id = ul.user_id
        WHERE ul.location_id = ${sql.identifier("locations")}.${sql.identifier("id")}
          AND u.role = 'customer'
          AND EXISTS (
            SELECT 1 FROM memberships m
            JOIN packages p ON p.id = m.package_id
            WHERE m.user_id = u.id
              AND p.name <> ${DROP_IN_PACKAGE_NAME}
              AND ((m.status = 'active' AND m.ends_at > now()) OR m.status = 'frozen')
          )
      )`,
    })
    .from(locations)
    .where(and(eq(locations.active, true), isNull(locations.archivedAt)))
    .orderBy(locations.id);

  return rows.map((r) => ({ ...r, activeMembers: Number(r.activeMembers) }));
}
