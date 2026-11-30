"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AppSettings } from "@/lib/types";
import { useAuth } from "@/contexts/auth-context";
import {
  DEFAULT_APP_SETTINGS,
  fetchAppSettings,
  subscribeToSettingsChanges,
  updateAppSettings,
  uploadCustomAlertSound,
  uploadAlertSoundFile,
  uploadCfdAdVideo,
  uploadCfdReviewQrImage,
  type PrinterBillSettingsDraft,
  type SettingsPageDraft,
} from "@/src/lib/settings-actions";

interface SettingsContextValue {
  settings: AppSettings;
  loading: boolean;
  saving: boolean;
  error: string | null;
  saveSettings: (partial: Partial<AppSettings>) => Promise<boolean>;
  savePrinterBillSettings: (draft: PrinterBillSettingsDraft) => Promise<boolean>;
  saveSettingsPageDraft: (draft: SettingsPageDraft) => Promise<boolean>;
  uploadAlertSound: (file: File) => Promise<void>;
  uploadEventAlertSound: (file: File) => Promise<string | null>;
  uploadCfdAdVideo: (file: File) => Promise<void>;
  uploadCfdReviewQrImage: (file: File) => Promise<void>;
  refreshSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const businessId = session?.businessId ?? null;
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshSettings = useCallback(async () => {
    if (!businessId) {
      setSettings(DEFAULT_APP_SETTINGS);
      setLoading(false);
      return;
    }

    const { data, error: fetchError } = await fetchAppSettings(businessId);
    if (fetchError) {
      setError(fetchError.message);
    } else {
      setSettings(previous => JSON.stringify(previous) === JSON.stringify(data) ? previous : data);
      setError(null);
    }
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    setLoading(true);
    void refreshSettings();
    if (!businessId) return;
    return subscribeToSettingsChanges(() => void refreshSettings());
  }, [refreshSettings, businessId]);

  const saveSettings = useCallback(
    async (partial: Partial<AppSettings>) => {
      if (!businessId) return false;
      setSaving(true);
      if (partial.reservationCapacityLimitsEnabled !== undefined) {
        try {
          const response = await fetch("/api/reservations/live-availability", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "booking-limits", enabled: partial.reservationCapacityLimitsEnabled }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error ?? "Could not save booking limits.");
        } catch (err) {
          setSaving(false);
          setError(err instanceof Error ? err.message : "Could not save booking limits.");
          return false;
        }
      }
      if (partial.reservationDurationMinutes !== undefined && partial.reservationDurationMinutes !== settings.reservationDurationMinutes) {
        try {
          const response = await fetch("/api/reservations/live-availability", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "settings", durationMinutes: partial.reservationDurationMinutes }) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error ?? "Could not save dining duration.");
        } catch (err) {
          setSaving(false);
          setError(err instanceof Error ? err.message : "Could not save dining duration.");
          return false;
        }
      }
      const remaining = { ...partial };
      delete remaining.reservationCapacityLimitsEnabled;
      delete remaining.reservationDurationMinutes;
      delete remaining.reservationBufferMinutes;
      if (remaining.christmasThemeEnabled !== undefined || remaining.serverScreen !== undefined) {
        remaining.serverScreen = {
          ...(remaining.serverScreen ?? settings.serverScreen),
          christmasThemeEnabled:
            remaining.christmasThemeEnabled ??
            remaining.serverScreen?.christmasThemeEnabled ??
            settings.christmasThemeEnabled,
        };
      }
      const { data, error: saveError } = Object.keys(remaining).length
        ? await updateAppSettings(remaining, businessId)
        : await fetchAppSettings(businessId);
      setSaving(false);

      if (saveError) {
        setError(saveError.message);
        return false;
      }
      if (data) {
        setSettings(previous => JSON.stringify(previous) === JSON.stringify(data) ? previous : data);
        setError(null);
      }
      return true;
    },
    [businessId, settings.reservationDurationMinutes, settings.serverScreen, settings.christmasThemeEnabled],
  );

  const savePrinterBillSettings = useCallback(
    async (draft: PrinterBillSettingsDraft) => saveSettings(draft),
    [saveSettings],
  );

  const saveSettingsPageDraft = useCallback(
    async (draft: SettingsPageDraft) => saveSettings(draft),
    [saveSettings],
  );

  const uploadAlertSound = useCallback(
    async (file: File) => {
      if (!businessId) return;
      setSaving(true);
      const { data, error: uploadError } = await uploadCustomAlertSound(file, businessId);
      setSaving(false);

      if (uploadError) {
        setError(uploadError.message);
        return;
      }
      if (data) {
        setSettings(previous => JSON.stringify(previous) === JSON.stringify(data) ? previous : data);
        setError(null);
      }
    },
    [businessId],
  );

  const uploadEventAlertSound = useCallback(
    async (file: File) => {
      if (!businessId) return null;
      setSaving(true);
      const { data, error: uploadError } = await uploadAlertSoundFile(file);
      setSaving(false);

      if (uploadError) {
        setError(uploadError.message);
        return null;
      }
      setError(null);
      return data;
    },
    [businessId],
  );

  const uploadCfdAdVideoHandler = useCallback(
    async (file: File) => {
      if (!businessId) return;
      setSaving(true);
      const { data, error: uploadError } = await uploadCfdAdVideo(file, businessId);
      setSaving(false);
      if (uploadError) {
        setError(uploadError.message);
        return;
      }
      if (data) {
        setSettings(previous => JSON.stringify(previous) === JSON.stringify(data) ? previous : data);
        setError(null);
      }
    },
    [businessId],
  );

  const uploadCfdReviewQrImageHandler = useCallback(
    async (file: File) => {
      if (!businessId) return;
      setSaving(true);
      const { data, error: uploadError } = await uploadCfdReviewQrImage(file, businessId);
      setSaving(false);
      if (uploadError) {
        setError(uploadError.message);
        return;
      }
      if (data) {
        setSettings(previous => JSON.stringify(previous) === JSON.stringify(data) ? previous : data);
        setError(null);
      }
    },
    [businessId],
  );

  const value = useMemo(
    () => ({
      settings,
      loading,
      saving,
      error,
      saveSettings,
      savePrinterBillSettings,
      saveSettingsPageDraft,
      uploadAlertSound,
      uploadEventAlertSound,
      uploadCfdAdVideo: uploadCfdAdVideoHandler,
      uploadCfdReviewQrImage: uploadCfdReviewQrImageHandler,
      refreshSettings,
    }),
    [
      settings,
      loading,
      saving,
      error,
      saveSettings,
      savePrinterBillSettings,
      saveSettingsPageDraft,
      uploadAlertSound,
      uploadEventAlertSound,
      uploadCfdAdVideoHandler,
      uploadCfdReviewQrImageHandler,
      refreshSettings,
    ],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used within SettingsProvider");
  return ctx;
}
