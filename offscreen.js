// Offscreen Document owns the local Stockfish WASM workers only.
(() => {
  'use strict';
  const ENGINE_URL = chrome.runtime.getURL('engine/stockfish-19-lite-single.js');
  const sessions = new Map();

  function sendToBackground(message) {
    chrome.runtime.sendMessage({ target: 'background', ...message }).catch(error => {
      console.error('[Chess Analysis Relay] Could not return Stockfish output to background:', error?.message || error);
    });
  }

  function publish(session, line, error) {
    const request = session.active || session.pending || session.lastRequest;
    if (!request) return;
    sendToBackground({
      type: 'engine-output',
      tabId: request.tabId,
      requestId: request.requestId,
      fen: request.fen,
      sideToMove: request.sideToMove,
      line: line || '',
      error: error || ''
    });
  }

  function start(session, request) {
    if (!session.ready || !request) return;
    session.pending = null;
    session.active = request;
    session.lastRequest = request;
    session.worker.postMessage(`setoption name MultiPV value ${request.lines}`);
    session.worker.postMessage(`position fen ${request.fen}`);
    session.worker.postMessage(`go depth ${request.depth}`);
    console.info('[Chess Analysis Relay] Stockfish started:', { tabId: session.tabId, requestId: request.requestId, depth: request.depth });
  }

  function handleEngineLine(session, message) {
    if (message === 'uciok') {
      session.worker.postMessage('setoption name Threads value 1');
      session.worker.postMessage('setoption name Hash value 32');
      session.worker.postMessage('isready');
      return;
    }
    if (message === 'readyok') {
      session.ready = true;
      console.info('[Chess Analysis Relay] Stockfish ready for tab', session.tabId);
      if (session.pending) start(session, session.pending);
      return;
    }
    if (message.startsWith('info ') && session.active) {
      if (/\bscore (?:cp|mate) -?\d+/.test(message) && /\bpv\s/.test(message)) publish(session, message);
      return;
    }
    if (message.startsWith('bestmove') && session.active) {
      console.info('[Chess Analysis Relay] Stockfish search completed:', { tabId: session.tabId, requestId: session.active.requestId, bestmove: message });
      session.active = null;
      if (session.pending) start(session, session.pending);
    }
  }

  function getSession(tabId) {
    let session = sessions.get(tabId);
    if (session) return session;
    session = { tabId, worker: null, ready: false, active: null, pending: null, lastRequest: null };
    sessions.set(tabId, session);
    try {
      console.info('[Chess Analysis Relay] Creating local Stockfish worker for tab', tabId);
      session.worker = new Worker(ENGINE_URL);
      session.worker.onmessage = event => handleEngineLine(session, String(event.data || ''));
      session.worker.onerror = event => {
        console.error('[Chess Analysis Relay] Stockfish worker error:', event.message || event);
        publish(session, '', event.message || 'Stockfish worker failed to load.');
      };
      session.worker.postMessage('uci');
    } catch (error) {
      sessions.delete(tabId);
      throw error;
    }
    return session;
  }

  function handleAnalysisRequest(message) {
    const tabId = Number(message.tabId);
    if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Invalid tab id.');
    const session = getSession(tabId);
    const request = {
      tabId,
      requestId: String(message.requestId || ''),
      fen: String(message.fen || ''),
      sourceFen: String(message.sourceFen || message.fen || ''),
      sideToMove: message.sideToMove === 'b' ? 'b' : 'w',
      depth: Math.max(1, Math.min(30, Number(message.depth) || 16)),
      lines: Math.max(1, Math.min(3, Number(message.lines) || 3))
    };
    session.pending = request;
    console.info('[Chess Analysis Relay] Offscreen accepted position:', { tabId, requestId: request.requestId, fen: request.fen });
    if (session.active) session.worker.postMessage('stop');
    else if (session.ready) start(session, request);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== 'offscreen') return;
    if (message.type === 'ping') {
      sendResponse({ ready: true });
      return;
    }
    if (message.type === 'close-tab') {
      const tabId = Number(message.tabId);
      const session = sessions.get(tabId);
      if (session) { session.worker?.terminate(); sessions.delete(tabId); }
      sendResponse({ ok: true });
      return;
    }
    if (message.type === 'analyze-position') {
      try {
        handleAnalysisRequest(message);
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || 'Could not start engine.' });
      }
    }
  });
})();
