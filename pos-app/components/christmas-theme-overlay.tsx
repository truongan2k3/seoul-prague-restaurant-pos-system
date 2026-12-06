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
  shape: "crystal" | "star" | "dot";
  tint: "ice" | "champagne";
  edgeOnly?: boolean;
};

const SNOWFLAKES: SnowflakeSpec[] = [
  { id: 1, leftPct: 2.2, sizePx: 12, durationSec: 15, delaySec: -2, alpha: 0.52, swayPx: 14, driftPx: -8, shape: "crystal", tint: "ice", edgeOnly: true },
  { id: 2, leftPct: 4.5, sizePx: 6, durationSec: 12, delaySec: -7, alpha: 0.44, swayPx: 10, driftPx: 6, shape: "star", tint: "champagne", edgeOnly: true },
  { id: 3, leftPct: 9.5, sizePx: 7, durationSec: 17, delaySec: -4, alpha: 0.36, swayPx: 22, driftPx: -12, shape: "dot", tint: "ice" },
  { id: 4, leftPct: 16, sizePx: 13, durationSec: 20, delaySec: -11, alpha: 0.42, swayPx: -18, driftPx: 14, shape: "crystal", tint: "champagne" },
  { id: 5, leftPct: 22.5, sizePx: 5, durationSec: 13, delaySec: -6, alpha: 0.34, swayPx: 12, driftPx: -6, shape: "dot", tint: "ice" },
  { id: 6, leftPct: 29, sizePx: 8, durationSec: 18, delaySec: -14, alpha: 0.35, swayPx: 20, driftPx: 10, shape: "star", tint: "champagne" },
  { id: 7, leftPct: 36, sizePx: 11, durationSec: 21, delaySec: -3, alpha: 0.38, swayPx: -16, driftPx: 12, shape: "crystal", tint: "ice" },
  { id: 8, leftPct: 43, sizePx: 5, durationSec: 14, delaySec: -9, alpha: 0.3, swayPx: 14, driftPx: -10, shape: "dot", tint: "champagne" },
  { id: 9, leftPct: 50, sizePx: 7, durationSec: 16, delaySec: -1, alpha: 0.34, swayPx: -14, driftPx: 16, shape: "star", tint: "ice" },
  { id: 10, leftPct: 58, sizePx: 12, durationSec: 19, delaySec: -8, alpha: 0.4, swayPx: 18, driftPx: -14, shape: "crystal", tint: "champagne" },
  { id: 11, leftPct: 65, sizePx: 4.5, durationSec: 12.5, delaySec: -5, alpha: 0.32, swayPx: -12, driftPx: 8, shape: "dot", tint: "ice" },
  { id: 12, leftPct: 72, sizePx: 8, durationSec: 17.5, delaySec: -13, alpha: 0.36, swayPx: 20, driftPx: -10, shape: "star", tint: "ice" },
  { id: 13, leftPct: 80, sizePx: 13, durationSec: 19.5, delaySec: -6, alpha: 0.42, swayPx: -18, driftPx: 10, shape: "crystal", tint: "ice" },
  { id: 14, leftPct: 87, sizePx: 5.5, durationSec: 14.5, delaySec: -10, alpha: 0.38, swayPx: 12, driftPx: -8, shape: "dot", tint: "champagne" },
  { id: 15, leftPct: 95.5, sizePx: 12, durationSec: 15.5, delaySec: -3, alpha: 0.52, swayPx: -12, driftPx: 8, shape: "crystal", tint: "ice", edgeOnly: true },
  { id: 16, leftPct: 97.8, sizePx: 6, durationSec: 13, delaySec: -9, alpha: 0.44, swayPx: -10, driftPx: -6, shape: "star", tint: "champagne", edgeOnly: true },
  { id: 17, leftPct: 6.5, sizePx: 9, durationSec: 16.5, delaySec: -12, alpha: 0.4, swayPx: 16, driftPx: -12, shape: "crystal", tint: "ice", edgeOnly: true },
  { id: 18, leftPct: 93.2, sizePx: 9, durationSec: 17, delaySec: -15, alpha: 0.4, swayPx: -16, driftPx: 12, shape: "crystal", tint: "champagne", edgeOnly: true },
  { id: 19, leftPct: 14, sizePx: 6, durationSec: 15.2, delaySec: -4.5, alpha: 0.34, swayPx: 15, driftPx: 9, shape: "dot", tint: "champagne" },
  { id: 20, leftPct: 84, sizePx: 7.5, durationSec: 16.8, delaySec: -1.8, alpha: 0.36, swayPx: -14, driftPx: -9, shape: "star", tint: "champagne" },
];

