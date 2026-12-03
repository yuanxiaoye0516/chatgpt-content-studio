/**
 * ChatGPT conversation tree resolver & normalizer.
 * Handles long conversations, branches/regenerations, projects (gizmo_id), citations, thoughts,
 * multimodal metadata, and mobile/web timestamp normalization.
 */

import crypto from 'node:crypto'

const CITATION_MARK_RE = /[\uE200-\uE202][^\uE201]*[\uE201]/gs
const CITATION_CHAR_RE = /[\uE200-\uE20F]/g

/**
 * Normalize epoch seconds, epoch milliseconds, or ISO timestamps to epoch seconds (float).
 */
export function toEpochSeconds(value) {
  if (value == null || value === '') return 0
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Values above 1e12 are milliseconds (year 33658 in seconds)
    return value > 1e12 ? value / 1000 : value
  }
  const num = Number(value)
  if (Number.isFinite(num) && String(value).trim() !== '') {
    return num > 1e12 ? num / 1000 : num
  }
  const parsed = Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed / 1000 : 0
}

/**
 * Format epoch seconds to ISO-8601 UTC string.
 */
export function toIsoTimestamp(epochSec) {
  const ms = Math.round((Number(epochSec) || 0) * 1000)
  return ms > 0 ? new Date(ms).toISOString() : new Date(0).toISOString()
}

/**
 * Walk ChatGPT's mapping tree from current_node back to root, checking cycles and missing parents.
 */
export function resolveActiveBranch(mapping, currentNodeId) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
    return { messages: [], complete: false, issue: 'missing_mapping', totalNodes: 0 }
  }
  const totalNodes = Object.keys(mapping).length

  const walkLeaf = (leafId) => {
    const chain = []
    const visited = new Set()
    let cursor = leafId
    while (cursor) {
      if (visited.has(cursor)) {
        return { messages: chain, complete: false, issue: 'cycle', leafId, totalNodes }
      }
      visited.add(cursor)
      const node = mapping[cursor]
      if (!node || typeof node !== 'object') {
        return { messages: chain, complete: false, issue: 'missing_parent', leafId, totalNodes }
      }
      if (node.message) chain.unshift(node.message)
      if (node.parent == null) {
        return { messages: chain, complete: true, issue: null, leafId, totalNodes }
      }
      cursor = typeof node.parent === 'string' && node.parent ? node.parent : null
      if (!cursor && node.parent != null) {
        return { messages: chain, complete: false, issue: 'missing_parent', leafId, totalNodes }
      }
    }
    return { messages: chain, complete: false, issue: 'missing_parent', leafId, totalNodes }
  }

  if (typeof currentNodeId === 'string' && currentNodeId && mapping[currentNodeId]) {
    return walkLeaf(currentNodeId)
  }

  // Fallback for older/truncated exports: pick latest leaf node not referenced as a parent
  const parents = new Set(
    Object.values(mapping)
      .map((n) => (n && typeof n.parent === 'string' ? n.parent : null))
      .filter(Boolean),
  )
  const leaves = Object.entries(mapping)
    .filter(([id]) => !parents.has(id))
    .sort(([, a], [, b]) => toEpochSeconds(b?.message?.create_time) - toEpochSeconds(a?.message?.create_time))
  if (!leaves.length) {
    return { messages: [], complete: false, issue: 'no_resolvable_leaf', totalNodes }
  }
  const fallback = walkLeaf(leaves[0][0])
  return {
    ...fallback,
    complete: false,
    issue: currentNodeId ? 'leaf_missing' : 'current_node_missing',
  }
}

