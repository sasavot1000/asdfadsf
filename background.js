// MV3 service worker: DOM positions -> offscreen Stockfish -> LAN dashboard.
const DEFAULT_SERVER_URL = 'http://192.168.1.100:8000';
const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');
let offscreenCreation = null;
const activeJobs = new Map(); // tabId -> latest FEN/search lines
const latestPositionRequests = new Map(); // Reject slow results for superseded positions
let serverSendChain = Promise.resolve(); // Preserve event order across rapid position changes

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenCreation) {
    offscreenCreation = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run the local Stockfish WASM engine and receive local dashboard preferences.'
    }).finally(() => { offscreenCreation = null; });
  }
  await offscreenCreation;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function sendOffscreen(message) {
  await ensureOffscreen();
  for (let i = 0; i < 20; i++) {
    try {
      const ready = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ping' });
      if (ready?.ready) return await chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
    } catch (_) { /* offscreen is still initializing */ }
    await delay(100);
  }
  throw new Error('Offscreen document did not respond.');
}

async function getConfiguration() {
  const saved = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL, depth: 16, lines: 3, playerColor: 'white' });
  return {
    serverUrl: String(saved.serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, ''),
    depth: Math.max(1, Math.min(30, Number(saved.depth) || 16)),
    lines: Math.max(1, Math.min(3, Number(saved.lines) || 3)),
    playerColor: ['white','black'].includes(saved.playerColor) ? saved.playerColor : 'white'
  };
}

function withSideToMove(fen, side) {
  const fields = String(fen || '').trim().split(/\s+/);
  if (fields.length < 2 || !['w','b'].includes(side)) return fen;
  fields[1] = side;
  return fields.join(' ');
}

async function readPhonePreferences(serverUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(`${serverUrl}/api/preferences`, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return {};
    return await response.json();
  } catch (error) {
    console.warn(`[Chess Analysis Relay] Could not read ${serverUrl}/api/preferences:`, error.message);
    return {};
  } finally { clearTimeout(timeout); }
}

function parseEngineInfo(line) {
  const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
  const rank = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
  const score = line.match(/\bscore (cp|mate) (-?\d+)/);
  const move = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)(?:\s|$)/)?.[1];
  if (!score || !move || rank < 1 || rank > 3) return null;
  return { depth, rank, scoreType: score[1], scoreValue: Number(score[2]), move };
}

function scoreString(item) {
  if (item.scoreType === 'mate') return `M${item.scoreValue}`;
  const value = item.scoreValue / 100;
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}

function enqueuePost(context, endpoint, payload) {
  serverSendChain = serverSendChain.then(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      console.info(`[Chess Analysis Relay] POST ${context.serverUrl}${endpoint}`, payload.requestId || '');
      const response = await fetch(`${context.serverUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
        signal: controller.signal
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${result.error || 'server rejected payload'}`);
      console.info(`[Chess Analysis Relay] ${endpoint} accepted by server`, result.ok === false ? result : 'OK');
    } finally {
      clearTimeout(timeout);
    }
  }).catch(error => {
    console.error(`[Chess Analysis Relay] POST ${endpoint} failed:`, error.message);
  });
  return serverSendChain;
}

async function startPosition(message, sender) {
  const tabId = sender.tab?.id;
  if (tabId == null) throw new Error('The position request did not come from a tab.');
  const fen = String(message.fen || '');
  if (!/^([1-8KQRBNPkqrbnp]+\/){7}[1-8KQRBNPkqrbnp]+ [wb] /.test(fen)) throw new Error('Invalid FEN from content script.');
  const requestId = String(message.requestId || `${Date.now()}`);
  latestPositionRequests.set(tabId, requestId);
  console.info('[Chess Analysis Relay] Position reached background:', { tabId, requestId, fen });

  const config = await getConfiguration();
  console.info('[Chess Analysis Relay] Configured server URL:', config.serverUrl);
  // Post the newly observed FEN before any network preference lookup or engine work.
  // This makes the server/phone path observable even when either later stage stalls.
  const context = {
    tabId, requestId, sourceFen: fen, fen,
    sideToMove: message.sideToMove === 'b' ? 'b' : 'w',
    serverUrl: config.serverUrl, playerColor: config.playerColor,
    depth: config.depth, lines: config.lines,
    revisions: new Map(), revision: 0, sendChain: Promise.resolve()
  };
  activeJobs.set(tabId, context);
  await enqueuePost(context, '/api/position', {
    fen: context.fen, sideToMove: context.sideToMove, playerColor: context.playerColor,
    requestId: context.requestId, status: 'waiting-for-engine'
  });
  if (latestPositionRequests.get(tabId) !== requestId || activeJobs.get(tabId) !== context) return { ok: true, stale: true };

  const phonePrefs = await readPhonePreferences(config.serverUrl);
  if (latestPositionRequests.get(tabId) !== requestId || activeJobs.get(tabId) !== context) return { ok: true, stale: true };
  const playerColor = ['white','black'].includes(phonePrefs.playerColor) ? phonePrefs.playerColor : config.playerColor;
  const sideToMove = ['w','b'].includes(phonePrefs.sideToMove) ? phonePrefs.sideToMove : context.sideToMove;
  await chrome.storage.local.set({ relayPlayerColor: playerColor });
  const preferencesChangedPosition = playerColor !== context.playerColor || sideToMove !== context.sideToMove;
  context.playerColor = playerColor;
  context.sideToMove = sideToMove;
  context.fen = withSideToMove(context.sourceFen, sideToMove);
  if (preferencesChangedPosition) {
    // Replace the provisional marker with the exact preferences used by Stockfish.
    enqueuePost(context, '/api/position', {
      fen: context.fen, sideToMove: context.sideToMove, playerColor: context.playerColor,
      requestId: context.requestId, status: 'waiting-for-engine'
    });
  }

  let engineAck;
  try {
    await sendOffscreen({ type: 'configure-server', serverUrl: config.serverUrl });
    if (activeJobs.get(tabId) !== context) return { ok: true, stale: true };
    engineAck = await sendOffscreen({
      type: 'analyze-position', tabId, requestId: context.requestId,
      fen: context.fen, sourceFen: context.sourceFen, sideToMove: context.sideToMove,
      depth: context.depth, lines: context.lines
    });
  } catch (error) {
    console.error('[Chess Analysis Relay] Could not reach Offscreen/Stockfish:', error.message);
    enqueuePost(context, '/api/status', { error: error.message });
    return { ok: false, error: error.message };
  }
  if (!engineAck?.ok) {
    const reason = engineAck?.error || 'Offscreen did not accept the analysis request.';
    console.error('[Chess Analysis Relay] Offscreen rejected position:', reason);
    enqueuePost(context, '/api/status', { error: reason });
    return { ok: false, error: reason };
  }
  console.info('[Chess Analysis Relay] Position queued in offscreen Stockfish:', requestId);
  return { ok: true, requestId };
}