const FAIRY_BULBS = [
  { x: 4, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "0s", dur: "2.8s" },
  { x: 11, color: "#D63A4E", glow: "rgba(214,58,78,0.8)", delay: "0.7s", dur: "3.2s" },
  { x: 18, color: "#F6D58E", glow: "rgba(246,213,142,0.85)", delay: "1.4s", dur: "2.6s" },
  { x: 25, color: "#2D8A68", glow: "rgba(45,138,104,0.78)", delay: "0.3s", dur: "3.4s" },
  { x: 32, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "1.1s", dur: "2.9s" },
  { x: 39, color: "#D63A4E", glow: "rgba(214,58,78,0.8)", delay: "1.8s", dur: "3.1s" },
  { x: 46, color: "#F6D58E", glow: "rgba(246,213,142,0.85)", delay: "0.5s", dur: "2.7s" },
  { x: 53, color: "#E0F2FE", glow: "rgba(224,242,254,0.85)", delay: "1.3s", dur: "3.3s" },
  { x: 60, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "0.2s", dur: "3.0s" },
  { x: 67, color: "#D63A4E", glow: "rgba(214,58,78,0.8)", delay: "1.6s", dur: "2.8s" },
  { x: 74, color: "#2D8A68", glow: "rgba(45,138,104,0.78)", delay: "0.9s", dur: "3.4s" },
  { x: 81, color: "#F6D58E", glow: "rgba(246,213,142,0.85)", delay: "1.9s", dur: "2.6s" },
  { x: 88, color: "#E8D5C4", glow: "rgba(232,213,196,0.85)", delay: "0.4s", dur: "3.1s" },
  { x: 95, color: "#D63A4E", glow: "rgba(214,58,78,0.8)", delay: "1.2s", dur: "2.9s" },
];

function CrystalSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={className}>
      <path d="M12 2v20M3.34 7l17.32 10M20.66 7L3.34 17" strokeLinecap="round" />
      <path d="M10 4.5L12 6.5 14 4.5M10 19.5L12 17.5 14 19.5M4.8 9.2L7.3 9.5 6.8 11.8M19.2 14.8L16.7 14.5 17.2 12.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SparkleStarSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 2l2.1 7.2L21.5 12l-7.4 2.8L12 22l-2.1-7.2L2.5 12l7.4-2.8z" />
    </svg>
  );
}

/** Delicate winter pine & crystal filigree with swaying golden bells for top corners. */
function CornerHollyBells({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" fill="none" className={className}>
      {/* Frosted corner arc + evergreen needles */}
      <path
        d="M4 6C34 8 60 18 82 40M6 4C8 34 18 60 40 82"
        stroke="#215B44"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeOpacity="0.6"
      />
      <path
        d="M12 12c10-4 20-2 27 5M12 12c-4 10-2 20 5 27M32 10c7 4 12 11 14 19M10 32c4 7 11 12 19 14"
        stroke="#C9A88B"
        strokeWidth="1.1"
        strokeLinecap="round"
        strokeOpacity="0.55"
      />
      {/* Holly berries */}
      <circle cx="24" cy="20" r="3" fill="#C83E4D" fillOpacity="0.88" />
      <circle cx="29" cy="24" r="2.7" fill="#9E1B2B" fillOpacity="0.88" />
      <circle cx="21" cy="27" r="2.6" fill="#C83E4D" fillOpacity="0.85" />
      {/* Gently swaying hanging ornament & golden bell */}
      <g className="xmas-bell-sway" style={{ transformOrigin: "50px 18px" }}>
        <line x1="50" y1="18" x2="50" y2="34" stroke="#C9A88B" strokeWidth="1" strokeOpacity="0.7" />
        <path
          d="M44 43c0-4.2 2.5-8 6-8s6 3.8 6 8l2 3.5H42L44 43z"
          fill="#E8C688"
          fillOpacity="0.88"
          stroke="#9E7B46"
          strokeWidth="0.9"
        />
        <circle cx="50" cy="48.5" r="1.8" fill="#8B1E2D" />
      </g>
      <g className="xmas-bell-sway" style={{ transformOrigin: "26px 40px", animationDelay: "-1.4s" }}>
        <line x1="26" y1="40" x2="26" y2="54" stroke="#E0F2FE" strokeWidth="1" strokeOpacity="0.6" />
        <circle cx="26" cy="60" r="6" fill="#B22234" fillOpacity="0.85" stroke="#E8D5C4" strokeWidth="1" />
        <circle cx="24" cy="58" r="1.5" fill="#FDE68A" fillOpacity="0.75" />
      </g>
    </svg>
  );
}

