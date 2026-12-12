import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTAINER_POOL_CONFIGS,
  ContainerPoolCoordinator,
  GUEST_AGING_BOOST_MS,
  buildSlotPoolName,
  formatEtaLabel,
  resolveEffectivePoolCapacity,
  resolvePoolKeyForJob,
  resolveSafeCloudflarePoolName,
} from './containerPoolScheduler';

test('resolvePoolKeyForJob routes all execution tiers to the exact container pool', () => {
  assert.equal(resolvePoolKeyForJob('browser_edge', 'png'), null);
  assert.equal(resolvePoolKeyForJob('cf_worker', 'csv'), null);
  assert.equal(resolvePoolKeyForJob('azure_media_worker', 'mp4'), 'media');
  assert.equal(resolvePoolKeyForJob('cf_niche_container', 'dwg'), 'niche');
  assert.equal(resolvePoolKeyForJob('cf_container', 'docx'), 'office');
  assert.equal(resolvePoolKeyForJob('cf_container', 'pdf'), 'office');
  assert.equal(resolvePoolKeyForJob('cf_container', 'zip'), 'asset');
  assert.equal(resolvePoolKeyForJob('cf_container', 'cr2'), 'asset');
  assert.equal(resolvePoolKeyForJob('cf_container', 'ttf'), 'asset');
});

test('pool configs enforce wrangler.toml slot parity and tiered sleepAfter timeouts', () => {
  assert.equal(CONTAINER_POOL_CONFIGS.office.maxSlots, 4);
  assert.equal(CONTAINER_POOL_CONFIGS.office.sleepAfterSec, 60);
  assert.equal(CONTAINER_POOL_CONFIGS.asset.maxSlots, 4);
  assert.equal(CONTAINER_POOL_CONFIGS.asset.sleepAfterSec, 60);
  assert.equal(CONTAINER_POOL_CONFIGS.media.maxSlots, 2);
  assert.equal(CONTAINER_POOL_CONFIGS.media.sleepAfterSec, 45);
  assert.equal(CONTAINER_POOL_CONFIGS.niche.maxSlots, 2);
  assert.equal(CONTAINER_POOL_CONFIGS.niche.sleepAfterSec, 45);
  assert.equal(buildSlotPoolName('office', 3), 'office-basic-pool-3');
  assert.equal(buildSlotPoolName('media', 2), 'media-ffmpeg-pool-2');
});

test('600 MB video on 2-slot standard-2 media pool allows 2nd video user immediately and isolates other pools', () => {
  const coord = new ContainerPoolCoordinator();
  const t0 = 1_700_000_000_000;

  // User 1: 600 MB video claims Media Slot #1
  const v1 = coord.acquireSlot({
    jobId: 'vid-600mb-1',
    poolKey: 'media',
    priorityTier: 'sso_priority',
    inputBytes: 600 * 1024 * 1024,
    nowMs: t0,
  });
  assert.equal(v1.acquired, true);
  assert.equal(v1.slotIndex, 1);
  assert.equal(v1.poolName, 'media-ffmpeg-pool-1');

  // User 2: Another video runs immediately in parallel on Media Slot #2
  const v2 = coord.acquireSlot({
    jobId: 'vid-2',
    poolKey: 'media',
    priorityTier: 'standard',
    inputBytes: 80 * 1024 * 1024,
    nowMs: t0 + 100,
  });
  assert.equal(v2.acquired, true);
  assert.equal(v2.slotIndex, 2);
  assert.equal(v2.poolName, 'media-ffmpeg-pool-2');

  // User 3: 3rd concurrent video safely queues (no forced OOM over-subscription)
  const v3 = coord.acquireSlot({
    jobId: 'vid-3',
    poolKey: 'media',
    priorityTier: 'standard',
    inputBytes: 50 * 1024 * 1024,
    nowMs: t0 + 200,
  });
  assert.equal(v3.acquired, false);
  assert.equal(v3.queuePosition, 1);
  assert.equal(v3.totalWaitingInPool, 1);
  assert.ok(v3.retryDelaySeconds >= 2);

  // Office user is 100% unaffected by full Media pool
  const doc1 = coord.acquireSlot({
    jobId: 'doc-1',
    poolKey: 'office',
    priorityTier: 'standard',
    inputBytes: 2 * 1024 * 1024,
    nowMs: t0 + 250,
  });
  assert.equal(doc1.acquired, true);
  assert.equal(doc1.slotIndex, 1);
  assert.equal(doc1.poolName, 'office-basic-pool-1');
});

