#!/usr/bin/env bash
# ==============================================================================
# VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay)
# Azure for Students ($100) Automated Provisioning (Run directly in Azure Cloud Shell!)
# Deploys 2 Consumption Container Apps (vzstudio-media & vzstudio-asset, minReplicas: 0)
# pulling from free GHCR, configures a $1/month Cost Budget Guardrail, and prints
# exact Cloudflare Dashboard GUI / Secrets values.
# ==============================================================================
set -euo pipefail

GITHUB_OWNER="${GITHUB_OWNER:-nabhan-rp}"
GITHUB_REPO="${GITHUB_REPO:-vzstudio}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
# Azure for Students (sys.regionrestriction) allowed regions:
# indonesiacentral (Jakarta, default), malaysiawest, eastasia, japaneast, indiasouthcentral
AZURE_LOCATION="${AZURE_LOCATION:-indonesiacentral}"
RESOURCE_GROUP="${RESOURCE_GROUP:-rg-vzstudio-hybrid-id}"
NAME_PREFIX="${NAME_PREFIX:-vzstudio}"
R2_CDN_URL="${R2_CDN_URL:-https://studio.vz.cdn.jajanserver.biz.id}"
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
  echo "Error: Azure CLI (az) tidak ditemukan. Jalankan langsung di Azure Cloud Shell (https://shell.azure.com) tanpa instalasi lokal." >&2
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

echo "==> [4/6] Men-deploy 2 VZ Media Studio Container Apps (${NAME_PREFIX}-media & ${NAME_PREFIX}-asset · minReplicas: 0 · GHCR tanpa ACR)..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_OUTPUT="$(az deployment group create \
  --resource-group "${RESOURCE_GROUP}" \
  --template-file "${SCRIPT_DIR}/container-apps.bicep" \
  --parameters \
    location="${AZURE_LOCATION}" \
    githubOwner="${GITHUB_OWNER}" \
    githubRepo="${GITHUB_REPO}" \
    imageTag="${IMAGE_TAG}" \
    namePrefix="${NAME_PREFIX}" \
    r2CdnUrl="${R2_CDN_URL}" \
    mediaWorkerSecret="${MEDIA_WORKER_SECRET}" \
    callbackHmacSecret="${CALLBACK_HMAC_SECRET}" \
    ghcrToken="${GHCR_TOKEN}" \
  --query "properties.outputs" \
  -o json)"

if command -v python3 >/dev/null 2>&1; then
  MEDIA_URL="$(printf '%s' "${DEPLOY_OUTPUT}" | python3 -c "import json,sys; print(json.load(sys.stdin)['mediaWorkerUrl']['value'])")"
  ASSET_URL="$(printf '%s' "${DEPLOY_OUTPUT}" | python3 -c "import json,sys; print(json.load(sys.stdin)['assetWorkerUrl']['value'])")"
else
  MEDIA_URL="$(printf '%s' "${DEPLOY_OUTPUT}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.mediaWorkerUrl.value)")"
  ASSET_URL="$(printf '%s' "${DEPLOY_OUTPUT}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.assetWorkerUrl.value)")"
fi

echo "==> [5/6] Memasang Azure Cost Management Budget Alert (\$1/bulan)..."
START_DATE="$(date -u +%Y-%m-01)"
END_DATE="$(date -u -d '+1 year' +%Y-%m-01 2>/dev/null || date -u -v+1y +%Y-%m-01)"
if [[ -n "${ALERT_EMAIL}" ]]; then
  az consumption budget create \
    --budget-name "${NAME_PREFIX}-edu-1usd-guard" \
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

echo "==> [6/6] Selesai! Pasang Secrets berikut melalui Cloudflare Dashboard GUI (Settings -> Variables and Secrets -> Add Secret):"
cat <<EOF

# ── A. Untuk Worker 'vzstudio-multimedia' (studio.vz.gay/multimedia/*) ────────
#   MEDIA_WORKER_URL     = ${MEDIA_URL}
#   MEDIA_WORKER_SECRET  = (gunakan nilai MEDIA_WORKER_SECRET dari sesi ini)
#   CALLBACK_HMAC_SECRET = (gunakan nilai CALLBACK_HMAC_SECRET dari sesi ini)

# ── B. Untuk Worker 'vzstudio-design' (studio.vz.gay/design/*) ────────────────
#   AZURE_ASSET_WORKER_URL = ${ASSET_URL}
#   MEDIA_WORKER_SECRET    = (sama dengan di atas)
#   CALLBACK_HMAC_SECRET   = (sama dengan di atas)

# ── C. Untuk Worker 'vzstudio' & 'vzmedia' ────────────────────────────────────
#   CALLBACK_HMAC_SECRET   = (sama dengan di atas)

# Verifikasi kesehatan 2 Azure Container Apps VZ Media Studio:
curl -fsS '${MEDIA_URL}/health' && echo " (vzstudio-media OK)"
curl -fsS '${ASSET_URL}/health' && echo " (vzstudio-asset OK)"
EOF
