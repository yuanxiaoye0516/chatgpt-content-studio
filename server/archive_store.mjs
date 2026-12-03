/**
 * Local atomic archive store for ChatGPT conversations.
 * Maintains:
 *  - data/raw/<conversationId>.json          (original ChatGPT tree)
 *  - data/markdown/<year>/<slug>.md          (clean, secret-redacted Markdown for non-isolated chats)
 *  - data/content-seeds/<conversationId>.json (sanitized seeds ONLY for clean + authorized chats)
 *  - data/quarantine/<conversationId>.json   (isolated metadata record for research/medical/private/secrets)
 *  - data/index.json                         (searchable metadata index)
 *  - data/checkpoints.json                   (checkpoint/resume cursor & failed-item retry queue)
 *  - data/logs/sync-audit.jsonl              (metadata-only audit trail)
 */

import crypto from 'node:crypto'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { normalizeConversation, toIsoTimestamp } from './branch_resolver.mjs'
import { evaluateConversationPrivacy, redactSensitiveText } from './privacy_filter.mjs'

function safeSlug(title) {
  const cleaned = String(title || 'untitled')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  return (cleaned || 'untitled').slice(0, 60)
}

export async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true })
}

export async function readJsonSafe(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    throw error
  }
}

export async function atomicWriteText(targetPath, text) {
  await ensureDir(path.dirname(targetPath))
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  try {
    await fs.rename(tmp, targetPath)
  } catch (error) {
    await fs.unlink(tmp).catch(() => {})
    throw error
  }
}

export async function atomicWriteJson(targetPath, obj) {
  await atomicWriteText(targetPath, `${JSON.stringify(obj, null, 2)}\n`)
}

