#!/usr/bin/env bash
# ==============================================================================
# VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay) — script3.sh
# Rollout otomatis 2 Pool Azure Container Apps (vzstudio-media & vzstudio-asset):
#   1. Deteksi commit SHA terbaru dari GitHub REST API (cabang main).
#   2. Memakai tag :latest (atau SHA) dengan --revision-suffix unik (r<YYMMDDHHMMSS>-<sha7>)
#      agar Azure selalu membuat revisi baru & menarik ulang image GHCR terbaru
#      tanpa macet pada revisi lama, tetap dengan minReplicas: 0 ($0 idle).
#   3. Verifikasi revisi aktif & endpoint /health kedua pool.
#
# Cara pakai (disarankan langsung dari Azure Cloud Shell https://shell.azure.com):
#   chmod +x infra/azure/script3.sh
#   ./infra/azure/script3.sh
#
# Opsional override tag manual / branch / RG:
#   ./infra/azure/script3.sh <commit-sha-atau-tag>
#   GITHUB_REPO=vzstudio RESOURCE_GROUP=rg-vzstudio-hybrid-id ./infra/azure/script3.sh
# ==============================================================================
set -euo pipefail

GITHUB_OWNER="${GITHUB_OWNER:-nabhan-rp}"
GITHUB_REPO="${GITHUB_REPO:-vzstudio}"
GITHUB_BRANCH="${GITHUB_BRANCH:-main}"
RESOURCE_GROUP="${RESOURCE_GROUP:-rg-vzstudio-hybrid-id}"
NAME_PREFIX="${NAME_PREFIX:-vzstudio}"
IMAGE_TAG="${1:-${IMAGE_TAG:-latest}}"
REV_SUFFIX="${REV_SUFFIX:-}"

if ! command -v az >/dev/null 2>&1; then
  echo "Error: Azure CLI (az) tidak ditemukan. Jalankan di Azure Cloud Shell (https://shell.azure.com) atau instal Azure CLI terlebih dahulu." >&2
  exit 1
fi

sanitize_revision_suffix() {
  local raw="$1"
  local clean
  clean="$(printf '%s' "${raw}" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9-]+/-/g; s/^-+//; s/-+$//; s/-+/-/g')"
  if [[ -z "${clean}" || ! "${clean}" =~ ^[a-z] ]]; then
    clean="r-${clean}"
  fi
  printf '%s' "${clean:0:32}"
}

detect_latest_github_commit() {
  local api_url="https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/commits/${GITHUB_BRANCH}"
  local json=""

  if command -v curl >/dev/null 2>&1; then
    if [[ -n "${GITHUB_TOKEN:-}" ]]; then
      json="$(curl -fsSL --max-time 8 \
        -H "Accept: application/vnd.github+json" \
        -H "Authorization: Bearer ${GITHUB_TOKEN}" \
        -H "User-Agent: vzstudio-script3" \
        "${api_url}" 2>/dev/null || true)"
    else
      json="$(curl -fsSL --max-time 8 \
        -H "Accept: application/vnd.github+json" \
        -H "User-Agent: vzstudio-script3" \
        "${api_url}" 2>/dev/null || true)"
    fi
  fi

  local sha=""
  local msg=""
  if [[ -n "${json}" ]]; then
    if command -v python3 >/dev/null 2>&1; then
      read -r sha msg < <(
        printf '%s' "${json}" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    sha = (d.get("sha") or "")[:40]
    msg = ((d.get("commit") or {}).get("message") or "").splitlines()[0][:72]
    print(sha, msg)
except Exception:
    print("")
' 2>/dev/null || true
      )
    elif command -v node >/dev/null 2>&1; then
      read -r sha msg < <(
        printf '%s' "${json}" | node -e '
const fs = require("fs");
try {
  const d = JSON.parse(fs.readFileSync(0, "utf8"));
  const sha = String(d.sha || "").slice(0, 40);
  const msg = String(d.commit?.message || "").split(/\r?\n/)[0].slice(0, 72);
  console.log(`${sha} ${msg}`);
} catch {}
' 2>/dev/null || true
      )
    else
      sha="$(printf '%s' "${json}" | sed -n 's/.*"sha"[[:space:]]*:[[:space:]]*"\([0-9a-fA-F]\{7,40\}\)".*/\1/p' | head -n1)"
    fi
  fi

  if [[ -z "${sha}" ]] && command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    sha="$(git rev-parse HEAD 2>/dev/null || true)"
    msg="(deteksi dari git lokal)"
  fi

  printf '%s|%s' "${sha}" "${msg}"
}

