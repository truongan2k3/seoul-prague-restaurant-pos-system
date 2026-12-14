/** Delivery platforms that share one floor table (staff pick per order instead of renaming). */
export const DELIVERY_PLATFORMS = ["Wolt", "Bolt"] as const;
export type DeliveryPlatform = (typeof DELIVERY_PLATFORMS)[number];

// "Wolt", "Bolt", "Wolt/Bolt", "Bolt | Wolt", "S5 Wolt" …
const PLATFORM_SEGMENT = /\b(?:wolt|bolt)(?:\s*[/|,&+-]\s*(?:wolt|bolt))*\b/i;

export function isDeliveryPlatformTable(label: string | null | undefined): boolean {
  return PLATFORM_SEGMENT.test(label ?? "");
}

export function currentDeliveryPlatform(label: string | null | undefined): DeliveryPlatform | null {
  const match = (label ?? "").match(PLATFORM_SEGMENT)?.[0];
  if (!match || /[/|,&+-]/.test(match)) return null;
  return /wolt/i.test(match) ? "Wolt" : "Bolt";
}

/** Replace only the platform part of the label, keeping any table code (e.g. "S5 Wolt" → "S5 Bolt"). */
export function labelForDeliveryPlatform(label: string, platform: DeliveryPlatform): string {
  return label.replace(PLATFORM_SEGMENT, platform).trim();
}