/** Decorated luxury pine Christmas tree with glowing star, twinkling baubles, gift boxes & snow base. */
function CornerChristmasTree({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 180 210" fill="none" className={className}>
      {/* Soft snow bank base */}
      <path
        d="M8 198 Q48 182 92 190 T172 196 L176 210 L4 210 Z"
        fill="rgba(224,242,254,0.34)"
      />
      {/* Trunk */}
      <rect x="78" y="162" width="16" height="28" rx="3" fill="#4A2E20" />
      {/* Evergreen tiers with frosted snow tips */}
      <path d="M86 92 L24 168 L148 168 Z" fill="#144533" stroke="#1E6048" strokeWidth="1.2" />
      <path d="M24 168 Q55 156 86 164 Q118 156 148 168 Q116 172 86 169 Q54 172 24 168 Z" fill="#E0F2FE" fillOpacity="0.45" />
      <path d="M86 56 L36 124 L136 124 Z" fill="#18523D" stroke="#247356" strokeWidth="1.2" />
      <path d="M36 124 Q60 115 86 121 Q112 115 136 124 Q110 128 86 125 Q60 128 36 124 Z" fill="#E0F2FE" fillOpacity="0.52" />
      <path d="M86 24 L50 82 L122 82 Z" fill="#1F664B" stroke="#2C8563" strokeWidth="1.2" />
      <path d="M50 82 Q68 74 86 79 Q104 74 122 82 Q103 86 86 83 Q67 86 50 82 Z" fill="#F0F9FF" fillOpacity="0.6" />

      {/* Ribbon garlands */}
      <path d="M62 66 Q86 78 110 64" stroke="#E8C688" strokeWidth="1.6" strokeOpacity="0.7" fill="none" />
      <path d="M48 106 Q86 122 126 102" stroke="#E8C688" strokeWidth="1.8" strokeOpacity="0.7" fill="none" />
      <path d="M35 148 Q86 166 138 144" stroke="#E8C688" strokeWidth="2" strokeOpacity="0.72" fill="none" />

      {/* Animated Glowing Star Topper */}
      <g className="xmas-star-glow" style={{ transformOrigin: "86px 20px" }}>
        <circle cx="86" cy="20" r="13" fill="#FDE68A" fillOpacity="0.22" />
        <path
          d="M86 6l3 7.5 8 .8-6.2 5.2 2 7.8-6.8-4.3-6.8 4.3 2-7.8L75 14.3l8-.8z"
          fill="#F6D58E"
          stroke="#FFF7D6"
          strokeWidth="0.8"
        />
      </g>

      {/* Twinkling Ornament Baubles */}
      <circle cx="75" cy="56" r="3.8" fill="#D63A4E" className="xmas-twinkle-bulb" style={{ animationDuration: "2.4s", animationDelay: "0s" }} />
      <circle cx="98" cy="64" r="3.4" fill="#F6D58E" className="xmas-twinkle-bulb" style={{ animationDuration: "2.9s", animationDelay: "0.7s" }} />
      <circle cx="63" cy="96" r="4.2" fill="#E0F2FE" className="xmas-twinkle-bulb" style={{ animationDuration: "2.6s", animationDelay: "1.1s" }} />
      <circle cx="92" cy="100" r="4" fill="#D63A4E" className="xmas-twinkle-bulb" style={{ animationDuration: "3.1s", animationDelay: "0.4s" }} />
      <circle cx="112" cy="108" r="3.8" fill="#F6D58E" className="xmas-twinkle-bulb" style={{ animationDuration: "2.5s", animationDelay: "1.5s" }} />
      <circle cx="50" cy="142" r="4.5" fill="#F6D58E" className="xmas-twinkle-bulb" style={{ animationDuration: "2.8s", animationDelay: "0.9s" }} />
      <circle cx="84" cy="138" r="4.5" fill="#D63A4E" className="xmas-twinkle-bulb" style={{ animationDuration: "3.2s", animationDelay: "0.2s" }} />
      <circle cx="118" cy="148" r="4.2" fill="#E0F2FE" className="xmas-twinkle-bulb" style={{ animationDuration: "2.7s", animationDelay: "1.3s" }} />

      {/* Wrapped Gift Boxes under tree */}
      <g>
        <rect x="34" y="168" width="24" height="22" rx="3" fill="#9E1B2B" stroke="#E8D5C4" strokeWidth="1" />
        <line x1="46" y1="168" x2="46" y2="190" stroke="#F6D58E" strokeWidth="2.5" />
        <line x1="34" y1="179" x2="58" y2="179" stroke="#F6D58E" strokeWidth="2.5" />
      </g>
      <g>
        <rect x="112" y="172" width="22" height="19" rx="3" fill="#C9A88B" stroke="#FFF7ED" strokeWidth="1" />
        <line x1="123" y1="172" x2="123" y2="191" stroke="#8B1E2D" strokeWidth="2.5" />
        <line x1="112" y1="181" x2="134" y2="181" stroke="#8B1E2D" strokeWidth="2.5" />
      </g>
    </svg>
  );
}