async function applyPhonePreferences(preferences) {
  if (['white','black'].includes(preferences?.playerColor)) {
    await chrome.storage.local.set({ relayPlayerColor: preferences.playerColor });
  }
  const selectedTurn = ['w','b'].includes(preferences?.sideToMove) ? preferences.sideToMove : null;
  for (const context of activeJobs.values()) {
    const nextTurn = selectedTurn || (context.sourceFen.split(/\s+/)[1] === 'b' ? 'b' : 'w');
    context.playerColor = ['white','black'].includes(preferences?.playerColor) ? preferences.playerColor : context.playerColor;
    if (nextTurn === context.sideToMove) continue;
    context.sideToMove = nextTurn;
    context.fen = withSideToMove(context.sourceFen, nextTurn);
    context.revisions.clear();
    await sendOffscreen({
      type: 'analyze-position', tabId: context.tabId, requestId: context.requestId,
      fen: context.fen, sourceFen: context.sourceFen, sideToMove: context.sideToMove,
      depth: context.depth, lines: context.lines
    }).catch(error => console.warn('[Chess Analysis Relay]', error.message));
  }
}

async function handleEngineOutput(message) {
  const tabId = Number(message.tabId);
  const context = activeJobs.get(tabId);
  if (!context || context.requestId !== String(message.requestId || '') || context.fen !== message.fen) return;
  if (message.error) {
    enqueuePost(context, '/api/analysis', { error: String(message.error), fen: context.fen, sideToMove: context.sideToMove, playerColor: context.playerColor });
    return;
  }
  const parsed = parseEngineInfo(String(message.line || ''));
  if (!parsed || parsed.rank > context.lines) return;
  const old = context.revisions.get(parsed.rank);
  if (old && parsed.depth < old.depth) return;
  context.revisions.set(parsed.rank, parsed);
  console.info('[Chess Analysis Relay] Stockfish info received:', { depth: parsed.depth, multipv: parsed.rank, move: parsed.move, score: scoreString(parsed) });
  const best = context.revisions.get(1);
  if (!best) return;
  const bestMoves = [...context.revisions.entries()]
    .sort(([rankA], [rankB]) => rankA - rankB)
    .slice(0, context.lines)
    .map(([rank, item]) => ({ move: item.move, score: scoreString(item), rank }));
  enqueuePost(context, '/api/analysis', {
    fen: context.fen,
    evaluation: scoreString(best),
    bestMoves,
    sideToMove: context.sideToMove,
    playerColor: context.playerColor,
    depth: parsed.depth,
    requestId: context.requestId,
    revision: ++context.revision
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'offscreen') return;

  if (message?.type === 'get-relay-preferences') {
    getConfiguration().then(async config => {
      const phonePrefs = await readPhonePreferences(config.serverUrl);
      sendResponse({
        playerColor: ['white','black'].includes(phonePrefs.playerColor) ? phonePrefs.playerColor : config.playerColor,
        sideToMove: ['w','b'].includes(phonePrefs.sideToMove) ? phonePrefs.sideToMove : null
      });
    }).catch(() => sendResponse({ playerColor: 'white', sideToMove: null }));
    return true;
  }

  if (message?.type === 'board-position') {
    startPosition(message, sender).then(sendResponse).catch(error => {
      console.warn('[Chess Analysis Relay]', error.message);
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }

  if (message?.type === 'page-dispose' && sender.tab?.id != null) {
    const tabId = sender.tab.id;
    activeJobs.delete(tabId);
    latestPositionRequests.delete(tabId);
    chrome.offscreen.hasDocument().then(exists => {
      if (exists) sendOffscreen({ type: 'close-tab', tabId }).catch(() => {});
    }).catch(() => {});
    return;
  }

  if (message?.type === 'engine-output') {
    if (sender.url !== OFFSCREEN_URL) {
      console.warn('[Chess Analysis Relay] Ignored engine output from unexpected context:', sender.url);
      return;
    }
    handleEngineOutput(message);
    return;
  }

  if (message?.type === 'phone-preferences' && sender.url === OFFSCREEN_URL) {
    applyPhonePreferences(message.preferences || {}).catch(error => console.warn('[Chess Analysis Relay]', error.message));
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.serverUrl) return;
  const serverUrl = String(changes.serverUrl.newValue || DEFAULT_SERVER_URL).replace(/\/+$/, '');
  for (const context of activeJobs.values()) context.serverUrl = serverUrl;
  chrome.offscreen.hasDocument().then(exists => {
    if (exists) sendOffscreen({ type: 'configure-server', serverUrl }).catch(() => {});
  }).catch(() => {});
});
