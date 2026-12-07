// MV3 service worker: Chess.com FEN -> local Offscreen Stockfish -> Supabase row id=1.
import { createClient } from './supabase-sdk.js';
import { ANALYSIS_ID, ANALYSIS_TABLE, SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase-config.js';

const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');
let offscreenCreation = null;
const activeJobs = new Map();
const latestPositionRequests = new Map();
let phonePreferences = { playerColor: 'white', sideToMove: null };
let realtimeStatus = 'CONNECTING';
let supabaseWriteQueue = Promise.resolve();

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  realtime: { params: { eventsPerSecond: 10 } }
});

function validPlayerColor(value) { return value === 'white' || value === 'black'; }
function validTurn(value) { return value === 'w' || value === 'b'; }

function readPreferencesFromRow(row) {
  return {
    playerColor: validPlayerColor(row?.player_color) ? row.player_color : 'white',
    sideToMove: validTurn(row?.side_to_move) ? row.side_to_move : null
  };
}

async function loadPreferences() {
  const { data, error } = await supabase
    .from(ANALYSIS_TABLE)
    .select('fen,player_color,side_to_move')
    .eq('id', ANALYSIS_ID)
    .maybeSingle();
  if (error) {
    console.error('[Chess Analysis Relay] Supabase preference read failed:', error.message, error.code || '');
    return { ...phonePreferences, fen: '' };
  }
  if (data) phonePreferences = readPreferencesFromRow(data);
  console.info('[Chess Analysis Relay] Supabase preferences:', phonePreferences);
  return { ...phonePreferences, fen: data?.fen || '' };
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenCreation) {
    offscreenCreation = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run the bundled local Stockfish WASM engine.'
    }).finally(() => { offscreenCreation = null; });
  }
  await offscreenCreation;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function sendOffscreen(message) {
  await ensureOffscreen();
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const ready = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ping' });
      if (ready?.ready) return await chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
    } catch (_) { /* offscreen is still initializing */ }
    await delay(100);
  }
  throw new Error('Offscreen document did not respond.');
}

async function getConfiguration() {
  const saved = await chrome.storage.local.get({ depth: 16, lines: 3, playerColor: 'white' });
  return {
    depth: Math.max(1, Math.min(30, Number(saved.depth) || 16)),
    lines: Math.max(1, Math.min(3, Number(saved.lines) || 3)),
    playerColor: validPlayerColor(saved.playerColor) ? saved.playerColor : 'white'
  };
}

