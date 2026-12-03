#!/usr/bin/env node
/**
 * Full-pipeline E2E Acceptance Runner (Synthetic Data -> Listener -> Archive -> Privacy Gate -> Poller -> Content Package).
 * Produces reproducible test evidence JSON in scratch/ or stdout without polluting production data/.
 */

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
import { makeSyntheticDataset } from '../test/synthetic_data.mjs'

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cgpt-e2e-accept-'))
  const cfgPath = path.join(root, 'studio.config.json')
  const reviewDir = path.join(root, 'review_queue')
  await fs.writeFile(
    cfgPath,
    JSON.stringify({
      host: '127.0.0.1',
      port: 0,
      dataDir: path.join(root, 'data'),
      reviewQueueDir: reviewDir,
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
  const server = createArchiveListener({ config, store })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`
  config.port = port
  await fs.writeFile(cfgPath, JSON.stringify({ ...config, port }), 'utf8')

  try {
    const ds = makeSyntheticDataset()
    const extOrigin = 'chrome-extension://acceptancetestext'

    // 1. Checkpoint before batch fetch
    await fetch(`${base}/api/checkpoint`, {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: 'accept-run-1',
        stage: 'fetching',
        pendingIds: [ds.creativeProjectConv.id, ds.mobileConv.id, ds.longConv.id, ds.researchConv.id, ds.secretConv.id],
      }),
    })

    // 2. Batch 1 upload (simulate interruption before longConv)
    const r1 = await fetch(`${base}/api/conversations`, {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: 'accept-run-1',
        source: 'extension_sync',
        items: [
          { conversation: ds.creativeProjectConv },
          { conversation: ds.mobileConv },
          { conversation: ds.researchConv },
          { conversation: ds.secretConv },
        ],
      }),
    })
    const j1 = await r1.json()
    assert.equal(j1.stats.inserted, 4)

    // 3. Resume on restart: GET /api/state shows longConv still pending
    const state1 = await (await fetch(`${base}/api/state`, { headers: { Origin: extOrigin } })).json()
    assert.deepEqual(state1.pendingResumeIds, [ds.longConv.id])

    // 4. Batch 2 resume + duplicate replay of creativeProjectConv
    const r2 = await fetch(`${base}/api/conversations`, {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: 'accept-run-2',
        source: 'extension_sync',
        items: [
          { conversation: ds.creativeProjectConv },
          { conversation: ds.longConv },
          { conversation: ds.medicalConv },
          { conversation: ds.unlistedCasualConv },
        ],
      }),
    })
    const j2 = await r2.json()
    assert.equal(j2.stats.deduplicated, 1)
    assert.equal(j2.stats.inserted, 3)

    // 5. Finalize sync
    await fetch(`${base}/api/sync-done`, {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: 'accept-run-2', listing: [], summary: { fetched: 7 }, errors: [] }),
    })

    // 6. Official ZIP import cross-source dedup
    const zipPath = path.join(root, 'export.zip')
    execFileSync(
      'E:\\Anaconda\\python.exe',
      ['-c', 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("conversations.json", sys.stdin.read()); z.close()', zipPath],
      { input: JSON.stringify([ds.mobileConv, ds.creativeProjectConv]) },
    )
    const imp = await importOfficialExport(store, zipPath)
    assert.equal(imp.deduplicated, 2)

    // 7. Existing Gemini Poller probe
    const probe = await runLocalContentProbe({ configPath: cfgPath, checkListener: true })
    assert.equal(probe.ok, true)
    assert.equal(probe.archiveStats.totalIndexed, 7)
    assert.equal(probe.archiveStats.isolatedCount, 3)
    assert.equal(probe.archiveStats.eligibleForContent, 3)

    // 8. Automated Content Production consuming ONLY authorized seeds
    const outPkgDir = path.join(reviewDir, 'synth-pkg')
    const prodOut = execFileSync(
      'E:\\Anaconda\\python.exe',
      ['D:\\workgemini\\chatgpt-content-studio\\pipeline\\produce_content.py', '--data-dir', store.dataDir, '--out-dir', outPkgDir],
      { encoding: 'utf8' },
    )
    const prodJson = JSON.parse(prodOut)
    assert.equal(prodJson.ok, true)
    assert.equal(prodJson.seedCount, 3)

    const sourcesText = await fs.readFile(path.join(outPkgDir, 'SOURCES.md'), 'utf8')
    assert.equal(sourcesText.includes(ds.creativeProjectConv.id), true)
    assert.equal(sourcesText.includes(ds.researchConv.id), false)
    assert.equal(sourcesText.includes(ds.secretConv.id), false)
    assert.equal(sourcesText.includes('sk-synth1234567890abcdefghij'), false)

    console.log(JSON.stringify({
      ok: true,
      batch1: j1.stats,
      batch2: j2.stats,
      officialImportDedup: imp.deduplicated,
      probeStats: probe.archiveStats,
      contentSeedCount: prodJson.seedCount,
      verifiedAt: new Date().toISOString(),
    }, null, 2))
  } finally {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
