// ==============================================================================
// VZ Convert (convert.vz.gay) — Azure Container Apps Consumption Bicep Template
// Zero-ACR (pulls directly from free ghcr.io) · Strict minReplicas: 0 ($0 idle)
// Region recommendation: indonesiacentral (Jakarta, ~5-15ms to Indonesia & CF CGK PoP)
// Allowed Azure for Students regions: indonesiacentral, malaysiawest, eastasia, japaneast, indiasouthcentral
// ==============================================================================

@description('Azure region for all resources (indonesiacentral recommended; alternatives: malaysiawest, eastasia, japaneast, indiasouthcentral)')
param location string = resourceGroup().location

@description('GitHub owner/org hosting the GHCR container images (lowercase)')
param githubOwner string

@description('GitHub repository name (lowercase)')
param githubRepo string = 'vzconvert'

@description('Container image tag pushed by GitHub Actions')
param imageTag string = 'latest'

@description('Shared Bearer secret verified by all 4 container apps (matches Cloudflare MEDIA_WORKER_SECRET)')
@secure()
param mediaWorkerSecret string

@description('HMAC callback secret (matches Cloudflare CALLBACK_HMAC_SECRET)')
@secure()
param callbackHmacSecret string

@description('Optional GHCR Personal Access Token if repository packages are private (leave empty for public GHCR images)')
@secure()
param ghcrToken string = ''

@description('Environment prefix')
param namePrefix string = 'vzconvert'

var ghcrBase = 'ghcr.io/${toLower(githubOwner)}/${toLower(githubRepo)}'
var usePrivateGhcr = !empty(ghcrToken)

// Minimal Log Analytics workspace (30-day retention, PerGB2018 free allowance)
resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${namePrefix}-logs'
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
    workspaceCapping: {
      dailyQuotaGb: json('0.1') // Cap daily log ingestion at 100 MB so logs never burn Edu credit
    }
  }
}

// Consumption-Only Managed Environment (Always-Free: 180k vCPU-s, 360k GiB-s, 2M reqs/mo)
resource containerEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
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

// ── 1. Media & FFmpeg Pool (Smart Hybrid Rotation · 2.0 vCPU / 4 GiB · minReplicas: 0) ──
resource mediaApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-media'
  location: location
  properties: {
    managedEnvironmentId: containerEnv.id
    workloadProfileName: 'Consumption'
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
          image: '${ghcrBase}-media:${imageTag}'
          resources: {
            cpu: json('2.0')
            memory: '4Gi'
          }
          env: [
            { name: 'PORT', value: '8081' }
            { name: 'ALLOW_CF_INTERNAL_CONTAINER', value: '0' }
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

// ── 2. Specialized Niche Pool: Calibre + Inkscape + GNU LibreDWG (1.0 vCPU / 2 GiB · minReplicas: 0) ──
resource nicheApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-niche'
  location: location
  properties: {
    managedEnvironmentId: containerEnv.id
    workloadProfileName: 'Consumption'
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
        targetPort: 8083
        transport: 'auto'
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'niche-ebook-vector-cad'
          image: '${ghcrBase}-niche:${imageTag}'
          resources: {
            cpu: json('1.0')
            memory: '2Gi'
          }
          env: [
            { name: 'PORT', value: '8083' }
            { name: 'ALLOW_CF_INTERNAL_CONTAINER', value: '0' }
            { name: 'MEDIA_WORKER_SECRET', secretRef: 'media-worker-secret' }
            { name: 'CALLBACK_HMAC_SECRET', secretRef: 'callback-hmac-secret' }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/health', port: 8083 }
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

// ── 3. Office & OCR Overflow Pool: LibreOffice + Tesseract OCR + Pandoc (0.5 vCPU / 1 GiB · minReplicas: 0) ──
resource officeApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-office'
  location: location
  properties: {
    managedEnvironmentId: containerEnv.id
    workloadProfileName: 'Consumption'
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
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: 'office-pdf'
          image: '${ghcrBase}-office:${imageTag}'
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            { name: 'PORT', value: '8080' }
            { name: 'ALLOW_CF_INTERNAL_CONTAINER', value: '0' }
            { name: 'MEDIA_WORKER_SECRET', secretRef: 'media-worker-secret' }
            { name: 'CALLBACK_HMAC_SECRET', secretRef: 'callback-hmac-secret' }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/health', port: 8080 }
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

// ── 4. Asset, RAW & Archive Overflow Pool: ImageMagick + LibRaw + 7z (0.25 vCPU / 0.5 GiB · minReplicas: 0) ──
resource assetApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${namePrefix}-asset'
  location: location
  properties: {
    managedEnvironmentId: containerEnv.id
    workloadProfileName: 'Consumption'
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
          image: '${ghcrBase}-asset:${imageTag}'
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: [
            { name: 'PORT', value: '8082' }
            { name: 'ALLOW_CF_INTERNAL_CONTAINER', value: '0' }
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
output nicheWorkerUrl string = 'https://${nicheApp.properties.configuration.ingress.fqdn}'
output officeWorkerUrl string = 'https://${officeApp.properties.configuration.ingress.fqdn}'
output assetWorkerUrl string = 'https://${assetApp.properties.configuration.ingress.fqdn}'
