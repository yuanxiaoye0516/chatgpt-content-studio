/**
 * Studio configuration loader with safe fail-closed privacy defaults.
 */

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const STUDIO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
export const DEFAULT_CONFIG_PATH = path.join(STUDIO_ROOT, 'config', 'studio.config.json')

export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 1,
  host: '127.0.0.1',
  port: 18791,
  dataDir: './data',
  reviewQueueDir: './review_queue',
  allowedExtensionIds: [],
  allowAnyChromeOrEdgeExtensionOrigin: true,
  sync: {
    pollIntervalMinutes: 15,
    minPageLoadIntervalMinutes: 10,
    batchSize: 5,
    requestGapMs: 2000,
    paused: false,
    includeArchived: true,
    includeProjects: true,
  },
  privacy: {
    defaultAllowContent: false,
    authorizedProjectIds: [],
    authorizedConversationIds: [],
    authorizedTitlePrefixes: ['[创作]', '[Content]', '[Video]', '[Article]'],
    excludedProjectIds: [],
    excludedTitlePrefixes: ['[私密]', '[Private]', '[科研]', '[Research]', '[医疗]', '[Medical]'],
    redactSecretsInMarkdown: true,
    blockExternalModelWithoutExplicitGrant: true,
  },
  poller: {
    enabled: true,
    mode: 'local_index_and_seed_only',
    externalModelDispatchEnabled: false,
    maxQueueItemsPerProbe: 10,
  },
})

function mergeSection(base, override) {
  return { ...base, ...(override && typeof override === 'object' ? override : {}) }
}

/**
 * Load studio configuration from explicit path, CHATGPT_STUDIO_CONFIG env, or default config file.
 */
export async function loadStudioConfig(configPath = '') {
  const target = path.resolve(
    configPath || process.env.CHATGPT_STUDIO_CONFIG || DEFAULT_CONFIG_PATH,
  )
  let raw = {}
  try {
    const text = await fs.readFile(target, 'utf8')
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  const baseDir = path.dirname(path.dirname(target))
  const resolved = {
    ...DEFAULT_CONFIG,
    ...raw,
    sync: mergeSection(DEFAULT_CONFIG.sync, raw.sync),
    privacy: mergeSection(DEFAULT_CONFIG.privacy, raw.privacy),
    poller: mergeSection(DEFAULT_CONFIG.poller, raw.poller),
    configPath: target,
  }
  const resolveRel = (p, fallback) => {
    const chosen = typeof p === 'string' && p.trim() ? p.trim() : fallback
    return path.isAbsolute(chosen) ? chosen : path.resolve(baseDir, chosen)
  }
  resolved.dataDir = resolveRel(resolved.dataDir, './data')
  resolved.reviewQueueDir = resolveRel(resolved.reviewQueueDir, './review_queue')
  return resolved
}
