/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthSsoModal } from './components/AuthSsoModal';
import { PhotoStandaloneApp } from './components/photo/PhotoStandaloneApp';
import { ByosDocsPortalView } from './components/docs/ByosDocsPortalView';
import { AudioMixerStudioView } from './components/studio/AudioMixerStudioView';
import { CloudStorageHubView } from './components/studio/CloudStorageHubView';
import { DesignStudioView } from './components/studio/DesignStudioView';
import { MultimediaStudioView } from './components/studio/MultimediaStudioView';
import { StudioHubView } from './components/studio/StudioHubView';
import { StudioTopBar } from './components/studio/StudioTopBar';
import { VoiceStudioView } from './components/studio/VoiceStudioView';
import { AccessLockModal } from './components/access/AccessLockModal';
import { OfflinePwaNotice } from './components/pwa/PWAInstallButton';
import type { AuthSessionUser, Language, ThemeMode } from './types/converter';
import type { ConnectedByosProfile } from './types/studio';
import type { StudioFeatureId } from './utils/accessPolicy';
import { loadSavedByosProfiles, saveByosProfiles } from './utils/byosStorageEngine';
import {
  resolveDocumentTitleForRoute,
  resolveStudioRoute,
} from './utils/studioRouter';
import {
  clearVolatileAuthSessionStorage,
  initVzAccountsClient,
  isLocalPreviewHostAllowed,
  loginWithVzAccountsRedirect,
  logoutFromVzAccounts,
  readVerifiedLocalStorage,
  resolveVzAccountsConfig,
  subscribeAuthSyncEvents,
  writeVerifiedLocalStorage,
  type AuthSurfaceScope,
} from './utils/vzAccountsClient';

const GUEST_AUTH_USER: AuthSessionUser = {
  isAuthenticated: false,
  isAdmin: false,
  role: 'guest',
  email: null,
  name: null,
  provider: 'guest',
  authMethod: 'guest',
};

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const defaultTheme: ThemeMode = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return readVerifiedLocalStorage<ThemeMode>('vz_theme', ['light', 'dark'], defaultTheme);
}

function getInitialLang(): Language {
  if (typeof window === 'undefined') return 'id';
  return readVerifiedLocalStorage<Language>('vz_lang', ['id', 'en'], 'id');
}

function readWorkerPresetHint(): string | null {
  if (typeof document === 'undefined') return null;
  const meta = document.querySelector('meta[name="vz-ui-preset"]');
  return meta?.getAttribute('content') || null;
}

