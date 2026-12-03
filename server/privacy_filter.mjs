/**
 * Privacy firewall & explicit creative authorization gate.
 *
 * Fail-closed policy:
 *  - Secrets / credentials / PII are redacted before derivative rendering and block content eligibility.
 *  - Research (RPL/AI4RPL/dosimetry/thesis), Medical/Health, and Personal/Private/Companion chats are
 *    strictly isolated from the content production pipeline.
 *  - Even clean chats do NOT enter automated content production unless explicitly authorized via
 *    authorizedProjectIds, authorizedConversationIds, or authorizedTitlePrefixes (unless defaultAllowContent=true).
 */

const SECRET_RULES = [
  { name: 'openai_key', regex: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{16,}\b/g, mask: '[REDACTED:openai-key]' },
  { name: 'github_token', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g, mask: '[REDACTED:github-token]' },
  { name: 'notion_secret', regex: /\b(?:secret_[A-Za-z0-9]{20,}|ntn_[A-Za-z0-9]{20,})\b/g, mask: '[REDACTED:notion-token]' },
  { name: 'bearer_jwt', regex: /\bBearer\s+[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gi, mask: 'Bearer [REDACTED:jwt]' },
  { name: 'raw_jwt', regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, mask: '[REDACTED:jwt]' },
  { name: 'pem_private_key', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, mask: '[REDACTED:private-key]' },
  { name: 'header_secret', regex: /((?:authorization|cookie|set-cookie|x-api-key)\s*:\s*)[^\r\n]+/gi, mask: '$1[REDACTED:header]' },
  { name: 'kv_secret', regex: /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|client_secret|userToken)\s*[:=]\s*["']?)[^\s"',;}\r\n]{8,}/gi, mask: '$1[REDACTED:secret]' },
  { name: 'url_creds', regex: /(https?:\/\/)[^/\s:@]+:[^/\s:@]+@/gi, mask: '$1[REDACTED]@' },
]

const ISOLATION_CATEGORIES = [
  {
    category: 'research',
    reason: '科研数据与论文主稿隔离（RPL / 实验数据 / 投稿审稿内容不进内容流水线）',
    patterns: [
      /\b(?:AI4RPL|RPL|radiophotoluminescence|dosimetry|thermoluminescence)\b/i,
      /辐射光致发光|剂量计|发光玻璃|银掺杂磷酸盐|实验数据|审稿意见|论文初稿|投稿目标|rpl-paper/i,
    ],
  },
  {
    category: 'medical',
    reason: '医疗健康与个人诊疗信息隔离',
    patterns: [
      /病历|体检报告|诊断书|处方药|挂号|化验单|CT报告|MRI|心理咨询记录|用药剂量/i,
      /\b(?:diagnosis|prescription|lab\s+results|blood\s+pressure|symptom\s+log)\b/i,
    ],
  },
  {
    category: 'personal_private',
    reason: '私人对话、角色隐私库或个人财务信息隔离',
    patterns: [
      /真影|SillyTavern|zhenying-plugin|desktop-pet-ying|银行卡号|身份证号|家庭住址|私密聊天/i,
      /\b(?:bank\s+account|ssn|social\s+security|credit\s+card)\b/i,
    ],
  },
]

const PII_PATTERNS = [
  { name: 'cn_id_card', regex: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[0-9Xx]\b/g, mask: '[REDACTED:id-card]' },
  { name: 'cn_mobile', regex: /(?<!\d)1[3-9]\d{9}(?!\d)/g, mask: '[REDACTED:phone]' },
]

/**
 * Redact secrets and sensitive PII patterns without altering caller input.
 */
export function redactSensitiveText(text) {
  let out = String(text ?? '')
  const hits = []
  for (const rule of [...SECRET_RULES, ...PII_PATTERNS]) {
    const matches = out.match(rule.regex)
    if (matches && matches.length > 0) {
      hits.push({ rule: rule.name, count: matches.length })
      out = out.replace(rule.regex, rule.mask)
    }
  }
  return { text: out, hits, hasSecrets: hits.some((h) => !h.rule.startsWith('cn_')), hasPii: hits.some((h) => h.rule.startsWith('cn_')) }
}

/**
 * Classify a normalized conversation against isolation rules and creative authorization policy.
 * Never logs or exposes matched secret substrings.
 */
export function evaluateConversationPrivacy(normalizedConv, privacyCfg = {}) {
  const title = String(normalizedConv.title || '')
  const gizmoId = String(normalizedConv.gizmoId || '')
  const convId = String(normalizedConv.conversationId || '')
  const joinedText = [
    title,
    ...(normalizedConv.messages || []).map((m) => String(m.text || '')),
  ].join('\n')

  const redaction = redactSensitiveText(joinedText)
  const isolatedCategories = []
  const isolationReasons = []

  // Explicit exclusion prefixes / project IDs always isolate first.
  const excludedPrefixes = Array.isArray(privacyCfg.excludedTitlePrefixes) ? privacyCfg.excludedTitlePrefixes : []
  const excludedProjects = new Set(Array.isArray(privacyCfg.excludedProjectIds) ? privacyCfg.excludedProjectIds : [])

  if (gizmoId && excludedProjects.has(gizmoId)) {
    isolatedCategories.push('excluded_project')
    isolationReasons.push(`项目区 ${gizmoId} 位于隔离黑名单`)
  }
  if (excludedPrefixes.some((prefix) => prefix && title.startsWith(prefix))) {
    isolatedCategories.push('excluded_prefix')
    isolationReasons.push('标题前缀命中人工隔离标记')
  }

  for (const cat of ISOLATION_CATEGORIES) {
    if (cat.patterns.some((re) => re.test(joinedText))) {
      isolatedCategories.push(cat.category)
      isolationReasons.push(cat.reason)
    }
  }

  if (redaction.hasSecrets) {
    isolatedCategories.push('credentials')
    isolationReasons.push(`检测到 ${redaction.hits.filter((h) => !h.rule.startsWith('cn_')).map((h) => h.rule).join(', ')}，已脱敏并隔离`)
  }

  // Authorization check (explicit creative grant required by default)
  const authProjects = new Set(Array.isArray(privacyCfg.authorizedProjectIds) ? privacyCfg.authorizedProjectIds : [])
  const authConvs = new Set(Array.isArray(privacyCfg.authorizedConversationIds) ? privacyCfg.authorizedConversationIds : [])
  const authPrefixes = Array.isArray(privacyCfg.authorizedTitlePrefixes) ? privacyCfg.authorizedTitlePrefixes : []

  let authorizedBy = null
  if (convId && authConvs.has(convId)) authorizedBy = 'authorized_conversation_id'
  else if (gizmoId && authProjects.has(gizmoId)) authorizedBy = 'authorized_project_id'
  else if (authPrefixes.some((p) => p && title.startsWith(p))) authorizedBy = 'authorized_title_prefix'
  else if (privacyCfg.defaultAllowContent === true) authorizedBy = 'default_allow'

  const isIsolated = isolatedCategories.length > 0
  const status = isIsolated ? 'isolated' : authorizedBy ? 'clean_authorized' : 'clean_unlisted'
  const eligibleForContent = !isIsolated && Boolean(authorizedBy)

  return {
    status,
    eligibleForContent,
    authorizedBy,
    isolatedCategories,
    isolationReasons,
    redactionHits: redaction.hits,
    hasSecrets: redaction.hasSecrets,
    hasPii: redaction.hasPii,
    externalModelAllowed: eligibleForContent && privacyCfg.blockExternalModelWithoutExplicitGrant !== true
      ? true
      : eligibleForContent && Boolean(authorizedBy && authorizedBy !== 'default_allow'),
  }
}
