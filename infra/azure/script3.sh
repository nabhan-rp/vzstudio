#!/usr/bin/env bash
# ==============================================================================
# VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay) — script3.sh
# Rollout otomatis 2 Pool Azure Container Apps (vzstudio-media & vzstudio-asset):
#   1. Deteksi commit SHA terbaru dari GitHub REST API (cabang main).
#   2. Mengunci referensi image GHCR immutable (`:<commit-sha>` atau digest `@sha256:...`)
#      alih-alih tag mutable `:latest`, agar node Azure Container Apps TIDAK PERNAH
#      terjebak cache image lama.
#   3. Deteksi otomatis tipe Managed Environment (Workload Profiles vs Express):
#      - Workload Profiles -> kirim `--revision-suffix` + `--set-env-vars ROLLOUT_REV=...`
#      - Express Environment -> TANPA `--revision-suffix` (hindari ExpressRevisionSuffixNotSupported),
#        tetap picu revisi baru lewat digest immutable + `ROLLOUT_REV=...`.
#   4. Tetap menjaga `minReplicas: 0` ($0 idle) & memverifikasi `/health` kedua pool.
#
# Cara pakai (disarankan langsung dari Azure Cloud Shell https://shell.azure.com):
#   chmod +x infra/azure/script3.sh
#   ./infra/azure/script3.sh
#
# Opsional override tag manual / digest / GHCR private token / RG:
#   ./infra/azure/script3.sh <commit-sha-atau-sha256:...-atau-tag>
#   GITHUB_REPO=vzstudio RESOURCE_GROUP=rg-vzstudio-hybrid-id ./infra/azure/script3.sh
# ==============================================================================
set -euo pipefail

GITHUB_OWNER="${GITHUB_OWNER:-nabhan-rp}"
GITHUB_REPO="${GITHUB_REPO:-vzstudio}"
GITHUB_BRANCH="${GITHUB_BRANCH:-main}"
RESOURCE_GROUP="${RESOURCE_GROUP:-rg-vzstudio-hybrid-id}"
NAME_PREFIX="${NAME_PREFIX:-vzstudio}"
IMAGE_TAG="${1:-${IMAGE_TAG:-auto}}"
REV_SUFFIX="${REV_SUFFIX:-}"
GHCR_TOKEN="${GHCR_TOKEN:-}"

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