function renderMarkdown(norm, privacy, redactSecrets) {
  const frontmatter = {
    conversation_id: norm.conversationId,
    title: norm.title,
    url: norm.url,
    created_at: norm.createIso,
    updated_at: norm.updateIso,
    model: norm.modelSlug,
    gizmo_id: norm.gizmoId,
    project_title: norm.projectTitle,
    is_archived: norm.isArchived || undefined,
    is_starred: norm.isStarred || undefined,
    device_hint: norm.deviceHint,
    turn_count: norm.turnCount,
    privacy_status: privacy.status,
    content_authorized: privacy.eligibleForContent,
    content_sha256: norm.contentSha256,
  }
  const lines = ['---']
  for (const [k, v] of Object.entries(frontmatter)) {
    if (v !== undefined && v !== null && v !== '') {
      lines.push(`${k}: ${JSON.stringify(v)}`)
    }
  }
  lines.push('---', '', `# ${norm.title}`, '')
  if (!norm.branchComplete) {
    lines.push(`> [完整性提示] 活跃分支校验状态：${norm.branchIssue || 'unverified'}`, '')
  }
  for (const m of norm.messages) {
    const roleLabel = m.role === 'user' ? 'User' : m.role === 'tool' ? 'Tool' : 'ChatGPT'
    const stamp = m.createTime > 0 ? ` · ${toIsoTimestamp(m.createTime)}` : ''
    const body = redactSecrets ? redactSensitiveText(m.text).text : m.text
    lines.push(`## ${roleLabel}${stamp}`, '', body, '')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

function markdownRelPath(norm) {
  const dateObj = new Date(Math.max(0, norm.createTime || norm.updateTime || 0) * 1000)
  const year = String(dateObj.getUTCFullYear() || 1970)
  const ymd = dateObj.toISOString().slice(0, 10)
  const slug = safeSlug(norm.title)
  return path.join('markdown', year, `${ymd}--${slug}--${norm.conversationId.slice(0, 8)}.md`)
}

export function createArchiveStore(config) {
  const dataDir = path.resolve(config.dataDir)
  const rawDir = path.join(dataDir, 'raw')
  const seedsDir = path.join(dataDir, 'content-seeds')
  const quarantineDir = path.join(dataDir, 'quarantine')
  const logsDir = path.join(dataDir, 'logs')
  const indexPath = path.join(dataDir, 'index.json')
  const checkpointsPath = path.join(dataDir, 'checkpoints.json')
  const lastSyncPath = path.join(dataDir, 'last-sync.json')
  const auditLogPath = path.join(logsDir, 'sync-audit.jsonl')
  const queuePath = path.join(dataDir, 'poller-queue.json')

  let writeChain = Promise.resolve()
  function serialized(fn) {
    const next = writeChain.then(fn, fn)
    writeChain = next.catch(() => {})
    return next
  }

  async function appendAudit(event, detail = {}) {
    await ensureDir(logsDir)
    const entry = { at: new Date().toISOString(), event, ...detail }
    await fs.appendFile(auditLogPath, `${JSON.stringify(entry)}\n`, 'utf8')
  }

  async function loadIndex() {
    const doc = await readJsonSafe(indexPath, { schemaVersion: 1, updatedAt: null, conversations: {} })
    if (!doc.conversations || typeof doc.conversations !== 'object') doc.conversations = {}
    return doc
  }

  async function saveIndex(doc) {
    doc.schemaVersion = 1
    doc.updatedAt = new Date().toISOString()
    await atomicWriteJson(indexPath, doc)
  }

  async function loadCheckpoints() {
    return readJsonSafe(checkpointsPath, {
      schemaVersion: 1,
      activeRun: null,
      pendingIds: [],
      failedItems: {},
      completedCount: 0,
      updatedAt: null,
    })
  }

  async function saveCheckpoints(cp) {
    cp.schemaVersion = 1
    cp.updatedAt = new Date().toISOString()
    await atomicWriteJson(checkpointsPath, cp)
  }

  async function refreshPollerQueue(indexDoc) {
    const queueItems = Object.values(indexDoc.conversations)
      .filter((entry) => entry && entry.privacy?.eligibleForContent === true)
      .sort((a, b) => (b.updateTime || 0) - (a.updateTime || 0))
      .map((entry) => ({
        conversationId: entry.conversationId,
        title: entry.title,
        updateTime: entry.updateTime,
        updateIso: entry.updateIso,
        gizmoId: entry.gizmoId,
        projectTitle: entry.projectTitle,
        source: entry.source,
        deviceHint: entry.deviceHint,
        turnCount: entry.turnCount,
        contentSha256: entry.contentSha256,
        authorizedBy: entry.privacy?.authorizedBy || null,
        seedPath: entry.seedRelPath || null,
      }))
    const payload = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      eligibleCount: queueItems.length,
      totalIndexed: Object.keys(indexDoc.conversations).length,
      isolatedCount: Object.values(indexDoc.conversations).filter((e) => e.privacy?.status === 'isolated').length,
      items: queueItems,
    }
    await atomicWriteJson(queuePath, payload)
    return payload
  }

  async function upsertConversations(items, { source = 'extension_sync', force = false, runId = null } = {}) {
    return serialized(async () => {
      await ensureDir(rawDir)
      await ensureDir(seedsDir)
      await ensureDir(quarantineDir)
      const indexDoc = await loadIndex()
      const cp = await loadCheckpoints()
      const stats = {
        received: items.length,
        inserted: 0,
        updated: 0,
        deduplicated: 0,
        skippedStale: 0,
        isolated: 0,
        authorized: 0,
        errors: [],
      }

      for (const item of items) {
        const rawConv = item && item.conversation ? item.conversation : item
        const meta = item && item.meta ? item.meta : {}
        try {
          const norm = normalizeConversation(rawConv, meta)
          const existing = indexDoc.conversations[norm.conversationId]

          if (existing && !force) {
            const sameDigest = existing.contentSha256 === norm.contentSha256
            const existingNewer = (existing.updateTime || 0) > norm.updateTime + 0.001
            if (existingNewer) {
              stats.skippedStale += 1
              continue
            }
            if (sameDigest && Math.abs((existing.updateTime || 0) - norm.updateTime) <= 0.001) {
              stats.deduplicated += 1
              if (cp.pendingIds?.length) {
                cp.pendingIds = cp.pendingIds.filter((id) => id !== norm.conversationId)
              }
              delete cp.failedItems[norm.conversationId]
              continue
            }
          }

          const privacy = evaluateConversationPrivacy(norm, config.privacy)
          const rawRelPath = path.join('raw', `${norm.conversationId}.json`)
          await atomicWriteJson(path.join(dataDir, rawRelPath), rawConv)

          let mdRelPath = null
          let seedRelPath = null
          let quarantineRelPath = null

          // Clean up stale markdown file if conversation title changed
          if (existing?.markdownRelPath) {
            const oldMdAbs = path.join(dataDir, existing.markdownRelPath)
            const expectedNew = privacy.status === 'isolated' ? null : markdownRelPath(norm)
            if (oldMdAbs && (!expectedNew || existing.markdownRelPath !== expectedNew)) {
              await fs.unlink(oldMdAbs).catch(() => {})
            }
          }

          if (privacy.status === 'isolated') {
            stats.isolated += 1
            quarantineRelPath = path.join('quarantine', `${norm.conversationId}.meta.json`)
            await atomicWriteJson(path.join(dataDir, quarantineRelPath), {
              conversationId: norm.conversationId,
              titleRedacted: redactSensitiveText(norm.title).text,
              updateIso: norm.updateIso,
              isolatedCategories: privacy.isolatedCategories,
              isolationReasons: privacy.isolationReasons,
              quarantinedAt: new Date().toISOString(),
            })
            // Remove any prior seed if a conversation later acquired secrets/research/private content!
            if (existing?.seedRelPath) {
              await fs.unlink(path.join(dataDir, existing.seedRelPath)).catch(() => {})
            }
          } else {
            mdRelPath = markdownRelPath(norm)
            const mdBody = renderMarkdown(norm, privacy, config.privacy.redactSecretsInMarkdown !== false)
            await atomicWriteText(path.join(dataDir, mdRelPath), mdBody)
            if (existing?.quarantineRelPath) {
              await fs.unlink(path.join(dataDir, existing.quarantineRelPath)).catch(() => {})
            }
            if (privacy.eligibleForContent) {
              stats.authorized += 1
              seedRelPath = path.join('content-seeds', `${norm.conversationId}.json`)
              await atomicWriteJson(path.join(dataDir, seedRelPath), {
                schemaVersion: 1,
                conversationId: norm.conversationId,
                title: norm.title,
                url: norm.url,
                createIso: norm.createIso,
                updateIso: norm.updateIso,
                gizmoId: norm.gizmoId,
                projectTitle: norm.projectTitle,
                source,
                deviceHint: norm.deviceHint,
                authorizedBy: privacy.authorizedBy,
                contentSha256: norm.contentSha256,
                turnCount: norm.turnCount,
                charCount: norm.charCount,
                isLongConversation: norm.isLongConversation,
                messages: norm.messages.map((m) => ({
                  id: m.id,
                  role: m.role,
                  createTime: m.createTime,
                  text: redactSensitiveText(m.text).text,
                })),
              })
            } else if (existing?.seedRelPath) {
              await fs.unlink(path.join(dataDir, existing.seedRelPath)).catch(() => {})
            }
          }

          indexDoc.conversations[norm.conversationId] = {
            conversationId: norm.conversationId,
            title: privacy.hasSecrets ? redactSensitiveText(norm.title).text : norm.title,
            url: norm.url,
            createTime: norm.createTime,
            createIso: norm.createIso,
            updateTime: norm.updateTime,
            updateIso: norm.updateIso,
            modelSlug: norm.modelSlug,
            gizmoId: norm.gizmoId,
            projectTitle: norm.projectTitle,
            isArchived: norm.isArchived,
            isStarred: norm.isStarred,
            source,
            deviceHint: norm.deviceHint,
            branchComplete: norm.branchComplete,
            branchIssue: norm.branchIssue,
            totalNodes: norm.totalNodes,
            hasMultipleBranches: norm.hasMultipleBranches,
            turnCount: norm.turnCount,
            charCount: norm.charCount,
            isLongConversation: norm.isLongConversation,
            chunkCount: norm.chunkCount,
            contentSha256: norm.contentSha256,
            rawRelPath,
            markdownRelPath: mdRelPath,
            seedRelPath,
            quarantineRelPath,
            privacy: {
              status: privacy.status,
              eligibleForContent: privacy.eligibleForContent,
              authorizedBy: privacy.authorizedBy,
              isolatedCategories: privacy.isolatedCategories,
              isolationReasons: privacy.isolationReasons,
              hasSecrets: privacy.hasSecrets,
              externalModelAllowed: privacy.externalModelAllowed,
            },
            syncedAt: new Date().toISOString(),
          }

          if (existing) stats.updated += 1
          else stats.inserted += 1

          if (cp.pendingIds?.length) {
            cp.pendingIds = cp.pendingIds.filter((id) => id !== norm.conversationId)
          }
          delete cp.failedItems[norm.conversationId]
          cp.completedCount = (cp.completedCount || 0) + 1
        } catch (error) {
          const id = rawConv?.conversation_id || rawConv?.id || 'unknown'
          const msg = error instanceof Error ? error.message : String(error)
          stats.errors.push({ conversationId: id, error: msg })
          cp.failedItems[id] = {
            at: new Date().toISOString(),
            error: msg,
            attempts: ((cp.failedItems[id]?.attempts) || 0) + 1,
          }
        }
      }

      if (runId && cp.activeRun) {
        cp.activeRun.lastBatchAt = new Date().toISOString()
      }
      await saveIndex(indexDoc)
      await saveCheckpoints(cp)
      await refreshPollerQueue(indexDoc)
      await appendAudit('upsert_batch', {
        source,
        runId,
        received: stats.received,
        inserted: stats.inserted,
        updated: stats.updated,
        deduplicated: stats.deduplicated,
        isolated: stats.isolated,
        authorized: stats.authorized,
        errorCount: stats.errors.length,
      })
      return stats
    })
  }

  async function updateCheckpoint({ runId, stage, pendingIds, failedItem } = {}) {
    return serialized(async () => {
      const cp = await loadCheckpoints()
      if (runId) {
        cp.activeRun = {
          runId,
          stage: stage || cp.activeRun?.stage || 'running',
          heartbeatAt: new Date().toISOString(),
        }
      }
      if (Array.isArray(pendingIds)) {
        const merged = new Set([...(cp.pendingIds || []), ...pendingIds.filter(Boolean)])
        cp.pendingIds = [...merged]
      }
      if (failedItem && failedItem.id) {
        cp.failedItems[failedItem.id] = {
          at: new Date().toISOString(),
          error: String(failedItem.error || 'unknown'),
          attempts: ((cp.failedItems[failedItem.id]?.attempts) || 0) + 1,
        }
      }
      await saveCheckpoints(cp)
      return cp
    })
  }

  async function finalizeSync({ runId = null, listing = [], summary = {}, errors = [], extension = null } = {}) {
    return serialized(async () => {
      const indexDoc = await loadIndex()
      const cp = await loadCheckpoints()
      let flagChanges = 0
      for (const item of listing) {
        const entry = indexDoc.conversations[item.id]
        if (!entry) continue
        const nextArchived = Boolean(item.is_archived)
        const nextStarred = Boolean(item.is_starred)
        const nextGizmo = item.gizmo_id || entry.gizmoId || null
        const nextProject = item.project_title || entry.projectTitle || null
        if (
          entry.isArchived !== nextArchived ||
          entry.isStarred !== nextStarred ||
          entry.gizmoId !== nextGizmo ||
          entry.projectTitle !== nextProject
        ) {
          entry.isArchived = nextArchived
          entry.isStarred = nextStarred
          entry.gizmoId = nextGizmo
          entry.projectTitle = nextProject
          flagChanges += 1
        }
      }
      if (flagChanges > 0) await saveIndex(indexDoc)

      cp.activeRun = null
      if (!errors.length && cp.pendingIds.length === 0) {
        cp.lastCleanRunAt = new Date().toISOString()
      }
      await saveCheckpoints(cp)
      const queue = await refreshPollerQueue(indexDoc)
      const lastSync = {
        at: new Date().toISOString(),
        runId,
        summary,
        flagChanges,
        errors,
        extension,
        pendingResumeCount: cp.pendingIds.length,
        totalIndexed: queue.totalIndexed,
        eligibleCount: queue.eligibleCount,
        isolatedCount: queue.isolatedCount,
      }
      await atomicWriteJson(lastSyncPath, lastSync)
      await appendAudit('sync_done', {
        runId,
        flagChanges,
        pendingResumeCount: cp.pendingIds.length,
        errorCount: errors.length,
      })
      return lastSync
    })
  }

  async function getStateSnapshot() {
    const indexDoc = await loadIndex()
    const cp = await loadCheckpoints()
    const lastSync = await readJsonSafe(lastSyncPath, null)
    const ids = {}
    for (const [cid, entry] of Object.entries(indexDoc.conversations)) {
      ids[cid] = {
        updateTime: entry.updateTime || 0,
        contentSha256: entry.contentSha256 || '',
        isArchived: Boolean(entry.isArchived),
        isStarred: Boolean(entry.isStarred),
        gizmoId: entry.gizmoId || null,
      }
    }
    return {
      paused: Boolean(config.sync?.paused),
      ids,
      pendingResumeIds: cp.pendingIds || [],
      failedItems: cp.failedItems || {},
      activeRun: cp.activeRun || null,
      lastSync,
    }
  }

  return {
    dataDir,
    indexPath,
    checkpointsPath,
    lastSyncPath,
    queuePath,
    auditLogPath,
    loadIndex,
    loadCheckpoints,
    getStateSnapshot,
    upsertConversations,
    updateCheckpoint,
    finalizeSync,
    refreshPollerQueue,
  }
}
