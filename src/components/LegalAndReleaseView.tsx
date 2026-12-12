import React, { useState } from 'react';
import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { APP_VERSION, CHANGELOG_ENTRIES, LEGAL_CONTACTS } from '../data/i18n';
import type { Language } from '../types/converter';

type LegalTab = 'privacy' | 'terms' | 'storage' | 'abuse' | 'changelog';

interface LegalAndReleaseViewProps {
  lang: Language;
}

export const LegalAndReleaseView: React.FC<LegalAndReleaseViewProps> = ({ lang }) => {
  const [tab, setTab] = useState<LegalTab>('privacy');
  const [category, setCategory] = useState('dmca');
  const [reporterEmail, setReporterEmail] = useState('');
  const [referenceUrl, setReferenceUrl] = useState('https://convert.vz.gay/');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<{ ok: boolean; message: string } | null>(null);

  const handleAbuseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitResult(null);
    try {
      const res = await fetch('/api/v1/legal/abuse-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, reporterEmail, referenceUrl, details }),
      });
      const json = (await res.json()) as { ok?: boolean; ticketId?: string; message?: string; error?: string };
      if (!res.ok) {
        setSubmitResult({ ok: false, message: json.error || 'Gagal mengirim laporan.' });
      } else {
        setSubmitResult({
          ok: true,
          message: `Tiket ${json.ticketId} tercatat dan diteruskan ke ${LEGAL_CONTACTS.abuse}.`,
        });
        setDetails('');
      }
    } catch {
      setSubmitResult({ ok: false, message: 'Tidak dapat menghubungi server pelaporan.' });
    } finally {
      setSubmitting(false);
    }
  };

  const tabs: Array<{ id: LegalTab; label: { id: string; en: string } }> = [
    { id: 'privacy', label: { id: 'Kebijakan Privasi (UU PDP)', en: 'Privacy Policy (UU PDP)' } },
    { id: 'terms', label: { id: 'Syarat & Ketentuan', en: 'Terms of Service' } },
    { id: 'storage', label: { id: 'Penyimpanan & Sub-Prosesor', en: 'Storage & Sub-Processors' } },
    { id: 'abuse', label: { id: 'Lapor Abuse / DMCA', en: 'Report Abuse / DMCA' } },
    { id: 'changelog', label: { id: `Catatan Rilis (${APP_VERSION})`, en: `Release Notes (${APP_VERSION})` } },
  ];

  return (
    <div className="space-y-6">
      <section className="space-y-1.5">
        <p className="font-mono text-xs text-[#2563EB] dark:text-blue-400">
          PT Galeri Langkah Bahagia Yuwana ("galbay") · Republik Indonesia · TLD .gay Compliance
        </p>
        <h1 className="font-display font-bold text-2xl text-slate-900 dark:text-slate-100">
          {lang === 'id' ? 'Legal, Privasi & Catatan Rilis' : 'Legal, Privacy & Releases'}
        </h1>
      </section>

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-[#232732] pb-3">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#232732] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C212B]'
            }`}
          >
            {item.label[lang]}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#13161C] p-6 space-y-4 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        {tab === 'privacy' ? (
          <div className="space-y-3 max-w-3xl">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
              Kebijakan Privasi & Perlindungan Data Pribadi (UU No. 27/2022 UU PDP & UU ITE)
            </h2>
            <p>
              <strong>VZ Convert (convert.vz.gay)</strong> memprioritaskan pemrosesan dokumen, tabel, gambar, dan paket <span className="font-mono">.vz*</span> secara lokal di perangkat pengguna tanpa mengunggah isi berkas ke server kami.
            </p>
            <p>
              Untuk konversi kompleks, media, atau OCR yang diproses melalui Cloud Engine, berkas sementara hanya disimpan selama proses berlangsung di penyimpanan sementara terenkripsi dengan <strong>retensi dinamis berjenjang</strong>: <strong>1 jam (60 menit)</strong> untuk berkas ringan (Dokumen, PDF, Gambar, E-book ≤ 25 MB) dan <strong>maksimal 3 jam (180 menit)</strong> untuk berkas berat (Video, Audio, Arsip, RAW, CAD, atau ukuran &gt; 25 MB) agar aman diunduh pada koneksi lambat. Pengguna juga dapat mengklik <strong>Hapus Permanen</strong> kapan saja untuk langsung menghapus berkas dan mencabut tautan berbaginya seketika setelah mengunduh. Kami tidak pernah menjual, menambang, atau melatih model AI menggunakan berkas pengguna.
            </p>
            <p className="font-mono text-xs text-slate-500">
              Kontak DPO / Privasi: {LEGAL_CONTACTS.privacy} · Hukum: {LEGAL_CONTACTS.legal}
            </p>
          </div>
        ) : null}

        {tab === 'terms' ? (
          <div className="space-y-3 max-w-3xl">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
              Syarat & Ketentuan Penggunaan Layanan
            </h2>
            <p>
              Layanan ini dioperasikan oleh <strong>PT Galeri Langkah Bahagia Yuwana ("galbay")</strong> di bawah yurisdiksi Republik Indonesia dan mematuhi Kebijakan Hak Cipta, Anti-Malware, serta Kebijakan Anti-Kebencian registri TLD <span className="font-mono">.gay</span>.
            </p>
            <p>
              Pengguna dilarang mengunggah berkas berbahaya (zip bomb, malware, konten melanggar hukum atau hak cipta). Mesin konversi menerapkan sanitasi Anti-Zip-Slip, pembatasan rasio dekompresi, dan rate-limiting otomatis.
            </p>
          </div>
        ) : null}

        {tab === 'storage' ? (
          <div className="space-y-3 max-w-3xl">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100">
              Penyimpanan Sementara Berjenjang (1 Jam / 3 Jam) &amp; Sub-Prosesor Infrastruktur
            </h2>
            <ul className="list-disc pl-5 space-y-2 text-sm">
              <li><strong>Jaringan Edge &amp; Penyimpanan Sementara Terenkripsi</strong> — Distribusi global terenkripsi, komputasi terisolasi, penghapusan otomatis berjenjang (1 jam untuk berkas ringan ≤ 25 MB; 3 jam untuk media/arsip besar &gt; 25 MB), tombol <strong>Hapus Permanen</strong> instan untuk pengguna, serta proteksi DDoS &amp; WAF.</li>
              <li><strong>Akun VZ (accounts.vz.gay &amp; myaccount.vz.gay)</strong> — Autentikasi terpusat ekosistem vz.gay berbasis OIDC PKCE (S256) dengan pengelolaan profil terpadu di <span className="font-mono">myaccount.vz.gay</span>.</li>
              <li><strong>Penyedia Komputasi Cloud Terisolasi</strong> — Node pemrosesan sementara (ephemeral) khusus untuk transcode video/audio dan OCR berat tanpa penyimpanan permanen.</li>
            </ul>
          </div>
        ) : null}

        {tab === 'abuse' ? (
          <form onSubmit={handleAbuseSubmit} className="space-y-4 max-w-xl">
            <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              <h2 className="font-display font-bold text-lg">
                Formulir Pelaporan Abuse, Keamanan & DMCA
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Laporan akan dicatat dan diarahkan ke tim kepatuhan <span className="font-mono">{LEGAL_CONTACTS.abuse}</span>.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium">Kategori Laporan</span>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24]"
                >
                  <option value="dmca">Pelanggaran Hak Cipta / DMCA</option>
                  <option value="security">Kerentanan Keamanan / Malware</option>
                  <option value="privacy">Permintaan Penghapusan Data (UU PDP)</option>
                  <option value="tld-policy">Pelanggaran Kebijakan TLD .gay</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-medium">Email Pelapor</span>
                <input
                  type="email"
                  required
                  value={reporterEmail}
                  onChange={(e) => setReporterEmail(e.target.value)}
                  placeholder="nama@domain.com"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24]"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium">URL atau Job ID Referensi</span>
              <input
                type="text"
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24] font-mono"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium">Detail Laporan</span>
              <textarea
                rows={4}
                required
                minLength={10}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Jelaskan kronologi, bukti, atau tautan terkait..."
                className="w-full p-3 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#181C24]"
              />
            </label>

            {submitResult ? (
              <div
                className={`flex items-center gap-2 text-xs font-medium ${
                  submitResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                }`}
              >
                {submitResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : null}
                <span>{submitResult.message}</span>
              </div>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>Kirim Laporan</span>
            </button>
          </form>
        ) : null}

        {tab === 'changelog' ? (
          <div className="space-y-5 max-w-3xl">
            {CHANGELOG_ENTRIES.map((release) => (
              <div key={release.version} className="space-y-2.5">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-sm font-bold text-[#2563EB] dark:text-blue-400">
                    {release.version}
                  </span>
                  <span className="font-mono text-xs text-slate-400">· {release.date}</span>
                </div>
                <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  {release.title[lang]}
                </h2>
                <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                  {release.highlights[lang].map((point, idx) => (
                    <li key={idx}>{point}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
};
