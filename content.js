// Silent Chess.com DOM bridge. It never adds DOM nodes, styles, panels or arrows.
(() => {
  'use strict';
  if (window.__chessLocalRelayLoaded) return;
  window.__chessLocalRelayLoaded = true;

  let activeBoard = null;
  let lastFen = '';
  let lastPlacement = '';
  let lastTurn = null;
  let timer = 0;
  let requestNo = 0;
  let preferencesReady = false;
  let preferredPlayerColor = 'white';
  let lastDiagnosticAt = 0;
  const observedShadowRoots = new WeakSet();
  const observerOptions = {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['class', 'data-square', 'data-turn', 'data-orientation', 'data-game-id', 'aria-label']
  };
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 100);
  });

  function diagnostic(message) {
    const now = Date.now();
    if (now - lastDiagnosticAt > 5000) {
      console.warn('[Chess Analysis Relay]', message);
      lastDiagnosticAt = now;
    }
  }

  function findBoard() {
    const boards = [...document.querySelectorAll('wc-chess-board, chess-board, .board, .board-layout-chessboard, [class*="chessboard"]')];
    return boards.filter(board => {
      const rect = board.getBoundingClientRect();
      return rect.width > 120 && rect.height > 120;
    }).sort((a, b) => pieceElements(b).length - pieceElements(a).length)[0] || null;
  }

  function deepQueryAll(root, selector) {
    const found = new Set(root.querySelectorAll(selector));
    if (root.shadowRoot) for (const element of deepQueryAll(root.shadowRoot, selector)) found.add(element);
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot) for (const nested of deepQueryAll(element.shadowRoot, selector)) found.add(nested);
    }
    return [...found];
  }

  function observeShadowRoots(root) {
    if (root.shadowRoot && !observedShadowRoots.has(root.shadowRoot)) {
      observedShadowRoots.add(root.shadowRoot);
      observer.observe(root.shadowRoot, observerOptions);
    }
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot && !observedShadowRoots.has(element.shadowRoot)) {
        observedShadowRoots.add(element.shadowRoot);
        observer.observe(element.shadowRoot, observerOptions);
      }
    }
  }

  function pieceElements(root) {
    return deepQueryAll(root, '.piece');
  }

  function pieceCode(element) {
    const className = typeof element.className === 'string' ? element.className : element.className?.baseVal || '';
    for (const token of className.split(/\s+/)) {
      const match = token.match(/^([wb])([prnbqk])$/i);
      if (match) return `${match[1].toLowerCase()}${match[2].toLowerCase()}`;
    }
    const match = (element.getAttribute('data-piece') || '').match(/^([wb])([prnbqk])$/i);
    return match ? `${match[1].toLowerCase()}${match[2].toLowerCase()}` : null;
  }

  function boardIsBlackBottom(board) {
    for (let node = board, level = 0; node && level < 4; node = node.parentElement, level++) {
      const orientation = `${node.getAttribute?.('data-orientation') || ''} ${node.getAttribute?.('orientation') || ''}`.toLowerCase();
      if (/\bblack\b/.test(orientation)) return true;
      if (/\bwhite\b/.test(orientation)) return false;
      const classes = typeof node.className === 'string' ? node.className : node.className?.baseVal || '';
      if (/(?:^|\s)(?:flipped|board-flipped|orientation-black|black-bottom)(?:\s|$)/i.test(classes)) return true;
      if (/(?:^|\s)(?:orientation-white|white-bottom)(?:\s|$)/i.test(classes)) return false;
    }

    const bounds = board.getBoundingClientRect();
    const coordinateNodes = deepQueryAll(board, '[aria-label],[data-cy],[class*="coordinate"]')
      .filter(element => !element.children.length);
    for (const element of coordinateNodes) {
      const label = `${element.getAttribute('aria-label') || ''} ${element.getAttribute('data-cy') || ''} ${element.textContent || ''}`.trim().toLowerCase();
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || !bounds.width || !bounds.height) continue;
      const x = (rect.left + rect.width / 2 - bounds.left) / bounds.width;
      const y = (rect.top + rect.height / 2 - bounds.top) / bounds.height;
      if (/^(?:a|a-file|file-a)$/.test(label)) {
        if (x < .3) return false;
        if (x > .7) return true;
      }
      if (/^(?:1|rank-1|rank1)$/.test(label)) {
        if (y < .3) return true;
        if (y > .7) return false;
      }
    }

    // Piece distribution is a useful fallback in opening positions when Chess.com
    // omits orientation metadata and coordinate labels.
    let whiteLower = 0, whiteUpper = 0, blackLower = 0, blackUpper = 0;
    for (const element of pieceElements(board)) {
      const code = pieceCode(element), rect = element.getBoundingClientRect();
      if (!code || !rect.height || !bounds.height) continue;
      const lower = (rect.top + rect.height / 2 - bounds.top) / bounds.height > .5;
      if (code[0] === 'w') lower ? whiteLower++ : whiteUpper++;
      else lower ? blackLower++ : blackUpper++;
    }
    if (whiteLower + blackUpper >= 4 && whiteLower > whiteUpper && blackUpper > blackLower) return false;
    if (blackLower + whiteUpper >= 4 && blackLower > blackUpper && whiteUpper > whiteLower) return true;
    return preferredPlayerColor === 'black';
  }

  function squareForPiece(element, board, blackBottom) {
    const classes = typeof element.className === 'string' ? element.className : element.className?.baseVal || '';
    let match = classes.match(/(?:^|\s)square-([a-h][1-8])(?:\s|$)/i);
    if (match) return match[1].toLowerCase();
    const direct = element.getAttribute('data-square') || element.getAttribute('data-coord') || element.getAttribute('square');
    if (direct && /^[a-h][1-8]$/i.test(direct)) return direct.toLowerCase();
    match = (element.getAttribute('aria-label') || '').match(/\b([a-h][1-8])\b/i);
    if (match) return match[1].toLowerCase();

    const boardRect = board.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    if (!boardRect.width || !boardRect.height || !rect.width || !rect.height) return null;
    const x = Math.max(0, Math.min(7, Math.floor(((rect.left + rect.width / 2) - boardRect.left) / (boardRect.width / 8))));
    const y = Math.max(0, Math.min(7, Math.floor(((rect.top + rect.height / 2) - boardRect.top) / (boardRect.height / 8))));
    const file = blackBottom ? 7 - x : x;
    const rank = blackBottom ? y + 1 : 8 - y;
    return `${'abcdefgh'[file]}${rank}`;
  }

  function readPieces(board, blackBottom) {
    const pieces = new Map();
    for (const element of pieceElements(board)) {
      const code = pieceCode(element);
      const square = squareForPiece(element, board, blackBottom);
      if (code && square) pieces.set(square, code);
    }
    return pieces;
  }

  function placementKey(pieces) {
    return [...pieces].sort(([a], [b]) => a.localeCompare(b)).map(([square, code]) => `${square}${code}`).join(',');
  }

  function validPosition(pieces) {
    const values = [...pieces.values()];
    return pieces.size >= 2 && pieces.size <= 32 && values.filter(piece => piece === 'wk').length === 1 && values.filter(piece => piece === 'bk').length === 1;
  }

  function readSideToMove(board) {
    const candidates = [board, ...deepQueryAll(board, '[data-turn],[aria-label],[class*="turn"],[class*="active"]')];
    for (const element of candidates) {
      const data = element.getAttribute?.('data-turn')?.toLowerCase();
      if (data === 'w' || data === 'white') return 'w';
      if (data === 'b' || data === 'black') return 'b';
      const classes = typeof element.className === 'string' ? element.className : element.className?.baseVal || '';
      const text = `${element.getAttribute?.('aria-label') || ''} ${classes}`.toLowerCase();
      if (/white[-_ ]?(to[-_ ]?move|turn)|white.*active/.test(text)) return 'w';
      if (/black[-_ ]?(to[-_ ]?move|turn)|black.*active/.test(text)) return 'b';
    }
    for (const element of document.querySelectorAll('[class*="clock"],[class*="player"],[data-cy*="clock"]')) {
      const classes = typeof element.className === 'string' ? element.className : element.className?.baseVal || '';
      const text = `${classes} ${element.getAttribute('aria-label') || ''}`.toLowerCase();
      if (/active|turn/.test(text)) {
        if (/black|dark/.test(text)) return 'b';
        if (/white|light/.test(text)) return 'w';
      }
    }
    const moveNodes = [...document.querySelectorAll('.move-text-component,[data-ply]')];
    if (moveNodes.length) return moveNodes.length % 2 ? 'b' : 'w';
    return null;
  }

  function toFen(pieces, sideToMove) {
    const rows = [];
    for (let rank = 8; rank >= 1; rank--) {
      let row = '', empty = 0;
      for (const file of 'abcdefgh') {
        const code = pieces.get(`${file}${rank}`);
        if (code) {
          if (empty) row += empty;
          empty = 0;
          row += code[0] === 'w' ? code[1].toUpperCase() : code[1];
        } else empty++;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    // Castling and en-passant rights are not reliably exposed by the visual DOM.
    return `${rows.join('/')} ${sideToMove} - - 0 1`;
  }

  function publishPosition(fen, sideToMove, orientation) {
    const request = {
      type: 'board-position',
      requestId: `pos-${Date.now()}-${++requestNo}`,
      fen,
      sideToMove,
      orientation
    };
    console.log('[Chess Analysis Relay] Position changed; sending analysis request to background.', {
      requestId: request.requestId, sideToMove, orientation, fen
    });
    chrome.runtime.sendMessage(request).then(response => {
      console.log('[Chess Analysis Relay] Analysis request acknowledgement:', response || '(no response)');
      if (response?.ok === false || response?.error) console.error('[Chess Analysis Relay] Analysis request was rejected:', response.error || 'unknown background error');
    }).catch(error => {
      console.error('[Chess Analysis Relay] Could not message background:', error.message);
    });
  }

  function scan() {
    if (!preferencesReady) return;
    activeBoard = findBoard();
    if (!activeBoard) { diagnostic('Chess.com board selector found no visible board.'); return; }
    observeShadowRoots(activeBoard);
    const blackBottom = boardIsBlackBottom(activeBoard);
    const pieces = readPieces(activeBoard, blackBottom);
    if (!validPosition(pieces)) {
      diagnostic(`Board found, but DOM parser rejected position (${pieces.size} occupied squares; expected both kings).`);
      return;
    }

    const placement = placementKey(pieces);
    let sideToMove = readSideToMove(activeBoard);
    if (!sideToMove) {
      if (lastPlacement && lastPlacement !== placement && lastTurn) sideToMove = lastTurn === 'w' ? 'b' : 'w';
      else sideToMove = lastTurn || 'w';
    }
    const fen = toFen(pieces, sideToMove);
    lastPlacement = placement;
    lastTurn = sideToMove;
    if (fen === lastFen) return;
    lastFen = fen;
    publishPosition(fen, sideToMove, blackBottom ? 'black-bottom' : 'white-bottom');
  }

  observer.observe(document.documentElement, observerOptions);
  window.addEventListener('popstate', () => setTimeout(scan, 100));
  window.addEventListener('hashchange', () => setTimeout(scan, 100));
  window.addEventListener('pagehide', () => chrome.runtime.sendMessage({ type: 'page-dispose' }).catch(() => {}));
  chrome.storage.local.get({ relayPlayerColor: 'white' }).then(({ relayPlayerColor }) => {
    if (relayPlayerColor === 'white' || relayPlayerColor === 'black') preferredPlayerColor = relayPlayerColor;
  }).catch(() => {}).finally(() => {
    chrome.runtime.sendMessage({ type: 'get-relay-preferences' }).then(preferences => {
      if (preferences?.playerColor === 'white' || preferences?.playerColor === 'black') preferredPlayerColor = preferences.playerColor;
    }).catch(() => {}).finally(() => { preferencesReady = true; scan(); });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.relayPlayerColor && ['white','black'].includes(changes.relayPlayerColor.newValue)) {
      preferredPlayerColor = changes.relayPlayerColor.newValue;
      lastPlacement = '';
      scan();
    }
  });
})();
