"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/contexts/auth-context";
import { useSettings } from "@/contexts/settings-context";
import { subscribeToSettingsChanges } from "@/src/lib/settings-actions";

export type ChristmasSurfaceMode = "guest" | "client" | "pos" | "kitchen" | "off";

export function resolveChristmasSurface(pathname: string | null | undefined): ChristmasSurfaceMode {
  if (!pathname) return "guest";
  if (
    pathname.startsWith("/print-station") ||
    pathname.startsWith("/admin/eet") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/staff-login")
  ) {
    return "off";
  }
  if (pathname.startsWith("/kds") || pathname.startsWith("/bar")) {
    return "kitchen";
  }
  if (pathname.startsWith("/client")) {
    return "client";
  }
  if (pathname.startsWith("/app") || pathname.startsWith("/server") || pathname.startsWith("/tools")) {
    return "pos";
  }
  return "guest";
}

export function useChristmasThemeActive(): boolean {
  const { session } = useAuth();
  const { settings } = useSettings();
  const businessId = session?.businessId ?? null;
  const [publicEnabled, setPublicEnabled] = useState(false);

  useEffect(() => {
    if (businessId) return;
    let cancelled = false;
    const load = () => {
      void fetch("/api/theme/festive", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { christmasThemeEnabled?: boolean } | null) => {
          if (!cancelled && payload) {
            setPublicEnabled(Boolean(payload.christmasThemeEnabled));
          }
        })
        .catch(() => {
          /* keep last value */
        });
    };

    load();
    const unsub = subscribeToSettingsChanges(load);
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      unsub();
      window.removeEventListener("focus", onFocus);
    };
  }, [businessId]);

  return businessId ? Boolean(settings.christmasThemeEnabled) : publicEnabled;
}

type SnowflakeSpec = {
  id: number;
  leftPct: number;
  sizePx: number;
  durationSec: number;
  delaySec: number;
  alpha: number;
  swayPx: number;
  driftPx: number;
  crystal: boolean;
  tint: "ice" | "champagne";
  edgeOnly?: boolean;
};

const SNOWFLAKES: SnowflakeSpec[] = [
  { id: 1, leftPct: 2.5, sizePx: 11, durationSec: 15, delaySec: -2, alpha: 0.48, swayPx: 14, driftPx: -8, crystal: true, tint: "ice", edgeOnly: true },
  { id: 2, leftPct: 4.5, sizePx: 5, durationSec: 12, delaySec: -7, alpha: 0.42, swayPx: 10, driftPx: 6, crystal: false, tint: "champagne", edgeOnly: true },
  { id: 3, leftPct: 11, sizePx: 7, durationSec: 17, delaySec: -4, alpha: 0.34, swayPx: 22, driftPx: -12, crystal: false, tint: "ice" },
  { id: 4, leftPct: 18, sizePx: 12, durationSec: 20, delaySec: -11, alpha: 0.38, swayPx: -18, driftPx: 14, crystal: true, tint: "champagne" },
  { id: 5, leftPct: 24, sizePx: 4, durationSec: 13, delaySec: -6, alpha: 0.32, swayPx: 12, driftPx: -6, crystal: false, tint: "ice" },
  { id: 6, leftPct: 31, sizePx: 6, durationSec: 18, delaySec: -14, alpha: 0.3, swayPx: 20, driftPx: 10, crystal: false, tint: "ice" },
  { id: 7, leftPct: 38, sizePx: 10, durationSec: 21, delaySec: -3, alpha: 0.36, swayPx: -16, driftPx: 12, crystal: true, tint: "ice" },
  { id: 8, leftPct: 45, sizePx: 5, durationSec: 14, delaySec: -9, alpha: 0.28, swayPx: 14, driftPx: -10, crystal: false, tint: "champagne" },
  { id: 9, leftPct: 53, sizePx: 6, durationSec: 16, delaySec: -1, alpha: 0.32, swayPx: -14, driftPx: 16, crystal: false, tint: "ice" },
  { id: 10, leftPct: 61, sizePx: 11, durationSec: 19, delaySec: -8, alpha: 0.38, swayPx: 18, driftPx: -14, crystal: true, tint: "champagne" },
  { id: 11, leftPct: 68, sizePx: 4.5, durationSec: 12.5, delaySec: -5, alpha: 0.3, swayPx: -12, driftPx: 8, crystal: false, tint: "ice" },
  { id: 12, leftPct: 75, sizePx: 7, durationSec: 17.5, delaySec: -13, alpha: 0.34, swayPx: 20, driftPx: -10, crystal: false, tint: "ice" },
  { id: 13, leftPct: 83, sizePx: 12, durationSec: 19.5, delaySec: -6, alpha: 0.4, swayPx: -18, driftPx: 10, crystal: true, tint: "ice" },
  { id: 14, leftPct: 89, sizePx: 5, durationSec: 14.5, delaySec: -10, alpha: 0.36, swayPx: 12, driftPx: -8, crystal: false, tint: "champagne" },
  { id: 15, leftPct: 95.5, sizePx: 11, durationSec: 15.5, delaySec: -3, alpha: 0.48, swayPx: -12, driftPx: 8, crystal: true, tint: "ice", edgeOnly: true },
  { id: 16, leftPct: 97.5, sizePx: 5.5, durationSec: 13, delaySec: -9, alpha: 0.42, swayPx: -10, driftPx: -6, crystal: false, tint: "champagne", edgeOnly: true },
  { id: 17, leftPct: 7.5, sizePx: 8, durationSec: 16.5, delaySec: -12, alpha: 0.38, swayPx: 16, driftPx: -12, crystal: true, tint: "ice", edgeOnly: true },
  { id: 18, leftPct: 92.5, sizePx: 8, durationSec: 17, delaySec: -15, alpha: 0.38, swayPx: -16, driftPx: 12, crystal: true, tint: "champagne", edgeOnly: true },
];