function applyContentReferences(text, metadata = {}) {
  let out = String(text || '')
  const refs = Array.isArray(metadata.content_references) ? metadata.content_references : []
  const sorted = [...refs].sort((a, b) => (b?.matched_text?.length || 0) - (a?.matched_text?.length || 0))
  for (const ref of sorted) {
    if (!ref || !ref.matched_text) continue
    let replacement = ref.alt || ''
    if (!replacement && Array.isArray(ref.items)) {
      const links = ref.items
        .filter((item) => item && item.url)
        .map((item) => `[${item.title || item.url}](${item.url})`)
      if (links.length) replacement = ` (${links.join('; ')})`
    }
    out = out.replace(ref.matched_text, replacement)
  }
  return out.replace(CITATION_MARK_RE, '').replace(CITATION_CHAR_RE, '')
}

function extractMessageText(msg) {
  const content = msg?.content || {}
  const ctype = content.content_type
  const role = msg?.author?.role || msg?.role || 'unknown'
  const meta = msg?.metadata || {}

  if (ctype === 'text') {
    const joined = (Array.isArray(content.parts) ? content.parts : [])
      .filter((p) => typeof p === 'string')
      .join('\n\n')
    return role === 'assistant' ? applyContentReferences(joined, meta) : joined
  }
  if (ctype === 'multimodal_text') {
    const out = []
    for (const part of Array.isArray(content.parts) ? content.parts : []) {
      if (typeof part === 'string') out.push(part)
      else if (part && typeof part === 'object') {
        if (part.content_type === 'audio_transcription' && part.text) {
          out.push(`[语音转写] ${part.text}`)
        } else if (part.content_type === 'image_asset_pointer') {
          out.push(`[image: ${part.asset_pointer || 'pointer'}]`)
        } else if (typeof part.text === 'string') {
          out.push(part.text)
        } else if (part.content_type) {
          out.push(`[${part.content_type}]`)
        }
      }
    }
    return out.join('\n\n')
  }
  if (ctype === 'code') {
    const lang = content.language && content.language !== 'unknown' ? content.language : ''
    return `\`\`\`${lang}\n${content.text || ''}\n\`\`\``
  }
  if (ctype === 'execution_output') {
    return `\`\`\`\n${content.text || ''}\n\`\`\``
  }
  if (ctype === 'thoughts') {
    const lines = []
    for (const t of Array.isArray(content.thoughts) ? content.thoughts : []) {
      if (t?.summary) lines.push(`**${t.summary}**`)
      if (t?.content) lines.push(t.content)
    }
    return lines.join('\n\n')
  }
  if (ctype === 'tether_quote') {
    return `> ${content.text || ''}\n\n— [${content.title || content.url || 'Source'}](${content.url || ''})`
  }
  if (ctype === 'sonic_webpage') {
    return `[${content.title || content.url || 'Web'}](${content.url || ''})`
  }
  if (Array.isArray(content.parts)) {
    return content.parts.filter((p) => typeof p === 'string').join('\n\n')
  }
  return ''
}

function inferDeviceHint(rawConv, meta = {}, messages = []) {
  const rawHint =
    meta.deviceHint ||
    rawConv.client_type ||
    rawConv.origin_platform ||
    messages.find((m) => m?.metadata?.client_type)?.metadata?.client_type ||
    ''
  if (rawHint) return String(rawHint)
  // Audio transcription parts often originate from mobile Voice mode
  const hasVoice = messages.some((m) =>
    Array.isArray(m?.content?.parts) &&
    m.content.parts.some((p) => p && typeof p === 'object' && p.content_type === 'audio_transcription'),
  )
  return hasVoice ? 'mobile_or_voice' : 'web_or_synced'
}

/**
 * Normalize either ChatGPT mapping-tree payload or official export conversation object.
 */
