/**
 * ChatGPT Content Studio Sync - MV3 Service Worker.
 *
 * Security & privacy guarantees:
 *  - Login cookies stay strictly inside Chrome/Edge. The short-lived accessToken from
 *    /api/auth/session is kept ONLY in memory during a sync run and is NEVER saved to disk
 *    or transmitted to the localhost listener.
 *  - Read-only against chatgpt.com: never edits, deletes, or posts messages.
 *  - Incremental sync + Projects (gizmos/snorlax) + archived chats + checkpoint/resume across restarts.
 */

const CHATGPT_ORIGIN = 'https://chatgpt.com'
const DEFAULT_SERVER = 'http://127.0.0.1:18791'
const PAGE_SIZE = 100
const BATCH_SIZE = 5
const REQUEST_GAP_MS = 2000
const ALARM_INTERVAL_MIN = 15
const PAGE_LOAD_COOLDOWN_MS = 10 * 60 * 1000
const HEARTBEAT_STALE_MS = 3 * 60 * 1000

const storageGet = async (key) => (await chrome.storage.local.get(key))[key]
const storageSet = (obj) => chrome.storage.local.set(obj)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function getServerUrl() {
  const custom = await storageGet('serverUrl')
  return typeof custom === 'string' && custom.startsWith('http://127.0.0.1:') ? custom : DEFAULT_SERVER
}

function ensureAlarm() {
  chrome.alarms.create('content-studio-sync-tick', { periodInMinutes: ALARM_INTERVAL_MIN })
}

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm()
  // Catch-up sync shortly after browser restart
  maybeSync(0, [], 'browser_startup')
})

chrome.runtime.onInstalled.addListener(async () => {
  ensureAlarm()
  await storageSet({ run: null })
})

async function setStage(stageText) {
  await storageSet({ run: { stage: stageText, heartbeat: Date.now() } })
}

async function wakefulSleep(ms, label) {
  for (let remaining = ms; remaining > 0; remaining -= 10000) {
    await setStage(`${label} (${Math.ceil(remaining / 1000)}s)`)
    await sleep(Math.min(remaining, 10000))
  }
}

async function updateBadge(errorText) {
  await chrome.action.setBadgeText({ text: errorText ? '!' : '' })
  await chrome.action.setBadgeBackgroundColor({ color: errorText ? '#c62828' : '#1b5e20' })
  const lastOk = await storageGet('lastSuccess')
  const when = lastOk ? new Date(lastOk).toLocaleString() : 'never'
  await chrome.action.setTitle({
    title: `ChatGPT Content Studio Sync\nLast sync: ${when}${errorText ? `\nError: ${errorText}` : ''}`,
  })
}

async function localServer(method, path, body) {
  const base = await getServerUrl()
  let res
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    })
  } catch (err) {
    throw new Error(`本地服务未启动 (${base}): ${err.message}`)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data.error || `本地服务错误 HTTP ${res.status}`)
  }
  return data
}