const FAIRY_BULBS = [
  { x: 5, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "0s", dur: "2.8s" },
  { x: 12, color: "#E05263", glow: "rgba(224,82,99,0.75)", delay: "0.7s", dur: "3.2s" },
  { x: 19, color: "#F6D58E", glow: "rgba(246,213,142,0.85)", delay: "1.4s", dur: "2.6s" },
  { x: 26, color: "#E0F2FE", glow: "rgba(224,242,254,0.8)", delay: "0.3s", dur: "3.5s" },
  { x: 33, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "1.1s", dur: "2.9s" },
  { x: 40, color: "#E05263", glow: "rgba(224,82,99,0.75)", delay: "1.8s", dur: "3.1s" },
  { x: 47, color: "#F6D58E", glow: "rgba(246,213,142,0.85)", delay: "0.5s", dur: "2.7s" },
  { x: 54, color: "#E0F2FE", glow: "rgba(224,242,254,0.8)", delay: "1.3s", dur: "3.3s" },
  { x: 61, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "0.2s", dur: "3.0s" },
  { x: 68, color: "#E05263", glow: "rgba(224,82,99,0.75)", delay: "1.6s", dur: "2.8s" },
  { x: 75, color: "#F6D58E", glow: "rgba(246,213,142,0.85)", delay: "0.9s", dur: "3.4s" },
  { x: 82, color: "#E0F2FE", glow: "rgba(224,242,254,0.8)", delay: "1.9s", dur: "2.6s" },
  { x: 89, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "0.4s", dur: "3.1s" },
  { x: 95, color: "#E05263", glow: "rgba(224,82,99,0.75)", delay: "1.2s", dur: "2.9s" },
];

function CrystalSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={className}>
      <path d="M12 2v20M3.34 7l17.32 10M20.66 7L3.34 17" strokeLinecap="round" />
      <path d="M10 4.5L12 6.5 14 4.5M10 19.5L12 17.5 14 19.5M4.8 9.2L7.3 9.5 6.8 11.8M19.2 14.8L16.7 14.5 17.2 12.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Delicate winter corner pine & snowflake filigree used on edges without covering UI. */