/** Playful Snowman waving beside a mini pine sapling. */
function CornerSnowmanBuddy({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 110 120" fill="none" className={className}>
      <g className="xmas-peek-bob">
        {/* Body & head */}
        <circle cx="52" cy="88" r="22" fill="#F0F9FF" fillOpacity="0.92" stroke="#BAE6FD" strokeWidth="1.2" />
        <circle cx="52" cy="54" r="15" fill="#F8FAFC" fillOpacity="0.96" stroke="#BAE6FD" strokeWidth="1.2" />
        {/* Scarf */}
        <rect x="38" y="65" width="28" height="7" rx="3.5" fill="#B22234" />
        <path d="M56 71l7 14-6 2-5-14z" fill="#D63A4E" />
        {/* Eyes & carrot nose */}
        <circle cx="47" cy="51" r="1.8" fill="#1E293B" />
        <circle cx="57" cy="51" r="1.8" fill="#1E293B" />
        <polygon points="52,54 62,56 52,58" fill="#F97316" />
        {/* Top hat */}
        <rect x="37" y="38" width="30" height="4" rx="2" fill="#1E1B18" />
        <rect x="42" y="24" width="20" height="15" rx="2" fill="#1E1B18" />
        <rect x="42" y="34" width="20" height="3.5" fill="#B22234" />
        {/* Buttons */}
        <circle cx="52" cy="82" r="2" fill="#1E293B" />
        <circle cx="52" cy="92" r="2" fill="#1E293B" />
        {/* Branch arms waving */}
        <path d="M32 82 L16 68 M22 73 L18 65" stroke="#5C4033" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M72 82 L88 70 M82 75 L88 68" stroke="#5C4033" strokeWidth="2.2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** Cute Reindeer peeking from the right corner beside a glowing winter lantern. */
function CornerReindeerLantern({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 155" fill="none" className={className}>
      {/* Snow mound */}
      <path d="M6 144 Q55 128 108 136 T156 144 L160 155 L0 155 Z" fill="rgba(224,242,254,0.34)" />
      {/* Mini pine behind reindeer */}
      <path d="M126 52 L98 136 L154 136 Z" fill="#174D39" stroke="#246D52" strokeWidth="1.2" />
      <path d="M126 32 L106 88 L146 88 Z" fill="#1E6249" />
      <circle cx="126" cy="30" r="3" fill="#F6D58E" className="xmas-star-glow" />

      {/* Warm Winter Lantern */}
      <g>
        <rect x="20" y="96" width="24" height="34" rx="3" fill="#1C1917" stroke="#C9A88B" strokeWidth="1.3" />
        <rect x="25" y="102" width="14" height="22" rx="1.5" fill="#FDE68A" fillOpacity="0.82" className="xmas-twinkle-bulb" style={{ animationDuration: "3.1s" }} />
        <path d="M18 96 L32 84 L46 96 Z" fill="#292524" stroke="#C9A88B" strokeWidth="1.1" />
        <circle cx="32" cy="113" r="14" fill="#F6D58E" fillOpacity="0.16" />
      </g>

      {/* Peeking Reindeer */}
      <g className="xmas-peek-bob">
        {/* Antlers */}
        <path d="M74 52 C68 38 60 32 54 28 M64 38 L66 28 M94 52 C100 38 108 32 114 28 M104 38 L102 28" stroke="#D6B89C" strokeWidth="2.6" strokeLinecap="round" />
        {/* Ears */}
        <ellipse cx="67" cy="58" rx="7" ry="4" transform="rotate(-25 67 58)" fill="#8C583A" />
        <ellipse cx="101" cy="58" rx="7" ry="4" transform="rotate(25 101 58)" fill="#8C583A" />
        {/* Body & neck */}
        <path d="M62 138 Q64 96 74 88 L96 88 Q106 96 108 138 Z" fill="#7D4C32" />
        {/* Festive red scarf */}
        <path d="M68 89 Q84 96 100 89 L98 98 Q84 103 70 98 Z" fill="#B22234" />
        {/* Head */}
        <ellipse cx="84" cy="70" rx="18" ry="16" fill="#945C3E" />
        {/* Eyes */}
        <circle cx="77" cy="66" r="2.2" fill="#18181B" />
        <circle cx="91" cy="66" r="2.2" fill="#18181B" />
        <circle cx="76.3" cy="65.2" r="0.8" fill="#FFFFFF" />
        <circle cx="90.3" cy="65.2" r="0.8" fill="#FFFFFF" />
        {/* Glowing Rudolph Red Nose */}
        <circle cx="84" cy="76" r="5" fill="#E11D48" className="xmas-star-glow" />
        <circle cx="82.5" cy="74.5" r="1.4" fill="#FDA4AF" />
      </g>
    </svg>
  );
}

/**
 * Illustrated Santa Claus riding his golden sleigh pulled by 2 leaping reindeer + Rudolph glow
 * with sparkling stardust trail behind!
 */
function SantaSleighIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 90" fill="none" className={className}>
      {/* Sparkling dust trail behind sleigh */}
      <circle cx="14" cy="56" r="2" fill="#FDE68A" fillOpacity="0.45" />
      <circle cx="28" cy="52" r="2.6" fill="#E0F2FE" fillOpacity="0.6" />
      <circle cx="44" cy="58" r="2.2" fill="#F6D58E" fillOpacity="0.7" />
      <circle cx="58" cy="50" r="3" fill="#E0F2FE" fillOpacity="0.75" />

      {/* Sleigh runners & body */}
      <path d="M68 68 C78 72 122 72 134 64 C138 61 138 56 134 55" stroke="#E8C688" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M74 66 L78 52 L66 44 C78 44 92 46 100 54 L126 52 L130 62 L74 66 Z" fill="#9E1B2B" stroke="#F6D58E" strokeWidth="1.3" />
      {/* Gift sack in sleigh */}
      <circle cx="84" cy="45" r="10" fill="#7C4D30" />
      <rect x="78" y="34" width="6" height="6" rx="1" fill="#2D8A68" />
      <rect x="85" y="32" width="7" height="7" rx="1" fill="#F6D58E" />

      {/* Santa sitting & waving */}
      <circle cx="108" cy="43" r="7.5" fill="#C82838" />
      <circle cx="109" cy="33" r="5.5" fill="#FDBA74" />
      {/* Santa beard */}
      <path d="M104 34 Q109 42 115 34 Z" fill="#FFFFFF" />
      {/* Santa hat */}
      <path d="M103 30 L110 21 L115 29 Z" fill="#C82838" />
      <circle cx="111" cy="21" r="2.2" fill="#FFFFFF" />
      <rect x="103" y="28.5" width="12" height="2.6" rx="1.3" fill="#FFFFFF" />
      {/* Waving arm */}
      <path d="M105 40 L96 31" stroke="#C82838" strokeWidth="3.2" strokeLinecap="round" />

      {/* Reins */}
      <path d="M114 41 Q154 46 192 42 Q232 45 272 39" stroke="#E8C688" strokeWidth="1" strokeOpacity="0.72" />

      {/* Back Reindeer */}
      <g className="xmas-reindeer-gallop">
        <path d="M180 50 C186 44 202 44 208 49 L216 38 L223 39 L217 48 L220 56 L210 56 L196 56 L184 62 L176 58 Z" fill="#8B5A3C" />
        <path d="M184 56 L174 68 M194 56 L190 69 M206 55 L218 65" stroke="#8B5A3C" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M216 38 L212 27 M214 31 L219 26 M220 38 L224 27" stroke="#D6B89C" strokeWidth="1.5" strokeLinecap="round" />
      </g>

      {/* Lead Reindeer — Rudolph with glowing red nose! */}
      <g className="xmas-reindeer-gallop" style={{ animationDelay: "-0.45s" }}>
        <path d="M254 46 C262 39 278 40 286 45 L296 33 L305 35 L297 45 L299 54 L288 54 L272 54 L258 60 L250 55 Z" fill="#A06743" />
        <path d="M258 54 L246 66 M270 54 L264 68 M284 53 L298 63" stroke="#A06743" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M295 33 L291 21 M293 26 L299 20 M300 34 L305 22" stroke="#E8D5C4" strokeWidth="1.6" strokeLinecap="round" />
        {/* Rudolph's glowing nose */}
        <circle cx="307" cy="36" r="4.5" fill="#F43F5E" fillOpacity="0.35" />
        <circle cx="307" cy="36" r="2.6" fill="#FB7185" />
      </g>
    </svg>
  );
}

