"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check, Gift } from "lucide-react";
import type { CfdVoucherAppliedPayload } from "@/lib/cfd-display";
import type { LanguageCode } from "@/lib/types";
import { formatVoucherAmount } from "@/lib/voucher";

export const CFD_VOUCHER_OVERLAY_MS = 3600;

const COPY = {
  en: { title: "Voucher redeemed", sub: "Deducted from your bill" },
  cs: { title: "Voucher uplatněn", sub: "Odečteno z vašeho účtu" },
  vi: { title: "Đã áp dụng voucher", sub: "Đã trừ vào hóa đơn của bạn" },
} as const;

/** Green "voucher redeemed" celebration shown to the guest when staff applies a gift voucher. */
export function CfdVoucherRedeemedOverlay({ content, language, onDone }: {
  content: CfdVoucherAppliedPayload;
  language: LanguageCode;
  onDone: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const [visible, setVisible] = useState(true);
  const copy = language === "cs" || language === "vi" ? COPY[language] : COPY.en;
  const amount = Number(content.amountCzk) || 0;

  useEffect(() => {
    const hideAt = window.setTimeout(() => setVisible(false), CFD_VOUCHER_OVERLAY_MS - 450);
    const doneAt = window.setTimeout(onDone, CFD_VOUCHER_OVERLAY_MS);
    return () => { window.clearTimeout(hideAt); window.clearTimeout(doneAt); };
  }, [onDone]);

  return (
    <motion.div role="status" aria-live="polite" aria-label={copy.title}
      className="fixed inset-0 z-[150] flex items-center justify-center overflow-hidden bg-[#04140C]"
      initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.45, ease: [0.22, 1, 0.36, 1] }}>
      <div className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(ellipse at 50% 40%, rgba(16,185,129,0.38) 0%, transparent 60%)" }} />
      <div className="relative z-10 flex flex-col items-center px-8 text-center">
        <div className="relative flex h-36 w-36 items-center justify-center">
          {!reduceMotion && [0, 1].map((ring) => (
            <motion.span key={ring} className="absolute inset-0 rounded-full border-2 border-emerald-300/60"
              initial={{ scale: 0.6, opacity: 0.9 }} animate={{ scale: 1.9, opacity: 0 }}
              transition={{ duration: 1.6, delay: 0.35 + ring * 0.5, repeat: Infinity, ease: "easeOut" }} />
          ))}
          <motion.div className="flex h-28 w-28 items-center justify-center rounded-full bg-emerald-500 text-white shadow-[0_0_60px_rgba(16,185,129,0.6)]"
            initial={reduceMotion ? false : { scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 16, delay: 0.1 }}>
            <Check className="h-16 w-16" strokeWidth={3} />
          </motion.div>
        </div>
        <motion.p className="mt-8 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.35em] text-emerald-300"
          initial={reduceMotion ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35, duration: 0.6 }}>
          <Gift className="h-4 w-4" />{copy.title}
        </motion.p>
        {amount > 0 ? (
          <motion.p className="mt-4 text-6xl font-bold tabular-nums text-white sm:text-7xl"
            initial={reduceMotion ? false : { opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.5, type: "spring", stiffness: 200, damping: 18 }}>
            −{formatVoucherAmount(amount)}
          </motion.p>
        ) : null}
        <motion.p className="mt-3 text-base text-emerald-100/80"
          initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }}>
          {copy.sub}{content.code ? ` · ${content.code}` : ""}
        </motion.p>
      </div>
    </motion.div>
  );
}
