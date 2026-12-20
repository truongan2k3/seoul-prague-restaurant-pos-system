import { normalizeTableLabel } from "@/lib/reservation-floor-plan";

const PRESETS: Array<[number, string[]]> = [
  [2, ["B1", "B2", "B3", "D4"]],
  [4, ["C1", "C2", "C3", "D2", "D3"]],
  [6, ["D1", "A1", "A2", "A3"]],
];

/** How many quick guest-count buttons to show first for a table. */
export function defaultGuestButtons(tableLabel: string): number {
  const label = normalizeTableLabel(tableLabel);
  return PRESETS.find(([, labels]) => labels.includes(label))?.[0] ?? 4;
}