/** Cozy Holiday Gift Express Sled cruising gently along the bottom snow rim. */
function BottomHolidayExpress({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 52" fill="none" className={className}>
      {/* Locomotive / Sleigh Front pointing left */}
      <path d="M22 42 L76 42 L76 24 L54 24 L48 16 L30 16 L24 28 Z" fill="#8B1E2D" stroke="#E8C688" strokeWidth="1.2" />
      <rect x="34" y="21" width="12" height="9" rx="1.5" fill="#FDE68A" fillOpacity="0.85" />
      <circle cx="20" cy="34" r="3" fill="#F6D58E" />
      <circle cx="20" cy="34" r="8" fill="#FDE68A" fillOpacity="0.22" />
      {/* Mini puff stars */}
      <circle cx="44" cy="9" r="2.2" fill="#E0F2FE" fillOpacity="0.65" />
      <circle cx="55" cy="6" r="1.8" fill="#F6D58E" fillOpacity="0.55" />
      {/* Runner / Wheels */}
      <circle cx="34" cy="44" r="4.5" fill="#C9A88B" stroke="#18181B" strokeWidth="1" />
      <circle cx="64" cy="44" r="4.5" fill="#C9A88B" stroke="#18181B" strokeWidth="1" />

      {/* Gift Wagon 1 */}
      <line x1="76" y1="38" x2="86" y2="38" stroke="#C9A88B" strokeWidth="1.5" />
      <rect x="86" y="26" width="52" height="16" rx="2.5" fill="#184E3B" stroke="#C9A88B" strokeWidth="1.2" />
      <rect x="94" y="16" width="14" height="10" rx="1.5" fill="#D63A4E" />
      <rect x="114" y="13" width="16" height="13" rx="1.5" fill="#E8C688" />
      <circle cx="98" cy="44" r="4" fill="#C9A88B" />
      <circle cx="126" cy="44" r="4" fill="#C9A88B" />

      {/* Gift Wagon 2 */}
      <line x1="138" y1="38" x2="148" y2="38" stroke="#C9A88B" strokeWidth="1.5" />
      <rect x="148" y="26" width="48" height="16" rx="2.5" fill="#9E1B2B" stroke="#C9A88B" strokeWidth="1.2" />
      <path d="M172 8 L158 26 L186 26 Z" fill="#21684E" />
      <circle cx="172" cy="7" r="2.3" fill="#F6D58E" />
      <circle cx="160" cy="44" r="4" fill="#C9A88B" />
      <circle cx="184" cy="44" r="4" fill="#C9A88B" />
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
  const isClient = mode === "client";
  const isGuest = mode === "guest";
  const isGuestOrClient = isGuest || isClient;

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
            : "inset 0 2px 0 rgba(201,168,139,0.38), inset 0 0 80px rgba(139,30,45,0.10), inset 0 0 40px rgba(186,230,253,0.08)",
        }}
      />

      {/* Top pine & fairy-light garland curve (slim hairline, zero click interference) */}
      <div className="absolute inset-x-0 top-0 h-5 overflow-hidden">
        <svg viewBox="0 0 1000 32" preserveAspectRatio="none" className="h-full w-full">
          <path
            d="M0 3 Q 125 18, 250 5 T 500 5 T 750 5 T 1000 3"
            fill="none"
            stroke="rgba(33,91,68,0.45)"
            strokeWidth="3.2"
          />
          <path
            d="M0 3 Q 125 18, 250 5 T 500 5 T 750 5 T 1000 3"
            fill="none"
            stroke="rgba(201,168,139,0.4)"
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
                width: isGuestOrClient ? "6.5px" : "5px",
                height: isGuestOrClient ? "6.5px" : "5px",
                backgroundColor: bulb.color,
                boxShadow: `0 0 11px 2.5px ${bulb.glow}`,
                animationDuration: bulb.dur,
                animationDelay: bulb.delay,
              }}
            />
          ))}
      </div>

      {/* Periodic Santa & Reindeer Sleigh flying gently along the upper sky edge */}
      {!isKitchen && (
        <div className="xmas-sleigh-flyby absolute left-0 top-3 sm:top-5">
          <SantaSleighIllustration className="h-10 w-40 drop-shadow-[0_4px_14px_rgba(246,213,142,0.28)] sm:h-12 sm:w-52" />
        </div>
      )}

      {/* Top Corner Holly & Swaying Golden Bells */}
      <CornerHollyBells className="absolute left-0 top-0 hidden h-20 w-20 sm:block" />
      <CornerHollyBells className="absolute right-0 top-0 hidden h-20 w-20 -scale-x-100 sm:block" />

      {/* Bottom Corner Trees, Snowman & Peeking Reindeer (offset cleanly from Chat/FABs!) */}
      {isGuestOrClient && (
        <>
          <div data-xmas-bottom className="absolute bottom-0 left-0 flex items-end gap-0 sm:left-2">
            <CornerChristmasTree className="h-28 w-24 drop-shadow-[0_6px_20px_rgba(0,0,0,0.6)] sm:h-36 sm:w-32" />
            <CornerSnowmanBuddy className="-ml-6 hidden h-20 w-20 drop-shadow-[0_4px_14px_rgba(0,0,0,0.5)] md:block" />
          </div>

          {/* Tucked left of Chat With Us on guest website, or flush bottom-right on Client screen */}
          <div
            data-xmas-bottom
            className={`absolute bottom-0 ${
              isGuest ? "right-2 hidden lg:right-44 sm:block" : "right-2 hidden sm:block"
            }`}
          >
            <CornerReindeerLantern className="h-28 w-28 drop-shadow-[0_6px_18px_rgba(0,0,0,0.6)] sm:h-32 sm:w-32" />
          </div>

          {/* Periodic Holiday Gift Express cruising gently along bottom snow rim */}
          <div data-xmas-bottom className="xmas-bottom-express absolute bottom-0 left-0 hidden sm:block">
            <BottomHolidayExpress className="h-10 w-44 opacity-80 drop-shadow-[0_4px_12px_rgba(0,0,0,0.5)]" />
          </div>
        </>
      )}

      {/* POS screens: subtle corner mini-tree & snow rim without intruding on sidebar or controls */}
      {isPos && (
        <div className="pointer-events-none absolute bottom-0 right-14 hidden opacity-70 lg:block">
          <CornerReindeerLantern className="h-20 w-20" />
        </div>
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

        if (flake.shape === "crystal") {
          return (
            <div key={flake.id} className="xmas-snowflake absolute" style={style}>
              <CrystalSvg className="h-full w-full drop-shadow-[0_0_4px_rgba(255,255,255,0.35)]" />
            </div>
          );
        }
        if (flake.shape === "star") {
          return (
            <div key={flake.id} className="xmas-snowflake absolute" style={style}>
              <SparkleStarSvg className="h-full w-full drop-shadow-[0_0_5px_rgba(246,213,142,0.45)]" />
            </div>
          );
        }
        return (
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
 * Snow-dusted, festive Floor Map frame featuring edge snowbanks, icicles,
 * corner Christmas trees, reindeer/holly ornaments, and a mini Santa sleigh
 * gliding periodically along the top snow ridge — never blocking table cards.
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
            "inset 0 0 46px rgba(186, 230, 253, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 0 rgba(201, 168, 139, 0.28)",
          border: "1px solid rgba(224, 242, 254, 0.18)",
        }}
      />

      {/* Top Edge Snow Drift, Shimmering Icicles & Mini Sleigh Sky */}
      <svg
        viewBox="0 0 1200 36"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-0 h-6 w-full sm:h-7"
      >
        <defs>
          <linearGradient id="floorSnowTop" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(240, 249, 255, 0.58)" />
            <stop offset="60%" stopColor="rgba(224, 242, 254, 0.22)" />
            <stop offset="100%" stopColor="rgba(224, 242, 254, 0)" />
          </linearGradient>
        </defs>
        <path
          d="M0,0 L1200,0 L1200,12 Q1135,22 1070,11 T930,14 T790,12 T650,16 T510,11 T370,15 T230,12 T95,17 L0,12 Z"
          fill="url(#floorSnowTop)"
        />
        <path
          d="M0,11 Q60,19 120,11 T240,13 T360,10 T480,15 T600,11 T720,14 T840,10 T960,15 T1080,11 T1200,11"
          fill="none"
          stroke="rgba(255,255,255,0.48)"
          strokeWidth="1.1"
        />
        {[90, 215, 420, 610, 815, 1020, 1130].map((cx, i) => (
          <polygon
            key={cx}
            points={`${cx - 4},11 ${cx + 4},11 ${cx},${i % 2 === 0 ? 29 : 22}`}
            fill="rgba(224,242,254,0.38)"
          />
        ))}
      </svg>

      {/* Mini Santa & Reindeer Sleigh periodically gliding right across the Floor Map top edge */}
      <div className="xmas-map-sleigh absolute left-0 top-0.5">
        <SantaSleighIllustration className="h-7 w-28 opacity-90 drop-shadow-[0_2px_8px_rgba(246,213,142,0.35)] sm:h-8 sm:w-32" />
      </div>

      {/* Bottom Edge Snow Rim */}
      <svg
        viewBox="0 0 1200 28"
        preserveAspectRatio="none"
        className="absolute inset-x-0 bottom-0 h-5 w-full"
      >
        <defs>
          <linearGradient id="floorSnowBottom" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="rgba(240, 249, 255, 0.38)" />
            <stop offset="100%" stopColor="rgba(224, 242, 254, 0)" />
          </linearGradient>
        </defs>
        <path
          d="M0,28 L1200,28 L1200,18 Q1090,8 980,17 T760,15 T540,18 T320,14 T120,18 L0,16 Z"
          fill="url(#floorSnowBottom)"
        />
      </svg>

      {/* Side Edge Frost Mist */}
      <div
        className="absolute inset-y-0 left-0 w-4"
        style={{
          background: "linear-gradient(90deg, rgba(224,242,254,0.18), transparent)",
        }}
      />
      <div
        className="absolute inset-y-0 right-0 w-4"
        style={{
          background: "linear-gradient(270deg, rgba(224,242,254,0.18), transparent)",
        }}
      />

      {/* Top Corners: Holly & Swaying Golden Bells */}
      <CornerHollyBells className="absolute left-0 top-0 h-16 w-16 opacity-80 sm:h-20 sm:w-20" />
      <CornerHollyBells className="absolute right-0 top-0 h-16 w-16 -scale-x-100 opacity-80 sm:h-20 sm:w-20" />

      {/* Bottom Corners of Floor Map: Decorated Christmas Tree + Snowman (left) & Reindeer + Lantern (right) */}
      <div className="absolute bottom-0 left-0 flex items-end opacity-85">
        <CornerChristmasTree className="h-20 w-[72px] sm:h-24 sm:w-[86px]" />
        <CornerSnowmanBuddy className="-ml-4 hidden h-12 w-12 sm:block" />
      </div>
      <div className="absolute bottom-0 right-0 hidden opacity-85 sm:block">
        <CornerReindeerLantern className="h-20 w-20 sm:h-24 sm:w-24" />
      </div>
    </div>
  );
}
