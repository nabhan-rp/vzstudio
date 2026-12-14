/**
 * Clean Production Access-Level Lock Prompt Modal
 *
 * Shown in production (`*.vz.gay`) when a non-logged-in visitor clicks a feature that requires
 * an Akun VZ account (Voice AI, Cloud Autosave, Collab, Photo Upload, Boards, Video Handoff).
 * Keeps UI friendly, transparent, and strictly free of technical/internal details.
 */
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Lock, UserRound, X } from 'lucide-react';
import type { Language } from '../../types/converter';
import { STUDIO_FEATURE_POLICIES, type StudioFeatureId } from '../../utils/accessPolicy';

interface AccessLockModalProps {
  featureId: StudioFeatureId | null;
  lang: Language;
  onClose: () => void;
  onProceedLogin: () => void;
}

export const AccessLockModal: React.FC<AccessLockModalProps> = ({
  featureId,
  lang,
  onClose,
  onProceedLogin,
}) => {
  const isId = lang === 'id';

  useEffect(() => {
    if (!featureId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [featureId, onClose]);

  if (!featureId) return null;
  const policy = STUDIO_FEATURE_POLICIES[featureId];

  const modalNode = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="access-lock-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-[#232732]">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </div>
            <div>
              <h2
                id="access-lock-title"
                className="font-display text-base font-bold text-slate-900 dark:text-white"
              >
                {isId ? policy.labelId : policy.labelEn}
              </h2>
              <p className="text-[11px] font-medium text-[#2563EB] dark:text-blue-400">
                {isId ? 'Khusus Pengguna Akun VZ' : 'VZ Account Feature'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isId ? 'Tutup' : 'Close'}
            className="h-8 w-8 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-500 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {isId ? policy.descriptionId : policy.descriptionEn}
          </p>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {isId
              ? 'Editor Desain, Multimedia lokal, serta Audio Mixer & WebDJ tetap dapat Anda gunakan secara publik dan offline tanpa masuk.'
              : 'Design Canvas, local Multimedia editing, and Audio Mixer & WebDJ remain publicly available and offline-ready without signing in.'}
          </p>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                onProceedLogin();
              }}
              className="flex-1 h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <UserRound className="w-4 h-4" />
              <span>{isId ? 'Masuk dengan Akun VZ' : 'Sign In with VZ Account'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-slate-200 dark:border-[#2A303E] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] transition-colors cursor-pointer"
            >
              {isId ? 'Nanti Saja' : 'Not Now'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
};
