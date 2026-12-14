/**
 * Multi-OS & Multi-Browser PWA Install Hook + Online/Offline Connectivity Detector
 *
 * Supports:
 * - Native `beforeinstallprompt` on Chrome, Edge, Brave, Opera, Samsung Internet (Windows, macOS, Linux, Android, ChromeOS)
 * - Guided installation on iOS/iPadOS Safari, macOS Safari, Firefox Desktop/Android, and embedded previews
 * - Automatically suppresses the install button when already launched in standalone PWA mode
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type PwaPlatformProfile =
  | 'ios-safari'
  | 'ios-browser'
  | 'macos-safari'
  | 'android-chromium'
  | 'android-firefox'
  | 'desktop-chromium'
  | 'desktop-firefox'
  | 'desktop-other';

export function detectPwaPlatform(userAgentRaw: string, maxTouchPoints = 0): PwaPlatformProfile {
  const ua = (userAgentRaw || '').toLowerCase();
  const isIPadDesktopMode = /macintosh/.test(ua) && maxTouchPoints > 1;
  const isIOS = /iphone|ipad|ipod/.test(ua) || isIPadDesktopMode;
  const isAndroid = /android/.test(ua);
  const isMacOS = /macintosh|mac os x/.test(ua) && !isIPadDesktopMode;
  const isFirefox = /firefox|fxios/.test(ua);
  const isEdge = /edg\/|edga\/|edgios\//.test(ua);
  const isOpera = /opr\/|opera/.test(ua);
  const isChrome = /chrome|crios|chromium/.test(ua) && !isEdge && !isOpera;
  const isSafari = /safari/.test(ua) && !isChrome && !isEdge && !isFirefox && !isOpera && !/crios|fxios/.test(ua);

  if (isIOS) {
    return isSafari ? 'ios-safari' : 'ios-browser';
  }
  if (isAndroid) {
    return isFirefox ? 'android-firefox' : 'android-chromium';
  }
  if (isMacOS && isSafari) {
    return 'macos-safari';
  }
  if (isFirefox) {
    return 'desktop-firefox';
  }
  if (isChrome || isEdge || isOpera) {
    return 'desktop-chromium';
  }
  return 'desktop-other';
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  });

  const platform = useMemo<PwaPlatformProfile>(() => {
    if (typeof window === 'undefined') return 'desktop-chromium';
    return detectPwaPlatform(window.navigator.userAgent, window.navigator.maxTouchPoints || 0);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const standaloneQuery = window.matchMedia?.('(display-mode: standalone)');
    const syncStandalone = () => {
      const standalone =
        Boolean(standaloneQuery?.matches) ||
        window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
      setIsInstalled(standalone);
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    syncStandalone();
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    standaloneQuery?.addEventListener?.('change', syncStandalone);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      standaloneQuery?.removeEventListener?.('change', syncStandalone);
    };
  }, []);

  const promptNativeInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
      return outcome;
    } catch {
      return 'unavailable';
    }
  }, [deferredPrompt]);

  return {
    canPromptNative: Boolean(deferredPrompt),
    isInstalled,
    platform,
    promptNativeInstall,
  };
}
