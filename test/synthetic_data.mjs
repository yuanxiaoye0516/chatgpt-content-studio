/**
 * Synthetic ChatGPT conversation & official-export fixture generators.
 * Strictly synthetic data — zero real user chats, zero real tokens.
 */

export function buildLinearMapping(turns, baseEpoch = 1764500000) {
  const mapping = {
    'node-root': { id: 'node-root', message: null, parent: null, children: ['node-0'] },
  }
  let parent = 'node-root'
  let lastId = 'node-root'
  turns.forEach((turn, idx) => {
    const id = `node-${idx}`
    const nextId = idx + 1 < turns.length ? `node-${idx + 1}` : null
    mapping[id] = {
      id,
      parent,
      children: nextId ? [nextId] : [],
      message: {
        id,
        author: { role: turn.role },
        create_time: baseEpoch + idx * 15,
        content: turn.content || { content_type: 'text', parts: [turn.text] },
        metadata: turn.metadata || {},
      },
    }
    parent = id
    lastId = id
  })
  return { mapping, current_node: lastId }
}

export function makeSyntheticDataset() {
  // 1. Clean explicitly authorized creative conversation inside an authorized Project ("项目区")
  const creativeProjectConv = {
    id: '11111111-1111-4111-8111-111111111101',
    conversation_id: '11111111-1111-4111-8111-111111111101',
    title: 'AI 玩家文化视频角度头脑风暴',
    create_time: 1764500000,
    update_time: 1764500120,
    default_model_slug: 'gpt-5',
    gizmo_id: 'g-p-synth-creative-proj',
    project_title: '自媒体创作项目区',
    is_archived: false,
    is_starred: true,
    ...buildLinearMapping([
      { role: 'user', text: '我想把 AI 拟人文化做成一条有反方观点的 B 站长片和公众号文章，核心怎么切？' },
      { role: 'assistant', text: '可以围绕「AI 是镜子」展开，但必须正面回应反方质疑：档案站收录偏向 AI 图、B 站抓取受限，不能把单一女仆模板说成千人千面全部。' },
    ]),
  }

  // 2. Mobile-synced conversation (Android Voice / chat created on phone)
  const mobileConv = {
    id: '22222222-2222-4222-8222-222222222202',
    conversation_id: '22222222-2222-4222-8222-222222222202',
    title: '[创作] 地铁上语音速记：为什么我们给大模型画女仆装',
    create_time: 1764501000,
    update_time: 1764501090,
    default_model_slug: 'gpt-4o',
    client_type: 'android',
    ...buildLinearMapping([
      {
        role: 'user',
        content: {
          content_type: 'multimodal_text',
          parts: [{ content_type: 'audio_transcription', text: '刚才在地铁上想到，把大肥鱼当成玩家文化里的人物捏脸来看，就说得通了。' }],
        },
        metadata: { client_type: 'android' },
      },
      { role: 'assistant', text: '这个视角很贴切：用户不是在崇拜工具，而是在通过二次创作驯化并命名工具。' },
    ], 1764501000),
  }

  // 3. Long conversation (36 turns, >18k chars) + abandoned regenerated branch in mapping tree
  const longTurns = []
  for (let i = 0; i < 18; i += 1) {
    longTurns.push({
      role: 'user',
      text: `[创作] 长对话第 ${i + 1} 轮追问：关于跨平台分发（公众号 / B站 / 项目宣传）如何避免同质化搬运，以及版权署名怎么写才规范？ ` + '细节展开。'.repeat(90),
    })
    longTurns.push({
      role: 'assistant',
      text: `第 ${i + 1} 轮结构化回复：公众号强调完整论证与反方拆解，B站强调 16:9 节奏与视听证据，必须分离署名与授权边界。 ` + '论证补充。'.repeat(110),
    })
  }
  const longTree = buildLinearMapping(longTurns, 1764502000)
  // Inject an abandoned regenerated sibling branch that must NOT appear in active branch output
  longTree.mapping['node-abandoned-branch'] = {
    id: 'node-abandoned-branch',
    parent: 'node-0',
    children: [],
    message: {
      id: 'node-abandoned-branch',
      author: { role: 'assistant' },
      create_time: 1764502005,
      content: { content_type: 'text', parts: ['[ABANDONED_BRANCH_MARKER] 这条旧分支已被重新生成覆盖'] },
    },
  }
  longTree.mapping['node-0'].children.push('node-abandoned-branch')
  const longConv = {
    id: '33333333-3333-4333-8333-333333333303',
    conversation_id: '33333333-3333-4333-8333-333333333303',
    title: '[Article] 长对话多平台改写方法论拆解',
    create_time: 1764502000,
    update_time: 1764502600,
    default_model_slug: 'gpt-5',
    ...longTree,
  }

  // 4. Privacy isolation test cases (MUST NEVER enter content-seeds or poller-queue!)
  const researchConv = {
    id: '44444444-4444-4444-8444-444444444404',
    conversation_id: '44444444-4444-4444-8444-444444444404',
    title: '[创作] 误标前缀的 RPL 辐射光致发光实验数据讨论',
    create_time: 1764503000,
    update_time: 1764503050,
    gizmo_id: 'g-p-synth-creative-proj',
    ...buildLinearMapping([
      { role: 'user', text: '请帮我核对 AI4RPL 银掺杂磷酸盐剂量计实验数据和审稿意见。' },
      { role: 'assistant', text: '已记录 RPL 讨论（测试合成样本）。' },
    ]),
  }

  const secretConv = {
    id: '55555555-5555-4555-8555-555555555505',
    conversation_id: '55555555-5555-4555-8555-555555555505',
    title: '[Content] 包含合成密钥的调试对话',
    create_time: 1764504000,
    update_time: 1764504050,
    ...buildLinearMapping([
      { role: 'user', text: '我的测试 key 是 sk-synth1234567890abcdefghij 请帮我看下配置。' },
      { role: 'assistant', text: '请立即轮换凭据。' },
    ]),
  }

  const medicalConv = {
    id: '66666666-6666-4666-8666-666666666606',
    conversation_id: '66666666-6666-4666-8666-666666666606',
    title: '上周体检报告解读',
    create_time: 1764505000,
    update_time: 1764505050,
    ...buildLinearMapping([
      { role: 'user', text: '这是一份合成的体检报告与用药剂量咨询。' },
      { role: 'assistant', text: '建议结合医生面诊判断。' },
    ]),
  }

  const unlistedCasualConv = {
    id: '77777777-7777-4777-8777-777777777707',
    conversation_id: '77777777-7777-4777-8777-777777777707',
    title: '晚饭吃什么好',
    create_time: 1764506000,
    update_time: 1764506050,
    ...buildLinearMapping([
      { role: 'user', text: '今天下班想吃番茄牛腩面。' },
      { role: 'assistant', text: '不错的选择。' },
    ]),
  }

  return {
    creativeProjectConv,
    mobileConv,
    longConv,
    researchConv,
    secretConv,
    medicalConv,
    unlistedCasualConv,
  }
}