function withSideToMove(fen, side) {
  const fields = String(fen || '').trim().split(/\s+/);
  if (fields.length < 2 || !validTurn(side)) return fen;
  fields[1] = side;
  return fields.join(' ');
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

function upsertAnalysis(context, best, bestMoves, depth) {
  const row = {
    id: ANALYSIS_ID,
    fen: context.fen,
    evaluation: scoreString(best),
    best_moves: bestMoves,
    player_color: context.playerColor,
    side_to_move: context.sideToMove,
    updated_at: new Date().toISOString()
  };
  supabaseWriteQueue = supabaseWriteQueue.then(async () => {
    // Skip queued snapshots that became obsolete while Stockfish was searching.
    if (activeJobs.get(context.tabId) !== context || row.fen !== context.fen ||
        row.player_color !== context.playerColor || row.side_to_move !== context.sideToMove) return;
    console.info('[Chess Analysis Relay] Supabase upsert analysis:', {
      table: ANALYSIS_TABLE, id: row.id, fen: row.fen,
      evaluation: row.evaluation, moves: row.best_moves.length,
      player_color: row.player_color, side_to_move: row.side_to_move
    });
    const { error } = await supabase.from(ANALYSIS_TABLE).upsert(row, { onConflict: 'id' });
    if (error) {
      console.error('[Chess Analysis Relay] Supabase upsert failed:', error.message, error.code || '', error.details || '');
      return;
    }
    console.info('[Chess Analysis Relay] Supabase row updated:', { id: row.id, updated_at: row.updated_at });
  }).catch(error => console.error('[Chess Analysis Relay] Supabase write queue failed:', error.message));
  return supabaseWriteQueue;
}

async function rerunForPreferences(context, row) {
  if (activeJobs.get(context.tabId) !== context) return;
  const nextPrefs = readPreferencesFromRow(row);
  const nextTurn = nextPrefs.sideToMove || (context.sourceFen.split(/\s+/)[1] === 'b' ? 'b' : 'w');
  const changed = nextPrefs.playerColor !== context.playerColor || nextTurn !== context.sideToMove;
  phonePreferences = nextPrefs;
  if (!changed) return;

  context.playerColor = nextPrefs.playerColor;
  context.sideToMove = nextTurn;
  context.fen = withSideToMove(context.sourceFen, nextTurn);
  context.revisions.clear();
  context.revision = 0;
  await chrome.storage.local.set({ relayPlayerColor: context.playerColor });
  console.info('[Chess Analysis Relay] Phone preferences changed; restarting Stockfish:', {
    tabId: context.tabId, requestId: context.requestId, playerColor: context.playerColor,
    sideToMove: context.sideToMove, fen: context.fen
  });
  try {
    await sendOffscreen({
      type: 'analyze-position', tabId: context.tabId, requestId: context.requestId,
      fen: context.fen, sourceFen: context.sourceFen, sideToMove: context.sideToMove,
      depth: context.depth, lines: context.lines
    });
  } catch (error) {
    console.error('[Chess Analysis Relay] Could not restart Stockfish after preference change:', error.message);
  }
}

const realtimeChannel = supabase
  .channel('extension-analysis-control')
  .on('postgres_changes', {
    event: '*', schema: 'public', table: ANALYSIS_TABLE, filter: `id=eq.${ANALYSIS_ID}`
  }, payload => {
    if (!payload.new || !Object.keys(payload.new).length) return;
    phonePreferences = readPreferencesFromRow(payload.new);
    console.info('[Chess Analysis Relay] Supabase realtime row event:', {
      eventType: payload.eventType, id: payload.new.id, playerColor: phonePreferences.playerColor,
      sideToMove: phonePreferences.sideToMove
    });
    for (const context of activeJobs.values()) void rerunForPreferences(context, payload.new);
  })
  .subscribe(status => {
    realtimeStatus = status;
    console.info('[Chess Analysis Relay] Supabase Realtime status:', status);
  });

async function startPosition(message, sender) {
  const tabId = sender.tab?.id;
  if (tabId == null) throw new Error('Position request did not come from a browser tab.');
  const sourceFen = String(message.fen || '');
  if (!/^([1-8KQRBNPkqrbnp]+\/){7}[1-8KQRBNPkqrbnp]+ [wb] /.test(sourceFen)) {
    throw new Error('Invalid FEN from content script.');
  }
  const requestId = String(message.requestId || Date.now());
  latestPositionRequests.set(tabId, requestId);
  console.info('[Chess Analysis Relay] Chess.com position received:', { tabId, requestId, fen: sourceFen });

  const config = await getConfiguration();
  const prefs = await loadPreferences();
  if (latestPositionRequests.get(tabId) !== requestId) return { ok: true, stale: true };
  const playerColor = validPlayerColor(prefs.playerColor) ? prefs.playerColor : config.playerColor;
  const domTurn = message.sideToMove === 'b' ? 'b' : 'w';
  const storedPlacement = String(prefs.fen || '').trim().split(/\s+/)[0];
  const samePosition = storedPlacement && storedPlacement === sourceFen.trim().split(/\s+/)[0];
  // Keep a deliberate phone override for the currently displayed position; on a
  // real board move, follow the newly detected turn from Chess.com instead.
  const sideToMove = samePosition && validTurn(prefs.sideToMove) ? prefs.sideToMove : domTurn;
  const context = {
    tabId, requestId, sourceFen, fen: withSideToMove(sourceFen, sideToMove),
    sideToMove, playerColor, depth: config.depth, lines: config.lines,
    revisions: new Map(), revision: 0
  };
  activeJobs.set(tabId, context);
  await chrome.storage.local.set({ relayPlayerColor: playerColor });
  try {
    const ack = await sendOffscreen({
      type: 'analyze-position', tabId, requestId: context.requestId,
      fen: context.fen, sourceFen: context.sourceFen, sideToMove: context.sideToMove,
      depth: context.depth, lines: context.lines
    });
    if (!ack?.ok) throw new Error(ack?.error || 'Offscreen rejected the analysis request.');
    console.info('[Chess Analysis Relay] Position sent to Offscreen Stockfish:', requestId);
    return { ok: true, requestId, realtimeStatus };
  } catch (error) {
    console.error('[Chess Analysis Relay] Could not start Offscreen Stockfish:', error.message);
    return { ok: false, error: error.message };
  }
}

async function handleEngineOutput(message) {
  const tabId = Number(message.tabId);
  const context = activeJobs.get(tabId);
  if (!context || context.requestId !== String(message.requestId || '') || context.fen !== message.fen) return;
  if (message.error) {
    console.error('[Chess Analysis Relay] Stockfish reported an error:', message.error);
    return;
  }
  const parsed = parseEngineInfo(String(message.line || ''));
  if (!parsed || parsed.rank > context.lines) return;
  const old = context.revisions.get(parsed.rank);
  if (old && parsed.depth < old.depth) return;
  context.revisions.set(parsed.rank, parsed);
  const best = context.revisions.get(1);
  if (!best) return;

  const bestMoves = [...context.revisions.entries()]
    .sort(([rankA], [rankB]) => rankA - rankB)
    .slice(0, context.lines)
    .map(([rank, item]) => ({ move: item.move, score: scoreString(item), rank }));
  context.revision++;
  console.info('[Chess Analysis Relay] Stockfish analysis ready:', {
    requestId: context.requestId, depth: parsed.depth, multipv: parsed.rank,
    evaluation: scoreString(best), bestMoves
  });
  await upsertAnalysis(context, best, bestMoves, parsed.depth);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'offscreen') return;
  if (message?.type === 'get-relay-preferences') {
    loadPreferences().then(prefs => sendResponse(prefs)).catch(error => {
      console.error('[Chess Analysis Relay] Preference read failed:', error.message);
      sendResponse(phonePreferences);
    });
    return true;
  }
  if (message?.type === 'board-position') {
    startPosition(message, sender).then(sendResponse).catch(error => {
      console.error('[Chess Analysis Relay] Position handling failed:', error.message);
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }
  if (message?.type === 'page-dispose' && sender.tab?.id != null) {
    const tabId = sender.tab.id;
    activeJobs.delete(tabId);
    latestPositionRequests.delete(tabId);
    chrome.offscreen.hasDocument().then(exists => {
      if (exists) void sendOffscreen({ type: 'close-tab', tabId }).catch(() => {});
    }).catch(() => {});
    return;
  }
  if (message?.type === 'engine-output') {
    if (sender.url !== OFFSCREEN_URL) {
      console.warn('[Chess Analysis Relay] Ignored engine output from unexpected context:', sender.url);
      return;
    }
    void handleEngineOutput(message).catch(error => console.error('[Chess Analysis Relay] Failed to save Stockfish result:', error));
  }
});

export { realtimeChannel };
