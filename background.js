// MV3 service worker: creates the offscreen engine page and routes its output
// to the Chess.com tab that requested the analysis.
const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');
let offscreenCreation = null;

async function ensureOffscreenDocument() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenCreation) {
    offscreenCreation = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run the local Stockfish WASM Web Worker for chess position analysis.'
    }).finally(() => { offscreenCreation = null; });
  }
  await offscreenCreation;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function sendToOffscreen(payload) {
  await ensureOffscreenDocument();
  // createDocument can resolve just before offscreen.js installs its listener.
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const ready = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ping' });
      if (ready?.ready) {
        return await chrome.runtime.sendMessage({ ...payload, target: 'offscreen' });
      }
    } catch (_) {
      // Give the newly created document time to initialize.
    }
    await wait(100);
  }
  throw new Error('Offscreen Stockfish document did not respond.');
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'offscreen') return;

  if (message?.type === 'analyze-position') {
    const tabId = sender.tab?.id;
    if (tabId == null || !/^([1-8KQRBNPkqrbnp]+\/){7}[1-8KQRBNPkqrbnp]+ [wb] /.test(message.fen || '')) {
      sendResponse({ ok: false, error: 'Invalid request or FEN.' });
      return;
    }
    const request = {
      type: 'analyze-position',
      tabId,
      requestId: String(message.requestId || ''),
      fen: message.fen,
      depth: Math.max(1, Math.min(30, Number(message.depth) || 16)),
      lines: Math.max(1, Math.min(3, Number(message.lines) || 3))
    };
    sendToOffscreen(request).then(() => sendResponse({ ok: true })).catch(error => {
      sendResponse({ ok: false, error: error?.message || 'Could not start offscreen analysis.' });
    });
    return true;
  }

  if (message?.type === 'engine-output' && sender.url === OFFSCREEN_URL) {
    const tabId = Number(message.tabId);
    if (!Number.isInteger(tabId)) return;
    chrome.tabs.sendMessage(tabId, {
      type: 'analysis-result',
      requestId: String(message.requestId || ''),
      fen: String(message.fen || ''),
      line: String(message.line || ''),
      error: message.error ? String(message.error) : undefined
    }).catch(() => {});
  }
});