export function normalizeConversation(rawConv, meta = {}) {
  const conversationId = String(rawConv.conversation_id || rawConv.id || meta.id || '').trim()
  if (!conversationId) {
    throw new Error('Conversation payload is missing conversation_id / id')
  }

  let branch = { messages: [], complete: false, issue: 'no_messages', totalNodes: 0 }
  if (rawConv.mapping && typeof rawConv.mapping === 'object') {
    branch = resolveActiveBranch(rawConv.mapping, rawConv.current_node)
  } else if (Array.isArray(rawConv.messages)) {
    branch = {
      messages: rawConv.messages,
      complete: true,
      issue: null,
      totalNodes: rawConv.messages.length,
    }
  }

  const normalizedMessages = []
  for (const msg of branch.messages) {
    const role = msg?.author?.role || msg?.role
    const msgMeta = msg?.metadata || {}
    if (!role || role === 'system' || msgMeta.is_visually_hidden_from_conversation) continue
    const ctype = msg?.content?.content_type
    if (ctype === 'reasoning_recap' || ctype === 'user_editable_context' || ctype === 'model_editable_context') {
      continue
    }
    const text = extractMessageText(msg).trim()
    if (!text) continue
    normalizedMessages.push({
      id: String(msg.id || crypto.createHash('sha1').update(`${role}:${msg.create_time || 0}:${text}`).digest('hex').slice(0, 16)),
      role: role === 'tool' ? 'tool' : role === 'user' ? 'user' : 'assistant',
      contentType: ctype || 'text',
      createTime: toEpochSeconds(msg.create_time),
      text,
    })
  }

  const createTime = toEpochSeconds(rawConv.create_time ?? meta.create_time)
  const updateTime = Math.max(
    toEpochSeconds(rawConv.update_time),
    toEpochSeconds(meta.update_time),
    normalizedMessages.reduce((acc, m) => Math.max(acc, m.createTime), 0),
  )
  const title = String(rawConv.title || meta.title || 'Untitled Conversation').trim() || 'Untitled Conversation'
  const gizmoId = rawConv.gizmo_id || meta.gizmo_id || null
  const projectTitle = meta.project_title || rawConv.project_title || null
  const isArchived = Boolean(meta.is_archived ?? rawConv.is_archived)
  const isStarred = Boolean(meta.is_starred ?? rawConv.is_starred)
  const totalChars = normalizedMessages.reduce((sum, m) => sum + m.text.length, 0)

  // Stable content digest across active branch messages + title + project + flags
  const contentSha256 = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        conversationId,
        title,
        gizmoId,
        isArchived,
        isStarred,
        messages: normalizedMessages.map((m) => [m.role, m.text]),
      }),
      'utf8',
    )
    .digest('hex')

  // Long conversation chunking metadata (for downstream content extraction without truncation)
  const CHUNK_CHAR_LIMIT = 8000
  const chunks = []
  let currentChunk = []
  let currentChars = 0
  for (const m of normalizedMessages) {
    if (currentChunk.length > 0 && currentChars + m.text.length > CHUNK_CHAR_LIMIT) {
      chunks.push({ index: chunks.length, turnCount: currentChunk.length, charCount: currentChars })
      currentChunk = []
      currentChars = 0
    }
    currentChunk.push(m)
    currentChars += m.text.length
  }
  if (currentChunk.length > 0) {
    chunks.push({ index: chunks.length, turnCount: currentChunk.length, charCount: currentChars })
  }

  return {
    conversationId,
    title,
    url: `https://chatgpt.com/c/${conversationId}`,
    createTime,
    createIso: toIsoTimestamp(createTime),
    updateTime,
    updateIso: toIsoTimestamp(updateTime),
    modelSlug: rawConv.default_model_slug || meta.default_model_slug || null,
    gizmoId,
    projectTitle,
    isArchived,
    isStarred,
    deviceHint: inferDeviceHint(rawConv, meta, branch.messages),
    branchComplete: branch.complete,
    branchIssue: branch.issue,
    totalNodes: branch.totalNodes,
    hasMultipleBranches: Boolean(
      rawConv.mapping &&
      Object.values(rawConv.mapping).some((n) => Array.isArray(n?.children) && n.children.length > 1),
    ),
    turnCount: normalizedMessages.length,
    charCount: totalChars,
    isLongConversation: normalizedMessages.length >= 30 || totalChars >= 16000,
    chunkCount: chunks.length,
    chunks,
    contentSha256,
    messages: normalizedMessages,
  }
}
