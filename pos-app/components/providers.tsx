"use client";

import { AppProvider, useApp } from "@/contexts/app-context";
import { AuthProvider } from "@/contexts/auth-context";
import { PinGateProvider } from "@/contexts/pin-gate-context";
import { staffBypassesManagerPasscode } from "@/lib/staff-roles";
import { ReceiptPrintProvider } from "@/contexts/receipt-print-context";
import { NotificationProvider } from "@/contexts/notification-context";
import { SettingsProvider, useSettings } from "@/contexts/settings-context";
import { ManagerPasscodeModal } from "@/components/manager-passcode-modal";
import { FullscreenToggle } from "@/components/fullscreen-toggle";
import { MobileRefreshGuard } from "@/components/mobile-refresh-guard";
import { UnsavedWorkProvider } from "@/contexts/unsaved-work-context";
import { AdminBroadcastListener } from "@/components/admin-broadcast-listener";
import { AdminRefreshListener } from "@/components/admin-refresh-listener";
import { ConnectionStatusBadge } from "@/components/connection-status-badge";
import { PagePresenceTracker } from "@/components/page-presence-tracker";
import { ConnectionStatusProvider } from "@/contexts/connection-status-context";
import { LuxuryPreloader } from "@/components/luxury-preloader";
import { AppBrandingIcons } from "@/components/app-branding-icons";
import { BrowserCompatibility } from "@/components/browser-compatibility";
import { ChristmasThemeOverlay } from "@/components/christmas-theme-overlay";

function PinGateWrapper({ children }: { children: React.ReactNode }) {
  const { settings } = useSettings();
  const { currentStaffUser } = useApp();
  return (
    <PinGateProvider
      verifyPin={(passcode) => passcode === settings.adminDeletionPassword}
      bypassPin={staffBypassesManagerPasscode(currentStaffUser?.role)}
    >
      <ConnectionStatusProvider>
        <ConnectionStatusBadge>
          <UnsavedWorkProvider>
            {children}
            <ChristmasThemeOverlay />
            <AdminBroadcastListener />
            <AdminRefreshListener />
            <PagePresenceTracker />
            <MobileRefreshGuard />
            <FullscreenToggle variant="fab" />
          </UnsavedWorkProvider>
        </ConnectionStatusBadge>
      </ConnectionStatusProvider>
      <ManagerPasscodeModal />
    </PinGateProvider>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <BrowserCompatibility />
      <AppBrandingIcons />
      <AppProvider>
        <SettingsProvider>
          <NotificationProvider>
            <ReceiptPrintProvider>
              <LuxuryPreloader />
              <PinGateWrapper>{children}</PinGateWrapper>
            </ReceiptPrintProvider>
          </NotificationProvider>
        </SettingsProvider>
      </AppProvider>
    </AuthProvider>
  );
}
