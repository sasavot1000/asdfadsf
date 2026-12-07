// Offscreen page owns Stockfish workers and subscribes to local dashboard settings.
(() => {
  'use strict';
  const ENGINE_URL = chrome.runtime.getURL('engine/stockfish-19-lite-single.js');
  const sessions = new Map();
  let eventSource = null;
  let connectedServer = '';

  function sendToBackground(message) {
    chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => {});
  }

  function configureServer(url) {
    const next = String(url || '').replace(/\/+$/, '');
    if (next === connectedServer) return;
    connectedServer = next;
    if (eventSource) eventSource.close();
    eventSource = null;
    if (!next) return;
    try {
      console.info('[Chess Analysis Relay] Offscreen opening preferences SSE:', `${next}/api/events`);
      eventSource = new EventSource(`${next}/api/events?client=extension`);
      eventSource.onopen = () => console.info('[Chess Analysis Relay] Offscreen SSE connected.');
      eventSource.onerror = () => console.warn('[Chess Analysis Relay] Offscreen SSE connection failed; waiting for reconnect.');
      eventSource.onmessage = event => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'preferences' && payload.preferences) {
            sendToBackground({ type: 'phone-preferences', preferences: payload.preferences });
          } else if (payload.type === 'snapshot' && payload.preferences) {
            sendToBackground({ type: 'phone-preferences', preferences: payload.preferences });
          }
        } catch (_) { /* ignore malformed local dashboard events */ }
      };
    } catch (_) {
      eventSource = null;
    }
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
  }

  function handleEngineLine(session, message) {
    if (message === 'uciok') {
      console.info('[Chess Analysis Relay] Stockfish UCI handshake complete for tab', session.tabId);
      session.worker.postMessage('setoption name Threads value 1');
      session.worker.postMessage('setoption name Hash value 32');
      session.worker.postMessage('isready');
      return;
    }
    if (message === 'readyok') {
      console.info('[Chess Analysis Relay] Stockfish ready for tab', session.tabId);
      session.ready = true;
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
      console.info('[Chess Analysis Relay] Starting local Stockfish Worker for tab', tabId);
      session.worker = new Worker(ENGINE_URL);
      session.worker.onmessage = event => handleEngineLine(session, String(event.data || ''));
      session.worker.onerror = event => {
        console.error('[Chess Analysis Relay] Stockfish Worker error:', event.message || event);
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
    console.info('[Chess Analysis Relay] Offscreen accepted position for Stockfish:', { tabId, requestId: request.requestId, depth: request.depth, lines: request.lines, fen: request.fen });
    if (session.active) session.worker.postMessage('stop');
    else if (session.ready) start(session, request);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== 'offscreen') return;
    if (message.type === 'ping') {
      sendResponse({ ready: true });
      return;
    }
    if (message.type === 'configure-server') {
      configureServer(message.serverUrl);
      sendResponse({ ok: true });
      return;
    }
    if (message.type === 'close-tab') {
      const session = sessions.get(Number(message.tabId));
      if (session) { session.worker?.terminate(); sessions.delete(Number(message.tabId)); }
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
