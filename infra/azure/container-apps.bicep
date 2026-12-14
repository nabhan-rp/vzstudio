// ==============================================================================
// VZ Media Studio (studio.vz.gay · media.vz.gay · photo.vz.gay)
// Azure Container Apps Consumption Bicep Template
// Zero-ACR (pulls directly from free ghcr.io) · Strict minReplicas: 0 ($0 idle)
// Supports reusing an existing Container Apps Managed Environment in the same
// region (`existingContainerEnvId`) to stay within Azure for Students regional
// environment limits (avoids MaxNumberOfRegionalExpressEnvironmentsInSubExceeded),
// and handles both Workload Profiles (`useWorkloadProfile: true`) and Express
// environments (`useWorkloadProfile: false`).
// 2 Focused Studio Pools:
//   1. vzstudio-media (FFmpeg + SoX + FluidSynth — 2.0 vCPU / 4 GiB, port 8081)
//   2. vzstudio-asset (ImageMagick + LibRaw + HEIF/JXL + librsvg2 + ExifTool — 0.25 vCPU / 0.5 GiB, port 8082)
// Region recommendation: indonesiacentral (Jakarta, ~5-15ms to Indonesia & CF CGK PoP)
// Allowed Azure for Students regions: indonesiacentral, malaysiawest, eastasia, japaneast, indiasouthcentral
// ==============================================================================

@description('Azure region for all resources (indonesiacentral recommended; alternatives: malaysiawest, eastasia, japaneast, indiasouthcentral)')
param location string = resourceGroup().location

@description('GitHub owner/org hosting the GHCR container images (lowercase)')
param githubOwner string

@description('GitHub repository name hosting VZ Media Studio (lowercase)')
param githubRepo string = 'vzstudio'

@description('Container image tag pushed by GitHub Actions (used when mediaImageRef/assetImageRef are empty)')
param imageTag string = 'latest'

@description('Optional pinned immutable GHCR image reference for media pool (e.g. ghcr.io/owner/repo-media@sha256:...)')
param mediaImageRef string = ''

@description('Optional pinned immutable GHCR image reference for asset pool (e.g. ghcr.io/owner/repo-asset@sha256:...)')
param assetImageRef string = ''

@description('Optional existing Container Apps Managed Environment resource ID in this region to reuse (avoids Azure for Students regional limit)')
param existingContainerEnvId string = ''

@description('Set to true for Workload Profiles environments (Consumption profile); set to false when reusing an Express environment')
param useWorkloadProfile bool = true

@description('Shared Bearer secret verified by VZ Studio container apps (matches Cloudflare MEDIA_WORKER_SECRET)')
@secure()
param mediaWorkerSecret string

@description('HMAC callback secret (matches Cloudflare CALLBACK_HMAC_SECRET)')
@secure()
param callbackHmacSecret string

@description('Optional GHCR Personal Access Token if repository packages are private (leave empty for public GHCR images)')
@secure()
param ghcrToken string = ''

@description('Environment prefix')
param namePrefix string = 'vzstudio'

@description('R2 temporary media Custom CDN URL')
param r2CdnUrl string = 'https://studio.vz.cdn.jajanserver.biz.id'

@description('Rollout revision marker injected as ROLLOUT_REV env var')
param rolloutRev string = 'initial'

var ghcrBase = 'ghcr.io/${toLower(githubOwner)}/${toLower(githubRepo)}'
var resolvedMediaImage = !empty(mediaImageRef) ? mediaImageRef : '${ghcrBase}-media:${imageTag}'
var resolvedAssetImage = !empty(assetImageRef) ? assetImageRef : '${ghcrBase}-asset:${imageTag}'
var usePrivateGhcr = !empty(ghcrToken)
var reuseExistingEnv = !empty(existingContainerEnvId)

// Minimal Log Analytics workspace (30-day retention, daily cap 100 MB to protect Edu credit)
resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = if (!reuseExistingEnv) {
  name: '${namePrefix}-logs'
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
    workspaceCapping: {
      dailyQuotaGb: json('0.1')
    }
  }
}

// Consumption-Only Managed Environment (Always-Free: 180k vCPU-s, 360k GiB-s, 2M reqs/mo)
resource containerEnv 'Microsoft.App/managedEnvironments@2024-03-01' = if (!reuseExistingEnv) {
  name: '${namePrefix}-aca-env'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
    workloadProfiles: [
      {
        name: 'Consumption'
        workloadProfileType: 'Consumption'
      }
    ]
  }
}

