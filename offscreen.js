// Owns Stockfish Web Workers. All engine files are extension-local; no network
// requests to Chess.com (or any remote engine) are made.
(() => {
  'use strict';
  const ENGINE_URL = chrome.runtime.getURL('engine/stockfish-19-lite-single.js');
  const sessions = new Map(); // One independent engine per requesting tab.

  function publish(session, line, error) {
    const request = session.active || session.pending;
    if (!request) return;
    chrome.runtime.sendMessage({
      target: 'background',
      type: 'engine-output',
      tabId: request.tabId,
      requestId: request.requestId,
      fen: request.fen,
      line: line || '',
      error: error || ''
    }).catch(() => {});
  }

  function start(session, request) {
    if (!session.ready || !request) return;
    session.pending = null;
    session.active = request;
    session.worker.postMessage(`setoption name MultiPV value ${request.lines}`);
    session.worker.postMessage(`position fen ${request.fen}`);
    session.worker.postMessage(`go depth ${request.depth}`);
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
      if (session.pending) start(session, session.pending);
      return;
    }
    if (message.startsWith('info ') && session.active) {
      // Forward only useful search lines; parsing/presentation remains in content.js.
      if (/\bscore (?:cp|mate) -?\d+/.test(message) && /\bpv\s/.test(message)) publish(session, message);
      return;
    }
    if (message.startsWith('bestmove') && session.active) {
      session.active = null;
      if (session.pending) start(session, session.pending);
    }
  }

  function getSession(tabId) {
    let session = sessions.get(tabId);
    if (session) return session;
    session = { tabId, worker: null, ready: false, active: null, pending: null };
    sessions.set(tabId, session);
    try {
      session.worker = new Worker(ENGINE_URL);
      session.worker.onmessage = event => handleEngineLine(session, String(event.data || ''));
      session.worker.onerror = event => {
        publish(session, '', event.message || 'Stockfish worker failed to load.');
      };
      session.worker.postMessage('uci');
    } catch (error) {
      sessions.delete(tabId);
      throw error;
    }
    return session;
  }

  function handleRequest(message) {
    const tabId = Number(message.tabId);
    if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Invalid tab id.');
    const session = getSession(tabId);
    const request = {
      tabId,
      requestId: String(message.requestId || ''),
      fen: String(message.fen || ''),
      depth: Math.max(1, Math.min(30, Number(message.depth) || 16)),
      lines: Math.max(1, Math.min(3, Number(message.lines) || 3))
    };
    session.pending = request;
    if (session.active) {
      // Wait for Stockfish's bestmove after stop before replacing the position.
      session.worker.postMessage('stop');
    } else if (session.ready) {
      start(session, request);
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== 'offscreen') return;
    if (message.type === 'ping') {
      sendResponse({ ready: true });
      return;
    }
    if (message.type === 'analyze-position') {
      try {
        handleRequest(message);
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || 'Engine startup failed.' });
      }
    }
  });
})();