async function chatgptGet(path, accessToken, accountId = null) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const headers = { Accept: 'application/json' }
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`
    if (accountId) headers['ChatGPT-Account-ID'] = accountId
    const res = await fetch(`${CHATGPT_ORIGIN}${path}`, {
      credentials: 'include',
      headers,
      signal: AbortSignal.timeout(45000),
    })
    if (res.status === 429) {
      const retryHeader = Number(res.headers.get('Retry-After'))
      const waitSec = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 30 * (attempt + 1)
      await wakefulSleep(waitSec * 1000, `ChatGPT 限流退避中`)
      continue
    }
    if ((res.status === 403 || res.status === 404) && accountId) {
      const fallback = await fetch(`${CHATGPT_ORIGIN}${path}`, {
        credentials: 'include',
        headers: accessToken ? { Accept: 'application/json', Authorization: `Bearer ${accessToken}` } : {},
        signal: AbortSignal.timeout(45000),
      })
      if (fallback.ok) return fallback.json()
    }
    if (!res.ok) {
      const err = new Error(`${path.split('?')[0]}: HTTP ${res.status}`)
      err.status = res.status
      throw err
    }
    return res.json()
  }
  throw new Error(`${path.split('?')[0]}: 多次 429 限流后放弃`)
}

function toEpochSec(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? value / 1000 : value
  const parsed = Date.parse(String(value || ''))
  return Number.isFinite(parsed) ? parsed / 1000 : 0
}

async function listAllConversations(accessToken, accountId) {
  const byId = new Map()
  for (const archived of [false, true]) {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const data = await chatgptGet(
        `/backend-api/conversations?offset=${offset}&limit=${PAGE_SIZE}&order=updated&is_archived=${archived}&hide_snorlax=false`,
        accessToken,
        accountId,
      )
      const items = data.items || data.conversations || []
      for (const item of items) {
        if (!item?.id) continue
        byId.set(item.id, { ...item, is_archived: archived })
      }
      if (items.length < PAGE_SIZE) break
      await sleep(300)
    }
  }

  // Projects ("项目区" / snorlax gizmos)
  try {
    let cursor = null
    let first = true
    while (first || cursor) {
      first = false
      const q = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      const sb = await chatgptGet(`/backend-api/gizmos/snorlax/sidebar?conversations_per_gizmo=0${q}`, accessToken, accountId)
      for (const item of sb.items || []) {
        const g = item?.gizmo?.gizmo || item?.gizmo || item
        const gid = g?.id || g?.gizmo_id
        const gTitle = g?.display?.name || g?.name || null
        if (!gid) continue
        for (let pCur = '0'; pCur != null; ) {
          const projData = await chatgptGet(
            `/backend-api/gizmos/${encodeURIComponent(gid)}/conversations?cursor=${encodeURIComponent(pCur)}`,
            accessToken,
            accountId,
          )
          const pItems = projData.items || projData.conversations || []
          for (const pit of pItems) {
            const cid = pit.conversation_id || pit.id
            if (!cid) continue
            const prev = byId.get(cid) || {}
            byId.set(cid, {
              ...prev,
              ...pit,
              id: cid,
              gizmo_id: gid,
              project_title: gTitle,
            })
          }
          pCur = projData.cursor && pItems.length ? projData.cursor : null
          if (pCur) await sleep(300)
        }
      }
      cursor = sb.cursor || null
    }
  } catch {
    // Projects endpoint may be unavailable on some accounts; standard listing still completes.
  }

  return [...byId.values()]
}

async function runSync(forceIds = [], trigger = 'manual') {
  const runId = `sync-${Date.now()}`
  const summary = { trigger, listed: 0, todo: 0, fetched: 0, deduplicated: 0, isolated: 0, authorized: 0 }
  const errors = []
  let errorText = null

  try {
    const pausedLocal = await storageGet('paused')
    if (pausedLocal) return

    await setStage('连接本地档案服务')
    const state = await localServer('GET', '/api/state')
    if (state.paused) return

    await setStage('校验浏览器登录态')
    const sessionRes = await fetch(`${CHATGPT_ORIGIN}/api/auth/session`, {
      credentials: 'include',
      signal: AbortSignal.timeout(30000),
    })
    const session = await sessionRes.json().catch(() => ({}))
    const accessToken = session?.accessToken || ''
    if (!accessToken) {
      throw new Error('浏览器未登录 chatgpt.com，请先在标签页登录后重试（Cookie 不离开浏览器）')
    }
    const accountId = session?.account?.id || session?.activeAccount?.id || null

    await setStage('拉取会话与项目区目录')
    const listing = await listAllConversations(accessToken, accountId)
    summary.listed = listing.length

    const known = state.ids || {}
    const resumeSet = new Set(state.pendingResumeIds || [])
    const forceSet = new Set(forceIds.filter(Boolean))

    const todoMap = new Map()
    for (const meta of listing) {
      const prev = known[meta.id]
      const remoteUpdated = toEpochSec(meta.update_time)
      const needsFetch =
        forceSet.has(meta.id) ||
        resumeSet.has(meta.id) ||
        !prev ||
        remoteUpdated > (prev.updateTime || 0) + 0.001
      if (needsFetch) todoMap.set(meta.id, meta)
    }
    for (const extraId of [...resumeSet, ...forceSet]) {
      if (!todoMap.has(extraId)) todoMap.set(extraId, { id: extraId })
    }

    const todo = [...todoMap.values()]
    summary.todo = todo.length

    if (todo.length > 0) {
      await localServer('POST', '/api/checkpoint', {
        runId,
        stage: 'fetching',
        pendingIds: todo.map((m) => m.id),
      })
    }

    let batch = []
    for (let i = 0; i < todo.length; i += 1) {
      const meta = todo[i]
      await setStage(`增量同步 ${i + 1}/${todo.length}`)
      if (i > 0) await sleep(REQUEST_GAP_MS)
      try {
        const conversation = await chatgptGet(`/backend-api/conversation/${encodeURIComponent(meta.id)}`, accessToken, accountId)
        batch.push({ meta, conversation })
        summary.fetched += 1
      } catch (err) {
        errors.push(`${meta.id}: ${err.message}`)
        await localServer('POST', '/api/checkpoint', {
          runId,
          failedItem: { id: meta.id, error: err.message },
        }).catch(() => {})
      }

      if (batch.length >= BATCH_SIZE || i === todo.length - 1) {
        if (batch.length > 0) {
          const res = await localServer('POST', '/api/conversations', {
            runId,
            source: 'extension_sync',
            force: forceSet.size > 0,
            items: batch,
          })
          const st = res.stats || {}
          summary.deduplicated += st.deduplicated || 0
          summary.isolated += st.isolated || 0
          summary.authorized += st.authorized || 0
          batch = []
        }
      }
    }

    await setStage('更新索引与完成标记')
    const slimListing = listing.map((m) => ({
      id: m.id,
      is_archived: Boolean(m.is_archived),
      is_starred: Boolean(m.is_starred),
      gizmo_id: m.gizmo_id || null,
      project_title: m.project_title || null,
    }))
    await localServer('POST', '/api/sync-done', {
      runId,
      listing: slimListing,
      summary,
      errors,
      extension: { version: chrome.runtime.getManifest().version },
    })

    if (errors.length > 0) {
      errorText = `${errors.length} 条会话失败：${errors[0]}`
    }
    await storageSet({ lastSuccess: Date.now() })
  } catch (err) {
    errorText = err instanceof Error ? err.message : String(err)
  }

  await storageSet({
    lastFinished: Date.now(),
    lastSummary: summary,
    lastError: errorText,
    run: null,
  })
  await updateBadge(errorText)
}

let inFlight = null
let queuedForce = []

async function maybeSync(minIntervalMs, forceIds = [], trigger = 'alarm') {
  if (inFlight) {
    if (forceIds.length) queuedForce.push(...forceIds)
    return inFlight
  }
  const run = await storageGet('run')
  if (run && Date.now() - run.heartbeat < HEARTBEAT_STALE_MS) return null
  const lastFinished = (await storageGet('lastFinished')) || 0
  if (Date.now() - lastFinished < minIntervalMs) return null

  inFlight = runSync(forceIds, trigger).finally(() => {
    inFlight = null
    if (queuedForce.length > 0) {
      const nextForce = [...new Set(queuedForce)]
      queuedForce = []
      maybeSync(0, nextForce, 'queued')
    }
  })
  return inFlight
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'content-studio-sync-tick') {
    maybeSync(ALARM_INTERVAL_MIN * 60 * 1000, [], 'alarm')
  }
})

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false
  if (msg.type === 'page-loaded') {
    maybeSync(PAGE_LOAD_COOLDOWN_MS, msg.conversationId ? [msg.conversationId] : [], 'page_load')
    sendResponse({ ok: true })
    return false
  }
  if (msg.type === 'sync-now') {
    maybeSync(0, msg.forceIds || [], 'popup')
    sendResponse({ ok: true })
    return false
  }
  return false
})
