import { NextResponse } from "next/server";
import { parseServerScreenConfig } from "@/lib/server-screen";
import { createSupabaseAdmin } from "@/src/lib/supabase-admin";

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
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { christmasThemeEnabled: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