test('office pool rotates across all 4/4 slots and prioritizes warm idle slots over cold slots', () => {
  const coord = new ContainerPoolCoordinator();
  const t0 = 1_700_000_000_000;

  // Claim slots 1 and 2
  const a1 = coord.acquireSlot({ jobId: 'o1', poolKey: 'office', priorityTier: 'standard', nowMs: t0 });
  const a2 = coord.acquireSlot({ jobId: 'o2', poolKey: 'office', priorityTier: 'standard', nowMs: t0 + 10 });
  assert.equal(a1.slotIndex, 1);
  assert.equal(a2.slotIndex, 2);
  assert.equal(a1.usedWarmSlot, false);

  // Release slot 2 after 4s -> slot 2 is now idle_warm (slots 3 and 4 are idle_cold)
  coord.releaseSlot({ jobId: 'o2', poolKey: 'office', durationMs: 4000, nowMs: t0 + 4000 });

  // Next job MUST pick warm slot #2 instead of cold slot #3!
  const a3 = coord.acquireSlot({ jobId: 'o3', poolKey: 'office', priorityTier: 'standard', nowMs: t0 + 5000 });
  assert.equal(a3.acquired, true);
  assert.equal(a3.slotIndex, 2);
  assert.equal(a3.usedWarmSlot, true);

  // Fill remaining slots 3 and 4 -> 4/4 full
  const a4 = coord.acquireSlot({ jobId: 'o4', poolKey: 'office', priorityTier: 'standard', nowMs: t0 + 5100 });
  const a5 = coord.acquireSlot({ jobId: 'o5', poolKey: 'office', priorityTier: 'standard', nowMs: t0 + 5200 });
  assert.equal(a4.slotIndex, 3);
  assert.equal(a5.slotIndex, 4);

  // 5th concurrent job queues safely
  const a6 = coord.acquireSlot({ jobId: 'o6', poolKey: 'office', priorityTier: 'standard', nowMs: t0 + 5300 });
  assert.equal(a6.acquired, false);
  assert.equal(a6.queuePosition, 1);

  // After warm window (55s for office) passes without reuse, a released slot returns to idle_cold
  coord.releaseSlot({ jobId: 'o1', poolKey: 'office', durationMs: 3000, nowMs: t0 + 6000 });
  const snapAfterSleep = coord.getPoolSnapshot('office', undefined, t0 + 6000 + 60_000);
  const slot1 = snapAfterSleep.slots.find((s) => s.slotIndex === 1);
  assert.equal(slot1?.state, 'idle_cold');
});

test('Galbay SSO priority lane advances ahead of regular guests, while 90s aging prevents guest starvation', () => {
  const coord = new ContainerPoolCoordinator();
  const t0 = 1_700_000_000_000;

  // Fill both media slots (2/2)
  coord.acquireSlot({ jobId: 'busy-1', poolKey: 'media', priorityTier: 'standard', nowMs: t0 });
  coord.acquireSlot({ jobId: 'busy-2', poolKey: 'media', priorityTier: 'standard', nowMs: t0 + 10 });

  // Guest enters queue first, then SSO user enters 2s later
  coord.enqueueJob({ jobId: 'guest-1', poolKey: 'media', priorityTier: 'standard', nowMs: t0 + 1000 });
  coord.enqueueJob({ jobId: 'sso-1', poolKey: 'media', priorityTier: 'sso_priority', nowMs: t0 + 3000 });

  const tGuestBefore = coord.getJobTelemetry('guest-1', 'media', t0 + 4000);
  const tSsoBefore = coord.getJobTelemetry('sso-1', 'media', t0 + 4000);
  assert.equal(tSsoBefore?.queuePosition, 1);
  assert.equal(tGuestBefore?.queuePosition, 2);

  // Release 1 slot at t0 + 5000: Guest should NOT jump ahead of SSO-1
  coord.releaseSlot({ jobId: 'busy-1', poolKey: 'media', durationMs: 5000, nowMs: t0 + 5000 });
  const guestBlocked = coord.acquireSlot({ jobId: 'guest-1', poolKey: 'media', priorityTier: 'standard', nowMs: t0 + 5100 });
  assert.equal(guestBlocked.acquired, false);
  const ssoAcquired = coord.acquireSlot({ jobId: 'sso-1', poolKey: 'media', priorityTier: 'sso_priority', nowMs: t0 + 5200 });
  assert.equal(ssoAcquired.acquired, true);
  assert.equal(ssoAcquired.usedWarmSlot, true);

  // Now test anti-starvation aging: guest-1 waits > 90s while a brand-new sso-2 arrives
  const agedNow = t0 + 1000 + GUEST_AGING_BOOST_MS + 5000;
  coord.enqueueJob({ jobId: 'sso-2', poolKey: 'media', priorityTier: 'sso_priority', nowMs: agedNow - 1000 });
  const tGuestAged = coord.getJobTelemetry('guest-1', 'media', agedNow);
  const tSsoNew = coord.getJobTelemetry('sso-2', 'media', agedNow);
  assert.equal(tGuestAged?.agingBoosted, true);
  assert.equal(tGuestAged?.queuePosition, 1);
  assert.equal(tSsoNew?.queuePosition, 2);
});

