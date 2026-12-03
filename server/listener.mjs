/**
 * Localhost-only HTTP archive listener (default 127.0.0.1:18791).
 * Strictly validates Origin so arbitrary web pages cannot read or inject data.
 */

import http from 'node:http'
import { URL } from 'node:url'
import { readJsonSafe } from './archive_store.mjs'

function sendJson(res, statusCode, payload) {
  const body = Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8')
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function isOriginAllowed(origin, method, config) {
  if (!origin) {
    // Allow originless local GET probes (CLI / curl / service worker GETs), reject originless POST
    return method === 'GET'
  }
  const allowedIds = Array.isArray(config.allowedExtensionIds) ? config.allowedExtensionIds : []
  for (const id of allowedIds) {
    if (origin === `chrome-extension://${id}` || origin === `extension://${id}`) return true
  }
  if (config.allowAnyChromeOrEdgeExtensionOrigin !== false) {
    if (/^(?:chrome-extension|moz-extension|extension):\/\/[a-z0-9-]+$/i.test(origin)) {
      return true
    }
  }
  return false
}

async function readBody(req, maxBytes = 64 * 1024 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) throw new Error('Request payload exceeds limit')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  return raw ? JSON.parse(raw) : {}
}

export function createArchiveListener({ config, store }) {
  const server = http.createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase()
    const parsedUrl = new URL(req.url || '/', `http://${config.host || '127.0.0.1'}`)
    const pathname = parsedUrl.pathname
    const origin = req.headers.origin || ''

    if (method === 'OPTIONS') {
      if (!isOriginAllowed(origin, 'POST', config)) {
        return sendJson(res, 403, { ok: false, error: 'Forbidden origin' })
      }
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      })
      return res.end()
    }

    if (origin && isOriginAllowed(origin, method, config)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
    }

    if (pathname === '/api/health' && method === 'GET') {
      const state = await store.getStateSnapshot()
      return sendJson(res, 200, {
        ok: true,
        paused: state.paused,
        indexedCount: Object.keys(state.ids).length,
        pendingResumeCount: state.pendingResumeIds.length,
        lastSync: state.lastSync,
      })
    }

    if (!isOriginAllowed(origin, method, config)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden origin' })
    }

    if (config.sync?.paused && method === 'POST') {
      return sendJson(res, 503, { ok: false, error: 'Sync paused in local studio.config.json' })
    }

    try {
      if (pathname === '/api/state' && method === 'GET') {
        const snapshot = await store.getStateSnapshot()
        return sendJson(res, 200, { ok: true, ...snapshot })
      }

      if (pathname === '/api/queue' && method === 'GET') {
        const queue = await readJsonSafe(store.queuePath, { eligibleCount: 0, items: [] })
        return sendJson(res, 200, { ok: true, ...queue })
      }

      if (pathname === '/api/checkpoint' && method === 'POST') {
        const body = await readBody(req)
        const cp = await store.updateCheckpoint(body)
        return sendJson(res, 200, { ok: true, checkpoint: cp })
      }

      if (pathname === '/api/conversations' && method === 'POST') {
        const body = await readBody(req)
        const items = Array.isArray(body.items) ? body.items : []
        const stats = await store.upsertConversations(items, {
          source: body.source || 'extension_sync',
          force: Boolean(body.force),
          runId: body.runId || null,
        })
        return sendJson(res, 200, { ok: true, stats })
      }

      if (pathname === '/api/sync-done' && method === 'POST') {
        const body = await readBody(req)
        const lastSync = await store.finalizeSync(body)
        return sendJson(res, 200, { ok: true, lastSync })
      }

      return sendJson(res, 404, { ok: false, error: 'Not found' })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return sendJson(res, 500, { ok: false, error: msg })
    }
  })

  return server
}
