import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AZURE_ACCOUNT_FREE_EGRESS_BYTES,
  AZURE_ACCOUNT_FREE_GIB_SEC,
  AZURE_ACCOUNT_FREE_VCPU_SEC,
  CF_ACCOUNT_FREE_GIB_SEC,
  CF_ACCOUNT_FREE_VCPU_SEC,
  DEFAULT_AZURE_BUDGET_SHARE,
  DEFAULT_CF_BUDGET_SHARE,
  DEFAULT_SOFT_CAP_RATIO,
  resolveHybridQuotaConfig,
  SmartQuotaEgressGuard,
} from './hybridQuotaGuard';

test('shared-account budget defaults reserve 55% CF (vzforum/rtc) and 50% Azure (unul.dev)', () => {
  const cfg = resolveHybridQuotaConfig({});
  assert.equal(cfg.cfBudgetShare, DEFAULT_CF_BUDGET_SHARE);
  assert.equal(cfg.azureBudgetShare, DEFAULT_AZURE_BUDGET_SHARE);
  assert.equal(cfg.softCapRatio, DEFAULT_SOFT_CAP_RATIO);

  const nowMs = Date.UTC(2026, 5, 10);
  const guard = new SmartQuotaEgressGuard(cfg, nowMs);
  const snap = guard.getUsageSnapshot(undefined, nowMs);
  assert.equal(snap.cf.allocatedVcpuSec, Math.round(CF_ACCOUNT_FREE_VCPU_SEC * 0.45));
  assert.equal(snap.cf.allocatedGibSec, Math.round(CF_ACCOUNT_FREE_GIB_SEC * 0.45));
  assert.equal(snap.azure.allocatedVcpuSec, Math.round(AZURE_ACCOUNT_FREE_VCPU_SEC * 0.5));
  assert.equal(snap.azure.allocatedGibSec, Math.round(AZURE_ACCOUNT_FREE_GIB_SEC * 0.5));
  assert.equal(snap.azure.allocatedEgressBytes, Math.round(AZURE_ACCOUNT_FREE_EGRESS_BYTES * 0.5));
  assert.equal(snap.monthKey, '2026-06');
});

test('office and asset stay CF-primary normally, then overflow immediately to Azure when 4/4 CF slots are full', () => {
  const guard = new SmartQuotaEgressGuard(undefined, Date.UTC(2026, 5, 10));

  const officeNormal = guard.selectHybridProvider({
    poolKey: 'office',
    cfConfigured: true,
    azureConfigured: true,
    cfPoolFull: false,
    nowMs: Date.UTC(2026, 5, 10),
  });
  assert.equal(officeNormal.primary, 'cf_container');
  assert.equal(officeNormal.fallback, 'azure_worker');
  assert.equal(officeNormal.decisionKind, 'cf_primary');

  const officeFull = guard.selectHybridProvider({
    poolKey: 'office',
    cfConfigured: true,
    azureConfigured: true,
    cfPoolFull: true,
    nowMs: Date.UTC(2026, 5, 10),
  });
  assert.equal(officeFull.primary, 'azure_worker');
  assert.equal(officeFull.decisionKind, 'overflow_to_azure');

  const assetFull = guard.selectHybridProvider({
    poolKey: 'asset',
    cfConfigured: true,
    azureConfigured: true,
    cfPoolFull: true,
    nowMs: Date.UTC(2026, 5, 10),
  });
  assert.equal(assetFull.primary, 'azure_worker');
  assert.equal(assetFull.decisionKind, 'overflow_to_azure');
});

test('85% CF soft-cap auto-shifts even office/asset jobs to Azure to protect vzforum and rtc.vz.gay', () => {
  const nowMs = Date.UTC(2026, 5, 10);
  const guard = new SmartQuotaEgressGuard(
    { cfBudgetShare: 0.45, azureBudgetShare: 0.5, softCapRatio: 0.85 },
    nowMs
  );

  // Allocated CF GiB-s = 90,000 * 0.45 = 40,500; 85% = 34,425 GiB-s
  // Media CF uses 6 GiB/s -> 6,000 seconds = 36,000 GiB-s (> 85% soft-cap)
  guard.recordJobUsage({
    poolKey: 'media',
    provider: 'cf_container',
    durationMs: 6_000_000,
    outputBytes: 100 * 1024 * 1024,
    nowMs,
  });

  const snap = guard.getUsageSnapshot(undefined, nowMs);
  assert.equal(snap.cf.isSoftCapped, true);
  assert.equal(snap.azure.isSoftCapped, false);

  const decision = guard.selectHybridProvider({
    poolKey: 'office',
    cfConfigured: true,
    azureConfigured: true,
    cfPoolFull: false,
    nowMs,
  });
  assert.equal(decision.primary, 'azure_worker');
  assert.equal(decision.decisionKind, 'quota_guard_shift');
});