test('hard lease TTL auto-recovers wedged slots and status response redacts unauthorized jobIds', () => {
  const coord = new ContainerPoolCoordinator();
  const t0 = 1_700_000_000_000;

  // Lease slot #1 on niche pool (TTL = 240s) and never release (simulating container crash)
  const first = coord.acquireSlot({ jobId: 'crashed-job', poolKey: 'niche', priorityTier: 'standard', nowMs: t0 });
  assert.equal(first.acquired, true);
  assert.equal(first.slotIndex, 1);

  // Privacy check: buildStatusResponse only returns jobIds explicitly authorized by caller
  const publicResp = coord.buildStatusResponse({ authorizedJobIds: new Set(), nowMs: t0 + 1000 });
  assert.equal(Object.keys(publicResp.jobs).length, 0);
  assert.equal(publicResp.pools.niche.slots[0].activeJobId, null);

  const authorizedResp = coord.buildStatusResponse({
    authorizedJobIds: new Set(['crashed-job']),
    nowMs: t0 + 1000,
  });
  assert.ok(authorizedResp.jobs['crashed-job']);
  assert.equal(authorizedResp.jobs['other-users-job'], undefined);
  assert.equal(authorizedResp.pools.niche.slots[0].activeJobId, 'crashed-job');

  // After TTL expires (241s later), slot #1 auto-recovers and can be acquired by a new job
  const recovered = coord.acquireSlot({
    jobId: 'healthy-job',
    poolKey: 'niche',
    priorityTier: 'standard',
    nowMs: t0 + CONTAINER_POOL_CONFIGS.niche.leaseTtlMs + 1000,
  });
  assert.equal(recovered.acquired, true);
  assert.equal(recovered.slotIndex, 1);
});

test('formatEtaLabel formats seconds and minutes cleanly in ID and EN', () => {
  assert.equal(formatEtaLabel(0, 'id'), '~1 dtk');
  assert.equal(formatEtaLabel(14, 'id'), '~14 dtk');
  assert.equal(formatEtaLabel(75, 'id'), '~1 mnt 15 dtk');
  assert.equal(formatEtaLabel(120, 'en'), '~2m');
  assert.equal(formatEtaLabel(85, 'en'), '~1m 25s');
});

test('resolveEffectivePoolCapacity scales dynamically from 4/4/2/2 (CF-only) up to 8/8/4/4 (CF + Azure maxReplicas)', () => {
  // CF-only
  assert.deepEqual(resolveEffectivePoolCapacity('office', {}), {
    poolKey: 'office',
    cloudflareMaxSlots: 4,
    azureMaxSlots: 0,
    totalMaxSlots: 4,
    hybridEnabled: false,
  });
  assert.deepEqual(resolveEffectivePoolCapacity('media', { office: true }), {
    poolKey: 'media',
    cloudflareMaxSlots: 2,
    azureMaxSlots: 0,
    totalMaxSlots: 2,
    hybridEnabled: false,
  });

  // Full Azure active across all 4 pools -> 8/8/4/4 (24 total slots)
  const fullAzure = { office: true, asset: true, media: true, niche: true };
  assert.equal(resolveEffectivePoolCapacity('office', fullAzure).totalMaxSlots, 8);
  assert.equal(resolveEffectivePoolCapacity('asset', fullAzure).totalMaxSlots, 8);
  assert.equal(resolveEffectivePoolCapacity('media', fullAzure).totalMaxSlots, 4);
  assert.equal(resolveEffectivePoolCapacity('niche', fullAzure).totalMaxSlots, 4);
});

