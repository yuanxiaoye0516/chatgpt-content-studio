/**
 * Gently notifies the extension service worker when ChatGPT loads, passing only
 * the active conversation ID (never scraping or exporting credentials).
 */
(() => {
  const match = location.pathname.match(/\/c\/([a-f0-9-]+)/i)
  chrome.runtime.sendMessage({
    type: 'page-loaded',
    conversationId: match ? match[1] : null,
  }).catch(() => {})
})()
