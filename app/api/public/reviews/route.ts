import { NextRequest, NextResponse } from "next/server";
import { publicReviews } from "@/lib/reviews";
import { logError } from "@/lib/logging";

export const dynamic = "force-dynamic";

// Read by the public marketing site. First name + initial only, no contact details.
const ALLOWED_ORIGINS = new Set(["https://www.myholisticrhythm.com", "https://myholisticrhythm.com"]);

function corsHeaders(origin: string | null): Record<string, string> {
  return origin && ALLOWED_ORIGINS.has(origin)
    ? { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Methods": "GET, OPTIONS" }
    : { Vary: "Origin" };
}

export function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

/** Customer reviews for the website, newest first (every rating; hidden ones left out). */
export async function GET(req: NextRequest) {
  const headers = { ...corsHeaders(req.headers.get("origin")), "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" };
  try {
    const reviews = await publicReviews();
    return NextResponse.json({ reviews }, { headers });
  } catch (err) {
    await logError({ source: "public_reviews", message: err instanceof Error ? err.message : String(err), context: {} });
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers });
  }
}
