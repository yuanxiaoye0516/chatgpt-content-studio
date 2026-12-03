async function refreshUi() {
  const data = await chrome.storage.local.get([
    'run',
    'lastSuccess',
    'lastFinished',
    'lastSummary',
    'lastError',
    'paused',
  ])

  const statusBox = document.getElementById('statusBox')
  const errorBox = document.getElementById('errorBox')
  const pauseBtn = document.getElementById('pauseBtn')

  pauseBtn.textContent = data.paused ? '恢复同步' : '暂停同步'

  if (data.run) {
    statusBox.textContent = `状态：运行中 (${data.run.stage || '...'})`
  } else if (data.paused) {
    statusBox.textContent = '状态：已暂停'
  } else {
    const when = data.lastSuccess ? new Date(data.lastSuccess).toLocaleString() : '尚未完成'
    const s = data.lastSummary || {}
    statusBox.innerHTML =
      `最近同步：${when}<br>` +
      `目录 ${s.listed ?? 0} · 新增/更新 ${s.fetched ?? 0} · 去重 ${s.deduplicated ?? 0} · 隔离 ${s.isolated ?? 0}`
  }

  if (data.lastError) {
    errorBox.style.display = 'block'
    errorBox.textContent = data.lastError
  } else {
    errorBox.style.display = 'none'
  }
}

document.getElementById('syncBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const match = tab?.url?.match(/\/c\/([a-f0-9-]+)/i)
  await chrome.runtime.sendMessage({
    type: 'sync-now',
    forceIds: match ? [match[1]] : [],
  })
  setTimeout(refreshUi, 300)
})

document.getElementById('pauseBtn').addEventListener('click', async () => {
  const { paused } = await chrome.storage.local.get('paused')
  await chrome.storage.local.set({ paused: !paused })
  refreshUi()
})

refreshUi()
setInterval(refreshUi, 1500)
