import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LogIn,
  LogOut,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type { AuthSessionUser, Language } from '../types/converter';
import {
  isLocalPreviewHostAllowed,
  VZ_MYACCOUNT_URL,
  type VzAccountsConfig,
} from '../utils/vzAccountsClient';

interface AuthSsoModalProps {
  open: boolean;
  onClose: () => void;
  authUser: AuthSessionUser;
  authError?: string | null;
  accountsConfig: VzAccountsConfig;
  onLoginWithVzAccounts: () => Promise<void>;
  onSignupWithVzAccounts: () => Promise<void>;
  onActivatePreviewSession: () => Promise<void>;
  onActivateAdminPreviewSession?: () => Promise<void>;
  onSignOut: () => void;
  lang: Language;
}

export const AuthSsoModal: React.FC<AuthSsoModalProps> = ({
  open,
  onClose,
  authUser,
  authError,
  accountsConfig,
  onLoginWithVzAccounts,
  onSignupWithVzAccounts,
  onActivatePreviewSession,
  onActivateAdminPreviewSession,
  onSignOut,
  lang,
}) => {
  const [loading, setLoading] = useState<'login' | 'signup' | 'preview' | 'admin-preview' | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setLoading(null);
      setLocalError(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const handlePageShow = () => {
      setLoading(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (authUser.isAuthenticated) {
      setLoading(null);
      setLocalError(null);
    }
  }, [authUser.isAuthenticated]);

  if (!open) return null;

  const isId = lang === 'id';
  const showLocalDevPreview = isLocalPreviewHostAllowed();
  const portalUrl = accountsConfig.issuer || 'https://accounts.vz.gay';
  const myAccountUrl = accountsConfig.myAccountUrl || VZ_MYACCOUNT_URL;
  const activeError = localError || authError;

  const runRedirectFlow = async (
    kind: 'login' | 'signup',
    fn: () => Promise<void>
  ) => {
    setLocalError(null);
    setLoading(kind);
    try {
      await fn();
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal mengarahkan ke Akun VZ.'
            : 'Failed to redirect to VZ Account.'
      );
      setLoading(null);
    }
  };

  const handleVzLogin = async () => {
    await runRedirectFlow('login', onLoginWithVzAccounts);
  };

  const handleVzSignup = async () => {
    await runRedirectFlow('signup', onSignupWithVzAccounts);
  };

  const handlePreviewSignIn = async () => {
    setLocalError(null);
    setLoading('preview');
    try {
      await onActivatePreviewSession();
      onClose();
    } finally {
      setLoading(null);
    }
  };

  const handleAdminPreviewSignIn = async () => {
    if (!onActivateAdminPreviewSession) return;
    setLocalError(null);
    setLoading('admin-preview');
    try {
      await onActivateAdminPreviewSession();
      onClose();
    } finally {
      setLoading(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sso-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="auth-sso-sheet"
        className="w-full sm:max-w-lg max-h-[82dvh] sm:max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-xl bg-white dark:bg-[#13161C] border-t sm:border border-slate-200 dark:border-[#232732] shadow-2xl overflow-hidden"
      >
        {/* Mobile sheet drag indicator */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>

        {/* Sticky header with standard 40x40px close button */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-2.5 sm:py-3.5 border-b border-slate-200 dark:border-[#232732]">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-[#2563EB] dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2
                id="sso-modal-title"
                className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 truncate"
              >
                {isId ? 'Akun VZ' : 'VZ Account'} · {accountsConfig.domain}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isId ? 'Tutup dialog' : 'Close dialog'}
            className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 active:bg-slate-200/80 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-[#1C212B] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable sheet body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-5 space-y-3.5">
          {activeError ? (
            <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50/80 dark:bg-rose-500/10 p-3 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {isId ? 'Kendala Masuk Akun' : 'Sign-In Notice'}
                </div>
                <p>{activeError}</p>
              </div>
            </div>
          ) : null}

          {authUser.isAuthenticated ? (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-medium text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{isId ? 'Sesi Akun VZ Aktif' : 'VZ Account Session Active'}</span>
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 pt-0.5">
                {authUser.name}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span className="break-all">{authUser.email}</span>
                {authUser.vzMail && authUser.vzMail !== authUser.email ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="break-all">{authUser.vzMail}</span>
                  </>
                ) : null}
                <span aria-hidden="true">·</span>
                <span>
                  {authUser.isAdmin
                    ? isId
                      ? 'Operator Ekosistem'
                      : 'Ecosystem Operator'
                    : isId
                      ? 'Anggota Akun VZ'
                      : 'VZ Account Member'}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {accountsConfig.surface === 'photo'
                ? isId
                  ? 'Jelajahi dan cari foto tanpa wajib masuk. Masuk dengan Akun VZ untuk menyimpan papan kurasi, mengunggah galeri, dan menyinkronkan profil VZ Photo secara terpisah.'
                  : 'Browse and search photos without logging in. Sign in with your VZ Account to save curated boards, upload images, and keep your VZ Photo session independent.'
                : isId
                  ? 'Editor desain, video, dan DJ mixer tetap gratis langsung di browser. Masuk dengan Akun VZ untuk kolaborasi waktu nyata, sinkronisasi proyek cloud pribadi, dan riwayat di myaccount.vz.gay.'
                  : 'Design, video, and DJ mixer editors stay free right in your browser. Sign in with your VZ Account for real-time collaboration, personal cloud project sync, and myaccount.vz.gay history.'}
            </p>
          )}

          {/* Primary Actions placed prominently above the fold on mobile & PWA */}
          {authUser.isAuthenticated ? (
            <div className="flex flex-col sm:flex-row gap-2">
              <a
                href={myAccountUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:flex-1 inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium transition-colors whitespace-nowrap"
              >
                <span>{isId ? 'Kelola Profil di myaccount.vz.gay' : 'Manage Profile at myaccount.vz.gay'}</span>
                <ExternalLink className="w-4 h-4 shrink-0" />
              </a>
              <button
                type="button"
                onClick={() => {
                  onSignOut();
                  onClose();
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 rounded-lg border border-slate-200 dark:border-[#2A303E] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212B] cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-4 h-4" />
                <span>{isId ? 'Keluar' : 'Sign Out'}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={loading !== null}
                  onClick={handleVzLogin}
                  className="w-full sm:flex-1 inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <LogIn className="w-4 h-4" />
                  <span>
                    {loading === 'login'
                      ? isId
                        ? 'Mengarahkan...'
                        : 'Redirecting...'
                      : isId
                        ? 'Masuk dengan Akun VZ'
                        : 'Log In with VZ Account'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={loading !== null}
                  onClick={handleVzSignup}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#161A22] hover:bg-slate-50 dark:hover:bg-[#1C212B] text-slate-800 dark:text-slate-100 text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                  <span>{isId ? 'Daftar Akun' : 'Sign Up'}</span>
                </button>
              </div>

              {showLocalDevPreview ? (
                <div className="flex flex-col sm:flex-row gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={loading !== null}
                    onClick={handlePreviewSignIn}
                    className="w-full sm:flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] hover:bg-slate-100 dark:hover:bg-[#1C212B] text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                    <span>
                      {loading === 'preview'
                        ? isId
                          ? 'Memverifikasi...'
                          : 'Verifying...'
                        : isId
                          ? 'Pratinjau Anggota Akun VZ (Lokal)'
                          : 'VZ Account Member Preview (Local)'}
                    </span>
                  </button>

                  {onActivateAdminPreviewSession ? (
                    <button
                      type="button"
                      disabled={loading !== null}
                      onClick={handleAdminPreviewSignIn}
                      className="w-full sm:flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50/60 dark:bg-blue-500/10 hover:bg-blue-100/70 dark:hover:bg-blue-500/20 text-xs font-medium text-[#2563EB] dark:text-blue-300 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        {loading === 'admin-preview'
                          ? isId
                            ? 'Memverifikasi...'
                            : 'Verifying...'
                          : isId
                            ? 'Pratinjau Operator Admin (Lokal)'
                            : 'Operator Admin Preview (Local)'}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}

          {/* Compact benefits box */}
          <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0F1218] p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {isId ? 'Keuntungan Akun VZ' : 'VZ Account Benefits'}
              </span>
              <div className="flex items-center gap-3">
                <a
                  href={myAccountUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  <span>myaccount.vz.gay</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-[#2563EB] dark:hover:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  <span>{accountsConfig.domain}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
            <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed list-disc pl-4">
              {accountsConfig.surface === 'photo' ? (
                <>
                  <li>
                    {isId
                      ? 'Buat papan inspirasi publik maupun pribadi dan simpan pin dari pencarian lintas web.'
                      : 'Create public or private moodboards and save pins from web-wide photo search.'}
                  </li>
                  <li>
                    {isId
                      ? 'Unggah gambar dan salin tautan pratinjau langsung secara instan.'
                      : 'Upload images and copy direct preview links instantly.'}
                  </li>
                  <li>
                    {isId
                      ? 'Sesi VZ Photo terpisah dan tidak otomatis masuk ke layanan lain tanpa persetujuan Anda.'
                      : 'Your VZ Photo session stays independent from other domains until you sign in there.'}
                  </li>
                </>
              ) : (
                <>
                  <li>
                    {isId
                      ? 'Kolaborasi langsung pada ruang kanvas Desain, timeline Multimedia, dan meja DJ Mixer.'
                      : 'Live collaboration across Design canvases, Multimedia timelines, and DJ Mixer decks.'}
                  </li>
                  <li>
                    {isId
                      ? 'Simpan berkas proyek permanen langsung ke Google Drive, OneDrive, Dropbox, Nextcloud, atau S3 pribadi Anda.'
                      : 'Save permanent project files directly to your Google Drive, OneDrive, Dropbox, Nextcloud, or personal S3.'}
                  </li>
                  <li>
                    {isId
                      ? 'Sinkronisasi profil, avatar, dan ringkasan aktivitas melalui myaccount.vz.gay.'
                      : 'Sync profile, avatar, and activity summary through myaccount.vz.gay.'}
                  </li>
                </>
              )}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