test('hybrid coordinator honors 50:50 preferredProvider leasing, cross-provider overflow, and preserves active leases on reconfigure', () => {
  const coord = new ContainerPoolCoordinator({
    office: true,
    asset: true,
    media: true,
    niche: true,
  });
  const t0 = 1_700_000_000_000;

  const snapInit = coord.getPoolSnapshot('media', undefined, t0);
  assert.equal(snapInit.maxSlots, 4);
  assert.equal(snapInit.cloudflareMaxSlots, 2);
  assert.equal(snapInit.azureMaxSlots, 2);
  assert.equal(snapInit.hybridEnabled, true);

  // 50:50 Round-Robin: preferredProvider cloudflare -> slot #1 (CF), azure -> slot #3 (Azure)
  const cf1 = coord.acquireSlot({
    jobId: 'm-cf-1',
    poolKey: 'media',
    priorityTier: 'standard',
    preferredProvider: 'cloudflare',
    nowMs: t0,
  });
  assert.equal(cf1.acquired, true);
  assert.equal(cf1.provider, 'cloudflare');
  assert.equal(cf1.slotIndex, 1);

  const az1 = coord.acquireSlot({
    jobId: 'm-az-1',
    poolKey: 'media',
    priorityTier: 'standard',
    preferredProvider: 'azure',
    nowMs: t0 + 10,
  });
  assert.equal(az1.acquired, true);
  assert.equal(az1.provider, 'azure');
  assert.equal(az1.slotIndex, 3);
  assert.equal(az1.poolName, 'azure-media-pool-1');

  // Fill second CF slot (#2)
  const cf2 = coord.acquireSlot({
    jobId: 'm-cf-2',
    poolKey: 'media',
    priorityTier: 'standard',
    preferredProvider: 'cloudflare',
    nowMs: t0 + 20,
  });
  assert.equal(cf2.acquired, true);
  assert.equal(cf2.provider, 'cloudflare');
  assert.equal(cf2.slotIndex, 2);

  // 3rd job preferring Cloudflare overflows cleanly onto Azure slot #4 instead of queuing prematurely!
  const overflow = coord.acquireSlot({
    jobId: 'm-overflow',
    poolKey: 'media',
    priorityTier: 'standard',
    preferredProvider: 'cloudflare',
    nowMs: t0 + 30,
  });
  assert.equal(overflow.acquired, true);
  assert.equal(overflow.provider, 'azure');
  assert.equal(overflow.slotIndex, 4);

  // 5th concurrent media job safely queues (4/4 full)
  const queued = coord.acquireSlot({
    jobId: 'm-queued',
    poolKey: 'media',
    priorityTier: 'standard',
    preferredProvider: 'cloudflare',
    nowMs: t0 + 40,
  });
  assert.equal(queued.acquired, false);
  assert.equal(queued.queuePosition, 1);

  const snapBusy = coord.getPoolSnapshot('media', undefined, t0 + 50);
  assert.equal(snapBusy.busySlots, 4);
  assert.equal(snapBusy.cloudflareBusySlots, 2);
  assert.equal(snapBusy.azureBusySlots, 2);

  // Reconfiguring Azure off for office (idle) shrinks office back to 4 slots without breaking active media leases
  coord.configureHybridPools({ office: false, asset: true, media: true, niche: false });
  assert.equal(coord.getEffectiveMaxSlots('office'), 4);
  assert.equal(coord.getEffectiveMaxSlots('asset'), 8);
  assert.equal(coord.getEffectiveMaxSlots('media'), 4);
  assert.equal(coord.getEffectiveMaxSlots('niche'), 2);
  assert.equal(coord.getPoolSnapshot('media', undefined, t0 + 60).busySlots, 4);
});

test('resolveSafeCloudflarePoolName clamps hybrid slot indexes strictly within wrangler.toml max_instances', () => {
  assert.equal(resolveSafeCloudflarePoolName('office', 'office-basic-pool-1', 1), 'office-basic-pool-1');
  assert.equal(resolveSafeCloudflarePoolName('office', 'office-basic-pool-4', 4), 'office-basic-pool-4');
  assert.equal(resolveSafeCloudflarePoolName('office', 'azure-office-pool-1', 5), 'office-basic-pool-1');
  assert.equal(resolveSafeCloudflarePoolName('office', 'azure-office-pool-4', 8), 'office-basic-pool-4');
  assert.equal(resolveSafeCloudflarePoolName('media', 'azure-media-pool-1', 3), 'media-ffmpeg-pool-1');
  assert.equal(resolveSafeCloudflarePoolName('media', 'azure-media-pool-2', 4), 'media-ffmpeg-pool-2');
  assert.equal(resolveSafeCloudflarePoolName('niche', null, 4), 'niche-standard1-pool-2');
});

