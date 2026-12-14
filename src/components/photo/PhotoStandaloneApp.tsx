import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Globe,
  Heart,
  History,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sun,
  Trash2,
  Upload,
  UserCheck,
  UserRound,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { INITIAL_PHOTO_BOARDS, INITIAL_VZ_PHOTOS, STUDIO_UI_COPY } from '../../data/studioCatalog';
import type { AuthSessionUser, Language, ThemeMode } from '../../types/converter';
import type {
  CowStorageStats,
  PhotoBoard,
  PhotoItem,
  PhotoSearchSource,
  ResolvedStudioRoute,
  StudioAutosaveRevisionSummary,
} from '../../types/studio';
import { buildPhotoPath } from '../../utils/studioRouter';
import { useStudioCollab } from '../../utils/useStudioCollab';
import type { CollabCommentAnchor } from '../../utils/collabAccessPolicy';
import {
  CollabAccessGateOverlay,
  CollabCursorsOverlay,
  CollabWorkspaceBar,
} from '../collab/CollabWorkspaceBar';
import { CollabShareAccessModal } from '../collab/CollabShareAccessModal';
import { CollabCommentsDrawer } from '../collab/CollabCommentsDrawer';
import { PhotoVersionHistoryModal } from './PhotoVersionHistoryModal';
import { PWAInstallButton } from '../pwa/PWAInstallButton';
import { TurnstileManagedWidget } from '../access/TurnstileManagedWidget';
import {
  resolveClientTurnstileMode,
  shouldShowProductionLoginLock,
  type StudioFeatureId,
} from '../../utils/accessPolicy';

interface PhotoStandaloneAppProps {
  route: ResolvedStudioRoute;
  lang: Language;
  theme: ThemeMode;
  authUser: AuthSessionUser;
  isNativePhotoHost: boolean;
  onNavigate: (path: string) => void;
  onToggleLang: () => void;
  onToggleTheme: () => void;
  onOpenAuth: () => void;
  onRequireFeatureLogin?: (featureId: StudioFeatureId) => void;
}

