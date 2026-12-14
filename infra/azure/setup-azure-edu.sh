#!/usr/bin/env bash
# ==============================================================================
# VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay)
# Azure for Students ($100) Automated Provisioning (Run directly in Azure Cloud Shell!)
# - Auto-detects & reuses an existing Container Apps Managed Environment in the
#   target region (avoids MaxNumberOfRegionalExpressEnvironmentsInSubExceeded when
#   vzconvert-aca-env / vzshares-env already exists in the same Azure region).
# - Auto-detects Workload Profiles vs Express environment compatibility.
# - Pins immutable GHCR manifest digests (@sha256:...) so Azure never caches stale :latest.
# - Deploys 2 Consumption Container Apps (vzstudio-media & vzstudio-asset, minReplicas: 0)
#   pulling from free GHCR and configures a $1/month Cost Budget Guardrail.
# ==============================================================================
set -euo pipefail

GITHUB_OWNER="${GITHUB_OWNER:-nabhan-rp}"
GITHUB_REPO="${GITHUB_REPO:-vzstudio}"
IMAGE_TAG="${IMAGE_TAG:-auto}"
# Azure for Students (sys.regionrestriction) allowed regions:
# indonesiacentral (Jakarta, default), malaysiawest, eastasia, japaneast, indiasouthcentral
AZURE_LOCATION="${AZURE_LOCATION:-indonesiacentral}"
RESOURCE_GROUP="${RESOURCE_GROUP:-rg-vzstudio-hybrid-id}"
NAME_PREFIX="${NAME_PREFIX:-vzstudio}"
R2_CDN_URL="${R2_CDN_URL:-https://studio.vz.cdn.jajanserver.biz.id}"
ALERT_EMAIL="${ALERT_EMAIL:-}"
GHCR_TOKEN="${GHCR_TOKEN:-}"
EXISTING_CONTAINER_ENV_ID="${EXISTING_CONTAINER_ENV_ID:-}"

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

resolve_ghcr_digest() {
  local repo_path="$1"
  local tag="$2"
  command -v curl >/dev/null 2>&1 || return 0

  local tok_json=""
  if [[ -n "${GHCR_TOKEN:-}" ]]; then
    tok_json="$(curl -fsSL --max-time 8 \
      -u "${GITHUB_OWNER}:${GHCR_TOKEN}" \
      "https://ghcr.io/token?service=ghcr.io&scope=repository:${repo_path}:pull" 2>/dev/null || true)"
  else
    tok_json="$(curl -fsSL --max-time 8 \
      "https://ghcr.io/token?service=ghcr.io&scope=repository:${repo_path}:pull" 2>/dev/null || true)"
  fi

  local token=""
  if [[ -n "${tok_json}" ]]; then
    token="$(printf '%s' "${tok_json}" | sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
  fi
  [[ -n "${token}" ]] || return 0

  local headers=""
  headers="$(curl -fsSI --max-time 8 \
    -H "Authorization: Bearer ${token}" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
    "https://ghcr.io/v2/${repo_path}/manifests/${tag}" 2>/dev/null || true)"

  printf '%s' "${headers}" \
    | tr -d '\r' \
    | awk 'tolower($1)=="docker-content-digest:" {print $2; exit}'
}

resolve_initial_image_ref() {
  local pool="$1"
  local repo_path="${GITHUB_OWNER,,}/${GITHUB_REPO,,}-${pool}"
  local base_ref="ghcr.io/${repo_path}"

  if [[ "${IMAGE_TAG}" == sha256:* ]]; then
    printf '%s@%s' "${base_ref}" "${IMAGE_TAG}"
    return 0
  fi

  local query_tag="${IMAGE_TAG}"
  [[ "${query_tag}" == "auto" ]] && query_tag="latest"
  local digest=""
  digest="$(resolve_ghcr_digest "${repo_path}" "${query_tag}")"
  if [[ "${digest}" == sha256:* ]]; then
    printf '%s@%s' "${base_ref}" "${digest}"
    return 0
  fi
  printf '%s:%s' "${base_ref}" "${query_tag}"
}

