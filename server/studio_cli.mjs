#!/usr/bin/env node
/**
 * Unified CLI for ChatGPT Content Studio (Windows local-first archive & content pipeline).
 *
 * Commands:
 *   serve [--config <path>] [--port <n>]
 *   import <zip_or_dir> [--config <path>] [--force]
 *   status [--config <path>]
 *   queue [--config <path>]
 *   probe [--config <path>] [--no-listener-check]
 */

import { loadStudioConfig } from './config.mjs'
import { createArchiveStore, readJsonSafe } from './archive_store.mjs'
import { createArchiveListener } from './listener.mjs'
import { importOfficialExport } from './official_import.mjs'
import { runLocalContentProbe } from './poller_bridge.mjs'

function parseArgs(argv) {
  const positionals = []
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const key = arg.slice(2)
    const eq = key.indexOf('=')
    if (eq >= 0) {
      flags[key.slice(0, eq)] = key.slice(eq + 1)
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      flags[key] = argv[i + 1]
      i += 1
    } else {
      flags[key] = true
    }
  }
  return { positionals, flags }
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2))
  const cmd = String(positionals[0] || 'status').toLowerCase()
  const configPath = typeof flags.config === 'string' ? flags.config : ''
  const config = await loadStudioConfig(configPath)
  const store = createArchiveStore(config)

  if (cmd === 'serve') {
    const port = Number(flags.port || config.port || 18791)
    const host = config.host || '127.0.0.1'
    const server = createArchiveListener({ config, store })
    server.listen(port, host, () => {
      process.stdout.write(`ChatGPT Content Studio listener running on http://${host}:${port}\n`)
      process.stdout.write(`Archive dir: ${store.dataDir}\n`)
    })
    return
  }

  if (cmd === 'import') {
    const target = positionals[1]
    if (!target) {
      process.stderr.write('Usage: studio_cli.mjs import <export.zip|folder> [--force]\n')
      process.exitCode = 1
      return
    }
    const res = await importOfficialExport(store, target, { force: Boolean(flags.force) })
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`)
    return
  }

  if (cmd === 'status') {
    const state = await store.getStateSnapshot()
    const queue = await readJsonSafe(store.queuePath, { eligibleCount: 0, isolatedCount: 0, items: [] })
    process.stdout.write(`${JSON.stringify({
      configPath: config.configPath,
      dataDir: store.dataDir,
      port: config.port,
      paused: state.paused,
      indexedCount: Object.keys(state.ids).length,
      eligibleForContent: queue.eligibleCount || 0,
      isolatedCount: queue.isolatedCount || 0,
      pendingResumeCount: state.pendingResumeIds.length,
      failedItemCount: Object.keys(state.failedItems).length,
      lastSync: state.lastSync,
    }, null, 2)}\n`)
    return
  }

  if (cmd === 'queue') {
    const queue = await readJsonSafe(store.queuePath, { eligibleCount: 0, items: [] })
    process.stdout.write(`${JSON.stringify(queue, null, 2)}\n`)
    return
  }

  if (cmd === 'probe') {
    const res = await runLocalContentProbe({
      configPath,
      checkListener: !flags['no-listener-check'],
    })
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`)
    return
  }

  process.stderr.write(`Unknown command: ${cmd}\n`)
  process.exitCode = 1
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