export const PhotoStandaloneApp: React.FC<PhotoStandaloneAppProps> = ({
  route,
  lang,
  theme,
  authUser,
  isNativePhotoHost,
  onNavigate,
  onToggleLang,
  onToggleTheme,
  onOpenAuth,
  onRequireFeatureLogin,
}) => {
  const isId = lang === 'id';
  const t = STUDIO_UI_COPY[lang];
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isPhotoUploadLocked = shouldShowProductionLoginLock({
    featureId: 'photo_upload',
    hostname: currentHostname,
    isAuthenticated: authUser.isAuthenticated,
  });
  const isBoardWriteLocked = shouldShowProductionLoginLock({
    featureId: 'photo_boards_write',
    hostname: currentHostname,
    isAuthenticated: authUser.isAuthenticated,
  });
  const photoUploadTurnstileMode = resolveClientTurnstileMode({
    featureId: 'photo_upload',
    hostname: currentHostname,
    isAuthenticated: authUser.isAuthenticated,
  });
  const [uploadTurnstileToken, setUploadTurnstileToken] = useState<string | null>(null);
  const [uploadTurnstileReset, setUploadTurnstileReset] = useState(0);

  const [photos, setPhotos] = useState<PhotoItem[]>(INITIAL_VZ_PHOTOS);
  const [boards, setBoards] = useState<PhotoBoard[]>(INITIAL_PHOTO_BOARDS);
  const [selectedCategory, setSelectedCategory] = useState<string>('Semua');
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());

  // Internet Photo Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSource, setSearchSource] = useState<PhotoSearchSource>('all');
  const [searchResults, setSearchResults] = useState<PhotoItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [externalSearchUrl, setExternalSearchUrl] = useState<string | null>(null);

  // Lightbox / Detail state
  const [activePhoto, setActivePhoto] = useState<PhotoItem | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [pinSavedNotice, setPinSavedNotice] = useState<string | null>(null);

  // Boards & real-time board collaboration state
  const [activeBoardSlug, setActiveBoardSlug] = useState<string | null>(null);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [boardError, setBoardError] = useState<string | null>(null);
  const [boardShareModalOpen, setBoardShareModalOpen] = useState(false);
  const [boardCommentsDrawerOpen, setBoardCommentsDrawerOpen] = useState(false);
  const [focusedBoardPhoto, setFocusedBoardPhoto] = useState<PhotoItem | null>(null);

  // CoW Version History state for Boards & Photo Metadata
  const [boardVersionsOpen, setBoardVersionsOpen] = useState(false);
  const [boardRevisions, setBoardRevisions] = useState<StudioAutosaveRevisionSummary[]>([]);
  const [boardStorageStats, setBoardStorageStats] = useState<CowStorageStats | null>(null);
  const [boardVersionsLoading, setBoardVersionsLoading] = useState(false);

  const [photoMetaEditOpen, setPhotoMetaEditOpen] = useState(false);
  const [photoEditTitle, setPhotoEditTitle] = useState('');
  const [photoEditDesc, setPhotoEditDesc] = useState('');
  const [photoEditCategory, setPhotoEditCategory] = useState('Umum');
  const [photoMetaRevisions, setPhotoMetaRevisions] = useState<StudioAutosaveRevisionSummary[]>([]);
  const [photoMetaBusy, setPhotoMetaBusy] = useState(false);

  // Public Image Hosting Uploader (Imgur-style) state
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState('Umum');
  const [uploadFormat, setUploadFormat] = useState<'WEBP' | 'PNG' | 'JPG'>('WEBP');
  const [uploadQuality, setUploadQuality] = useState(88);
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string | null>(null);
  const [uploadDims, setUploadDims] = useState<{ w: number; h: number }>({ w: 1200, h: 900 });
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadedResult, setUploadedResult] = useState<{
    item: PhotoItem;
    directUrl: string;
    pageUrl: string;
    qrDataUrl: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Fetch latest community photos & boards from backend
  useEffect(() => {
    fetch('/api/v1/photos')
      .then((r) => r.json())
      .then((d: { ok?: boolean; items?: PhotoItem[] }) => {
        if (d.ok && Array.isArray(d.items) && d.items.length > 0) {
          setPhotos(d.items);
        }
      })
      .catch(() => {});

    fetch('/api/v1/photos/boards')
      .then((r) => r.json())
      .then((d: { ok?: boolean; boards?: PhotoBoard[] }) => {
        if (d.ok && Array.isArray(d.boards) && d.boards.length > 0) {
          setBoards(d.boards);
        }
      })
      .catch(() => {});
  }, []);

  // Sync deep-link slug routes (/photo/p/:slug or /photo/board/:slug)
  useEffect(() => {
    if (route.preset === 'photo-detail' && route.slug) {
      const found =
        photos.find((p) => p.slug === route.slug || p.id === route.slug) ||
        searchResults.find((p) => p.slug === route.slug || p.id === route.slug) ||
        null;
      setActivePhoto(found);
    } else if (route.preset !== 'photo-detail') {
      setActivePhoto(null);
    }

    if (route.preset === 'photo-boards') {
      setActiveBoardSlug(route.slug);
    }
  }, [route.preset, route.slug, photos, searchResults]);

  const runWebPhotoSearch = useCallback(
    async (queryText: string, source: PhotoSearchSource) => {
      setSearchLoading(true);
      try {
        const res = await fetch(
          `/api/v1/photos/search?q=${encodeURIComponent(queryText)}&source=${encodeURIComponent(source)}`
        );
        const json = (await res.json()) as {
          ok?: boolean;
          items?: PhotoItem[];
          externalExploreUrl?: string;
        };
        if (res.ok && json.ok && Array.isArray(json.items)) {
          setSearchResults(json.items);
          setExternalSearchUrl(json.externalExploreUrl || null);
        }
      } catch {
        setSearchResults([]);
      } finally {
        setSearchLoading(false);
      }
    },
    []
  );

  // Trigger initial search load when opening /search
  useEffect(() => {
    if (route.preset === 'photo-search' && searchResults.length === 0 && !searchLoading) {
      runWebPhotoSearch(searchQuery || 'arsitektur', searchSource);
    }
  }, [route.preset]);

  const handleHeaderSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetPath = buildPhotoPath('search', null, isNativePhotoHost);
    if (route.preset !== 'photo-search') {
      onNavigate(targetPath);
    }
    runWebPhotoSearch(searchQuery.trim() || 'arsitektur', searchSource);
  };

  const handleSavePinToBoard = async (photo: PhotoItem, boardId: string) => {
    if (isBoardWriteLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('photo_boards_write');
      return;
    }
    setPinSavedNotice(null);
    try {
      const res = await fetch(`/api/v1/photos/boards/${encodeURIComponent(boardId)}/pins`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ photoId: photo.id, item: photo }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        board?: PhotoBoard;
        revisions?: StudioAutosaveRevisionSummary[];
        storageStats?: CowStorageStats;
      };
      if (res.ok && json.ok && json.board) {
        setBoards((prev) => prev.map((b) => (b.id === json.board!.id ? json.board! : b)));
        if (Array.isArray(json.revisions)) setBoardRevisions(json.revisions);
        if (json.storageStats) setBoardStorageStats(json.storageStats);
        if (!photos.some((p) => p.id === photo.id)) {
          setPhotos((prev) => [photo, ...prev]);
        }
        if (activeBoardSlug && (json.board.slug === activeBoardSlug || json.board.id === activeBoardSlug)) {
          boardCollab.broadcastState({ pinIds: json.board.pinIds, boardSlug: json.board.slug }, photo.id);
        }
        setPinSavedNotice(
          isId ? `Disimpan ke papan "${json.board.title}".` : `Saved to "${json.board.title}".`
        );
        setTimeout(() => setPinSavedNotice(null), 2600);
      }
    } catch {
      // Ignore network hiccup
    }
  };

  const handleRemovePinFromBoard = async (photo: PhotoItem, boardId: string) => {
    setPinSavedNotice(null);
    try {
      const res = await fetch(
        `/api/v1/photos/boards/${encodeURIComponent(boardId)}/pins/${encodeURIComponent(photo.id)}`,
        {
          method: 'DELETE',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        board?: PhotoBoard;
        revisions?: StudioAutosaveRevisionSummary[];
        storageStats?: CowStorageStats;
      };
      if (res.ok && json.ok && json.board) {
        setBoards((prev) => prev.map((b) => (b.id === json.board!.id ? json.board! : b)));
        if (Array.isArray(json.revisions)) setBoardRevisions(json.revisions);
        if (json.storageStats) setBoardStorageStats(json.storageStats);
        if (activeBoardSlug && (json.board.slug === activeBoardSlug || json.board.id === activeBoardSlug)) {
          boardCollab.broadcastState({ pinIds: json.board.pinIds, boardSlug: json.board.slug }, photo.id);
        }
        setPinSavedNotice(
          isId ? `Pin "${photo.title}" dihapus dari papan.` : `Removed "${photo.title}" from board.`
        );
        setTimeout(() => setPinSavedNotice(null), 2400);
      }
    } catch {
      // Ignore
    }
  };

  const loadBoardVersions = useCallback(async (boardIdOrSlug: string) => {
    setBoardVersionsLoading(true);
    try {
      const res = await fetch(`/api/v1/photos/boards/${encodeURIComponent(boardIdOrSlug)}/versions`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
        ok?: boolean;
        revisions?: StudioAutosaveRevisionSummary[];
        storageStats?: CowStorageStats;
      };
      if (res.ok && json.ok) {
        setBoardRevisions(Array.isArray(json.revisions) ? json.revisions : []);
        if (json.storageStats) setBoardStorageStats(json.storageStats);
      }
    } catch {
      // ignore
    } finally {
      setBoardVersionsLoading(false);
    }
  }, []);

  const handleCreateBoardSnapshot = async (boardId: string, summaryNote: string) => {
    try {
      const res = await fetch(`/api/v1/photos/boards/${encodeURIComponent(boardId)}/versions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ summaryNote }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        revisions?: StudioAutosaveRevisionSummary[];
        storageStats?: CowStorageStats;
      };
      if (res.ok && json.ok) {
        if (Array.isArray(json.revisions)) setBoardRevisions(json.revisions);
        if (json.storageStats) setBoardStorageStats(json.storageStats);
      }
    } catch {
      // ignore
    }
  };

  const handleRestoreBoardVersion = async (boardId: string, rev: number) => {
    try {
      const res = await fetch(
        `/api/v1/photos/boards/${encodeURIComponent(boardId)}/versions/${encodeURIComponent(String(rev))}/restore`,
        {
          method: 'POST',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        board?: PhotoBoard;
        revisions?: StudioAutosaveRevisionSummary[];
        storageStats?: CowStorageStats;
      };
      if (res.ok && json.ok && json.board) {
        setBoards((prev) => prev.map((b) => (b.id === json.board!.id ? json.board! : b)));
        if (Array.isArray(json.revisions)) setBoardRevisions(json.revisions);
        if (json.storageStats) setBoardStorageStats(json.storageStats);
        boardCollab.broadcastState({ pinIds: json.board.pinIds, boardSlug: json.board.slug }, json.board.id);
        setPinSavedNotice(isId ? `Papan dipulihkan ke v${rev}.` : `Board restored to v${rev}.`);
        setTimeout(() => setPinSavedNotice(null), 2600);
      }
    } catch {
      // ignore
    }
  };

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBoardWriteLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('photo_boards_write');
      return;
    }
    setBoardError(null);
    const trimmed = newBoardTitle.trim();
    if (!trimmed) {
      setBoardError(isId ? 'Masukkan nama papan inspirasi.' : 'Enter a board title.');
      return;
    }
    try {
      const res = await fetch('/api/v1/photos/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: trimmed }),
      });
      const json = (await res.json()) as { ok?: boolean; board?: PhotoBoard; error?: string };
      if (!res.ok || !json.ok || !json.board) {
        setBoardError(json.error || 'Gagal membuat papan.');
        return;
      }
      setBoards((prev) => [json.board!, ...prev]);
      setNewBoardTitle('');
    } catch {
      setBoardError(isId ? 'Gagal menghubungi server.' : 'Could not reach server.');
    }
  };

  const handleSelectUploadFile = (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setUploadedResult(null);
    if (!file.type.startsWith('image/')) {
      setUploadError(isId ? 'Pilih berkas gambar (PNG, JPG, WebP, AVIF, GIF).' : 'Please select an image file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setUploadPreviewUrl(dataUrl);
      if (!uploadTitle) {
        setUploadTitle(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 64));
      }
      const img = new Image();
      img.onload = () => setUploadDims({ w: img.naturalWidth || 1200, h: img.naturalHeight || 900 });
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleUploadHostedPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPhotoUploadLocked && onRequireFeatureLogin) {
      onRequireFeatureLogin('photo_upload');
      return;
    }
    if (!uploadPreviewUrl) {
      setUploadError(isId ? 'Pilih gambar terlebih dahulu.' : 'Please choose an image first.');
      return;
    }
    if (photoUploadTurnstileMode === 'managed_explicit' && !uploadTurnstileToken) {
      setUploadError(
        isId
          ? 'Selesaikan verifikasi keamanan singkat terlebih dahulu sebelum mengunggah gambar.'
          : 'Please complete the quick security check before uploading an image.'
      );
      return;
    }
    setUploadBusy(true);
    setUploadError(null);

    try {
      // Optimize image client-side into selected format via HTML5 Canvas
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Gagal membaca gambar'));
        img.src = uploadPreviewUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(2400, img.naturalWidth || uploadDims.w);
      canvas.height = Math.round((canvas.width / Math.max(1, img.naturalWidth || uploadDims.w)) * (img.naturalHeight || uploadDims.h));
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);

      const mime =
        uploadFormat === 'PNG' ? 'image/png' : uploadFormat === 'JPG' ? 'image/jpeg' : 'image/webp';
      const optimizedDataUrl = canvas.toDataURL(mime, uploadQuality / 100);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (uploadTurnstileToken) {
        headers['X-Turnstile-Token'] = uploadTurnstileToken;
      }

      const res = await fetch('/api/v1/photos', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: uploadTitle.trim() || (isId ? 'Foto Publik Baru' : 'New Public Photo'),
          category: uploadCategory,
          format: uploadFormat,
          width: canvas.width,
          height: canvas.height,
          dataUrl: optimizedDataUrl,
          authorName: authUser.name || (isId ? 'Kontributor VZ Photo' : 'VZ Photo Contributor'),
          ...(uploadTurnstileToken ? { turnstileToken: uploadTurnstileToken } : {}),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        item?: PhotoItem;
        directMediaUrl?: string;
        canonicalPhotoUrl?: string;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.item) {
        throw new Error(json.error || 'Gagal mengunggah gambar.');
      }

      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://photo.vz.gay';
      const directUrl = `${origin}${json.directMediaUrl || json.item.imageUrl}`;
      const pageUrl = `${origin}${buildPhotoPath('detail', json.item.slug, isNativePhotoHost)}`;
      const qrDataUrl = await QRCode.toDataURL(pageUrl, { width: 140, margin: 1 });

      setPhotos((prev) => [json.item!, ...prev]);
      setUploadedResult({ item: json.item, directUrl, pageUrl, qrDataUrl });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Gagal mengunggah gambar.');
    } finally {
      setUploadBusy(false);
      setUploadTurnstileToken(null);
      setUploadTurnstileReset((n) => n + 1);
    }
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const categories = useMemo(() => {
    const base = ['Semua', 'Arsitektur', 'Lanskap', 'Kuliner', 'Jalanan', 'Still Life', 'Musik', 'Desain'];
    return base;
  }, []);

  const filteredExplorePhotos = useMemo(() => {
    if (selectedCategory === 'Semua') return photos;
    return photos.filter((p) => p.category.toLowerCase() === selectedCategory.toLowerCase());
  }, [photos, selectedCategory]);

  const activeBoard = useMemo(
    () => (activeBoardSlug ? boards.find((b) => b.slug === activeBoardSlug || b.id === activeBoardSlug) || null : null),
    [boards, activeBoardSlug]
  );

  // Real-time collaboration for active VZ Photo board (isolated on `photo` surface / `vz_photo_session`)
  const handleRemoteBoardState = useCallback(
    (remote: Record<string, unknown>) => {
      if (!activeBoardSlug) return;
      if (Array.isArray(remote.pinIds)) {
        const nextPinIds = remote.pinIds.filter((id): id is string => typeof id === 'string');
        setBoards((prev) =>
          prev.map((b) =>
            b.slug === activeBoardSlug || b.id === activeBoardSlug ? { ...b, pinIds: nextPinIds } : b
          )
        );
      }
    },
    [activeBoardSlug]
  );

  const boardCollab = useStudioCollab<Record<string, unknown>>({
    roomSlug: activeBoardSlug || 'default-board',
    studioKind: 'board',
    displayName: authUser.name || authUser.email || (isId ? 'Kurator VZ' : 'VZ Curator'),
    enabled: route.preset === 'photo-boards' && Boolean(activeBoardSlug),
    onRemoteState: handleRemoteBoardState,
  });

  const handleBoardJumpToAnchor = useCallback(
    (anchor: CollabCommentAnchor) => {
      if (anchor.kind === 'board' && anchor.photoId) {
        const target = photos.find((p) => p.id === anchor.photoId);
        if (target) {
          setFocusedBoardPhoto(target);
          setActivePhoto(target);
        }
      }
    },
    [photos]
  );

  const openPhotoLightbox = (item: PhotoItem) => {
    setActivePhoto(item);
    setPhotoMetaEditOpen(false);
    setPhotoEditTitle(item.title);
    setPhotoEditDesc(item.description);
    setPhotoEditCategory(item.category);
    setPhotoMetaRevisions([]);
    onNavigate(buildPhotoPath('detail', item.slug, isNativePhotoHost));
    fetch(`/api/v1/photos/${encodeURIComponent(item.id)}/versions`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { ok?: boolean; revisions?: StudioAutosaveRevisionSummary[] }) => {
        if (d.ok && Array.isArray(d.revisions)) setPhotoMetaRevisions(d.revisions);
      })
      .catch(() => {});
  };

  const handleSavePhotoMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePhoto) return;
    setPhotoMetaBusy(true);
    try {
      const res = await fetch(`/api/v1/photos/${encodeURIComponent(activePhoto.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          title: photoEditTitle.trim() || activePhoto.title,
          description: photoEditDesc.trim(),
          category: photoEditCategory,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        item?: PhotoItem;
        revisions?: StudioAutosaveRevisionSummary[];
      };
      if (res.ok && json.ok && json.item) {
        setActivePhoto(json.item);
        setPhotos((prev) => prev.map((p) => (p.id === json.item!.id ? json.item! : p)));
        if (Array.isArray(json.revisions)) setPhotoMetaRevisions(json.revisions);
        setPinSavedNotice(isId ? 'Info foto diperbarui.' : 'Photo details updated.');
        setTimeout(() => setPinSavedNotice(null), 2200);
      }
    } finally {
      setPhotoMetaBusy(false);
    }
  };

  const handleRestorePhotoMetadata = async (photoId: string, rev: number) => {
    setPhotoMetaBusy(true);
    try {
      const res = await fetch(
        `/api/v1/photos/${encodeURIComponent(photoId)}/versions/${encodeURIComponent(String(rev))}/restore`,
        {
          method: 'POST',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        item?: PhotoItem;
        revisions?: StudioAutosaveRevisionSummary[];
      };
      if (res.ok && json.ok && json.item) {
        setActivePhoto(json.item);
        setPhotoEditTitle(json.item.title);
        setPhotoEditDesc(json.item.description);
        setPhotoEditCategory(json.item.category);
        setPhotos((prev) => prev.map((p) => (p.id === json.item!.id ? json.item! : p)));
        if (Array.isArray(json.revisions)) setPhotoMetaRevisions(json.revisions);
      }
    } finally {
      setPhotoMetaBusy(false);
    }
  };

  const closePhotoLightbox = () => {
    setActivePhoto(null);
    setPhotoMetaEditOpen(false);
    onNavigate(buildPhotoPath('explore', null, isNativePhotoHost));
  };

  const photoNavLinks: Array<{
    id: 'photo-explore' | 'photo-boards' | 'photo-search' | 'photo-upload';
    label: string;
    path: string;
  }> = [
    { id: 'photo-explore', label: t.photoNav.explore, path: buildPhotoPath('explore', null, isNativePhotoHost) },
    { id: 'photo-boards', label: t.photoNav.boards, path: buildPhotoPath('boards', null, isNativePhotoHost) },
    { id: 'photo-search', label: t.photoNav.search, path: buildPhotoPath('search', null, isNativePhotoHost) },
    { id: 'photo-upload', label: t.photoNav.upload, path: buildPhotoPath('upload', null, isNativePhotoHost) },
  ];

  const renderMasonryGrid = (items: PhotoItem[], boardMode = false) => (
    <div className="columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-5 space-y-5">
      {items.map((item) => {
        const liked = likedIds.has(item.id);
        const peerLock = boardMode ? boardCollab.isLockedByPeer(item.id) : undefined;
        return (
          <article
            key={item.id}
            onClick={() => {
              if (boardMode) {
                setFocusedBoardPhoto(item);
                if (boardCollab.canEdit && !peerLock) {
                  boardCollab.acquireLock(item.id, item.title);
                }
              }
            }}
            className={`break-inside-avoid group rounded-2xl overflow-hidden border bg-white dark:bg-[#13161C] transition-colors ${
              peerLock
                ? 'border-amber-400 dark:border-amber-500/70'
                : 'border-slate-200 dark:border-[#232732]'
            }`}
          >
            <div className="relative bg-slate-100 dark:bg-[#1A1F2A] overflow-hidden">
              <button
                type="button"
                onClick={() => openPhotoLightbox(item)}
                className="block w-full text-left cursor-pointer"
              >
                <img
                  src={item.thumbnailUrl}
                  alt={item.title}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="w-full h-auto object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
              </button>

              {peerLock && (
                <div
                  style={{ backgroundColor: peerLock.color }}
                  className="absolute top-3 left-3 rounded-md px-2 py-1 text-[11px] font-semibold text-white shadow-sm inline-flex items-center gap-1"
                >
                  <Lock className="w-3 h-3" />
                  <span>{peerLock.actorName}</span>
                </div>
              )}

              {/* Subtle Hover Quick-Save / Comment / Remove CTA */}
              <div className="absolute top-3 right-3 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1.5">
                {boardMode && activeBoard && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedBoardPhoto(item);
                        setBoardCommentsDrawerOpen(true);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-slate-900/90 hover:bg-slate-900 text-white text-xs font-semibold shadow-md inline-flex items-center gap-1 cursor-pointer"
                      title={isId ? 'Komentari pin ini' : 'Comment on this pin'}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRemovePinFromBoard(item, activeBoard.id);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-slate-900/90 hover:bg-red-600 text-white text-xs font-semibold shadow-md inline-flex items-center gap-1 cursor-pointer"
                      title={isId ? 'Hapus dari papan ini' : 'Remove from board'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const targetBoard = activeBoard || boards[0];
                    if (targetBoard) handleSavePinToBoard(item, targetBoard.id);
                  }}
                  className="h-8 px-3 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold shadow-md inline-flex items-center gap-1 cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>{isId ? 'Simpan' : 'Save'}</span>
                </button>
              </div>
            </div>

            <div className="p-3.5 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openPhotoLightbox(item)}
                  className="font-display font-semibold text-sm text-slate-900 dark:text-white hover:text-[#2563EB] dark:hover:text-blue-400 text-left leading-snug cursor-pointer"
                >
                  {item.title}
                </button>
                <button
                  type="button"
                  aria-label={`Sukai ${item.title}`}
                  onClick={() =>
                    setLikedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(item.id)) next.delete(item.id);
                      else next.add(item.id);
                      return next;
                    })
                  }
                  className={`p-1 shrink-0 cursor-pointer ${
                    liked ? 'text-[#E11D48]' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  <Heart className="w-4 h-4" fill={liked ? 'currentColor' : 'none'} />
                </button>
              </div>

              {/* Zero-pill clean unboxed metadata with typographic separators */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <span>{item.authorName}</span>
                <span aria-hidden="true">·</span>
                <span>{item.category}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {item.width}×{item.height}
                </span>
                {item.source !== 'community' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{item.source}</span>
                  </>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#0B0D11] text-slate-900 dark:text-slate-100">
      {/* Standalone VZ Photo Top Bar — Strictly NO links to VZ Studio */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#11141B]/95 backdrop-blur-sm border-b border-slate-200 dark:border-[#232732]">
        <div className="max-w-[1440px] mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-6">
          {/* Brand Wordmark */}
          <a
            href={buildPhotoPath('explore', null, isNativePhotoHost)}
            onClick={(e) => {
              e.preventDefault();
              onNavigate(buildPhotoPath('explore', null, isNativePhotoHost));
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            {t.brandPhoto}
          </a>

          {/* Standalone Photo Nav Links (Zero Studio links) */}
          <nav
            aria-label="Navigasi VZ Photo"
            className="hidden md:flex items-center gap-6 text-sm font-medium shrink-0"
          >
            {photoNavLinks.map((lnk) => {
              const isActive =
                route.preset === lnk.id ||
                (route.preset === 'photo-detail' && lnk.id === 'photo-explore');
              return (
                <a
                  key={lnk.id}
                  href={lnk.path}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(lnk.path);
                  }}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 inline-flex items-center gap-1.5 ${
                    isActive
                      ? 'border-[#E11D48] text-[#E11D48] dark:text-rose-400'
                      : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <span>{lnk.label}</span>
                  {((lnk.id === 'photo-upload' && isPhotoUploadLocked) ||
                    (lnk.id === 'photo-boards' && isBoardWriteLocked)) && (
                    <Lock className="w-3 h-3 opacity-65 shrink-0" />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Integrated Omnibox Photo Search */}
          <form onSubmit={handleHeaderSearchSubmit} className="flex-1 max-w-md hidden sm:flex items-center relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="search"
              aria-label={isId ? 'Cari inspirasi foto dan gambar web' : 'Search photos and web inspiration'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isId
                  ? 'Cari foto dari Pinterest, Wikimedia, Openverse...'
                  : 'Search photos from Pinterest, Wikimedia, Openverse...'
              }
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#161A23] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#E11D48]/35"
            />
          </form>

          {/* Compact Utility Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton lang={lang} appName="VZ Photo" compact />

            <button
              type="button"
              onClick={onToggleLang}
              aria-label={lang === 'id' ? 'Switch to English' : 'Ganti ke Indonesia'}
              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-mono uppercase text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] inline-flex items-center gap-1 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <span>{lang}</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Mode terang' : 'Mode gelap'}
              className="h-9 w-9 rounded-lg border border-slate-200 dark:border-[#2A303E] inline-flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C212C] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onOpenAuth}
              className="h-9 px-3.5 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {authUser.isAuthenticated ? (
                <>
                  <UserCheck className="w-3.5 h-3.5" />
                  <span className="max-w-[96px] truncate">{authUser.name || authUser.email}</span>
                </>
              ) : (
                <>
                  <UserRound className="w-3.5 h-3.5" />
                  <span>{isId ? 'Masuk' : 'Sign In'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Secondary Row */}
        <div className="md:hidden border-t border-slate-100 dark:border-[#1E232E] px-4 py-2 flex items-center justify-between gap-2 overflow-x-auto">
          {photoNavLinks.map((lnk) => (
            <button
              key={lnk.id}
              type="button"
              onClick={() => onNavigate(lnk.path)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                route.preset === lnk.id
                  ? 'bg-rose-50 dark:bg-rose-500/15 text-[#E11D48] dark:text-rose-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {lnk.label}
            </button>
          ))}
        </div>
      </header>

      {/* Save Feedback Toast */}
      {pinSavedNotice && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2.5 text-xs font-semibold shadow-xl"
        >
          {pinSavedNotice}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-8">
        {/* VIEW 1: EXPLORE MASONRY FEED */}
        {(route.preset === 'photo-explore' || route.preset === 'photo-detail') && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-[#232732] pb-5">
              <div className="space-y-1.5">
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {isId ? 'Papan Inspirasi Visual & Galeri Publik' : 'Visual Discovery Boards & Public Image Host'}
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {isId
                    ? 'Jelajahi fotografi pilihan, susun papan kurasi, cari foto lintas web, atau unggah gambar untuk tautan instan.'
                    : 'Browse curated photography, build visual boards, search across web photo libraries, or host public image links.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate(buildPhotoPath('upload', null, isNativePhotoHost))}
                className="h-10 px-4 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-auto cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>{isId ? 'Unggah Gambar Publik' : 'Upload Public Image'}</span>
              </button>
            </div>

            {/* Category Filter Controls */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#161A23] w-fit">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-white dark:bg-[#232938] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {filteredExplorePhotos.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-[#2A303E] p-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {isId ? 'Belum ada foto pada kategori ini.' : 'No photos in this category yet.'}
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('Semua')}
                  className="text-xs font-semibold text-[#E11D48] hover:underline cursor-pointer"
                >
                  {isId ? 'Tampilkan semua foto' : 'Show all photos'}
                </button>
              </div>
            ) : (
              renderMasonryGrid(filteredExplorePhotos)
            )}
          </div>
        )}

        {/* VIEW 2: CURATED BOARDS */}
        {route.preset === 'photo-boards' && (
          <div className="space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-[#232732] pb-5">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {activeBoard ? activeBoard.title : isId ? 'Papan Inspirasi Anda' : 'Your Visual Boards'}
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {activeBoard
                    ? activeBoard.description
                    : isId
                    ? 'Kelompokkan pin foto dari komunitas maupun pencarian internet ke dalam koleksi terkurasi.'
                    : 'Organize saved community and web photos into curated moodboards.'}
                </p>
              </div>

              {activeBoard ? (
                <div className="flex flex-wrap items-center gap-2.5">
                  <CollabWorkspaceBar
                    collab={boardCollab}
                    kind="board"
                    accent="photo"
                    lang={lang}
                    onOpenShareModal={() => setBoardShareModalOpen(true)}
                    onOpenCommentsDrawer={() => setBoardCommentsDrawerOpen(true)}
                  />
                  <button
                    type="button"
                    data-testid="photo-board-versions-btn"
                    onClick={() => {
                      setBoardVersionsOpen(true);
                      void loadBoardVersions(activeBoard.id);
                    }}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#E11D48] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <History className="w-3.5 h-3.5 text-[#E11D48]" />
                    <span>{isId ? 'Riwayat Versi' : 'Version History'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(buildPhotoPath('boards', null, isNativePhotoHost))}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    {isId ? '← Semua Papan' : '← All Boards'}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleCreateBoard} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newBoardTitle}
                    onChange={(e) => setNewBoardTitle(e.target.value)}
                    placeholder={isId ? 'Nama papan baru...' : 'New board title...'}
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#141821] text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3.5 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>{isId ? 'Buat Papan' : 'Create Board'}</span>
                  </button>
                </form>
              )}
            </div>

            {boardError && (
              <p role="alert" className="text-xs font-medium text-red-600">
                {boardError}
              </p>
            )}

            {activeBoard ? (
              boardCollab.connectionState === 'denied' && !boardCollab.access.allowed ? (
                <CollabAccessGateOverlay collab={boardCollab} lang={lang} onOpenAuth={onOpenAuth} />
              ) : (
                <div
                  className="relative"
                  onPointerMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const xPct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
                    const yPct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
                    boardCollab.sendCursorMove(xPct, yPct, true, focusedBoardPhoto?.id || null);
                  }}
                  onPointerLeave={() => boardCollab.sendCursorMove(0, 0, false, null)}
                >
                  <CollabCursorsOverlay peers={boardCollab.remotePeers} />
                  {(() => {
                    const boardPhotos = photos.filter((p) => activeBoard.pinIds.includes(p.id));
                    return boardPhotos.length > 0 ? (
                      renderMasonryGrid(boardPhotos, true)
                    ) : (
                      <p className="text-sm text-slate-500 py-10 text-center">
                        {isId
                          ? 'Papan ini masih kosong. Simpan foto dari Jelajah atau Cari Web.'
                          : 'This board is empty. Save pins from Explore or Web Search.'}
                      </p>
                    );
                  })()}
                </div>
              )
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {boards.map((board) => {
                  const previewItems = photos.filter((p) => board.pinIds.includes(p.id)).slice(0, 3);
                  return (
                    <button
                      key={board.id}
                      type="button"
                      onClick={() => onNavigate(buildPhotoPath('boards', board.slug, isNativePhotoHost))}
                      className="text-left rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden hover:border-[#E11D48] transition-colors cursor-pointer"
                    >
                      <div className="grid grid-cols-3 gap-0.5 h-44 bg-slate-100 dark:bg-[#181C26]">
                        {[0, 1, 2].map((idx) => (
                          <div key={idx} className="bg-slate-200 dark:bg-[#1E232E] overflow-hidden">
                            {previewItems[idx] ? (
                              <img
                                src={previewItems[idx].thumbnailUrl}
                                alt={previewItems[idx].title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-400">
                                <ImageIcon className="w-5 h-5 opacity-40" />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="p-4 space-y-1">
                        <h2 className="font-display font-bold text-base text-slate-900 dark:text-white">
                          {board.title}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {board.pinIds.length} {isId ? 'pin tersimpan' : 'saved pins'} · {board.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* VIEW 3: MULTI-SOURCE INTERNET PHOTO SEARCH (PINTEREST + WIKIMEDIA + OPENVERSE + COMMUNITY) */}
        {route.preset === 'photo-search' && (
          <div className="space-y-6">
            <div className="space-y-4 border-b border-slate-200 dark:border-[#232732] pb-6">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {isId ? 'Pencarian Foto Lintas Internet' : 'Internet Photo Discovery Search'}
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  {isId
                    ? 'Temukan inspirasi foto dari Pinterest, Wikimedia Commons, Openverse (Creative Commons), dan galeri komunitas VZ Photo dalam satu pencarian.'
                    : 'Search visual inspiration across Pinterest, Wikimedia Commons, Openverse (Creative Commons), and the VZ Photo community.'}
                </p>
              </div>

              <form onSubmit={handleHeaderSearchSubmit} className="flex flex-col sm:flex-row gap-2.5 max-w-3xl">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isId ? 'Ketik kata kunci (misal: arsitektur, kopi, bromo, vinyl)...' : 'Search keywords (e.g. architecture, coffee, mountains, vinyl)...'}
                  className="flex-1 h-11 px-4 rounded-xl border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#141821] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#E11D48]/35"
                />
                <button
                  type="submit"
                  className="h-11 px-5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  <span>{isId ? 'Cari Foto' : 'Search Photos'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-[#161A23]">
                  {(
                    [
                      ['all', isId ? 'Semua Sumber' : 'All Sources'],
                      ['pinterest', 'Pinterest'],
                      ['wikimedia', 'Wikimedia'],
                      ['openverse', 'Openverse'],
                      ['community', isId ? 'Komunitas' : 'Community'],
                    ] as Array<[PhotoSearchSource, string]>
                  ).map(([srcKey, label]) => (
                    <button
                      key={srcKey}
                      type="button"
                      onClick={() => {
                        setSearchSource(srcKey);
                        runWebPhotoSearch(searchQuery.trim() || 'arsitektur', srcKey);
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        searchSource === srcKey
                          ? 'bg-white dark:bg-[#232938] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {externalSearchUrl && (
                  <a
                    href={externalSearchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#E11D48] inline-flex items-center gap-1"
                  >
                    <span>{isId ? 'Buka pencarian langsung di Pinterest' : 'Open query on Pinterest'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>

            {searchLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-64 rounded-2xl bg-slate-100 dark:bg-[#161A23] animate-pulse"
                  />
                ))}
              </div>
            ) : searchResults.length === 0 ? (
              <p className="text-sm text-slate-500 py-10 text-center">
                {isId ? 'Tidak ada hasil ditemukan. Coba kata kunci lain.' : 'No photos found. Try another keyword.'}
              </p>
            ) : (
              renderMasonryGrid(searchResults)
            )}
          </div>
        )}

        {/* VIEW 4: IMGUR-STYLE PUBLIC IMAGE HOSTING UPLOADER */}
        {route.preset === 'photo-upload' && (
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="space-y-1.5 border-b border-slate-200 dark:border-[#232732] pb-5">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {isId ? 'Hosting Tautan Gambar Publik Cepat' : 'Fast Public Image Link Hosting'}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {isId
                  ? 'Unggah PNG, JPG, WebP, atau AVIF untuk mendapatkan tautan langsung, Markdown, HTML, BBCode, dan kode QR instan.'
                  : 'Upload PNG, JPG, WebP, or AVIF to generate instant direct links, Markdown, HTML, BBCode, and a shareable QR code.'}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleUploadHostedPhoto}
                className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 space-y-4"
              >
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleSelectUploadFile(e.dataTransfer.files?.[0]);
                  }}
                  className="rounded-xl border-2 border-dashed border-slate-300 dark:border-[#2A303E] p-6 text-center space-y-3 bg-slate-50/70 dark:bg-[#0E1117]"
                >
                  {uploadPreviewUrl ? (
                    <img
                      src={uploadPreviewUrl}
                      alt="Pratinjau unggahan"
                      className="max-h-56 mx-auto rounded-lg object-contain"
                    />
                  ) : (
                    <Upload className="w-8 h-8 text-slate-400 mx-auto" />
                  )}
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-sm font-semibold text-[#E11D48] hover:underline cursor-pointer"
                    >
                      {uploadPreviewUrl
                        ? isId
                          ? 'Ganti berkas gambar'
                          : 'Choose another image'
                        : isId
                        ? 'Pilih atau jatuhkan gambar di sini'
                        : 'Select or drop an image here'}
                    </button>
                    <p className="text-xs text-slate-500">PNG · JPG · WebP · AVIF · Maks. 15 MB</p>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleSelectUploadFile(e.target.files?.[0])}
                    className="hidden"
                  />
                </div>

                <div>
                  <label htmlFor="upload-title" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {isId ? 'Judul Gambar' : 'Image Title'}
                  </label>
                  <input
                    id="upload-title"
                    type="text"
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder={isId ? 'contoh: Dokumentasi Senja Bandung' : 'e.g. Dusk over Bandung'}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-sm text-slate-900 dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isId ? 'Format Keluaran' : 'Output Format'}
                    <select
                      value={uploadFormat}
                      onChange={(e) => setUploadFormat(e.target.value as 'WEBP' | 'PNG' | 'JPG')}
                      className="mt-1 w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white"
                    >
                      <option value="WEBP">WebP (Hemat & Cepat)</option>
                      <option value="PNG">PNG (Lossless)</option>
                      <option value="JPG">JPG (Kompatibel Luas)</option>
                    </select>
                  </label>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isId ? 'Kategori' : 'Category'}
                    <select
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value)}
                      className="mt-1 w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#0E1117] text-xs text-slate-900 dark:text-white"
                    >
                      {categories.filter((c) => c !== 'Semua').map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block text-xs text-slate-600 dark:text-slate-300">
                  {isId ? 'Kualitas Kompresi:' : 'Compression Quality:'}{' '}
                  <span className="font-mono tabular-nums">{uploadQuality}%</span>
                  <input
                    type="range"
                    min={50}
                    max={100}
                    value={uploadQuality}
                    onChange={(e) => setUploadQuality(Number(e.target.value))}
                    className="w-full accent-[#E11D48] mt-1"
                  />
                </label>

                {uploadError && (
                  <p role="alert" className="text-xs font-medium text-red-600">
                    {uploadError}
                  </p>
                )}

                <TurnstileManagedWidget
                  action="photo-upload"
                  mode={photoUploadTurnstileMode}
                  resetTrigger={uploadTurnstileReset}
                  onTokenChange={setUploadTurnstileToken}
                  lang={lang}
                  compact
                />

                <button
                  type="submit"
                  disabled={uploadBusy}
                  className="w-full h-11 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isPhotoUploadLocked ? <Lock className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>
                    {uploadBusy
                      ? isId
                        ? 'Mengunggah...'
                        : 'Uploading...'
                      : isId
                      ? 'Unggah & Buat Tautan Publik'
                      : 'Upload & Generate Public Links'}
                  </span>
                </button>
              </form>

              {/* Result Embed Codes Box */}
              <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 space-y-4">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {isId ? 'Tautan & Kode Semat' : 'Direct Links & Embed Codes'}
                </h2>

                {uploadedResult ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <img
                        src={uploadedResult.qrDataUrl}
                        alt="QR Code tautan foto"
                        className="w-24 h-24 rounded-lg border border-slate-200 bg-white p-1"
                      />
                      <div className="text-xs space-y-1">
                        <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {isId ? 'Gambar siap dibagikan!' : 'Image ready to share!'}
                        </p>
                        <p className="text-slate-500">
                          {uploadedResult.item.width}×{uploadedResult.item.height} · {uploadedResult.item.format}
                        </p>
                      </div>
                    </div>

                    {(
                      [
                        ['direct', 'Direct Link', uploadedResult.directUrl],
                        ['markdown', 'Markdown', `![${uploadedResult.item.title}](${uploadedResult.directUrl})`],
                        ['html', 'HTML', `<img src="${uploadedResult.directUrl}" alt="${uploadedResult.item.title}" />`],
                        ['bbcode', 'BBCode', `[img]${uploadedResult.directUrl}[/img]`],
                      ] as const
                    ).map(([k, lbl, val]) => (
                      <div key={k} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>{lbl}</span>
                          <button
                            type="button"
                            onClick={() => copyText(k, val)}
                            className="text-[#E11D48] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedField === k ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedField === k ? (isId ? 'Disalin' : 'Copied') : isId ? 'Salin' : 'Copy'}</span>
                          </button>
                        </div>
                        <input
                          readOnly
                          value={val}
                          className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0E1117] font-mono text-[11px] text-slate-700 dark:text-slate-300"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {isId
                      ? 'Setelah gambar diunggah, tautan langsung, Markdown, HTML, BBCode, serta QR code akan muncul di sini.'
                      : 'Once uploaded, your direct URL, Markdown, HTML, BBCode, and QR code will appear here.'}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Fullscreen Lightbox Detail Modal */}
      {activePhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activePhoto.title}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-5xl max-h-[92vh] rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] overflow-hidden grid grid-cols-1 lg:grid-cols-12 shadow-2xl">
            <div className="lg:col-span-7 bg-[#090B10] flex items-center justify-center p-4 relative min-h-[280px]">
              <img
                src={activePhoto.imageUrl}
                alt={activePhoto.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[75vh] object-contain rounded-lg"
              />
            </div>

            <div className="lg:col-span-5 p-6 flex flex-col justify-between gap-5 overflow-y-auto">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {activePhoto.title}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {activePhoto.authorName} · {activePhoto.category} · {activePhoto.width}×{activePhoto.height} px
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closePhotoLightbox}
                    aria-label={isId ? 'Tutup pratinjau foto' : 'Close photo viewer'}
                    className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1E232E] cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {activePhoto.description}
                </p>

                {activePhoto.exifSummary && (
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {activePhoto.exifSummary}
                  </p>
                )}

                {/* Save to Board */}
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#1E232E]">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {isId ? 'Simpan ke Papan Inspirasi' : 'Save to Board'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {boards.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => handleSavePinToBoard(activePhoto, b.id)}
                        className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] hover:border-[#E11D48] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Bookmark className="w-3.5 h-3.5 text-[#E11D48]" />
                        <span>{b.title}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Edit Photo Details & Metadata Version History */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-[#1E232E]">
                  <button
                    type="button"
                    onClick={() => setPhotoMetaEditOpen((prev) => !prev)}
                    className="text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-[#E11D48] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>
                      {isId ? 'Sunting Info & Riwayat Metadata' : 'Edit Info & Metadata History'}
                      {photoMetaRevisions.length > 0 ? ` (${photoMetaRevisions.length})` : ''}
                    </span>
                  </button>

                  {photoMetaEditOpen && (
                    <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0E1117] p-3 space-y-3">
                      <form onSubmit={handleSavePhotoMetadata} className="space-y-2">
                        <input
                          type="text"
                          value={photoEditTitle}
                          onChange={(e) => setPhotoEditTitle(e.target.value)}
                          placeholder={isId ? 'Judul foto...' : 'Photo title...'}
                          className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs text-slate-900 dark:text-white"
                        />
                        <textarea
                          rows={2}
                          value={photoEditDesc}
                          onChange={(e) => setPhotoEditDesc(e.target.value)}
                          placeholder={isId ? 'Deskripsi...' : 'Description...'}
                          className="w-full p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs text-slate-900 dark:text-white"
                        />
                        <div className="flex items-center gap-2">
                          <select
                            value={photoEditCategory}
                            onChange={(e) => setPhotoEditCategory(e.target.value)}
                            className="flex-1 h-8 px-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#13161C] text-xs text-slate-900 dark:text-white"
                          >
                            {categories.filter((c) => c !== 'Semua').map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            disabled={photoMetaBusy}
                            className="h-8 px-3 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            {isId ? 'Simpan Info' : 'Save Info'}
                          </button>
                        </div>
                      </form>

                      {photoMetaRevisions.length > 0 && (
                        <ul className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-[#232732] max-h-36 overflow-y-auto">
                          {photoMetaRevisions.map((rev, idx) => (
                            <li
                              key={`${rev.revision}-${rev.payloadHash}`}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="truncate text-slate-600 dark:text-slate-300 tabular-nums">
                                <strong className="font-mono">v{rev.revision}</strong> · {rev.summaryNote}
                              </span>
                              {idx > 0 ? (
                                <button
                                  type="button"
                                  disabled={photoMetaBusy}
                                  onClick={() => void handleRestorePhotoMetadata(activePhoto.id, rev.revision)}
                                  className="text-[#E11D48] hover:underline font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>{isId ? 'Pulihkan' : 'Restore'}</span>
                                </button>
                              ) : (
                                <span className="text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
                                  {isId ? 'Aktif' : 'Current'}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                {/* Direct Link & Embed Copy */}
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#1E232E]">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {isId ? 'Bagikan & Sematkan' : 'Share & Embed'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => copyText('lb-url', activePhoto.imageUrl)}
                      className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedField === 'lb-url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedField === 'lb-url' ? (isId ? 'Disalin' : 'Copied') : 'Direct URL'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        copyText('lb-md', `![${activePhoto.title}](${activePhoto.imageUrl})`)
                      }
                      className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedField === 'lb-md' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>Markdown</span>
                    </button>
                    <a
                      href={activePhoto.imageUrl}
                      download={`${activePhoto.slug}.jpg`}
                      className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isId ? 'Unduh' : 'Download'}</span>
                    </a>
                  </div>
                </div>
              </div>

              {activePhoto.sourcePageUrl && (
                <a
                  href={activePhoto.sourcePageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-slate-500 hover:text-[#E11D48] inline-flex items-center gap-1"
                >
                  <span>{isId ? 'Lihat sumber asli' : 'View original source'}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Real-Time Board Collaboration Modals & Overlays (Active Board only) */}
      {route.preset === 'photo-boards' && activeBoardSlug && (
        <>
          <CollabAccessGateOverlay collab={boardCollab} lang={lang} onOpenAuth={onOpenAuth} />
          <CollabShareAccessModal
            isOpen={boardShareModalOpen}
            onClose={() => setBoardShareModalOpen(false)}
            collab={boardCollab}
            kind="board"
            slug={activeBoardSlug}
            lang={lang}
            isNativePhotoHost={isNativePhotoHost}
          />
          <CollabCommentsDrawer
            isOpen={boardCommentsDrawerOpen}
            onClose={() => setBoardCommentsDrawerOpen(false)}
            collab={boardCollab}
            lang={lang}
            defaultAnchor={{
              kind: 'board',
              photoId: focusedBoardPhoto?.id,
              photoTitle: focusedBoardPhoto?.title,
            }}
            anchorLabel={
              focusedBoardPhoto
                ? `${isId ? 'Foto' : 'Photo'}: ${focusedBoardPhoto.title}`
                : activeBoard?.title || (isId ? 'Papan Kurasi' : 'Board')
            }
            onJumpToAnchor={handleBoardJumpToAnchor}
          />
          {activeBoard && (
            <PhotoVersionHistoryModal
              isOpen={boardVersionsOpen}
              onClose={() => setBoardVersionsOpen(false)}
              title={activeBoard.title}
              lang={lang}
              revisions={boardRevisions}
              storageStats={boardStorageStats}
              loading={boardVersionsLoading}
              onCreateSnapshot={(note) => handleCreateBoardSnapshot(activeBoard.id, note)}
              onRestoreRevision={(rev) => handleRestoreBoardVersion(activeBoard.id, rev)}
            />
          )}
        </>
      )}

      {/* Quiet Standalone Footer */}
      <footer className="border-t border-slate-200 dark:border-[#232732] mt-12 py-6 px-4 sm:px-6 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p>VZ Photo · photo.vz.gay · PT Galeri Langkah Bahagia Yuwana (galbay)</p>
          <p>{isId ? 'Papan inspirasi visual, pencarian foto web & hosting gambar publik.' : 'Visual inspiration boards, web photo search & public image hosting.'}</p>
        </div>
      </footer>
    </div>
  );
};