echo "==> [1/6] Memverifikasi sesi login Azure (Region: ${AZURE_LOCATION})..."
SUBSCRIPTION_ID="$(az account show --query id -o tsv)"
SUBSCRIPTION_NAME="$(az account show --query name -o tsv)"
echo "    Langganan aktif: ${SUBSCRIPTION_NAME} (${SUBSCRIPTION_ID})"

echo "==> [2/6] Mendaftarkan resource provider Microsoft.App & Microsoft.OperationalInsights..."
az provider register --namespace Microsoft.App --wait >/dev/null
az provider register --namespace Microsoft.OperationalInsights --wait >/dev/null

echo "==> [3/6] Membuat Resource Group '${RESOURCE_GROUP}' & mendeteksi Container Apps Environment di '${AZURE_LOCATION}'..."
az group create --name "${RESOURCE_GROUP}" --location "${AZURE_LOCATION}" --output none

USE_WORKLOAD_PROFILE="true"
if [[ -z "${EXISTING_CONTAINER_ENV_ID}" ]]; then
  EXISTING_CONTAINER_ENV_ID="$(az containerapp env list \
    --query "[?location=='${AZURE_LOCATION}'] | [0].id" \
    -o tsv 2>/dev/null || true)"
fi

if [[ -n "${EXISTING_CONTAINER_ENV_ID}" && "${EXISTING_CONTAINER_ENV_ID}" != "null" ]]; then
  WP_COUNT="$(az containerapp env show \
    --ids "${EXISTING_CONTAINER_ENV_ID}" \
    --query "length(properties.workloadProfiles || \`[]\`)" \
    -o tsv 2>/dev/null || true)"
  if [[ "${WP_COUNT}" =~ ^[1-9][0-9]*$ ]]; then
    USE_WORKLOAD_PROFILE="true"
    echo "    Menggunakan ulang Managed Environment existing (Workload Profiles): ${EXISTING_CONTAINER_ENV_ID}"
  else
    USE_WORKLOAD_PROFILE="false"
    echo "    Menggunakan ulang Managed Environment existing (Express Environment): ${EXISTING_CONTAINER_ENV_ID}"
  fi
else
  EXISTING_CONTAINER_ENV_ID=""
  echo "    Tidak ada Managed Environment existing di ${AZURE_LOCATION}; membuat baru (${NAME_PREFIX}-aca-env)."
fi

# Generate strong secrets automatically if not supplied via environment
MEDIA_WORKER_SECRET="${MEDIA_WORKER_SECRET:-$(openssl rand -hex 32)}"
CALLBACK_HMAC_SECRET="${CALLBACK_HMAC_SECRET:-$(openssl rand -hex 32)}"
ROLLOUT_REV="init-$(date -u +%y%m%d%H%M%S)"
MEDIA_IMAGE_REF="$(resolve_initial_image_ref media)"
ASSET_IMAGE_REF="$(resolve_initial_image_ref asset)"
BICEP_IMAGE_TAG="${IMAGE_TAG}"
[[ "${BICEP_IMAGE_TAG}" == "auto" ]] && BICEP_IMAGE_TAG="latest"

echo "==> [4/6] Men-deploy 2 VZ Media Studio Container Apps (${NAME_PREFIX}-media & ${NAME_PREFIX}-asset · minReplicas: 0 · GHCR tanpa ACR)..."
echo "    Media image : ${MEDIA_IMAGE_REF}"
echo "    Asset image : ${ASSET_IMAGE_REF}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_OUTPUT="$(az deployment group create \
  --resource-group "${RESOURCE_GROUP}" \
  --template-file "${SCRIPT_DIR}/container-apps.bicep" \
  --parameters \
    location="${AZURE_LOCATION}" \
    githubOwner="${GITHUB_OWNER}" \
    githubRepo="${GITHUB_REPO}" \
    imageTag="${BICEP_IMAGE_TAG}" \
    mediaImageRef="${MEDIA_IMAGE_REF}" \
    assetImageRef="${ASSET_IMAGE_REF}" \
    existingContainerEnvId="${EXISTING_CONTAINER_ENV_ID}" \
    useWorkloadProfile="${USE_WORKLOAD_PROFILE}" \
    rolloutRev="${ROLLOUT_REV}" \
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
