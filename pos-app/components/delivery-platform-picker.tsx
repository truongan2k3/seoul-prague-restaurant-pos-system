"use client";

import { Bike } from "lucide-react";
import { Modal } from "@/components/modal";
import { useApp } from "@/contexts/app-context";
import { currentDeliveryPlatform, DELIVERY_PLATFORMS, type DeliveryPlatform } from "@/lib/delivery-platform";

const PLATFORM_STYLE: Record<DeliveryPlatform, string> = {
  Wolt: "border-sky-400/60 bg-sky-500/15 text-sky-100 hover:bg-sky-500/25",
  Bolt: "border-emerald-400/60 bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25",
};

export function DeliveryPlatformPicker({ tableLabel, busy, onPick, onClose }: {
  tableLabel: string;
  busy?: boolean;
  onPick: (platform: DeliveryPlatform) => void;
  onClose: () => void;
}) {
  const { translate } = useApp();
  const current = currentDeliveryPlatform(tableLabel);
  return (
    <Modal open onClose={onClose} title={translate("deliveryPlatformTitle")}>
      <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">{translate("deliveryPlatformHint")}</p>
      <div className="grid grid-cols-2 gap-3">
        {DELIVERY_PLATFORMS.map((platform) => (
          <button
            key={platform}
            type="button"
            disabled={busy}
            onClick={() => onPick(platform)}
            className={`flex min-h-[96px] flex-col items-center justify-center gap-2 rounded-2xl border-2 text-2xl font-bold transition disabled:opacity-50 ${PLATFORM_STYLE[platform]} ${
              current === platform ? "ring-2 ring-white/60" : ""
            }`}
          >
            <Bike className="h-7 w-7" aria-hidden />
            {platform}
          </button>
        ))}
      </div>
    </Modal>
  );
}
