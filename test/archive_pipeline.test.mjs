/**
 * Comprehensive unit & integration tests using synthetic datasets.
 * Verifies: incremental sync, mobile sync, restart catch-up, long conversations,
 * projects (gizmo_id), deduplication, checkpoint/resume, official ZIP import,
 * privacy isolation, and poller bridge integration.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { execFileSync } from 'node:child_process'

import { loadStudioConfig } from '../server/config.mjs'
import { createArchiveStore, readJsonSafe } from '../server/archive_store.mjs'
import { createArchiveListener } from '../server/listener.mjs'
import { importOfficialExport } from '../server/official_import.mjs'
import { runLocalContentProbe } from '../server/poller_bridge.mjs'
import { makeSyntheticDataset } from './synthetic_data.mjs'

async function setupTempStudio() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cgpt-studio-test-'))
  const cfgPath = path.join(root, 'studio.config.json')
  await fs.writeFile(
    cfgPath,
    JSON.stringify({
      host: '127.0.0.1',
      port: 0,
      dataDir: path.join(root, 'data'),
      reviewQueueDir: path.join(root, 'review_queue'),
      privacy: {
        defaultAllowContent: false,
        authorizedProjectIds: ['g-p-synth-creative-proj'],
        authorizedConversationIds: [],
        authorizedTitlePrefixes: ['[创作]', '[Content]', '[Article]'],
        excludedTitlePrefixes: ['[私密]', '[科研]'],
        redactSecretsInMarkdown: true,
        blockExternalModelWithoutExplicitGrant: true,
      },
      poller: { enabled: true },
    }),
    'utf8',
  )
  const config = await loadStudioConfig(cfgPath)
  const store = createArchiveStore(config)
  return { root, cfgPath, config, store }
}

test('隐私防火墙与显式授权闸门：科研/医疗/秘密/未授权对话严格隔离', async () => {
  const { store } = await setupTempStudio()
  const ds = makeSyntheticDataset()
  const stats = await store.upsertConversations([
    { conversation: ds.creativeProjectConv },
    { conversation: ds.mobileConv },
    { conversation: ds.longConv },
    { conversation: ds.researchConv },
    { conversation: ds.secretConv },
    { conversation: ds.medicalConv },
    { conversation: ds.unlistedCasualConv },
  ])

  assert.equal(stats.inserted, 7)
  assert.equal(stats.isolated, 3) // research, secret, medical
  assert.equal(stats.authorized, 3) // creativeProjectConv, mobileConv, longConv

  const queue = await readJsonSafe(store.queuePath, {})
  assert.equal(queue.eligibleCount, 3)
  assert.equal(queue.isolatedCount, 3)
  const queueIds = new Set(queue.items.map((x) => x.conversationId))
  assert.equal(queueIds.has(ds.creativeProjectConv.id), true)
  assert.equal(queueIds.has(ds.mobileConv.id), true)
  assert.equal(queueIds.has(ds.longConv.id), true)
  assert.equal(queueIds.has(ds.researchConv.id), false)
  assert.equal(queueIds.has(ds.secretConv.id), false)
  assert.equal(queueIds.has(ds.medicalConv.id), false)
  assert.equal(queueIds.has(ds.unlistedCasualConv.id), false)

  // Secret value must NEVER appear anywhere in index, queue, or quarantine metadata
  const rawIndexText = await fs.readFile(store.indexPath, 'utf8')
  const rawQueueText = await fs.readFile(store.queuePath, 'utf8')
  assert.equal(rawIndexText.includes('sk-synth1234567890abcdefghij'), false)
  assert.equal(rawQueueText.includes('sk-synth1234567890abcdefghij'), false)
})

test('长对话分支解析与截断防护：剔除被废弃分支并生成分块索引', async () => {
  const { store } = await setupTempStudio()
  const ds = makeSyntheticDataset()
  await store.upsertConversations([{ conversation: ds.longConv }])
  const idx = await store.loadIndex()
  const entry = idx.conversations[ds.longConv.id]
  assert.equal(entry.turnCount, 36)
  assert.equal(entry.isLongConversation, true)
  assert.equal(entry.hasMultipleBranches, true)
  assert.ok(entry.chunkCount >= 2)
  assert.equal(entry.branchComplete, true)

  const md = await fs.readFile(path.join(store.dataDir, entry.markdownRelPath), 'utf8')
  assert.equal(md.includes('[ABANDONED_BRANCH_MARKER]'), false)
  assert.ok(md.includes('长对话第 18 轮追问'))
})

test('增量同步、去重、标题重命名清理与断点续传/重启恢复', async () => {
  const { store } = await setupTempStudio()
  const ds = makeSyntheticDataset()

  // Simulate run-1: checkpoint says 2 pending items, only 1 uploaded before crash/restart
  await store.updateCheckpoint({
    runId: 'run-crash-1',
    stage: 'fetching',
    pendingIds: [ds.creativeProjectConv.id, ds.mobileConv.id],
  })
  const batch1 = await store.upsertConversations(
    [{ conversation: ds.creativeProjectConv }],
    { runId: 'run-crash-1' },
  )
  assert.equal(batch1.inserted, 1)

  // Listener/Browser restarts -> state snapshot must still list mobileConv as pendingResumeIds
  const stateAfterCrash = await store.getStateSnapshot()
  assert.deepEqual(stateAfterCrash.pendingResumeIds, [ds.mobileConv.id])

  // Run-2 catches up pending item + re-sends unchanged creativeProjectConv (should deduplicate!)
  const batch2 = await store.upsertConversations(
    [{ conversation: ds.creativeProjectConv }, { conversation: ds.mobileConv }],
    { runId: 'run-resume-2' },
  )
  assert.equal(batch2.deduplicated, 1)
  assert.equal(batch2.inserted, 1)

  const stateAfterResume = await store.getStateSnapshot()
  assert.deepEqual(stateAfterResume.pendingResumeIds, [])

  // Title rename updates markdown file and deletes old stale markdown path
  const oldIdx = await store.loadIndex()
  const oldMdAbs = path.join(store.dataDir, oldIdx.conversations[ds.creativeProjectConv.id].markdownRelPath)
  const renamed = structuredClone(ds.creativeProjectConv)
  renamed.title = 'AI 玩家文化视频角度（已改名）'
  renamed.update_time = ds.creativeProjectConv.update_time + 120
  const renameRes = await store.upsertConversations([{ conversation: renamed }])
  assert.equal(renameRes.updated, 1)
  const newIdx = await store.loadIndex()
  const newMdAbs = path.join(store.dataDir, newIdx.conversations[ds.creativeProjectConv.id].markdownRelPath)
  assert.notEqual(oldMdAbs, newMdAbs)
  await assert.rejects(() => fs.access(oldMdAbs))
  await assert.doesNotReject(() => fs.access(newMdAbs))
})

test('官方 Export Data (.zip) 导入与扩展同步跨来源去重', async () => {
  const { root, store } = await setupTempStudio()
  const ds = makeSyntheticDataset()

  // First sync mobileConv via extension
  await store.upsertConversations([{ conversation: ds.mobileConv }], { source: 'extension_sync' })

  // Build synthetic official export zip containing mobileConv (older/same) + creativeProjectConv (new)
  const zipPath = path.join(root, 'official-export.zip')
  const jsonPayload = JSON.stringify([ds.mobileConv, ds.creativeProjectConv])
  const pyZip = [
    'import sys, zipfile',
    'with zipfile.ZipFile(sys.argv[1], "w") as z:',
    '    z.writestr("conversations.json", sys.stdin.read())',
  ].join('\n')
  execFileSync('E:\\Anaconda\\python.exe', ['-c', pyZip, zipPath], { input: jsonPayload })

  const imp = await importOfficialExport(store, zipPath)
  assert.equal(imp.totalInExport, 2)
  assert.equal(imp.deduplicated, 1) // mobileConv deduplicated across official export vs extension sync!
  assert.equal(imp.inserted, 1) // creativeProjectConv newly imported
})

test('HTTP Listener Origin 隔离校验与 Gemini Poller 探测接入', async () => {
  const { cfgPath, config, store } = await setupTempStudio()
  const ds = makeSyntheticDataset()
  const server = createArchiveListener({ config, store })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`

  try {
    // Web origin MUST be rejected 403
    const evilRes = await fetch(`${base}/api/conversations`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ conversation: ds.creativeProjectConv }] }),
    })
    assert.equal(evilRes.status, 403)

    // Extension origin accepted
    const okRes = await fetch(`${base}/api/conversations`, {
      method: 'POST',
      headers: { Origin: 'chrome-extension://abcdefghijklmnop', 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ conversation: ds.creativeProjectConv }] }),
    })
    assert.equal(okRes.status, 200)
    const okJson = await okRes.json()
    assert.equal(okJson.stats.inserted, 1)

    // Poller probe reads archive state cleanly
    const cfgCopy = JSON.parse(await fs.readFile(cfgPath, 'utf8'))
    cfgCopy.port = port
    await fs.writeFile(cfgPath, JSON.stringify(cfgCopy), 'utf8')
    const probe = await runLocalContentProbe({ configPath: cfgPath, checkListener: true })
    assert.equal(probe.ok, true)
    assert.equal(probe.listenerReachable, true)
    assert.equal(probe.archiveStats.eligibleForContent, 1)
  } finally {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
})