echo "==> [1/3] Memverifikasi sesi Azure CLI & mendeteksi commit terbaru GitHub..."
SUB_INFO="$(az account show --query "{name:name, id:id}" -o tsv)"
GH_INFO="$(detect_latest_github_commit)"
LATEST_SHA="${GH_INFO%%|*}"
LATEST_MSG="${GH_INFO#*|}"
UTC_STAMP="$(date -u +%y%m%d%H%M%S)"

if [[ -n "${LATEST_SHA}" ]]; then
  SHA7="${LATEST_SHA:0:7}"
  echo "    GitHub (${GITHUB_OWNER}/${GITHUB_REPO}@${GITHUB_BRANCH}) : ${LATEST_SHA}"
  [[ -n "${LATEST_MSG}" ]] && echo "    Commit  : ${LATEST_MSG}"
else
  SHA7="auto"
  echo "    GitHub API tidak terjangkau / rate-limit; fallback ke suffix waktu UTC."
fi

if [[ "${IMAGE_TAG}" != "latest" && "${IMAGE_TAG}" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
  SHA7="${IMAGE_TAG:0:7}"
fi

if [[ -z "${REV_SUFFIX}" ]]; then
  REV_SUFFIX="$(sanitize_revision_suffix "r${UTC_STAMP}-${SHA7}")"
else
  REV_SUFFIX="$(sanitize_revision_suffix "${REV_SUFFIX}")"
fi

echo "    Langganan      : ${SUB_INFO}"
echo "    Resource Group : ${RESOURCE_GROUP}"
echo "    App Prefix     : ${NAME_PREFIX}"
echo "    Image Tag      : :${IMAGE_TAG}"
echo "    Revision Suffix: ${REV_SUFFIX}"

echo "==> [2/3] Memperbarui 2 VZ Media Studio Azure Container Apps (${NAME_PREFIX}-media & ${NAME_PREFIX}-asset)..."
for pool in media asset; do
  APP_NAME="${NAME_PREFIX}-${pool}"
  IMAGE_REF="ghcr.io/${GITHUB_OWNER,,}/${GITHUB_REPO,,}-${pool}:${IMAGE_TAG}"
  echo "    -> Update ${APP_NAME} => ${IMAGE_REF} (rev suffix: ${REV_SUFFIX})"

  az containerapp update \
    --name "${APP_NAME}" \
    --resource-group "${RESOURCE_GROUP}" \
    --image "${IMAGE_REF}" \
    --revision-suffix "${REV_SUFFIX}" \
    --min-replicas 0 \
    --output table
done

echo "==> [3/3] Memverifikasi revisi aktif & endpoint /health kedua pool..."
HEALTHY_COUNT=0
for pool in media asset; do
  APP_NAME="${NAME_PREFIX}-${pool}"
  FQDN="$(az containerapp show \
    --name "${APP_NAME}" \
    --resource-group "${RESOURCE_GROUP}" \
    --query "properties.configuration.ingress.fqdn" \
    -o tsv)"
  LATEST_REV="$(az containerapp show \
    --name "${APP_NAME}" \
    --resource-group "${RESOURCE_GROUP}" \
    --query "properties.latestRevisionName" \
    -o tsv)"
  RUNNING_IMAGE="$(az containerapp show \
    --name "${APP_NAME}" \
    --resource-group "${RESOURCE_GROUP}" \
    --query "properties.template.containers[0].image" \
    -o tsv)"

  echo ""
  echo "=== ${APP_NAME} (rev: ${LATEST_REV}) ==="
  echo "    Image : ${RUNNING_IMAGE}"
  echo "    URL   : https://${FQDN}/health"
  if command -v curl >/dev/null 2>&1; then
    if curl -fsS --max-time 60 "https://${FQDN}/health"; then
      echo ""
      HEALTHY_COUNT=$((HEALTHY_COUNT + 1))
    else
      echo "    Peringatan: cold-start /health timeout, coba curl ulang beberapa detik lagi."
    fi
  fi
done

echo ""
echo "Selesai! Kedua pool Azure Container Apps VZ Media Studio diperbarui ke :${IMAGE_TAG} (revision suffix: ${REV_SUFFIX}, sehat: ${HEALTHY_COUNT}/2)."