# Resolves the immutable sha256 manifest digest from GHCR v2 API (public anonymous or GHCR_TOKEN)
resolve_ghcr_digest() {
  local repo_path="$1"
  local tag="$2"
  command -v curl >/dev/null 2>&1 || return 0

  local token=""
  local tok_json=""
  if [[ -n "${GHCR_TOKEN:-}" ]]; then
    tok_json="$(curl -fsSL --max-time 8 \
      -u "${GITHUB_OWNER}:${GHCR_TOKEN}" \
      "https://ghcr.io/token?service=ghcr.io&scope=repository:${repo_path}:pull" 2>/dev/null || true)"
  else
    tok_json="$(curl -fsSL --max-time 8 \
      "https://ghcr.io/token?service=ghcr.io&scope=repository:${repo_path}:pull" 2>/dev/null || true)"
  fi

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

# Pins an immutable GHCR reference (:<commit-sha> or @sha256:...) so Azure never serves a cached :latest layer
resolve_pool_image_ref() {
  local pool="$1"
  local owner_lc="${GITHUB_OWNER,,}"
  local repo_lc="${GITHUB_REPO,,}"
  local repo_path="${owner_lc}/${repo_lc}-${pool}"
  local base_ref="ghcr.io/${repo_path}"

  if [[ "${IMAGE_TAG}" == sha256:* ]]; then
    printf '%s@%s' "${base_ref}" "${IMAGE_TAG}"
    return 0
  fi

  if [[ "${IMAGE_TAG}" == "auto" ]]; then
    if [[ -n "${LATEST_SHA:-}" ]]; then
      local sha_digest=""
      sha_digest="$(resolve_ghcr_digest "${repo_path}" "${LATEST_SHA}")"
      if [[ "${sha_digest}" == sha256:* ]]; then
        printf '%s:%s' "${base_ref}" "${LATEST_SHA}"
        return 0
      fi
    fi

    local latest_digest=""
    latest_digest="$(resolve_ghcr_digest "${repo_path}" "latest")"
    if [[ "${latest_digest}" == sha256:* ]]; then
      printf '%s@%s' "${base_ref}" "${latest_digest}"
      return 0
    fi

    printf '%s:latest' "${base_ref}"
    return 0
  fi

  if [[ "${IMAGE_TAG}" == "latest" ]]; then
    local latest_digest=""
    latest_digest="$(resolve_ghcr_digest "${repo_path}" "latest")"
    if [[ "${latest_digest}" == sha256:* ]]; then
      printf '%s@%s' "${base_ref}" "${latest_digest}"
      return 0
    fi
    printf '%s:latest' "${base_ref}"
    return 0
  fi

  # Explicit tag: prefer immutable digest if resolvable, otherwise use explicit tag
  local tag_digest=""
  tag_digest="$(resolve_ghcr_digest "${repo_path}" "${IMAGE_TAG}")"
  if [[ "${tag_digest}" == sha256:* && ! "${IMAGE_TAG}" =~ ^[0-9a-fA-F]{40}$ ]]; then
    printf '%s@%s' "${base_ref}" "${tag_digest}"
    return 0
  fi
  printf '%s:%s' "${base_ref}" "${IMAGE_TAG}"
}

# Auto-detects whether an Azure Container App runs in a Workload Profiles Environment (supports --revision-suffix)
# vs an Express Environment (throws ExpressRevisionSuffixNotSupported if --revision-suffix is passed).
app_supports_revision_suffix() {
  local app_name="$1"
  local rg="$2"

  local wp_name=""
  wp_name="$(az containerapp show \
    --name "${app_name}" \
    --resource-group "${rg}" \
    --query "properties.workloadProfileName" \
    -o tsv 2>/dev/null || true)"
  if [[ -n "${wp_name}" && "${wp_name}" != "null" ]]; then
    return 0
  fi

  local env_id=""
  env_id="$(az containerapp show \
    --name "${app_name}" \
    --resource-group "${rg}" \
    --query "properties.environmentId" \
    -o tsv 2>/dev/null || true)"
  if [[ -n "${env_id}" && "${env_id}" != "null" ]]; then
    local wp_count=""
    wp_count="$(az containerapp env show \
      --ids "${env_id}" \
      --query "length(properties.workloadProfiles || \`[]\`)" \
      -o tsv 2>/dev/null || true)"
    if [[ "${wp_count}" =~ ^[1-9][0-9]*$ ]]; then
      return 0
    fi
  fi

  return 1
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
  echo "    GitHub API tidak terjangkau / rate-limit; fallback ke digest GHCR :latest + suffix waktu UTC."
fi

if [[ "${IMAGE_TAG}" != "auto" && "${IMAGE_TAG}" != "latest" && "${IMAGE_TAG}" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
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
echo "    Image Mode     : ${IMAGE_TAG} (immutable SHA/digest pinning aktif)"
echo "    Rollout Token  : ${REV_SUFFIX}"

echo "==> [2/3] Memperbarui 2 VZ Media Studio Azure Container Apps (${NAME_PREFIX}-media & ${NAME_PREFIX}-asset)..."
for pool in media asset; do
  APP_NAME="${NAME_PREFIX}-${pool}"
  IMAGE_REF="$(resolve_pool_image_ref "${pool}")"

  if app_supports_revision_suffix "${APP_NAME}" "${RESOURCE_GROUP}"; then
    echo "    -> Update ${APP_NAME} [Workload Profiles] => ${IMAGE_REF} (rev suffix: ${REV_SUFFIX})"
    az containerapp update \
      --name "${APP_NAME}" \
      --resource-group "${RESOURCE_GROUP}" \
      --image "${IMAGE_REF}" \
      --revision-suffix "${REV_SUFFIX}" \
      --set-env-vars "ROLLOUT_REV=${REV_SUFFIX}" \
      --min-replicas 0 \
      --output table
  else
    echo "    -> Update ${APP_NAME} [Express Environment] => ${IMAGE_REF} (ROLLOUT_REV=${REV_SUFFIX}, tanpa --revision-suffix)"
    az containerapp update \
      --name "${APP_NAME}" \
      --resource-group "${RESOURCE_GROUP}" \
      --image "${IMAGE_REF}" \
      --set-env-vars "ROLLOUT_REV=${REV_SUFFIX}" \
      --min-replicas 0 \
      --output table
  fi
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
echo "Selesai! Kedua pool Azure Container Apps VZ Media Studio diperbarui (rollout: ${REV_SUFFIX}, sehat: ${HEALTHY_COUNT}/2)."
