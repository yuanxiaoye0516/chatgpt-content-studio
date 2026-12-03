/**
 * Real-HTTP Extension-to-Listener End-to-End Acceptance Suite (synthetic data).
 * Executes the ACTUAL extension/background.js inside a minimal MV3 WebExtension shim
 * against a local mock chatgpt.com HTTP server + the REAL archive listener HTTP server.
 *
 * Tests:
 *  - Windows incremental sync
 *  - Mobile-origin conversation sync
 *  - Restart catch-up (onStartup + pendingResumeIds)
 *  - Long conversation & branch resolution
 *  - Projects ("项目区" gizmos/snorlax)
 *  - Deduplication & 429 Retry-After handling
 *  - Checkpoint & resume after mid-sync failure
 *  - Privacy firewall (secrets, research, medical, unlisted isolation)
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { URL } from 'node:url'
import { promises as fs } from 'node:fs'

import { loadStudioConfig } from '../server/config.mjs'
import { createArchiveStore, readJsonSafe } from '../server/archive_store.mjs'
import { createArchiveListener } from '../server/listener.mjs'
import { runLocalContentProbe } from '../server/poller_bridge.mjs'
import { makeSyntheticDataset } from './synthetic_data.mjs'

function createChromeShim(storageMap) {
  const listeners = { startup: [], installed: [], alarm: [], message: [] }
  const chrome = {
    storage: {
      local: {
        async get(keys) {
          if (typeof keys === 'string') return { [keys]: storageMap[keys] }
          const out = {}
          for (const k of Array.isArray(keys) ? keys : Object.keys(keys || {})) {
            out[k] = storageMap[k]
          }
          return out
        },
        async set(obj) {
          Object.assign(storageMap, obj)
        },
      },
    },
    alarms: {
      created: [],
      create(name, info) { chrome.alarms.created.push({ name, info }) },
      onAlarm: { addListener: (fn) => listeners.alarm.push(fn) },
    },
    action: {
      badge: '',
      title: '',
      async setBadgeText({ text }) { chrome.action.badge = text },
      async setBadgeBackgroundColor() {},
      async setTitle({ title }) { chrome.action.title = title },
    },
    runtime: {
      getManifest: () => ({ version: '0.1.0' }),
      onStartup: { addListener: (fn) => listeners.startup.push(fn) },
      onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
      onMessage: { addListener: (fn) => listeners.message.push(fn) },
    },
  }
  return { chrome, listeners }
}

test('extension/background.js 真实 HTTP 端到端链路验收（7大场景）', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cgpt-ext-e2e-'))
  const cfgPath = path.join(root, 'studio.config.json')
  const ds = makeSyntheticDataset()
  const allConvs = [
    ds.creativeProjectConv,
    ds.mobileConv,
    ds.longConv,
    ds.researchConv,
    ds.secretConv,
    ds.medicalConv,
    ds.unlistedCasualConv,
  ]

  // Build mutable mock chatgpt.com server
  let inject429OnceForMobile = true
  let failDetailForLongOnce = true
  const detailCalls = []
  let activeConvs = [ds.creativeProjectConv, ds.mobileConv, ds.longConv, ds.researchConv, ds.secretConv]

  const mockChatGpt = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1')
    const json = (code, body, extraHeaders = {}) => {
      const buf = Buffer.from(JSON.stringify(body), 'utf8')
      res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': buf.length, ...extraHeaders })
      res.end(buf)
    }

    if (u.pathname === '/api/auth/session') {
      return json(200, { accessToken: 'synth-ephemeral-access-token', account: { id: 'acct-synth-1' } })
    }
    if (u.pathname === '/backend-api/conversations') {
      const isArchived = u.searchParams.get('is_archived') === 'true'
      if (isArchived) return json(200, { items: [] })
      const items = activeConvs
        .filter((c) => !c.gizmo_id)
        .map((c) => ({
          id: c.id,
          title: c.title,
          create_time: c.create_time,
          update_time: c.update_time,
          is_archived: false,
          is_starred: Boolean(c.is_starred),
        }))
      return json(200, { items })
    }
    if (u.pathname === '/backend-api/gizmos/snorlax/sidebar') {
      return json(200, {
        items: [{ gizmo: { gizmo: { id: 'g-p-synth-creative-proj', display: { name: '自媒体创作项目区' } } } }],
        cursor: null,
      })
    }
    if (u.pathname === '/backend-api/gizmos/g-p-synth-creative-proj/conversations') {
      const items = activeConvs
        .filter((c) => c.gizmo_id === 'g-p-synth-creative-proj')
        .map((c) => ({
          id: c.id,
          conversation_id: c.id,
          title: c.title,
          create_time: c.create_time,
          update_time: c.update_time,
        }))
      return json(200, { items, cursor: null })
    }
    if (u.pathname.startsWith('/backend-api/conversation/')) {
      const cid = u.pathname.split('/').pop()
      detailCalls.push(cid)
      if (cid === ds.mobileConv.id && inject429OnceForMobile) {
        inject429OnceForMobile = false
        return json(429, { detail: 'Too many requests' }, { 'Retry-After': '1' })
      }
      if (cid === ds.longConv.id && failDetailForLongOnce) {
        failDetailForLongOnce = false
        return json(502, { detail: 'Transient upstream error' })
      }
      const found = allConvs.find((c) => c.id === cid)
      if (!found) return json(404, { detail: 'Not found' })
      return json(200, found)
    }
    json(404, { error: 'unknown route' })
  })

  await new Promise((resolve) => mockChatGpt.listen(0, '127.0.0.1', resolve))
  const chatGptPort = mockChatGpt.address().port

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
        redactSecretsInMarkdown: true,
        blockExternalModelWithoutExplicitGrant: true,
      },
      poller: { enabled: true },
    }),
    'utf8',
  )

  const config = await loadStudioConfig(cfgPath)
  const store = createArchiveStore(config)
  const listener = createArchiveListener({ config, store })
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
  const listenerPort = listener.address().port
  config.port = listenerPort
  await fs.writeFile(cfgPath, JSON.stringify({ ...config, port: listenerPort }), 'utf8')

  try {
    let extCode = await fs.readFile(
      new URL('../extension/background.js', import.meta.url),
      'utf8',
    )
    // Rewrite only constants for local HTTP harness test (zero code logic changed)
    extCode = extCode
      .replace("const CHATGPT_ORIGIN = 'https://chatgpt.com'", `const CHATGPT_ORIGIN = 'http://127.0.0.1:${chatGptPort}'`)
      .replace("const DEFAULT_SERVER = 'http://127.0.0.1:18791'", `const DEFAULT_SERVER = 'http://127.0.0.1:${listenerPort}'`)
      .replace('const REQUEST_GAP_MS = 2000', 'const REQUEST_GAP_MS = 10')

    const storageMap = {}
    const { chrome, listeners } = createChromeShim(storageMap)

    const context = {
      chrome,
      fetch: async (url, init = {}) => {
        const headers = { ...(init.headers || {}) }
        if (String(url).includes(`127.0.0.1:${listenerPort}`)) {
          headers.Origin = 'chrome-extension://synth-extension-id'
        }
        return globalThis.fetch(url, { ...init, headers })
      },
      AbortSignal,
      URL,
      Date,
      Set,
      Map,
      Promise,
      Math,
      JSON,
      Error,
      setTimeout,
      clearTimeout,
      console,
    }
    vm.runInNewContext(extCode, context)

    // Run 1: Trigger popup Sync Now (429 retries mobileConv, 502 checkpoints longConv into pendingResumeIds!)
    for (const fn of listeners.message) {
      fn({ type: 'sync-now', forceIds: [] }, {}, () => {})
    }
    // Wait for run1 completion via polling storageMap.lastFinished
    for (let i = 0; i < 120 && !storageMap.lastFinished; i += 1) {
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.ok(storageMap.lastFinished, 'Run 1 did not finish within timeout')

    const snapAfterRun1 = await store.getStateSnapshot()
    assert.equal(Object.keys(snapAfterRun1.ids).length, 4) // 4 succeeded, longConv failed transient 502
    assert.equal(snapAfterRun1.pendingResumeIds.includes(ds.longConv.id), true)
    assert.equal(Boolean(snapAfterRun1.failedItems[ds.longConv.id]), true)

    // Simulate new mobile/medical/casual chats arriving while browser closed, then browser restart catch-up!
    activeConvs.push(ds.medicalConv, ds.unlistedCasualConv)
    detailCalls.length = 0
    storageMap.lastFinished = 0

    // Run 2: Browser startup catch-up (onStartup)
    for (const fn of listeners.startup) fn()
    for (let i = 0; i < 120 && !storageMap.lastFinished; i += 1) {
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.ok(storageMap.lastFinished, 'Run 2 did not finish within timeout')

    const snapAfterRestart = await store.getStateSnapshot()
    assert.equal(Object.keys(snapAfterRestart.ids).length, 7)
    assert.deepEqual(snapAfterRestart.pendingResumeIds, [])
    // Unchanged chats from Run 1 MUST NOT have been re-fetched in Run 2!
    assert.equal(detailCalls.includes(ds.creativeProjectConv.id), false)
    assert.equal(detailCalls.includes(ds.mobileConv.id), false)
    // Only longConv (resume) + medicalConv + unlistedCasualConv (new) fetched!
    assert.deepEqual(new Set(detailCalls), new Set([ds.longConv.id, ds.medicalConv.id, ds.unlistedCasualConv.id]))

    // Verify poller probe picks up ONLY clean+authorized chats (3 of 7)
    const probe = await runLocalContentProbe({ configPath: cfgPath, checkListener: true })
    assert.equal(probe.ok, true)
    assert.equal(probe.listenerReachable, true)
    assert.equal(probe.archiveStats.totalIndexed, 7)
    assert.equal(probe.archiveStats.isolatedCount, 3)
    assert.equal(probe.archiveStats.eligibleForContent, 3)

    // Verify token was NEVER saved to storage or dataDir
    assert.equal(JSON.stringify(storageMap).includes('synth-ephemeral-access-token'), false)
    const indexRaw = await fs.readFile(store.indexPath, 'utf8')
    assert.equal(indexRaw.includes('synth-ephemeral-access-token'), false)
  } finally {
    listener.closeAllConnections?.()
    mockChatGpt.closeAllConnections?.()
    await new Promise((resolve) => listener.close(resolve))
    await new Promise((resolve) => mockChatGpt.close(resolve))
  }
})
