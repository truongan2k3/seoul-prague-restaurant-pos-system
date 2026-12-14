import { NextResponse } from "next/server";
import { parseServerScreenConfig } from "@/lib/server-screen";
import { createSupabaseAdmin } from "@/src/lib/supabase-admin";

/** Cached at the CDN: guest pages ask on every load/focus, the flag rarely changes. */
const CACHE_HEADERS = { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=600" };

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const admin = createSupabaseAdmin();
    const { data } = await admin
      .from("settings")
      .select("server_screen_config")
      .limit(1)
      .maybeSingle();

    const parsed = parseServerScreenConfig(
      (data as { server_screen_config?: unknown } | null)?.server_screen_config,
    );

    return NextResponse.json(
      { christmasThemeEnabled: Boolean(parsed.christmasThemeEnabled) },
      { headers: CACHE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { christmasThemeEnabled: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