export default function App() {
  const [lang, setLang] = useState<Language>(getInitialLang);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  // Strictly isolated auth sessions per surface (`studio` vs `photo`) so signing into one never auto-logs in the other
  const [authUsersBySurface, setAuthUsersBySurface] = useState<Record<AuthSurfaceScope, AuthSessionUser>>({
    studio: GUEST_AUTH_USER,
    photo: GUEST_AUTH_USER,
  });
  const [byosProfiles, setByosProfiles] = useState<ConnectedByosProfile[]>(() => loadSavedByosProfiles());
  const [byosModalOpen, setByosModalOpen] = useState(false);
  const [lockedFeaturePrompt, setLockedFeaturePrompt] = useState<StudioFeatureId | null>(null);

  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'studio.vz.gay';
  const presetHint = useMemo(() => readWorkerPresetHint(), []);

  const route = useMemo(
    () => resolveStudioRoute({ hostname, pathname, presetHint }),
    [hostname, pathname, presetHint]
  );

  const activeAuthSurface: AuthSurfaceScope = route.surface === 'photo' ? 'photo' : 'studio';
  const authUser = authUsersBySurface[activeAuthSurface];

  const isNativePhotoHost =
    hostname.toLowerCase() === 'photo.vz.gay' ||
    hostname.toLowerCase() === 'photos.vz.gay' ||
    presetHint === 'photo';

  // Apply light/dark root class
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    writeVerifiedLocalStorage('vz_theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    writeVerifiedLocalStorage('vz_lang', lang);
  }, [lang]);

  // Sync page title per multi-slug route
  useEffect(() => {
    document.title = resolveDocumentTitleForRoute(route, lang);
  }, [route, lang]);

  // Browser back/forward SPA history sync
  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Akun VZ OIDC PKCE + ES256 JWKS session restoration (strictly isolated per active surface)
  useEffect(() => {
    let active = true;
    initVzAccountsClient(undefined, activeAuthSurface)
      .then((res) => {
        if (!active) return;
        if (res.isAuthenticated && res.user) {
          setAuthUsersBySurface((prev) => ({
            ...prev,
            [activeAuthSurface]: {
              isAuthenticated: true,
              isAdmin: false,
              role: 'member',
              sub: res.user!.sub,
              legacyAuth0Sub: res.user!.legacyAuth0Sub || null,
              vzMail: res.user!.vzMail || res.user!.vz_mail || null,
              username: res.user!.username || res.user!.preferred_username || null,
              email: res.user!.email || null,
              emailVerified: res.user!.email_verified !== false,
              name: res.user!.name || res.user!.email || 'Pengguna Akun VZ',
              provider: 'vzaccounts',
              authMethod: 'jwks',
            },
          }));
        } else if (res.error && res.isCallbackError) {
          setAuthError(res.error);
          setAuthModalOpen(true);
        }
      })
      .catch(() => {});

    const unsubscribe = subscribeAuthSyncEvents((msg) => {
      if (msg.type === 'logout' && (!msg.surface || msg.surface === activeAuthSurface)) {
        setAuthUsersBySurface((prev) => ({ ...prev, [activeAuthSurface]: GUEST_AUTH_USER }));
      }
    }, activeAuthSurface);

    return () => {
      active = false;
      unsubscribe();
    };
  }, [activeAuthSurface]);

  const navigate = useCallback((nextPath: string) => {
    const clean = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
    if (typeof window !== 'undefined' && window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    setPathname(clean);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const handleAddByosProfile = useCallback((profile: ConnectedByosProfile) => {
    setByosProfiles((prev) => {
      const next = [profile, ...prev];
      saveByosProfiles(next);
      return next;
    });
  }, []);

  const handleRemoveByosProfile = useCallback((id: string) => {
    setByosProfiles((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveByosProfiles(next);
      return next;
    });
  }, []);

  const handleSignIn = useCallback(async () => {
    setAuthError(null);
    await loginWithVzAccountsRedirect({
      screenHint: 'login',
      returnTo: pathname,
      surface: activeAuthSurface,
    });
  }, [pathname, activeAuthSurface]);

  const handleSignUp = useCallback(async () => {
    setAuthError(null);
    await loginWithVzAccountsRedirect({
      screenHint: 'signup',
      returnTo: pathname,
      surface: activeAuthSurface,
    });
  }, [pathname, activeAuthSurface]);

  const handleSignOut = useCallback(async () => {
    clearVolatileAuthSessionStorage(activeAuthSurface);
    setAuthUsersBySurface((prev) => ({
      ...prev,
      [activeAuthSurface]: GUEST_AUTH_USER,
    }));
    setAuthModalOpen(false);
    await logoutFromVzAccounts({ surface: activeAuthSurface }).catch(() => {});
  }, [activeAuthSurface]);

  const handleActivatePreviewSession = useCallback(async () => {
    // Strictly localhost-dev only — NEVER permitted in production builds or on *.vz.gay!
    if (!isLocalPreviewHostAllowed()) {
      return;
    }
    setAuthUsersBySurface((prev) => ({
      ...prev,
      [activeAuthSurface]: {
        isAuthenticated: true,
        isAdmin: false,
        role: 'member',
        sub: `preview-${activeAuthSurface}-user`,
        email: activeAuthSurface === 'photo' ? 'kurator@vz.gay' : 'kreator@vz.gay',
        name: activeAuthSurface === 'photo' ? 'Kurator Foto (Lokal)' : 'Kreator Studio (Lokal)',
        provider: 'vzaccounts',
        authMethod: 'local-dev-fallback',
      },
    }));
    setAuthModalOpen(false);
  }, [activeAuthSurface]);

  const vzConfig = useMemo(
    () =>
      resolveVzAccountsConfig(
        typeof window !== 'undefined' ? window.location.origin : undefined,
        activeAuthSurface
      ),
    [activeAuthSurface]
  );
  const displayName = authUser.name || authUser.email || (lang === 'id' ? 'Kreator VZ' : 'VZ Creator');

  // ── UI 2: Standalone VZ Photo (`photo.vz.gay/*` or `/photo/*`) ──────────────
  if (route.surface === 'photo') {
    return (
      <>
        <PhotoStandaloneApp
          route={route}
          lang={lang}
          theme={theme}
          authUser={authUser}
          isNativePhotoHost={isNativePhotoHost}
          onNavigate={navigate}
          onToggleLang={() => setLang((l) => (l === 'id' ? 'en' : 'id'))}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onOpenAuth={() => setAuthModalOpen(true)}
          onRequireFeatureLogin={(fid) => setLockedFeaturePrompt(fid)}
        />
        <OfflinePwaNotice lang={lang} />
        <AccessLockModal
          featureId={lockedFeaturePrompt}
          lang={lang}
          onClose={() => setLockedFeaturePrompt(null)}
          onProceedLogin={() => setAuthModalOpen(true)}
        />
        <AuthSsoModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          lang={lang}
          authUser={authUser}
          accountsConfig={vzConfig}
          authError={authError}
          onLoginWithVzAccounts={handleSignIn}
          onSignupWithVzAccounts={handleSignUp}
          onActivatePreviewSession={handleActivatePreviewSession}
          onSignOut={handleSignOut}
        />
      </>
    );
  }

  // ── Headless `media.vz.gay/*` minimal preview state ─────────────────────────
  if (route.surface === 'media') {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 space-y-3 text-center">
          <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">media.vz.gay</p>
          <h1 className="font-display text-xl font-bold">
            {lang === 'id' ? 'Pratinjau Media Sementara' : 'Temporary Media Preview'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {route.slug
              ? lang === 'id'
                ? `Tautan media sementara (${route.slug}) aktif maksimal 3 jam sebelum dihapus otomatis.`
                : `Temporary media link (${route.slug}) stays active for up to 3 hours before auto-deletion.`
              : lang === 'id'
              ? 'Domain ini melayani pratinjau media sementara tanpa halaman portal.'
              : 'This domain serves temporary media previews directly without a portal interface.'}
          </p>
        </div>
      </main>
    );
  }

  // ── UI 1: VZ Studio Family (`studio.vz.gay`, `/multimedia/*`, `/design/*`, `/mixer/*`)
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-slate-100">
      <StudioTopBar
        activePreset={route.preset}
        lang={lang}
        theme={theme}
        authUser={authUser}
        onNavigate={navigate}
        onToggleLang={() => setLang((l) => (l === 'id' ? 'en' : 'id'))}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onOpenAuth={() => setAuthModalOpen(true)}
      />

      <main className="flex-1">
        {route.preset === 'studio-hub' && (
          <StudioHubView
            lang={lang}
            byosProfiles={byosProfiles}
            isAuthenticated={authUser.isAuthenticated}
            onNavigate={navigate}
            onRequireFeatureLogin={(fid) => setLockedFeaturePrompt(fid)}
          />
        )}

        {route.preset === 'studio-design' && (
          <DesignStudioView
            projectSlug={route.slug || 'kampanye-nusantara'}
            lang={lang}
            displayName={displayName}
            isAuthenticated={authUser.isAuthenticated}
            byosProfiles={byosProfiles}
            onOpenByos={() => setByosModalOpen(true)}
            onNavigate={navigate}
            onOpenAuth={() => setAuthModalOpen(true)}
            onRequireFeatureLogin={(fid) => setLockedFeaturePrompt(fid)}
          />
        )}

        {route.preset === 'studio-multimedia' && (
          <MultimediaStudioView
            projectSlug={route.slug || 'sorotan-editorial'}
            lang={lang}
            displayName={displayName}
            isAuthenticated={authUser.isAuthenticated}
            byosProfiles={byosProfiles}
            onOpenByos={() => setByosModalOpen(true)}
            onOpenAuth={() => setAuthModalOpen(true)}
            onRequireFeatureLogin={(fid) => setLockedFeaturePrompt(fid)}
          />
        )}

        {route.preset === 'studio-mixer' && (
          <AudioMixerStudioView
            projectSlug={route.slug || 'sesi-malam'}
            lang={lang}
            displayName={displayName}
            isAuthenticated={authUser.isAuthenticated}
            byosProfiles={byosProfiles}
            onOpenByos={() => setByosModalOpen(true)}
            onOpenAuth={() => setAuthModalOpen(true)}
            onRequireFeatureLogin={(fid) => setLockedFeaturePrompt(fid)}
          />
        )}

        {route.preset === 'studio-voice' && (
          <VoiceStudioView
            projectSlug={route.slug || 'narasi-studio'}
            lang={lang}
            isAuthenticated={authUser.isAuthenticated}
            onNavigate={navigate}
            onRequireFeatureLogin={(fid) => setLockedFeaturePrompt(fid)}
          />
        )}

        {route.preset === 'studio-storage' && (
          <CloudStorageHubView
            lang={lang}
            profiles={byosProfiles}
            onAddProfile={handleAddByosProfile}
            onRemoveProfile={handleRemoveByosProfile}
            onNavigate={navigate}
          />
        )}

        {route.preset === 'studio-docs' && (
          <ByosDocsPortalView
            slug={route.slug}
            lang={lang}
            onNavigate={navigate}
          />
        )}
      </main>

      {byosModalOpen && (
        <CloudStorageHubView
          lang={lang}
          profiles={byosProfiles}
          onAddProfile={handleAddByosProfile}
          onRemoveProfile={handleRemoveByosProfile}
          onNavigate={(path) => {
            setByosModalOpen(false);
            navigate(path);
          }}
          onClose={() => setByosModalOpen(false)}
          variant="modal"
        />
      )}

      <OfflinePwaNotice lang={lang} />

      <AccessLockModal
        featureId={lockedFeaturePrompt}
        lang={lang}
        onClose={() => setLockedFeaturePrompt(null)}
        onProceedLogin={() => setAuthModalOpen(true)}
      />

      <AuthSsoModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        lang={lang}
        authUser={authUser}
        accountsConfig={vzConfig}
        authError={authError}
        onLoginWithVzAccounts={handleSignIn}
        onSignupWithVzAccounts={handleSignUp}
        onActivatePreviewSession={handleActivatePreviewSession}
        onSignOut={handleSignOut}
      />
    </div>
  );
}