function CornerFrostOrnament({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" fill="none" className={className}>
      <path
        d="M8 8C34 10 56 20 74 38M8 8C10 34 20 56 38 74"
        stroke="url(#xmasGoldFrost)"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
      <path
        d="M16 16c9-3 18-1 24 5M16 16c-3 9-1 18 5 24M32 12c5 4 9 10 11 17M12 32c4 5 10 9 17 11"
        stroke="#C9A88B"
        strokeWidth="1"
        strokeLinecap="round"
        strokeOpacity="0.45"
      />
      <circle cx="44" cy="24" r="2.2" fill="#C83E4D" fillOpacity="0.65" />
      <circle cx="24" cy="44" r="2.2" fill="#E8D5C4" fillOpacity="0.7" />
      <circle cx="34" cy="34" r="1.6" fill="#E0F2FE" fillOpacity="0.75" />
      <defs>
        <linearGradient id="xmasGoldFrost" x1="8" y1="8" x2="74" y2="74">
          <stop offset="0%" stopColor="#E0F2FE" />
          <stop offset="55%" stopColor="#C9A88B" />
          <stop offset="100%" stopColor="#8B1E2D" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/**
 * Ambient viewport Christmas overlay — synced across POS, Client, KDS, Bar & Website.
 * Always pointer-events-none and carefully tuned per screen so interactive UI stays crisp.
 */
export function ChristmasThemeOverlay() {
  const pathname = usePathname();
  const active = useChristmasThemeActive();
  const mode = resolveChristmasSurface(pathname);

  if (!active || mode === "off") return null;

  const isKitchen = mode === "kitchen";
  const isPos = mode === "pos";
  const isGuestOrClient = mode === "guest" || mode === "client";
  const visibleFlakes = isKitchen
    ? SNOWFLAKES.filter((f) => f.edgeOnly)
    : isPos
      ? SNOWFLAKES.filter((_, index) => index % 3 !== 2)
      : SNOWFLAKES;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30 overflow-hidden select-none"
      data-christmas-mode={mode}
    >
      {/* Subtle frosted edge & warm holiday glow vignette */}
      <div
        className="xmas-edge-glow absolute inset-0"
        style={{
          boxShadow: isKitchen
            ? "inset 0 2px 0 rgba(201,168,139,0.28), inset 0 0 26px rgba(186,230,253,0.06)"
            : "inset 0 2px 0 rgba(201,168,139,0.35), inset 0 0 70px rgba(139,30,45,0.08), inset 0 0 36px rgba(186,230,253,0.07)",
        }}
      />

      {/* Top fairy-light garland curve (slim hairline, zero click interference) */}
      <div className="absolute inset-x-0 top-0 h-5 overflow-hidden">
        <svg viewBox="0 0 1000 32" preserveAspectRatio="none" className="h-full w-full">
          <path
            d="M0 3 Q 125 18, 250 5 T 500 5 T 750 5 T 1000 3"
            fill="none"
            stroke="rgba(201,168,139,0.3)"
            strokeWidth="1.2"
          />
        </svg>
        {!isKitchen &&
          FAIRY_BULBS.map((bulb, i) => (
            <span
              key={i}
              className="xmas-twinkle-bulb absolute top-[4px] rounded-full"
              style={{
                left: `${bulb.x}%`,
                width: isGuestOrClient ? "6px" : "5px",
                height: isGuestOrClient ? "6px" : "5px",
                backgroundColor: bulb.color,
                boxShadow: `0 0 10px 2px ${bulb.glow}`,
                animationDuration: bulb.dur,
                animationDelay: bulb.delay,
              }}
            />
          ))}
      </div>

      {/* Delicate Corner Ornaments */}
      <CornerFrostOrnament className="absolute left-0 top-0 hidden h-20 w-20 sm:block" />
      <CornerFrostOrnament className="absolute right-0 top-0 hidden h-20 w-20 -scale-x-100 sm:block" />
      {isGuestOrClient && (
        <>
          <CornerFrostOrnament className="absolute bottom-0 left-0 hidden h-16 w-16 -scale-y-100 md:block" />
          <CornerFrostOrnament className="absolute bottom-0 right-0 hidden h-16 w-16 scale-x-[-1] scale-y-[-1] md:block" />
        </>
      )}

      {/* Drifting Snowflakes */}
      {visibleFlakes.map((flake) => {
        const style: CSSProperties & Record<string, string | number> = {
          left: `${flake.leftPct}%`,
          top: "-24px",
          width: `${flake.sizePx}px`,
          height: `${flake.sizePx}px`,
          animationDuration: `${flake.durationSec}s`,
          animationDelay: `${flake.delaySec}s`,
          "--xmas-alpha": isKitchen ? flake.alpha * 0.65 : isPos ? flake.alpha * 0.78 : flake.alpha,
          "--xmas-sway": `${flake.swayPx}px`,
          "--xmas-drift": `${flake.driftPx}px`,
          color: flake.tint === "champagne" ? "rgba(245, 237, 228, 0.9)" : "rgba(224, 242, 254, 0.92)",
        };

        return flake.crystal ? (
          <div key={flake.id} className="xmas-snowflake absolute" style={style}>
            <CrystalSvg className="h-full w-full drop-shadow-[0_0_4px_rgba(255,255,255,0.35)]" />
          </div>
        ) : (
          <span
            key={flake.id}
            className="xmas-snowflake absolute rounded-full"
            style={{
              ...style,
              backgroundColor:
                flake.tint === "champagne" ? "rgba(246, 226, 198, 0.78)" : "rgba(240, 249, 255, 0.82)",
              boxShadow:
                flake.tint === "champagne"
                  ? "0 0 8px rgba(232, 213, 196, 0.45)"
                  : "0 0 8px rgba(224, 242, 254, 0.55)",
            }}
          />
        );
      })}
    </div>
  );
}

/**
 * Snow-dusted & frosted edge frame tailored specifically for the POS Floor Map edges.
 * Stays cleanly on the outer rim/corners so tables, reservations & drag targets are never obscured.
 */
export function MapFloorChristmasEdges() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-xl select-none"
    >
      {/* Subtle frost vignette around the four edges of the floor map */}
      <div
        className="xmas-edge-glow absolute inset-0 rounded-xl"
        style={{
          boxShadow:
            "inset 0 0 42px rgba(186, 230, 253, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.25), inset 0 -1px 0 rgba(201, 168, 139, 0.25)",
          border: "1px solid rgba(224, 242, 254, 0.16)",
        }}
      />

      {/* Top Edge Snow Drift & Soft Icicles */}
      <svg
        viewBox="0 0 1200 34"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-0 h-5 w-full sm:h-6"
      >
        <defs>
          <linearGradient id="floorSnowTop" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(240, 249, 255, 0.52)" />
            <stop offset="60%" stopColor="rgba(224, 242, 254, 0.2)" />
            <stop offset="100%" stopColor="rgba(224, 242, 254, 0)" />
          </linearGradient>
        </defs>
        <path
          d="M0,0 L1200,0 L1200,11 Q1135,20 1070,10 T930,13 T790,11 T650,15 T510,10 T370,14 T230,11 T95,16 L0,11 Z"
          fill="url(#floorSnowTop)"
        />
        <path
          d="M0,10 Q60,18 120,10 T240,12 T360,9 T480,14 T600,10 T720,13 T840,9 T960,14 T1080,10 T1200,10"
          fill="none"
          stroke="rgba(255,255,255,0.42)"
          strokeWidth="1"
        />
        {/* Delicate tiny edge icicles */}
        {[90, 215, 420, 610, 815, 1020, 1130].map((cx, i) => (
          <polygon
            key={cx}
            points={`${cx - 4},10 ${cx + 4},10 ${cx},${i % 2 === 0 ? 27 : 21}`}
            fill="rgba(224,242,254,0.34)"
          />
        ))}
      </svg>

      {/* Bottom Edge Snow Rim */}
      <svg
        viewBox="0 0 1200 26"
        preserveAspectRatio="none"
        className="absolute inset-x-0 bottom-0 h-4 w-full"
      >
        <defs>
          <linearGradient id="floorSnowBottom" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="rgba(240, 249, 255, 0.34)" />
            <stop offset="100%" stopColor="rgba(224, 242, 254, 0)" />
          </linearGradient>
        </defs>
        <path
          d="M0,26 L1200,26 L1200,17 Q1090,8 980,16 T760,14 T540,17 T320,13 T120,17 L0,15 Z"
          fill="url(#floorSnowBottom)"
        />
      </svg>

      {/* Side Edge Frost Mist */}
      <div
        className="absolute inset-y-0 left-0 w-4"
        style={{
          background: "linear-gradient(90deg, rgba(224,242,254,0.16), transparent)",
        }}
      />
      <div
        className="absolute inset-y-0 right-0 w-4"
        style={{
          background: "linear-gradient(270deg, rgba(224,242,254,0.16), transparent)",
        }}
      />

      {/* Four Frosted Corner Snow Caps + Pine & Crystal Marks */}
      <CornerFrostOrnament className="absolute left-0 top-0 h-16 w-16 opacity-75" />
      <CornerFrostOrnament className="absolute right-0 top-0 h-16 w-16 -scale-x-100 opacity-75" />
      <CornerFrostOrnament className="absolute bottom-0 left-0 h-14 w-14 -scale-y-100 opacity-60" />
      <CornerFrostOrnament className="absolute bottom-0 right-0 h-14 w-14 scale-x-[-1] scale-y-[-1] opacity-60" />
    </div>
  );
}