var targetEnvironmentId = reuseExistingEnv ? existingContainerEnvId : containerEnv.id

// ── 1. Studio Media & FFmpeg Pool (`vzstudio-multimedia` + `vzstudio-mixer` offload) ──
resource mediaApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-media'
  location: location
  properties: {
    managedEnvironmentId: targetEnvironmentId
    workloadProfileName: useWorkloadProfile ? 'Consumption' : null
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: usePrivateGhcr
        ? [
            { name: 'media-worker-secret', value: mediaWorkerSecret }
            { name: 'callback-hmac-secret', value: callbackHmacSecret }
            { name: 'ghcr-token', value: ghcrToken }
          ]
        : [
            { name: 'media-worker-secret', value: mediaWorkerSecret }
            { name: 'callback-hmac-secret', value: callbackHmacSecret }
          ]
      registries: usePrivateGhcr
        ? [
            {
              server: 'ghcr.io'
              username: toLower(githubOwner)
              passwordSecretRef: 'ghcr-token'
            }
          ]
        : null
      ingress: {
        external: true
        targetPort: 8081
        transport: 'auto'
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'motion-ffmpeg'
          image: resolvedMediaImage
          resources: {
            cpu: json('2.0')
            memory: '4Gi'
          }
          env: [
            { name: 'PORT', value: '8081' }
            { name: 'ALLOW_CF_INTERNAL_CONTAINER', value: '0' }
            { name: 'R2_CDN_URL', value: r2CdnUrl }
            { name: 'ROLLOUT_REV', value: rolloutRev }
            { name: 'MEDIA_WORKER_SECRET', secretRef: 'media-worker-secret' }
            { name: 'CALLBACK_HMAC_SECRET', secretRef: 'callback-hmac-secret' }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/health', port: 8081 }
              initialDelaySeconds: 2
              periodSeconds: 5
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 2
        rules: [
          {
            name: 'http-concurrency'
            http: {
              metadata: {
                concurrentRequests: '1'
              }
            }
          }
        ]
      }
    }
  }
}

// ── 2. Studio Design & Photo RAW Asset Pool (`vzstudio-design` + `vzphotos` offload) ──
resource assetApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-asset'
  location: location
  properties: {
    managedEnvironmentId: targetEnvironmentId
    workloadProfileName: useWorkloadProfile ? 'Consumption' : null
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: usePrivateGhcr
        ? [
            { name: 'media-worker-secret', value: mediaWorkerSecret }
            { name: 'callback-hmac-secret', value: callbackHmacSecret }
            { name: 'ghcr-token', value: ghcrToken }
          ]
        : [
            { name: 'media-worker-secret', value: mediaWorkerSecret }
            { name: 'callback-hmac-secret', value: callbackHmacSecret }
          ]
      registries: usePrivateGhcr
        ? [
            {
              server: 'ghcr.io'
              username: toLower(githubOwner)
              passwordSecretRef: 'ghcr-token'
            }
          ]
        : null
      ingress: {
        external: true
        targetPort: 8082
        transport: 'auto'
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'media-raw-archive'
          image: resolvedAssetImage
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: [
            { name: 'PORT', value: '8082' }
            { name: 'ALLOW_CF_INTERNAL_CONTAINER', value: '0' }
            { name: 'R2_CDN_URL', value: r2CdnUrl }
            { name: 'ROLLOUT_REV', value: rolloutRev }
            { name: 'MEDIA_WORKER_SECRET', secretRef: 'media-worker-secret' }
            { name: 'CALLBACK_HMAC_SECRET', secretRef: 'callback-hmac-secret' }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/health', port: 8082 }
              initialDelaySeconds: 2
              periodSeconds: 5
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 4
        rules: [
          {
            name: 'http-concurrency'
            http: {
              metadata: {
                concurrentRequests: '2'
              }
            }
          }
        ]
      }
    }
  }
}

output mediaWorkerUrl string = 'https://${mediaApp.properties.configuration.ingress.fqdn}'
output assetWorkerUrl string = 'https://${assetApp.properties.configuration.ingress.fqdn}'
output environmentId string = targetEnvironmentId
output reusedExistingEnvironment bool = reuseExistingEnv
