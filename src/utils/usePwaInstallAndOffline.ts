import { useCallback, useEffect, useMemo, useState } from 'react';
import { readVerifiedLocalStorage, writeVerifiedLocalStorage } from './vzAccountsClient';
import {
  detectDeviceOfflineCapabilities,
  type DeviceOfflineCapabilities,
} from './pwaDeviceCapabilities';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const PWA_MANUAL_STORAGE_KEY = 'vz_pwa_installed_verified';

export interface PwaInstallAndOfflineController {
  capabilities: DeviceOfflineCapabilities;
  isNativeStandalone: boolean;
  isManualPwaActivated: boolean;
  isPwaInstalled: boolean;
  hasDeferredPrompt: boolean;
  isNetworkOnline: boolean;
  isSimulatedOffline: boolean;
  effectiveIsOffline: boolean;
  triggerNativeInstall: () => Promise<boolean>;
  setManualPwaActivated: (active: boolean) => boolean;
  setSimulatedOffline: (offline: boolean) => void;
}

export function usePwaInstallAndOffline(): PwaInstallAndOfflineController {
  const capabilities = useMemo(() => detectDeviceOfflineCapabilities(), []);

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isNativeStandalone, setIsNativeStandalone] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  });

  const [isManualPwaActivated, setIsManualPwaActivatedState] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const saved = readVerifiedLocalStorage<'true' | 'false'>(
      PWA_MANUAL_STORAGE_KEY,
      ['true', 'false'],
      'false'
    );
    return saved === 'true';
  });

  const [isNetworkOnline, setIsNetworkOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSimulatedOffline, setSimulatedOffline] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Register service worker silently if supported
    if ('serviceWorker' in navigator && capabilities.canSupportOfflinePwa) {
      navigator.serviceWorker.getRegistrations().catch(() => {
        // Handled by vite-plugin-pwa auto registration
      });
    }

    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsNativeStandalone(true);
        writeVerifiedLocalStorage(PWA_MANUAL_STORAGE_KEY, 'true');
        setIsManualPwaActivatedState(true);
      }
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      // Prevent intrusive browser mini-infobar; user triggers install via our TopBar/Sidebar/Footer button
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsNativeStandalone(true);
      setDeferredPrompt(null);
      writeVerifiedLocalStorage(PWA_MANUAL_STORAGE_KEY, 'true');
      setIsManualPwaActivatedState(true);
    };

    const handleOnline = () => setIsNetworkOnline(true);
    const handleOffline = () => setIsNetworkOnline(false);

    standaloneQuery.addEventListener?.('change', handleDisplayModeChange);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      standaloneQuery.removeEventListener?.('change', handleDisplayModeChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [capabilities.canSupportOfflinePwa]);

  const triggerNativeInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt || !capabilities.canSupportOfflinePwa) {
      return false;
    }
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsNativeStandalone(true);
        setDeferredPrompt(null);
        writeVerifiedLocalStorage(PWA_MANUAL_STORAGE_KEY, 'true');
        setIsManualPwaActivatedState(true);
        return true;
      }
    } catch {
      // Prompt dismissed or already used
    }
    return false;
  }, [deferredPrompt, capabilities.canSupportOfflinePwa]);

  const setManualPwaActivated = useCallback(
    (active: boolean): boolean => {
      if (!capabilities.canSupportOfflinePwa) {
        // Incompatible browsers (IE, ADM, Opera Mini, stripped WebViews) cannot activate PWA Offline Mode
        writeVerifiedLocalStorage(PWA_MANUAL_STORAGE_KEY, 'false');
        setIsManualPwaActivatedState(false);
        return false;
      }
      writeVerifiedLocalStorage(PWA_MANUAL_STORAGE_KEY, active ? 'true' : 'false');
      setIsManualPwaActivatedState(active);
      return active;
    },
    [capabilities.canSupportOfflinePwa]
  );

  const isPwaInstalled =
    capabilities.canSupportOfflinePwa && (isNativeStandalone || isManualPwaActivated);

  const effectiveIsOffline = !isNetworkOnline || isSimulatedOffline;

  return {
    capabilities,
    isNativeStandalone,
    isManualPwaActivated,
    isPwaInstalled,
    hasDeferredPrompt: Boolean(deferredPrompt) && capabilities.canSupportOfflinePwa,
    isNetworkOnline,
    isSimulatedOffline,
    effectiveIsOffline,
    triggerNativeInstall,
    setManualPwaActivated,
    setSimulatedOffline,
  };
}