test('85% Azure egress soft-cap auto-shifts media/niche back to Cloudflare Containers ($0 R2 egress)', () => {
  const nowMs = Date.UTC(2026, 5, 10);
  const guard = new SmartQuotaEgressGuard(
    { cfBudgetShare: 0.45, azureBudgetShare: 0.5, softCapRatio: 0.85 },
    nowMs
  );

  // Allocated Azure egress = 50 GiB; 85% = 42.5 GiB -> record 43 GiB outbound egress
  guard.recordJobUsage({
    poolKey: 'media',
    provider: 'azure_worker',
    durationMs: 30_000,
    outputBytes: 43 * 1024 * 1024 * 1024,
    nowMs,
  });

  const snap = guard.getUsageSnapshot(undefined, nowMs);
  assert.equal(snap.azure.isSoftCapped, true);

  const decision = guard.selectHybridProvider({
    poolKey: 'niche',
    cfConfigured: true,
    azureConfigured: true,
    cfPoolFull: false,
    nowMs,
  });
  assert.equal(decision.primary, 'cf_container');
  assert.equal(decision.decisionKind, 'quota_guard_shift');
});

test('KV serialize/hydrate round-trip preserves counts and auto-resets on UTC month rollover', () => {
  const june = Date.UTC(2026, 5, 30, 23, 59, 0);
  const july = Date.UTC(2026, 6, 1, 0, 1, 0);

  const guardA = new SmartQuotaEgressGuard(undefined, june);
  guardA.recordJobUsage({
    poolKey: 'media',
    provider: 'azure_worker',
    durationMs: 12_000,
    outputBytes: 20 * 1024 * 1024,
    decisionKind: 'overflow_to_azure',
    nowMs: june,
  });

  const guardB = new SmartQuotaEgressGuard(undefined, june);
  guardB.hydrate(guardA.serialize(), june);
  const juneSnap = guardB.getUsageSnapshot(undefined, june);
  assert.equal(juneSnap.azure.jobsCount, 1);
  assert.equal(juneSnap.perPool.media.overflowToAzureJobs, 1);

  const julySnap = guardB.getUsageSnapshot(undefined, july);
  assert.equal(julySnap.monthKey, '2026-07');
  assert.equal(julySnap.azure.jobsCount, 0);
  assert.equal(julySnap.cf.jobsCount, 0);
});

test('repo-only /docs and Azure Bicep/GHCR automation enforce minReplicas=0 and zero paid ACR', () => {
  const root = process.cwd();
  const guidePath = path.join(root, 'docs/HYBRID_CLOUDFLARE_AZURE_GUIDE.md');
  const calcPath = path.join(root, 'docs/interactive-architecture-calculator.html');
  const bicepPath = path.join(root, 'infra/azure/container-apps.bicep');
  const scriptPath = path.join(root, 'infra/azure/setup-azure-edu.sh');
  const workflowPath = path.join(root, '.github/workflows/deploy-hybrid-containers.yml');

  for (const p of [guidePath, calcPath, bicepPath, scriptPath, workflowPath]) {
    assert.equal(fs.existsSync(p), true, `Expected file to exist: ${p}`);
  }

  const bicep = fs.readFileSync(bicepPath, 'utf8');
  const minReplicaMatches = bicep.match(/^\s+minReplicas:\s*0\s*$/gm) || [];
  assert.equal(minReplicaMatches.length, 4, 'All 4 Azure Container Apps must enforce minReplicas: 0');
  assert.equal(bicep.includes('cooldownPeriod'), false, 'cooldownPeriod triggers BCP037/ContainerAppInvalidSchema on 2024-03-01');
  assert.equal(bicep.includes('Microsoft.ContainerRegistry'), false, 'Must not provision paid Azure Container Registry (ACR)');
  assert.equal(bicep.includes('ghcr.io/'), true, 'Must pull container images from free ghcr.io');
  assert.equal(bicep.includes("name: 'ALLOW_CF_INTERNAL_CONTAINER', value: '0'"), true);

  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.equal(workflow.includes('ghcr.io'), true);
  assert.equal(workflow.includes('--min-replicas 0'), true);
  assert.equal(workflow.includes('rg-vzconvert-hybrid-id'), true);

  const script = fs.readFileSync(scriptPath, 'utf8');
  assert.equal(script.includes('AZURE_LOCATION="${AZURE_LOCATION:-indonesiacentral}"'), true);
  assert.equal(script.includes('malaysiawest'), true);
  assert.equal(script.includes('southeastasia'), false, 'Blocked southeastasia must not be used in setup script');
});
