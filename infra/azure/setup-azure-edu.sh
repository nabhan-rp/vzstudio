#!/usr/bin/env bash
# ==============================================================================
# VZ Convert (convert.vz.gay) — Azure for Students ($100) Automated Provisioning
# Deploys 4 Consumption Container Apps (minReplicas: 0) pulling from free GHCR,
# configures a $1/month Cost Budget Guardrail, and prints Wrangler secret commands.
# ==============================================================================
set -euo pipefail

GITHUB_OWNER="${GITHUB_OWNER:-nabhan-rp}"
GITHUB_REPO="${GITHUB_REPO:-vzconvert}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
# Azure for Students (sys.regionrestriction) allowed regions:
# indonesiacentral (Jakarta, default), malaysiawest, eastasia, japaneast, indiasouthcentral
AZURE_LOCATION="${AZURE_LOCATION:-indonesiacentral}"
RESOURCE_GROUP="${RESOURCE_GROUP:-rg-vzconvert-hybrid-id}"
ALERT_EMAIL="${ALERT_EMAIL:-}"
GHCR_TOKEN="${GHCR_TOKEN:-}"

case "${AZURE_LOCATION}" in
  indonesiacentral|malaysiawest|japaneast|eastasia|indiasouthcentral)
    ;;
  *)
    echo "Peringatan: Region '${AZURE_LOCATION}' tidak termasuk dalam daftar Azure for Students (sys.regionrestriction)." >&2
    echo "Gunakan salah satu: indonesiacentral (disarankan), malaysiawest, eastasia, japaneast, atau indiasouthcentral." >&2
    exit 1
    ;;
esac

if ! command -v az >/dev/null 2>&1; then
  echo "Error: Azure CLI (az) tidak ditemukan. Instal terlebih dahulu: https://learn.microsoft.com/cli/azure/install-azure-cli" >&2
  exit 1
fi

echo "==> [1/6] Memverifikasi sesi login Azure (Region: ${AZURE_LOCATION})..."
SUBSCRIPTION_ID="$(az account show --query id -o tsv)"
SUBSCRIPTION_NAME="$(az account show --query name -o tsv)"
echo "    Langganan aktif: ${SUBSCRIPTION_NAME} (${SUBSCRIPTION_ID})"

echo "==> [2/6] Mendaftarkan resource provider Microsoft.App & Microsoft.OperationalInsights..."
az provider register --namespace Microsoft.App --wait >/dev/null
az provider register --namespace Microsoft.OperationalInsights --wait >/dev/null

echo "==> [3/6] Membuat Resource Group '${RESOURCE_GROUP}' di region '${AZURE_LOCATION}'..."
az group create --name "${RESOURCE_GROUP}" --location "${AZURE_LOCATION}" --output none

# Generate strong secrets automatically if not supplied via environment
MEDIA_WORKER_SECRET="${MEDIA_WORKER_SECRET:-$(openssl rand -hex 32)}"
CALLBACK_HMAC_SECRET="${CALLBACK_HMAC_SECRET:-$(openssl rand -hex 32)}"

echo "==> [4/6] Men-deploy 4 Azure Container Apps (Consumption · minReplicas: 0 · GHCR tanpa ACR)..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_OUTPUT="$(az deployment group create \
  --resource-group "${RESOURCE_GROUP}" \
  --template-file "${SCRIPT_DIR}/container-apps.bicep" \
  --parameters \
    location="${AZURE_LOCATION}" \
    githubOwner="${GITHUB_OWNER}" \
    githubRepo="${GITHUB_REPO}" \
    imageTag="${IMAGE_TAG}" \
    mediaWorkerSecret="${MEDIA_WORKER_SECRET}" \
    callbackHmacSecret="${CALLBACK_HMAC_SECRET}" \
    ghcrToken="${GHCR_TOKEN}" \
  --query "properties.outputs" \
  -o json)"

MEDIA_URL="$(echo "${DEPLOY_OUTPUT}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.mediaWorkerUrl.value)")"
NICHE_URL="$(echo "${DEPLOY_OUTPUT}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.nicheWorkerUrl.value)")"
OFFICE_URL="$(echo "${DEPLOY_OUTPUT}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.officeWorkerUrl.value)")"
ASSET_URL="$(echo "${DEPLOY_OUTPUT}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.assetWorkerUrl.value)")"

echo "==> [5/6] Memasang Azure Cost Management Budget Alert (\$1/bulan)..."
START_DATE="$(date -u +%Y-%m-01)"
END_DATE="$(date -u -d '+1 year' +%Y-%m-01 2>/dev/null || date -u -v+1y +%Y-%m-01)"
if [[ -n "${ALERT_EMAIL}" ]]; then
  az consumption budget create \
    --budget-name "vzconvert-edu-1usd-guard" \
    --amount 1 \
    --category Cost \
    --time-grain Monthly \
    --start-date "${START_DATE}" \
    --end-date "${END_DATE}" \
    --resource-group "${RESOURCE_GROUP}" \
    --output none || echo "    (Info: Pasang Budget Alert \$1 manual di portal Cost Management jika CLI budget belum tersedia di tenant Edu.)"
else
  echo "    Lewati budget CLI (set ALERT_EMAIL=you@vz.gay untuk mengaktifkan otomatis)."
fi

echo "==> [6/6] Selesai! Jalankan perintah berikut untuk menghubungkan Cloudflare Worker:"
cat <<EOF

# 1. Simpan URL endpoint Azure Container Apps ke Cloudflare Worker Secrets (HTTPS only):
printf '%s' '${MEDIA_URL}' | wrangler secret put MEDIA_WORKER_URL
printf '%s' '${NICHE_URL}' | wrangler secret put AZURE_NICHE_WORKER_URL
printf '%s' '${OFFICE_URL}' | wrangler secret put AZURE_OFFICE_WORKER_URL
printf '%s' '${ASSET_URL}' | wrangler secret put AZURE_ASSET_WORKER_URL

# 2. Simpan Shared Bearer & Callback HMAC Secret yang sama dengan Azure Container Apps:
#    (Nilai secret dicetak hanya sekali pada sesi terminal ini — jangan commit ke Git!)
wrangler secret put MEDIA_WORKER_SECRET
wrangler secret put CALLBACK_HMAC_SECRET

# 3. Verifikasi kesehatan 4 Azure Container Apps (v0.8.0: /split, /merge, /merge-archive, 2-Mode OCR PDF, Adobe/Corel):
curl -fsS '${MEDIA_URL}/health' && echo " (media OK)"
curl -fsS '${NICHE_URL}/health' && echo " (niche OK)"
curl -fsS '${OFFICE_URL}/health' && echo " (office OK)"
curl -fsS '${ASSET_URL}/health' && echo " (asset OK)"

# Catatan keamanan & mode pengujian 50:50 Round-Robin:
# - MEDIA_WORKER_SECRET telah di-inject ke keempat Azure Container Apps Secrets.
# - Untuk menguji Azure secara seimbang 50:50 di seluruh 4 pool (media, office, asset, niche),
#   pastikan wrangler.toml menyetel: FFMPEG_ROUTING_MODE = "auto_rotate_hybrid"
# - Jika Anda menyetel MEDIA_WORKER_SECRET sendiri sebelum menjalankan skrip ini, gunakan nilai yang sama pada wrangler.
EOF
