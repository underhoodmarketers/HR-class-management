import { NextRequest, NextResponse } from "next/server";
import { getStudioSpots } from "@/lib/studioSpots";
import { logError } from "@/lib/logging";
import { loadStudioLocale } from "@/lib/settings";

export const dynamic = "force-dynamic";

// Only the public marketing site may read this from a browser. It's
// counts only — no names or contact details — so the data isn't sensitive,
// but there's no reason to let other sites embed it.
const ALLOWED_ORIGINS = new Set([
  "https://www.myholisticrhythm.com",
  "https://myholisticrhythm.com",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  return origin && ALLOWED_ORIGINS.has(origin)
    ? { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Methods": "GET, OPTIONS" }
    : { Vary: "Origin" };
}

export function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

/**
 * Live "spots remaining" per studio for the website's "Grab your spot"
 * section. Cached at the edge for a minute so a busy page doesn't hit the
 * database on every view, while still updating within ~1 minute of a sign-up.
 */
export async function GET(req: NextRequest) {
  await loadStudioLocale(); // dates and prices in the school's time zone and currency
  const headers = {
    ...corsHeaders(req.headers.get("origin")),
    "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
  };
  try {
    const studios = await getStudioSpots();
    return NextResponse.json({ studios, updatedAt: new Date().toISOString() }, { headers });
  } catch (err) {
    await logError({
      source: "public_studio_spots",
      message: err instanceof Error ? err.message : String(err),
      context: {},
    });
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers });
  }
}
