/**
 * Share & Role Access Modal — Hybrid VZ Desk (Role Link & Visibility) × NurDB (User Role & Granular Permissions).
 * Single-elevation layout, clean dual-theme light/dark pairing, zero nested card clutter.
 */
import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe,
  KeyRound,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { Language } from '../../types/converter';
import {
  buildCollabShareUrl,
  COLLAB_PERMISSION_CATALOG,
  ROLE_DEFAULT_PERMISSIONS,
  ROLE_LABELS,
  type AssignableUserRole,
  type CollabLinkRole,
  type CollabPermission,
  type CollabRoomKind,
  type CollabVisibility,
} from '../../utils/collabAccessPolicy';
import type { StudioCollabController } from '../../utils/useStudioCollab';

interface CollabShareAccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  collab: StudioCollabController<Record<string, unknown>>;
  kind: CollabRoomKind;
  slug: string;
  lang: Language;
  isNativePhotoHost?: boolean;
}

const ASSIGNABLE_ROLES: AssignableUserRole[] = ['superadmin', 'admin', 'editor', 'commenter', 'viewer'];
const LINK_ROLES: CollabLinkRole[] = ['viewer', 'commenter', 'editor'];

export const CollabShareAccessModal: React.FC<CollabShareAccessModalProps> = ({
  isOpen,
  onClose,
  collab,
  kind,
  slug,
  lang,
  isNativePhotoHost = false,
}) => {
  const isId = lang === 'id';
  const [activeTab, setActiveTab] = useState<'members' | 'links' | 'security'>('members');

  // Invite member form state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<AssignableUserRole>('editor');
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);

  // Create Role Link form state
  const [linkLabel, setLinkLabel] = useState('');
  const [linkRole, setLinkRole] = useState<CollabLinkRole>('editor');
  const [linkAllowGuest, setLinkAllowGuest] = useState(true);
  const [linkExpiryHours, setLinkExpiryHours] = useState<string>('none');

  // Transfer ownership state
  const [transferEmail, setTransferEmail] = useState('');

  // Status & feedback
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://studio.vz.gay';
  const currentVisibility: CollabVisibility = collab.roomPolicy?.visibility || 'unlisted';

  const visibilityOptions = useMemo(
    () => [
      {
        id: 'private' as CollabVisibility,
        icon: Lock,
        label: isId ? 'Privat' : 'Private',
        desc: isId ? 'Hanya Pemilik ruang.' : 'Owner only.',
      },
      {
        id: 'restricted' as CollabVisibility,
        icon: Users,
        label: isId ? 'Terbatas Akun VZ' : 'Restricted VZ Account',
        desc: isId ? 'Pemilik & email anggota yang diundang.' : 'Owner & invited member emails.',
      },
      {
        id: 'unlisted' as CollabVisibility,
        icon: Link2,
        label: isId ? 'Tautan Rahasia (Role Link)' : 'Secret Role Link',
        desc: isId ? 'Siapa saja pemegang token tautan aktif.' : 'Anyone holding an active link token.',
      },
      {
        id: 'published' as CollabVisibility,
        icon: Globe,
        label: isId ? 'Publik (Hanya Lihat)' : 'Public (View Only)',
        desc: isId ? 'Terbuka untuk dilihat semua pengunjung.' : 'Open for anyone to view.',
      },
    ],
    [isId]
  );

  if (!isOpen) return null;

  const notify = (kindType: 'ok' | 'err', text: string) => {
    setFeedback({ kind: kindType, text });
  };

  const handleCopyLink = async (id: string, token?: string | null) => {
    const url = buildCollabShareUrl({
      origin,
      surface: collab.surface,
      kind,
      slug,
      token: token || undefined,
      isNativePhotoHost,
    });
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      notify('err', isId ? 'Gagal menyalin tautan ke clipboard.' : 'Failed to copy link.');
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await collab.inviteMember({
        email: inviteEmail.trim(),
        displayName: inviteName.trim() || undefined,
        role: inviteRole,
        permissions: ROLE_DEFAULT_PERMISSIONS[inviteRole],
      });
      setInviteEmail('');
      setInviteName('');
      notify('ok', isId ? 'Anggota berhasil ditambahkan & izin tersimpan.' : 'Member added and permissions saved.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Gagal menambah anggota.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMemberPermission = async (
    memberId: string,
    currentRole: AssignableUserRole,
    currentPerms: CollabPermission[],
    perm: CollabPermission
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = currentPerms.includes(perm)
        ? currentPerms.filter((p) => p !== perm)
        : [...currentPerms, perm];
      await collab.updateMember(memberId, { role: currentRole, permissions: next });
      notify('ok', isId ? 'Izin granular diperbarui.' : 'Granular permissions updated.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Gagal memperbarui izin.');
    } finally {
      setBusy(false);
    }
  };

  const handleVisibilityChange = async (vis: CollabVisibility) => {
    if (!collab.canManageLinks) return;
    setBusy(true);
    setFeedback(null);
    try {
      await collab.updatePolicy({ visibility: vis });
      notify('ok', isId ? `Visibilitas diubah menjadi ${vis}.` : `Visibility set to ${vis}.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Gagal memperbarui visibilitas.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const expiresInHours =
        linkExpiryHours === 'none' ? null : Math.max(1, Number(linkExpiryHours) || 24);
      await collab.createShareLink({
        label: linkLabel.trim() || undefined,
        linkRole,
        allowGuest: linkAllowGuest,
        expiresInHours,
      });
      setLinkLabel('');
      notify('ok', isId ? 'Tautan berbagi baru berhasil dibuat.' : 'New share link created.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Gagal membuat tautan.');
    } finally {
      setBusy(false);
    }
  };

  const handleTransferOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferEmail.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await collab.transferOwnership(transferEmail.trim());
      setTransferEmail('');
      notify('ok', isId ? 'Kepemilikan ruang berhasil dipindahkan.' : 'Room ownership transferred.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Gagal memindahkan kepemilikan.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isId ? 'Bagikan dan Kelola Akses Ruang' : 'Share and Manage Room Access'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              {isId ? 'Bagikan & Kelola Akses' : 'Share & Access Control'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
              {collab.roomPolicy?.title || slug} · {isId ? 'Peran Anda:' : 'Your role:'}{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {ROLE_LABELS[collab.myRole]?.[lang] || collab.myRole}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isId ? 'Tutup modal' : 'Close modal'}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 px-6 py-2">
          <button
            type="button"
            onClick={() => setActiveTab('members')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'members'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>{isId ? 'Anggota & Izin' : 'Members & Permissions'}</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500">({collab.members.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('links')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'links'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{isId ? 'Tautan Berbagi' : 'Role Links'}</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500">({collab.links.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'security'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            <span>{isId ? 'Kepemilikan & Kunci' : 'Ownership & Locks'}</span>
          </button>
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`mx-6 mt-4 rounded-lg border px-3.5 py-2 text-xs font-medium ${
              feedback.kind === 'ok'
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* ── TAB 1: MEMBERS & GRANULAR PERMISSIONS ── */}
          {activeTab === 'members' && (
            <>
              {collab.canManageIam ? (
                <form onSubmit={handleInviteSubmit} className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {isId ? 'Undang Anggota lewat Email Akun VZ' : 'Invite Member by VZ Account Email'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <input
                      type="email"
                      required
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="rekan@vz.gay"
                      className="sm:col-span-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={inviteName}
                      onChange={(e) => setInviteName(e.target.value)}
                      placeholder={isId ? 'Nama (opsional)' : 'Name (optional)'}
                      className="sm:col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                    />
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as AssignableUserRole)}
                      aria-label={isId ? 'Pilih peran anggota' : 'Select member role'}
                      className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r][lang]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={busy}
                      className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>{isId ? 'Undang' : 'Invite'}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 pb-4">
                  {isId
                    ? 'Hanya Pemilik, Superadmin, atau Admin yang dapat menambah anggota dan mengubah izin granular.'
                    : 'Only Owner, Superadmin, or Admin can invite members and adjust granular permissions.'}
                </p>
              )}

              {/* Owner row + Invited members */}
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                <div className="flex items-center justify-between py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {collab.roomPolicy?.ownerName || (isId ? 'Pemilik Ruang' : 'Room Owner')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {collab.roomPolicy?.ownerEmail || (isId ? 'Belum diklaim Akun VZ' : 'Unclaimed workspace')}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {ROLE_LABELS.owner[lang]}
                  </span>
                </div>

                {collab.members.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {isId
                      ? 'Belum ada anggota yang diundang secara langsung. Undang email Akun VZ di atas atau gunakan Tautan Berbagi.'
                      : 'No directly invited members yet. Invite a VZ Account email above or create a Share Link.'}
                  </p>
                ) : (
                  collab.members.map((member) => {
                    const isExpanded = expandedMemberId === member.id;
                    return (
                      <div key={member.id} className="py-3 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {member.displayName || member.email}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {member.email || (isId ? 'Anggota terdaftar' : 'Invited member')} ·{' '}
                              <span className="font-mono tabular-nums">{member.permissions.length}</span>{' '}
                              {isId ? 'izin' : 'permissions'}
                            </p>
                          </div>

                          {collab.canManageIam ? (
                            <div className="flex items-center gap-2">
                              <select
                                value={member.role}
                                disabled={busy}
                                onChange={(e) =>
                                  void collab
                                    .updateMember(member.id, { role: e.target.value as AssignableUserRole })
                                    .then(() => notify('ok', isId ? 'Peran diperbarui.' : 'Role updated.'))
                                    .catch((err) => notify('err', err instanceof Error ? err.message : 'Error'))
                                }
                                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                              >
                                {ASSIGNABLE_ROLES.map((r) => (
                                  <option key={r} value={r}>
                                    {ROLE_LABELS[r][lang]}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => setExpandedMemberId(isExpanded ? null : member.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                <span>{isId ? 'Izin' : 'Perms'}</span>
                                {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                aria-label={isId ? 'Cabut akses anggota' : 'Remove member'}
                                onClick={() =>
                                  void collab
                                    .removeMember(member.id)
                                    .then(() => notify('ok', isId ? 'Anggota dihapus.' : 'Member removed.'))
                                    .catch((err) => notify('err', err instanceof Error ? err.message : 'Error'))
                                }
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                              {ROLE_LABELS[member.role][lang]}
                            </span>
                          )}
                        </div>

                        {/* Granular Permission Matrix (NurDB-style) */}
                        {isExpanded && collab.canManageIam && (
                          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                            <p className="mb-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                              {isId ? 'Matriks Izin Granular' : 'Granular Permission Matrix'}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {COLLAB_PERMISSION_CATALOG.map((perm) => {
                                const checked = member.permissions.includes(perm.id);
                                const lockedPerm =
                                  perm.id === 'room.read' ||
                                  (perm.id === 'room.delete' && member.role !== 'superadmin');
                                return (
                                  <label
                                    key={perm.id}
                                    className={`flex items-start gap-2 rounded-md p-1.5 text-xs ${
                                      lockedPerm
                                        ? 'opacity-60 cursor-not-allowed'
                                        : 'cursor-pointer hover:bg-white dark:hover:bg-slate-800/70'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={busy || lockedPerm}
                                      onChange={() =>
                                        void handleToggleMemberPermission(
                                          member.id,
                                          member.role,
                                          member.permissions,
                                          perm.id
                                        )
                                      }
                                      className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                    />
                                    <span>
                                      <span className="block font-medium text-slate-800 dark:text-slate-200">
                                        {isId ? perm.labelId : perm.labelEn}
                                      </span>
                                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                                        {isId ? perm.descriptionId : perm.descriptionEn}
                                      </span>
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* ── TAB 2: VISIBILITY & ROLE LINKS (VZ DESK-STYLE) ── */}
          {activeTab === 'links' && (
            <>
              <div>
                <p className="mb-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isId ? 'Kebijakan Visibilitas Ruang' : 'Room Visibility Policy'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {visibilityOptions.map((opt) => {
                    const Icon = opt.icon;
                    const active = currentVisibility === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!collab.canManageLinks || busy}
                        onClick={() => void handleVisibilityChange(opt.id)}
                        className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        } disabled:opacity-60`}
                      >
                        <Icon
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500'
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{opt.label}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {collab.canManageLinks ? (
                <form
                  onSubmit={handleCreateLink}
                  className="space-y-3 border-t border-b border-slate-200 dark:border-slate-800 py-5"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {isId ? 'Buat Tautan Berbagi Baru (Role Link)' : 'Create New Role Link'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <input
                      type="text"
                      value={linkLabel}
                      onChange={(e) => setLinkLabel(e.target.value)}
                      placeholder={isId ? 'Label (mis. Tautan Klien)' : 'Label (e.g. Client Review)'}
                      className="sm:col-span-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <select
                      value={linkRole}
                      onChange={(e) => setLinkRole(e.target.value as CollabLinkRole)}
                      aria-label={isId ? 'Peran tautan' : 'Link role'}
                      className="sm:col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {LINK_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r][lang]}
                        </option>
                      ))}
                    </select>
                    <select
                      value={linkExpiryHours}
                      onChange={(e) => setLinkExpiryHours(e.target.value)}
                      aria-label={isId ? 'Masa berlaku tautan' : 'Link expiry'}
                      className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-2 text-xs text-slate-900 dark:text-slate-100"
                    >
                      <option value="none">{isId ? 'Selamanya' : 'No expiry'}</option>
                      <option value="24">{isId ? '24 jam' : '24h'}</option>
                      <option value="168">{isId ? '7 hari' : '7 days'}</option>
                      <option value="720">{isId ? '30 hari' : '30 days'}</option>
                    </select>
                    <button
                      type="submit"
                      disabled={busy}
                      className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isId ? 'Buat' : 'Create'}</span>
                    </button>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={linkAllowGuest}
                      onChange={(e) => setLinkAllowGuest(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      {isId
                        ? 'Izinkan tamu tanpa login (meminta nama tampilan untuk Commenter/Editor)'
                        : 'Allow guests without login (prompts for display name on Commenter/Editor)'}
                    </span>
                  </label>
                </form>
              ) : (
                <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
                  <button
                    type="button"
                    onClick={() => void handleCopyLink('direct', null)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {copiedId === 'direct' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedId === 'direct' ? (isId ? 'Tersalin!' : 'Copied!') : (isId ? 'Salin URL Ruang Ini' : 'Copy Room URL')}</span>
                  </button>
                </div>
              )}

              {/* Active Role Links List */}
              {collab.canManageLinks && (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {collab.links.length === 0 ? (
                    <p className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                      {isId ? 'Belum ada tautan berbagi aktif.' : 'No active share links yet.'}
                    </p>
                  ) : (
                    collab.links.map((lnk) => (
                      <div key={lnk.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {lnk.label}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {ROLE_LABELS[lnk.linkRole][lang]} ·{' '}
                            {lnk.allowGuest
                              ? isId
                                ? 'Tamu diizinkan'
                                : 'Guests allowed'
                              : isId
                                ? 'Wajib Akun VZ'
                                : 'VZ Account required'}
                            {lnk.expiresAt && (
                              <>
                                {' · '}
                                <span className="font-mono tabular-nums">
                                  {isId ? 'Exp ' : 'Exp '}
                                  {new Date(lnk.expiresAt).toLocaleDateString()}
                                </span>
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <select
                            value={lnk.linkRole}
                            disabled={busy}
                            onChange={(e) =>
                              void collab
                                .updateShareLink(lnk.id, { linkRole: e.target.value as CollabLinkRole })
                                .then(() => notify('ok', isId ? 'Peran tautan diperbarui.' : 'Link role updated.'))
                                .catch((err) => notify('err', err instanceof Error ? err.message : 'Error'))
                            }
                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          >
                            {LINK_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r][lang]}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleCopyLink(lnk.id, lnk.token)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            {copiedId === lnk.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedId === lnk.id ? (isId ? 'Tersalin' : 'Copied') : (isId ? 'Salin' : 'Copy')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            title={isId ? 'Putar ulang token (cabut tautan lama)' : 'Rotate token'}
                            onClick={() =>
                              void collab
                                .updateShareLink(lnk.id, { rotate: true })
                                .then(() => notify('ok', isId ? 'Token tautan diputar ulang.' : 'Link token rotated.'))
                                .catch((err) => notify('err', err instanceof Error ? err.message : 'Error'))
                            }
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            title={isId ? 'Cabut tautan' : 'Revoke link'}
                            onClick={() =>
                              void collab
                                .revokeShareLink(lnk.id)
                                .then(() => notify('ok', isId ? 'Tautan dicabut.' : 'Link revoked.'))
                                .catch((err) => notify('err', err instanceof Error ? err.message : 'Error'))
                            }
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}

          {/* ── TAB 3: OWNERSHIP & ACTIVE SOFT LOCKS ── */}
          {activeTab === 'security' && (
            <div className="space-y-6">
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {isId ? 'Ringkasan Izin Aktif Anda' : 'Your Active Permissions'}
                </p>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {collab.permissions
                    .map((p) => {
                      const def = COLLAB_PERMISSION_CATALOG.find((c) => c.id === p);
                      return def ? (isId ? def.labelId : def.labelEn) : p;
                    })
                    .join(' · ')}
                </p>
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-5">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  {isId ? 'Kunci Elemen yang Sedang Aktif' : 'Active Soft Object Locks'}
                </p>
                {collab.locks.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isId ? 'Tidak ada layer, klip, atau deck yang sedang terkunci.' : 'No layers, clips, or decks are currently locked.'}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {collab.locks.map((l) => (
                      <div key={l.targetId} className="flex items-center justify-between py-2.5">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {l.targetLabel}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {isId ? 'Disunting oleh' : 'Locked by'} {l.actorName}
                          </p>
                        </div>
                        {(collab.canOverrideLocks || l.clientId === collab.clientId) && (
                          <button
                            type="button"
                            onClick={() => collab.releaseLock(l.targetId, true)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-700 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                          >
                            <Unlock className="h-3.5 w-3.5" />
                            <span>{isId ? 'Lepas Kunci' : 'Unlock'}</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {collab.canDeleteOrTransfer && (
                <form
                  onSubmit={handleTransferOwnership}
                  className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-2.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <KeyRound className="h-3.5 w-3.5 text-amber-600" />
                    <span>{isId ? 'Pindahkan Kepemilikan Ruang' : 'Transfer Room Ownership'}</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isId
                      ? 'Pemilik baru akan menerima kendali penuh, dan peran Anda akan otomatis menjadi Admin.'
                      : 'The new owner receives full control, and your role automatically becomes Admin.'}
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      value={transferEmail}
                      onChange={(e) => setTransferEmail(e.target.value)}
                      placeholder="pemilik-baru@vz.gay"
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg border border-amber-600 bg-amber-600 hover:bg-amber-700 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      {isId ? 'Transfer' : 'Transfer'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
