// Silent Chess.com DOM bridge. It never adds DOM nodes, styles, panels or arrows.
(() => {
  'use strict';
  if (window.__chessLocalRelayLoaded) {
    console.debug('[Chess Analysis Relay] Content script already active in this frame.');
    return;
  }
  window.__chessLocalRelayLoaded = true;
  console.info('[Chess Analysis Relay] Content script injected:', location.href);

  let activeBoard = null;
  let lastFen = '';
  let lastPlacement = '';
  let lastTurn = null;
  let timer = 0;
  let requestNo = 0;
  let preferencesReady = false;
  let preferredPlayerColor = 'white';
  let lastDiagnosticAt = 0;
  let lastObserverLogAt = 0;
  let lastScanLogAt = 0;
  const observedShadowRoots = new WeakSet();
  const boardSelector = 'wc-chess-board, chess-board, .board, .board-layout-chessboard, [class*="chessboard"]';
  const observerOptions = {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
    // Chess.com often changes piece placement through inline transforms/styles.
    attributeFilter: ['class', 'style', 'transform', 'data-square', 'data-coord', 'square', 'data-piece', 'data-turn', 'data-orientation', 'data-game-id', 'aria-label']
  };

  function scheduleScan(reason) {
    clearTimeout(timer);
    timer = setTimeout(() => scan(reason), 90);
  }

  const observer = new MutationObserver(records => {
    const now = Date.now();
    if (now - lastObserverLogAt > 1200) {
      const attributes = records.filter(record => record.type === 'attributes').length;
      const children = records.filter(record => record.type === 'childList').length;
      console.log('[Chess Analysis Relay] MutationObserver fired; scheduling board scan.', {
        records: records.length, attributes, childLists: children
      });
      lastObserverLogAt = now;
    }
    for (const record of records) {
      for (const node of record.addedNodes || []) {
        if (node.nodeType === Node.ELEMENT_NODE) observeShadowRoots(node);
      }
    }
    scheduleScan('mutation');
  });

  function diagnostic(message, detail) {
    const now = Date.now();
    if (now - lastDiagnosticAt > 3000) {
      console.warn('[Chess Analysis Relay] DOM scan:', message, detail || '');
      lastDiagnosticAt = now;
    }
  }

  function deepQueryAll(root, selector) {
    const found = new Set(root.querySelectorAll(selector));
    if (root.shadowRoot) {
      for (const element of deepQueryAll(root.shadowRoot, selector)) found.add(element);
    }
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot) {
        for (const nested of deepQueryAll(element.shadowRoot, selector)) found.add(nested);
      }
    }
    return [...found];
  }

  function observeShadowRoots(root) {
    const elements = [];
    if (root.nodeType === Node.ELEMENT_NODE) elements.push(root);
    if (root.querySelectorAll) elements.push(...root.querySelectorAll('*'));
    for (const element of elements) {
      const shadow = element.shadowRoot;
      if (!shadow || observedShadowRoots.has(shadow)) continue;
      observedShadowRoots.add(shadow);
      observer.observe(shadow, observerOptions);
      console.info('[Chess Analysis Relay] Watching open ShadowRoot:', element.tagName.toLowerCase());
      observeShadowRoots(shadow);
    }
  }

  function findBoard() {
    const boards = deepQueryAll(document, boardSelector);
    const visibleBoards = boards.filter(board => {
      const rect = board.getBoundingClientRect();
      return rect.width > 120 && rect.height > 120;
    });
    return visibleBoards.sort((a, b) => pieceElements(b).length - pieceElements(a).length)[0] || null;
  }

  function pieceElements(root) {
    return deepQueryAll(root, '.piece, wc-chess-piece, [data-piece]');
  }

  function pieceCode(element) {
    const className = typeof element.className === 'string' ? element.className : element.className?.baseVal || '';
    for (const token of className.split(/\s+/)) {
      const match = token.match(/^([wb])([prnbqk])$/i);
      if (match) return `${match[1].toLowerCase()}${match[2].toLowerCase()}`;
    }
    const dataPiece = (element.getAttribute('data-piece') || '').trim();
    let match = dataPiece.match(/^([wb])([prnbqk])$/i);
    if (match) return `${match[1].toLowerCase()}${match[2].toLowerCase()}`;

    const semantic = `${element.getAttribute('data-piece') || ''} ${element.getAttribute('aria-label') || ''} ${className}`.toLowerCase();
    const color = /\b(?:white|w)\b/.test(semantic) ? 'w' : /\b(?:black|b)\b/.test(semantic) ? 'b' : '';
    const typeMatch = semantic.match(/\b(king|queen|rook|bishop|knight|pawn|[kqrbnp])\b/);
    const types = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };
    if (color && typeMatch) return color + (types[typeMatch[1]] || typeMatch[1]);
    return null;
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
    for (const element of deepQueryAll(document, '[class*="clock"],[class*="player"],[data-cy*="clock"]')) {
      const classes = typeof element.className === 'string' ? element.className : element.className?.baseVal || '';
      const text = `${classes} ${element.getAttribute('aria-label') || ''}`.toLowerCase();
      if (/active|turn/.test(text)) {
        if (/black|dark/.test(text)) return 'b';
        if (/white|light/.test(text)) return 'w';
      }
    }
    const moveNodes = deepQueryAll(document, '.move-text-component,[data-ply]');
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
    console.log('[Chess Analysis Relay] Position/FEN changed; attempting to send to extension background:', request);
    chrome.runtime.sendMessage(request).then(response => {
      console.log('[Chess Analysis Relay] Background response for position/analysis request:', response || '(no response)');
      if (response?.ok === false || response?.error) console.error('[Chess Analysis Relay] Background rejected request:', response.error || 'unknown error');
    }).catch(error => {
      console.error('[Chess Analysis Relay] Extension messaging failed before server POST:', error?.message || error);
    });
  }

  function scan(reason = 'manual') {
    if (!preferencesReady) {
      diagnostic('scan delayed until extension preferences are loaded', { reason });
      return;
    }
    activeBoard = findBoard();
    if (!activeBoard) {
      diagnostic('no visible Chess.com board element found', { reason, selector: boardSelector });
      return;
    }
    observeShadowRoots(activeBoard);
    const blackBottom = boardIsBlackBottom(activeBoard);
    const pieces = readPieces(activeBoard, blackBottom);
    const kings = [...pieces.values()].filter(piece => piece === 'wk' || piece === 'bk');
    if (!validPosition(pieces)) {
      diagnostic('board found, but parsed piece position is invalid', {
        reason, tag: activeBoard.tagName, classes: activeBoard.className?.toString?.(),
        pieceElements: pieceElements(activeBoard).length, parsedSquares: pieces.size, kings
      });
      return;
    }

    const placement = placementKey(pieces);
    let sideToMove = readSideToMove(activeBoard);
    if (!sideToMove) {
      if (lastPlacement && lastPlacement !== placement && lastTurn) sideToMove = lastTurn === 'w' ? 'b' : 'w';
      else sideToMove = lastTurn || 'w';
    }
    const fen = toFen(pieces, sideToMove);
    if (Date.now() - lastScanLogAt > 1500) {
      console.debug('[Chess Analysis Relay] Board scan succeeded.', {
        reason, tag: activeBoard.tagName, pieceElements: pieceElements(activeBoard).length,
        parsedSquares: pieces.size, sideToMove, fenChanged: fen !== lastFen
      });
      lastScanLogAt = Date.now();
    }
    lastPlacement = placement;
    lastTurn = sideToMove;
    if (fen === lastFen) return;
    lastFen = fen;
    console.log('[Chess Analysis Relay] New position detected; FEN generated:', fen);
    publishPosition(fen, sideToMove, blackBottom ? 'black-bottom' : 'white-bottom');
  }

  console.info('[Chess Analysis Relay] Installing MutationObserver and discovering open ShadowRoots.');
  observer.observe(document.documentElement, observerOptions);
  observeShadowRoots(document);
  window.addEventListener('popstate', () => scheduleScan('popstate'));
  window.addEventListener('hashchange', () => scheduleScan('hashchange'));
  window.addEventListener('pagehide', () => chrome.runtime.sendMessage({ type: 'page-dispose' }).catch(() => {}));

  // Watchdog covers site updates that only change layout/transform state or happen
  // inside a closed/replaced component without a useful mutation notification.
  setInterval(() => {
    observeShadowRoots(document);
    scan('watchdog');
  }, 1500);

  console.info('[Chess Analysis Relay] Reading extension preferences before first board scan.');
  chrome.storage.local.get({ relayPlayerColor: 'white' }).then(({ relayPlayerColor }) => {
    if (relayPlayerColor === 'white' || relayPlayerColor === 'black') preferredPlayerColor = relayPlayerColor;
  }).catch(error => {
    console.warn('[Chess Analysis Relay] Could not read cached player color:', error?.message || error);
  }).finally(() => {
    chrome.runtime.sendMessage({ type: 'get-relay-preferences' }).then(preferences => {
      if (preferences?.playerColor === 'white' || preferences?.playerColor === 'black') preferredPlayerColor = preferences.playerColor;
      console.info('[Chess Analysis Relay] Preferences loaded; initial scan starts now.', preferences || {});
    }).catch(error => {
      console.warn('[Chess Analysis Relay] Background preferences request failed; scanning with cached defaults:', error?.message || error);
    }).finally(() => {
      preferencesReady = true;
      scan('initial');
    });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.relayPlayerColor && ['white','black'].includes(changes.relayPlayerColor.newValue)) {
      preferredPlayerColor = changes.relayPlayerColor.newValue;
      lastPlacement = '';
      scan('player-color-setting');
    }
  });
})();
