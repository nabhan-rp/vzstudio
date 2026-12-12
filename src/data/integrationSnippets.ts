export type PublicApiLangId = 'curl' | 'typescript' | 'python' | 'php' | 'webhook';

export interface PublicApiEndpointSpec {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  auth: 'Publik' | 'Bearer / Opsional';
  summary: { id: string; en: string };
}

export interface PublicApiCodeExample {
  id: PublicApiLangId;
  label: string;
  fileName: string;
  summary: { id: string; en: string };
  code: string;
}

export const PUBLIC_API_ENDPOINTS: PublicApiEndpointSpec[] = [
  {
    method: 'GET',
    path: '/api/v1/formats',
    auth: 'Publik',
    summary: {
      id: 'Mengambil katalog 286 format lintas 12 kategori (termasuk Adobe & Corel) beserta target konversi yang didukung.',
      en: 'Returns the 286-format catalog across 12 categories (including Adobe & Corel) and supported output targets.',
    },
  },
  {
    method: 'POST',
    path: '/api/v1/convert/jobs',
    auth: 'Bearer / Opsional',
    summary: {
      id: 'Membuat tugas konversi baru (mendukung ocrEnabled, ocrMode, ocrPdfSubMode, ocrCopyProtectionPin, mediaSplitEnabled, dan webhookUrl).',
      en: 'Creates a new conversion job (supports ocrEnabled, ocrMode, ocrPdfSubMode, ocrCopyProtectionPin, mediaSplitEnabled, and webhookUrl).',
    },
  },
  {
    method: 'GET',
    path: '/api/v1/convert/jobs',
    auth: 'Bearer / Opsional',
    summary: {
      id: 'Menampilkan daftar riwayat tugas konversi terbaru beserta status dan waktu kedaluwarsa 3 jam.',
      en: 'Lists recent conversion jobs along with processing status and 3-hour expiry timestamps.',
    },
  },
  {
    method: 'GET',
    path: '/api/v1/convert/jobs/:id',
    auth: 'Bearer / Opsional',
    summary: {
      id: 'Memeriksa status detail satu job berdasarkan ID (queued, processing, completed, failed).',
      en: 'Fetches detailed status for a single job by ID (queued, processing, completed, failed).',
    },
  },
  {
    method: 'DELETE',
    path: '/api/v1/convert/jobs/:id',
    auth: 'Bearer / Opsional',
    summary: {
      id: 'Menghapus metadata tugas konversi lebih awal sebelum batas auto-hapus 3 jam.',
      en: 'Deletes a job record immediately prior to the automatic 3-hour retention window.',
    },
  },
  {
    method: 'GET',
    path: '/api/v1/capabilities',
    auth: 'Publik',
    summary: {
      id: 'Informasi versi API, kebijakan retensi 180 menit (3 jam), jumlah format, dan dukungan OCR.',
      en: 'Returns API version, 180-minute (3-hour) retention policy, supported format count, and OCR metadata.',
    },
  },
];

export const PUBLIC_API_EXAMPLES: PublicApiCodeExample[] = [
  {
    id: 'curl',
    label: 'cURL',
    fileName: 'create-job.sh',
    summary: {
      id: 'Kirim permintaan konversi dokumen dengan OCR opsional langsung dari terminal.',
      en: 'Create a document conversion job with optional OCR straight from the command line.',
    },
    code: `curl -X POST "https://convert.vz.gay/api/v1/convert/jobs" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_API_TOKEN" \\
  -d '{
    "inputFileName": "laporan-tahunan.pdf",
    "sourceFormat": "pdf",
    "targetFormat": "docx",
    "ocrEnabled": true,
    "ocrLanguage": "ind+eng"
  }'`,
  },
  {
    id: 'typescript',
    label: 'TypeScript / Node.js',
    fileName: 'vzConvertClient.ts',
    summary: {
      id: 'Gunakan Fetch API standar (Node 18+, Bun, Deno, atau browser modern) tanpa dependensi tambahan.',
      en: 'Use the standard Fetch API (Node 18+, Bun, Deno, or modern browsers) with zero dependencies.',
    },
    code: `export interface ConvertJobPayload {
  inputFileName: string;
  sourceFormat: string;
  targetFormat: string;
  ocrEnabled?: boolean;
  ocrLanguage?: 'ind+eng' | 'ind' | 'eng' | 'jpn' | 'ara' | 'chi_sim';
}

export async function createConversionJob(
  payload: ConvertJobPayload,
  apiToken: string
) {
  const response = await fetch('https://convert.vz.gay/api/v1/convert/jobs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: \`Bearer \${apiToken}\`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(\`VZ Convert API error (\${response.status})\`);
  }

  return response.json();
}`,
  },
  {
    id: 'python',
    label: 'Python',
    fileName: 'convert_client.py',
    summary: {
      id: 'Integrasi cepat pada backend Python (FastAPI, Django, atau skrip otomasi) memakai requests.',
      en: 'Quick integration for Python backends (FastAPI, Django, or automation scripts) using requests.',
    },
    code: `import requests

API_URL = "https://convert.vz.gay/api/v1/convert/jobs"
API_TOKEN = "YOUR_API_TOKEN"

response = requests.post(
    API_URL,
    headers={
        "Authorization": f"Bearer {API_TOKEN}",
        "Content-Type": "application/json",
    },
    json={
        "inputFileName": "presentasi-produk.pptx",
        "sourceFormat": "pptx",
        "targetFormat": "pdf",
        "ocrEnabled": True,
        "ocrLanguage": "ind+eng",
    },
    timeout=30,
)
response.raise_for_status()
job = response.json()
print("Job ID:", job["job"]["id"], "Status:", job["job"]["status"])`,
  },
  {
    id: 'php',
    label: 'PHP (cURL)',
    fileName: 'vz_convert_client.php.txt',
    summary: {
      id: 'Contoh pemanggilan REST API v1 dari aplikasi PHP / Laravel dengan cURL bawaan.',
      en: 'Call REST API v1 from PHP or Laravel applications using built-in cURL.',
    },
    code: `<?php
$payload = json_encode([
    'inputFileName' => 'invoice-2026.docx',
    'sourceFormat'  => 'docx',
    'targetFormat'  => 'pdf',
    'ocrEnabled'    => false,
]);

$ch = curl_init('https://convert.vz.gay/api/v1/convert/jobs');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER     => [
        'Content-Type: application/json',
        'Authorization: Bearer YOUR_API_TOKEN',
    ],
    CURLOPT_POSTFIELDS     => $payload,
]);

$result = curl_exec($ch);
curl_close($ch);
echo $result;`,
  },
  {
    id: 'webhook',
    label: 'Webhook HMAC',
    fileName: 'verifyWebhook.ts',
    summary: {
      id: 'Verifikasi tanda tangan HMAC-SHA256 pada header X-VZ-Signature sebelum memproses notifikasi job selesai.',
      en: 'Verify the HMAC-SHA256 signature on the X-VZ-Signature header before acting on completion callbacks.',
    },
    code: `import crypto from 'node:crypto';

export function verifyVzWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  webhookSecret: string
): boolean {
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}`,
  },
];
