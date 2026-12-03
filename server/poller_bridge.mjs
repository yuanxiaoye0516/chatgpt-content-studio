/**
 * Local Content Probe Bridge for Agent Bridge Gemini Poller.
 * Reads ONLY local archive metadata/seeds (never reads browser profiles, cookies, or private workspaces).
 * Safe & fail-open: never throws out to interrupt Notion task polling.
 */

import http from 'node:http'
import path from 'node:path'
import { loadStudioConfig } from './config.mjs'
import { createArchiveStore, atomicWriteJson, readJsonSafe } from './archive_store.mjs'

function probeListenerHealth(host, port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    const req = http.get(
      { host, port, path: '/api/health', timeout: timeoutMs },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            resolve({ reachable: res.statusCode === 200, statusCode: res.statusCode, ...parsed })
          } catch {
            resolve({ reachable: false, statusCode: res.statusCode })
          }
        })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      resolve({ reachable: false, reason: 'timeout' })
    })
    req.on('error', (err) => {
      resolve({ reachable: false, reason: err.code || err.message })
    })
  })
}

export async function runLocalContentProbe({ configPath = '', checkListener = true } = {}) {
  const config = await loadStudioConfig(configPath)
  if (config.poller?.enabled === false) {
    return { ok: true, skipped: true, reason: 'poller.enabled=false' }
  }

  const store = createArchiveStore(config)
  const indexDoc = await store.loadIndex()
  const cp = await store.loadCheckpoints()
  const queue = await store.refreshPollerQueue(indexDoc)
  const lastSync = await readJsonSafe(store.lastSyncPath, null)

  const listener = checkListener
    ? await probeListenerHealth(config.host || '127.0.0.1', Number(config.port || 18791))
    : { reachable: null, reason: 'skipped' }

  const pendingContentItems = queue.items.filter((item) => {
    const entry = indexDoc.conversations[item.conversationId]
    return !entry?.contentPipeline?.processedAt
  })

  const statusSnapshot = {
    schemaVersion: 1,
    probedAt: new Date().toISOString(),
    configPath: config.configPath,
    mode: config.poller?.mode || 'local_index_and_seed_only',
    externalModelDispatchEnabled: Boolean(config.poller?.externalModelDispatchEnabled),
    listenerReachable: Boolean(listener.reachable),
    listenerDetail: listener.reachable ? 'listening' : (listener.reason || 'not_running'),
    archiveStats: {
      totalIndexed: queue.totalIndexed,
      eligibleForContent: queue.eligibleCount,
      isolatedCount: queue.isolatedCount,
      pendingResumeCount: Array.isArray(cp.pendingIds) ? cp.pendingIds.length : 0,
      failedItemCount: cp.failedItems ? Object.keys(cp.failedItems).length : 0,
      pendingContentCount: pendingContentItems.length,
    },
    lastSyncAt: lastSync?.at || null,
    pendingContentPreview: pendingContentItems
      .slice(0, Number(config.poller?.maxQueueItemsPerProbe || 10))
      .map((i) => ({
        conversationId: i.conversationId,
        title: i.title,
        gizmoId: i.gizmoId,
        updateIso: i.updateIso,
        authorizedBy: i.authorizedBy,
      })),
  }

  await atomicWriteJson(path.join(store.dataDir, 'poller-status.json'), statusSnapshot)
  return { ok: true, ...statusSnapshot }
}
