/* Chess.com DOM-only parser and compact local Stockfish UI. */
(() => {
  'use strict';
  if (window.__localChessAnalysisLoaded) return;
  window.__localChessAnalysisLoaded = true;

  const DEFAULTS = { depth: 16, lines: 3, showEval: true, enabled: true };
  const savedUi = (() => { try { return JSON.parse(localStorage.getItem('localChessAnalysisUi') || '{}'); } catch { return {}; } })();
  const settings = { ...DEFAULTS, ...savedUi };
  const host = document.createElement('div');
  host.id = 'local-chess-analysis-root';
  document.documentElement.append(host);
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host{all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;color:#eef3f8;font:13px/1.4 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
      *{box-sizing:border-box}.panel{position:fixed;top:76px;right:14px;width:min(310px,calc(100vw - 24px));max-height:calc(100vh - 92px);overflow:auto;padding:13px;background:rgba(17,23,31,.94);border:1px solid #ffffff20;border-radius:14px;box-shadow:0 14px 42px #0008;backdrop-filter:blur(14px);pointer-events:auto}
      .hidden{display:none!important}.head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}.brand{display:flex;align-items:center;gap:8px}.logo{width:28px;height:28px;display:grid;place-items:center;border-radius:9px;background:#ffffff12;font-size:17px}.brand-name{font-size:13px;font-weight:750;letter-spacing:.01em}.subtitle{color:#8997a7;font-size:10px;letter-spacing:.08em;text-transform:uppercase}.head-actions{display:flex;gap:5px}button,select{font:inherit;color:inherit;background:#ffffff0d;border:1px solid #ffffff20;border-radius:8px;padding:6px 9px;cursor:pointer;transition:background .15s,border-color .15s,transform .15s}button:hover,select:hover{background:#ffffff19;border-color:#ffffff38}button:active{transform:scale(.98)}button:focus-visible,select:focus-visible{outline:2px solid #56c9ff;outline-offset:2px}.icon-btn{width:29px;height:29px;padding:0;font-size:16px;line-height:1}.status{display:flex;align-items:center;gap:7px;color:#9aa8b8;font-size:11px;min-height:19px;margin:0 0 7px}.spinner{width:11px;height:11px;border:2px solid #ffffff33;border-top-color:#45dbad;border-radius:50%;animation:spin .8s linear infinite}.spinner.hidden{display:none!important}@keyframes spin{to{transform:rotate(360deg)}}
      .score-card{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px;margin:5px 0 10px;background:linear-gradient(120deg,#1e302e,#1a2732);border:1px solid #60e6ae25;border-radius:11px}.eval-label{font-size:10px;color:#aab9c4;text-transform:uppercase;letter-spacing:.09em}.eval{font-size:29px;font-weight:800;letter-spacing:-.04em;line-height:1.1;font-variant-numeric:tabular-nums;color:#67e8aa}.eval.negative{color:#ff9a91}.eval.neutral{color:#e9eef4}.side-chip{white-space:nowrap;padding:4px 7px;border-radius:99px;background:#ffffff10;color:#c2cfdb;font-size:10px}
      .section-title{font-size:10px;color:#8291a2;text-transform:uppercase;letter-spacing:.09em;margin:8px 1px 5px}.lines{display:grid;gap:5px}.line{display:grid;grid-template-columns:1fr auto;align-items:center;gap:8px;padding:8px 9px;background:#ffffff08;border:1px solid transparent;border-radius:9px}.line:first-child{background:#43dda811;border-color:#43dda82d}.line-main{min-width:0}.line-label{font-size:9px;color:#93a2b2;text-transform:uppercase;letter-spacing:.08em;margin-bottom:1px}.move{font-size:14px;font-weight:740;letter-spacing:.02em;color:#f3f7fb}.line-right{display:flex;align-items:center;gap:6px}.score{font-size:11px;font-variant-numeric:tabular-nums;color:#c8d3de}.class{font-size:9px;font-weight:750;text-transform:uppercase;letter-spacing:.05em;padding:3px 6px;border-radius:99px;background:#ffffff10}.best{color:#69e9a8;background:#48da9819}.good{color:#a4edba;background:#73d99116}.inaccuracy{color:#ffdf72;background:#ffdf7218}.mistake{color:#ffae69;background:#ffae691a}.blunder{color:#ff7c7c;background:#ff7c7c1a}
      .settings{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:10px;padding-top:9px;border-top:1px solid #ffffff14;color:#aab7c4;font-size:11px}.settings label{display:flex;align-items:center;gap:4px}.settings select{padding:4px 6px;font-size:11px}.settings input{accent-color:#53dca9}.meta{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:9px}.change-side{padding:5px 8px;font-size:10px;color:#c5d2df}.turn-meta{font-size:10px;color:#8898a9}.hint{font-size:10px;color:#6f7e8e;margin-top:8px}
      svg{position:fixed;inset:0;width:100vw;height:100vh;overflow:visible;pointer-events:none}.arrow{fill:none;stroke-linecap:round;stroke-linejoin:round;filter:drop-shadow(0 1px 3px #0009)}
      .gate{position:fixed;inset:0;display:grid;place-items:center;padding:18px;background:#05090fc7;backdrop-filter:blur(5px);pointer-events:auto}.dialog{width:min(380px,100%);padding:22px;background:#141b24;border:1px solid #ffffff20;border-radius:18px;box-shadow:0 24px 80px #000a}.dialog-kicker{color:#52dca7;font-size:10px;font-weight:750;letter-spacing:.12em;text-transform:uppercase}.dialog h2{font-size:20px;line-height:1.2;margin:7px 0 5px}.dialog-copy{color:#9cabb9;font-size:12px;margin:0 0 17px}.choice-group{margin:14px 0}.choice-title{font-size:11px;color:#b7c4d1;font-weight:700;margin-bottom:7px}.choices{display:grid;grid-template-columns:1fr 1fr;gap:8px}.choice{min-height:42px;font-size:12px;font-weight:700}.choice.selected{background:#173b35;border-color:#45d6a0;color:#7df0bc;box-shadow:inset 0 0 0 1px #45d6a044}.dialog-actions{display:flex;gap:8px;margin-top:18px}.confirm{flex:1;background:#44d7a0;color:#10231d;border-color:#44d7a0;font-weight:800}.confirm:hover{background:#6ae7b7}.confirm:disabled{opacity:.38;cursor:not-allowed;transform:none}.cancel{color:#c2ccd7}.gate-note{font-size:10px;color:#778696;margin-top:11px}
      @media(max-width:520px){.panel{top:auto;bottom:10px;right:10px;max-height:65vh}.dialog{padding:18px}}
    </style>
    <svg id="arrows" aria-hidden="true"></svg>
    <section class="panel" id="panel">
      <header class="head">
        <div class="brand"><div class="logo">♟</div><div><div class="brand-name">Local Stockfish</div><div class="subtitle">On-device analysis</div></div></div>
        <div class="head-actions"><button class="icon-btn" id="toggle" title="Скрыть панель">−</button><button class="icon-btn" id="hide" title="Скрыть">×</button></div>
      </header>
      <div id="status" class="status"><span class="spinner hidden" id="spinner"></span><span id="statusText">Ищу шахматную доску…</span></div>
      <div class="score-card"><div><div class="eval-label">Оценка · с вашей стороны</div><div id="eval" class="eval neutral">—</div></div><span id="sideChip" class="side-chip">Сторона не выбрана</span></div>
      <div class="section-title">Лучший ход и альтернативы</div>
      <div id="lines" class="lines"></div>
      <div class="settings">
        <label>Depth <select id="depth"><option>12</option><option>14</option><option>16</option><option>18</option></select></label>
        <label>Варианты <select id="count"><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
        <label><input id="showEval" type="checkbox"> Оценка</label>
      </div>
      <div class="meta"><button class="change-side" id="changeSide">Сменить сторону / ход</button><span id="turnMeta" class="turn-meta">—</span></div>
      <div class="hint">Alt + Shift + S · анализ выполняется локально</div>
    </section>
    <div id="gate" class="gate hidden" role="dialog" aria-modal="true" aria-labelledby="gateTitle">
      <div class="dialog">
        <div class="dialog-kicker">Настройка партии</div>
        <h2 id="gateTitle">Сначала выберем сторону</h2>
        <p class="dialog-copy">Укажите цвет фигур и чей сейчас ход. Анализ начнётся после обоих выборов.</p>
        <div class="choice-group"><div class="choice-title">Я играю:</div><div class="choices">
          <button class="choice" data-group="myColor" data-value="w">Белыми</button><button class="choice" data-group="myColor" data-value="b">Чёрными</button>
        </div></div>
        <div class="choice-group"><div class="choice-title">Сейчас ход:</div><div class="choices">
          <button class="choice" data-group="turn" data-value="w">Ход белых</button><button class="choice" data-group="turn" data-value="b">Ход чёрных</button>
        </div></div>
        <div class="dialog-actions"><button id="cancelGate" class="cancel hidden">Отмена</button><button id="confirmGate" class="confirm" disabled>Сохранить и начать анализ</button></div>
        <div class="gate-note">Выбор запоминается для этой партии и хранится локально.</div>
      </div>
    </div>`;

  const $ = selector => shadow.querySelector(selector);
  const panel = $('#panel'), statusText = $('#statusText'), spinner = $('#spinner'), evalEl = $('#eval');
  const linesEl = $('#lines'), arrows = $('#arrows'), gate = $('#gate'), confirmGate = $('#confirmGate');
  $('#depth').value = String(settings.depth);
  $('#count').value = String(settings.lines);
  $('#showEval').checked = settings.showEval;
  panel.classList.toggle('hidden', !settings.enabled);

  let boardEl = null;
  let activeGameKey = '', gamePrefs = null, storageLoaded = false, loadingGameKey = '';
  let draftChoice = { myColor: null, turn: null }, latestLines = [];
  let lastPosition = '', currentFen = '', currentTurn = null, currentPiecesKey = '';
  let currentRequestId = '', requestSequence = 0, scanTimer = 0;

  function persistUi() {
    try { localStorage.setItem('localChessAnalysisUi', JSON.stringify(settings)); } catch (_) {}
  }
  function setStatus(text, thinking = false) {
    statusText.textContent = text;
    spinner.classList.toggle('hidden', !thinking);
  }
  function setShown(show) {
    settings.enabled = show;
    panel.classList.toggle('hidden', !show);
    persistUi();
  }
  function emptyAnalysis() {
    latestLines = [];
    renderLines();
    arrows.replaceChildren();
    evalEl.textContent = '—';
    evalEl.className = 'eval neutral';
  }
  function selectionIsValid(prefs) {
    return !!prefs && ['w','b'].includes(prefs.myColor) && ['w','b'].includes(prefs.turn);
  }
  function updateChoiceUi() {
    shadow.querySelectorAll('.choice').forEach(button => {
      const selected = draftChoice[button.dataset.group] === button.dataset.value;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    confirmGate.disabled = !draftChoice.myColor || !draftChoice.turn;
  }
  function openGate(edit = false) {
    const canCancel = edit && selectionIsValid(gamePrefs);
    currentRequestId = '';
    currentFen = '';
    lastPosition = '';
    emptyAnalysis();
    draftChoice = {
      myColor: canCancel ? gamePrefs.myColor : null,
      turn: canCancel ? (gamePrefs.currentTurn || gamePrefs.turn) : null
    };
    $('#cancelGate').classList.toggle('hidden', !canCancel);
    gate.classList.remove('hidden');
    updateChoiceUi();
  }
  function closeGate() { gate.classList.add('hidden'); }
  function gameStorageKey(board) {
    const path = location.pathname.replace(/\/+$/, '') || '/';
    const idNode = board.closest('[data-game-id],[data-gameid],[data-game-uuid]') ||
      board.querySelector('[data-game-id],[data-gameid],[data-game-uuid]') ||
      document.querySelector('[data-game-id],[data-gameid],[data-game-uuid]');
    const boardId = idNode?.getAttribute('data-game-id') || idNode?.getAttribute('data-gameid') || idNode?.getAttribute('data-game-uuid');
    if (boardId) return `chessLocalAnalysis:game:${boardId}`;
    const routeId = path.match(/\/game\/(?:live|daily|archive|online)\/([^/]+)/i)?.[1];
    if (routeId) return `chessLocalAnalysis:game:${routeId}`;
    const queryId = new URLSearchParams(location.search).get('gameId') || new URLSearchParams(location.search).get('game_id');
    if (queryId) return `chessLocalAnalysis:game:${queryId}`;
    const players = [...document.querySelectorAll('.player-name,[data-cy*="player-name"],[class*="player-name"]')]
      .map(el => (el.textContent || '').trim()).filter(Boolean).slice(0, 2).sort().join('|');
    let tabToken = '';
    if (!players) {
      const tokenKey = `chessLocalAnalysisTab:${path}`;
      try {
        tabToken = sessionStorage.getItem(tokenKey) || '';
        if (!tabToken) { tabToken = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`; sessionStorage.setItem(tokenKey, tabToken); }
      } catch (_) { tabToken = `${location.href}:${document.title}`; }
    }
    return `chessLocalAnalysis:${path}:${players || `tab:${tabToken}`}`;
  }
  function activateGame(key) {
    if (key === activeGameKey && (storageLoaded || loadingGameKey === key)) return;
    activeGameKey = key;
    loadingGameKey = key;
    storageLoaded = false;
    gamePrefs = null;
    currentFen = '';
    currentTurn = null;
    currentPiecesKey = '';
    currentRequestId = '';
    lastPosition = '';
    emptyAnalysis();
    $('#sideChip').textContent = 'Загрузка выбора…';
    setStatus('Загружаю настройки партии…');
    chrome.storage.local.get(key).then(data => {
      if (activeGameKey !== key) return;
      const stored = data?.[key];
      if (selectionIsValid(stored)) {
        gamePrefs = {
          myColor: stored.myColor,
          turn: stored.turn,
          currentTurn: ['w','b'].includes(stored.currentTurn) ? stored.currentTurn : stored.turn,
          lastPositionKey: String(stored.lastPositionKey || ''),
          turnOverride: ['w','b'].includes(stored.turnOverride) ? stored.turnOverride : null,
          turnOverridePositionKey: String(stored.turnOverridePositionKey || '')
        };
        storageLoaded = true;
        closeGate();
        scan();
      } else {
        gamePrefs = null;
        storageLoaded = true;
        openGate(false);
        setStatus('Выберите сторону и чей ход, чтобы начать анализ.');
      }
    }).catch(error => {
      if (activeGameKey !== key) return;
      storageLoaded = true;
      openGate(false);
      setStatus(`Не удалось загрузить выбор: ${error.message}`);
    });
  }
  async function saveGamePrefs() {
    if (!activeGameKey || !selectionIsValid(gamePrefs)) return;
    try { await chrome.storage.local.set({ [activeGameKey]: gamePrefs }); }
    catch (error) { setStatus(`Не удалось сохранить выбор: ${error.message}`); }
  }

  $('#toggle').addEventListener('click', () => setShown(panel.classList.contains('hidden')));
  $('#hide').addEventListener('click', () => setShown(false));
  $('#changeSide').addEventListener('click', () => openGate(true));
  $('#depth').addEventListener('change', event => { settings.depth = Number(event.target.value); persistUi(); if (currentFen) analyze(currentFen); });
  $('#count').addEventListener('change', event => { settings.lines = Number(event.target.value); persistUi(); if (currentFen) analyze(currentFen); });
  $('#showEval').addEventListener('change', event => { settings.showEval = event.target.checked; persistUi(); renderLines(); });
  document.addEventListener('keydown', event => {
    if (event.altKey && event.shiftKey && event.code === 'KeyS') {
      event.preventDefault();
      setShown(panel.classList.contains('hidden'));
    }
  });
  gate.addEventListener('click', event => {
    const button = event.target.closest('.choice');
    if (!button) return;
    draftChoice[button.dataset.group] = button.dataset.value;
    updateChoiceUi();
  });
  confirmGate.addEventListener('click', async () => {
    if (!draftChoice.myColor || !draftChoice.turn || !activeGameKey) return;
    const board = boardEl || findBoard();
    if (board) {
      const orientation = detectBlackBottom(board, draftChoice.myColor);
      const pieces = readPieces(board, orientation);
      if (isPlausible(pieces)) currentPiecesKey = piecesKey(pieces);
    }
    gamePrefs = {
      myColor: draftChoice.myColor,
      turn: draftChoice.turn,
      currentTurn: draftChoice.turn,
      lastPositionKey: currentPiecesKey,
      turnOverride: draftChoice.turn,
      turnOverridePositionKey: currentPiecesKey
    };
    storageLoaded = true;
    await saveGamePrefs();
    closeGate();
    lastPosition = '';
    scan();
  });
  $('#cancelGate').addEventListener('click', () => {
    if (!selectionIsValid(gamePrefs)) return;
    closeGate();
    scan();
  });

  function findBoard() {
    const candidates = [...document.querySelectorAll('wc-chess-board, chess-board, .board, .board-layout-chessboard, [class*="chessboard"]')];
    return candidates.filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 120 && rect.height > 120;
    }).sort((a,b) => pieceElements(b).length - pieceElements(a).length)[0] || null;
  }
  function pieceElements(root) {
    return [...root.querySelectorAll('.piece')].filter(el => /\bpiece\b/i.test(el.className?.baseVal || el.className || ''));
  }
  function pieceCode(el) {
    const classes = typeof el.className === 'string' ? el.className : el.className?.baseVal || '';
    for (const token of classes.split(/\s+/)) {
      const match = token.match(/^([wb])([prnbqk])$/i);
      if (match) return match[1].toLowerCase() + match[2].toLowerCase();
    }
    const match = (el.getAttribute('data-piece') || '').match(/^([wb])([prnbqk])$/i);
    return match ? match[1].toLowerCase() + match[2].toLowerCase() : null;
  }
  function detectBlackBottom(board, myColor) {
    // Chess.com may put orientation metadata on the board or one of its wrappers.
    for (let node = board, levels = 0; node && levels < 4; node = node.parentElement, levels++) {
      const data = `${node.getAttribute?.('data-orientation') || ''} ${node.getAttribute?.('orientation') || ''}`.toLowerCase();
      if (/\bblack\b/.test(data)) return true;
      if (/\bwhite\b/.test(data)) return false;
      const classes = typeof node.className === 'string' ? node.className : node.className?.baseVal || '';
      if (/(?:^|\s)(?:flipped|board-flipped|orientation-black|black-bottom)(?:\s|$)/i.test(classes)) return true;
      if (/(?:^|\s)(?:orientation-white|white-bottom)(?:\s|$)/i.test(classes)) return false;
    }
    // Coordinate labels are the strongest fallback: the 'a' file is bottom-left
    // when White is at the bottom, and bottom-right when Black is at the bottom.
    const rect = board.getBoundingClientRect();
    const leaves = [...board.querySelectorAll('[aria-label],[data-cy],[class*="coordinate"]')]
      .filter(element => !element.children.length);
    for (const element of leaves) {
      const label = `${element.getAttribute('aria-label') || ''} ${element.getAttribute('data-cy') || ''} ${element.textContent || ''}`.trim().toLowerCase();
      const bounds = element.getBoundingClientRect();
      if (!bounds.width || !bounds.height || !rect.width || !rect.height) continue;
      const x = (bounds.left + bounds.width / 2 - rect.left) / rect.width;
      const y = (bounds.top + bounds.height / 2 - rect.top) / rect.height;
      if (/^(?:a|a-file|file-a)$/.test(label)) {
        if (x < .3) return false;
        if (x > .7) return true;
      }
      if (/^(?:1|rank-1|rank1)$/.test(label)) {
        if (y < .3) return true;
        if (y > .7) return false;
      }
    }
    const labels = leaves.map(el => `${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-cy') || ''} ${el.textContent || ''}`.trim().toLowerCase());
    if (labels.some(label => /(?:black|dark).*(?:bottom|perspective)|(?:bottom|perspective).*(?:black|dark)/.test(label))) return true;
    if (labels.some(label => /(?:white|light).*(?:bottom|perspective)|(?:bottom|perspective).*(?:white|light)/.test(label))) return false;

    // In a clearly recognizable position, use the distribution of the two colors.
    // This helps on boards that omit their orientation class and coordinate labels.
    let whiteLower = 0, whiteUpper = 0, blackLower = 0, blackUpper = 0;
    for (const element of pieceElements(board)) {
      const code = pieceCode(element), bounds = element.getBoundingClientRect();
      if (!code || !bounds.height || !rect.height) continue;
      const lower = (bounds.top + bounds.height / 2 - rect.top) / rect.height > .5;
      if (code[0] === 'w') lower ? whiteLower++ : whiteUpper++;
      else lower ? blackLower++ : blackUpper++;
    }
    if (whiteLower + blackUpper >= 4 && whiteLower > whiteUpper && blackUpper > blackLower) return false;
    if (blackLower + whiteUpper >= 4 && blackLower > blackUpper && whiteUpper > whiteLower) return true;

    // Live Chess normally faces the player; use the explicit player choice only
    // when board metadata and visual cues are absent. Explicit cues always win.
    return myColor === 'b';
  }
  function extractSquare(piece, board, blackBottom) {
    const classes = typeof piece.className === 'string' ? piece.className : piece.className?.baseVal || '';
    let match = classes.match(/(?:^|\s)square-([a-h][1-8])(?:\s|$)/i);
    if (match) return match[1].toLowerCase();
    const dataSquare = piece.getAttribute('data-square') || piece.getAttribute('data-coord') || piece.getAttribute('square');
    if (dataSquare && /^[a-h][1-8]$/i.test(dataSquare)) return dataSquare.toLowerCase();
    match = (piece.getAttribute('aria-label') || '').match(/\b([a-h][1-8])\b/i);
    if (match) return match[1].toLowerCase();

    // Numeric Chess.com square classes are resolved by screen coordinates, then
    // translated from the visible orientation into algebraic board coordinates.
    const boardRect = board.getBoundingClientRect();
    const rect = piece.getBoundingClientRect();
    if (!rect.width || !rect.height || !boardRect.width || !boardRect.height) return null;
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
      const square = extractSquare(element, board, blackBottom);
      if (code && square) pieces.set(square, code);
    }
    return pieces;
  }
  function piecesKey(pieces) {
    return [...pieces].sort(([a],[b]) => a.localeCompare(b)).map(([square,code]) => `${square}${code}`).join(',');
  }
  function isPlausible(pieces) {
    const values = [...pieces.values()];
    return pieces.size >= 2 && pieces.size <= 32 && values.filter(code => code === 'wk').length === 1 && values.filter(code => code === 'bk').length === 1;
  }
  function readTurn(board) {
    const sources = [board, ...board.querySelectorAll('[data-turn],[aria-label],[class*="turn"],[class*="active"]')];
    for (const element of sources) {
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
    const plies = [...document.querySelectorAll('.move-text-component,[data-ply]')].length;
    if (plies > 0) return plies % 2 ? 'b' : 'w';
    return null;
  }
  function toFen(pieces, turn) {
    const rows = [];
    for (let rank = 8; rank >= 1; rank--) {
      let row = '', empty = 0;
      for (const file of 'abcdefgh') {
        const piece = pieces.get(`${file}${rank}`);
        if (piece) {
          if (empty) row += empty;
          empty = 0;
          row += piece[0] === 'w' ? piece[1].toUpperCase() : piece[1];
        } else empty++;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    // Chess.com DOM does not reliably reveal castling/en-passant state.
    return `${rows.join('/')} ${turn} - - 0 1`;
  }
  function opposite(color) { return color === 'w' ? 'b' : 'w'; }
  function persistCurrentTurn(key, positionKey, turn) {
    if (!gamePrefs || !selectionIsValid(gamePrefs) || !key) return;
    gamePrefs.currentTurn = turn;
    gamePrefs.lastPositionKey = positionKey;
    gamePrefs.turnOverride = null;
    gamePrefs.turnOverridePositionKey = '';
    chrome.storage.local.set({ [key]: gamePrefs }).catch(() => {});
  }
  function scan() {
    boardEl = findBoard();
    if (!boardEl) { setStatus('Ищу шахматную доску…'); return; }

    const key = gameStorageKey(boardEl);
    if (key !== activeGameKey) {
      activateGame(key);
      return;
    }
    if (!storageLoaded) return;
    if (!selectionIsValid(gamePrefs)) {
      if (gate.classList.contains('hidden')) openGate(false);
      setStatus('Выберите сторону и чей ход, чтобы начать анализ.');
      return;
    }
    if (!gate.classList.contains('hidden')) return;

    const blackBottom = detectBlackBottom(boardEl, gamePrefs.myColor);
    const pieces = readPieces(boardEl, blackBottom);
    if (!isPlausible(pieces)) {
      currentFen = ''; currentRequestId = ''; lastPosition = '';
      emptyAnalysis();
      setStatus('Не удалось надёжно прочитать позицию.');
      return;
    }
    const positionKey = piecesKey(pieces);
    currentPiecesKey = positionKey;
    const automaticTurn = readTurn(boardEl);
    const userSetTurnForThisPosition = gamePrefs.turnOverridePositionKey === positionKey && gamePrefs.turnOverride;
    let turn = userSetTurnForThisPosition || automaticTurn;
    if (!turn) {
      if (gamePrefs.lastPositionKey && gamePrefs.lastPositionKey !== positionKey && gamePrefs.currentTurn) {
        turn = opposite(gamePrefs.currentTurn);
      } else {
        turn = gamePrefs.currentTurn || gamePrefs.turn;
      }
    }
    currentTurn = turn;
    $('#sideChip').textContent = `Вы играете ${gamePrefs.myColor === 'w' ? 'белыми' : 'чёрными'}`;
    $('#turnMeta').textContent = `Ход ${turn === 'w' ? 'белых' : 'чёрных'} · ${blackBottom ? 'чёрные снизу' : 'белые снизу'}`;
    if (gamePrefs.currentTurn !== turn || gamePrefs.lastPositionKey !== positionKey) persistCurrentTurn(activeGameKey, positionKey, turn);

    const fen = toFen(pieces, turn);
    if (fen === lastPosition) { positionArrows(); return; }
    lastPosition = fen;
    currentFen = fen;
    currentRequestId = '';
    emptyAnalysis();
    $('#eval').className = 'eval neutral';
    setStatus('Отправляю позицию движку…');
    analyze(fen);
  }

  function analyze(fen) {
    if (!fen || !selectionIsValid(gamePrefs)) return;
    latestLines = [];
    renderLines();
    arrows.replaceChildren();
    currentRequestId = `${Date.now()}-${++requestSequence}`;
    const requestId = currentRequestId;
    setStatus('Анализ идёт…', true);
    chrome.runtime.sendMessage({
      type: 'analyze-position', requestId, fen,
      depth: settings.depth, lines: settings.lines
    }).then(response => {
      if (requestId !== currentRequestId) return;
      if (!response?.ok) setStatus(`Ошибка Stockfish: ${response?.error || 'не удалось запустить анализ'}`);
      else setStatus('Анализ идёт…', true);
    }).catch(error => {
      if (requestId === currentRequestId) setStatus(`Ошибка связи с движком: ${error.message}`);
    });
  }
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type !== 'analysis-result') return;
    if (message.requestId !== currentRequestId || message.fen !== currentFen) return;
    if (message.error) { setStatus(`Ошибка Stockfish: ${message.error}`); return; }
    if (message.line) onEngineMessage(message.line);
  });

  function onEngineMessage(message) {
    if (!message.startsWith('info ')) return;
    const depth = Number(message.match(/\bdepth (\d+)/)?.[1] || 0);
    const multipv = Number(message.match(/\bmultipv (\d+)/)?.[1] || 1);
    const scoreMatch = message.match(/\bscore (cp|mate) (-?\d+)/);
    const pv = message.match(/\bpv ((?:[a-h][1-8]){2}[qrbn]?)(?:\s|$)/)?.[1];
    if (!scoreMatch || !pv || multipv > settings.lines) return;
    const line = { depth, multipv, type: scoreMatch[1], score: Number(scoreMatch[2]), pv };
    const index = latestLines.findIndex(item => item.multipv === multipv);
    if (index < 0) latestLines.push(line);
    else if (depth >= latestLines[index].depth) latestLines[index] = line;
    latestLines.sort((a,b) => a.multipv - b.multipv);
    renderLines();
    positionArrows();
    if (depth >= settings.depth) setStatus(`Готово · depth ${depth}`);
  }
  function scoreValue(line) {
    if (line.type === 'mate') return line.score >= 0 ? 100000 - Math.abs(line.score) : -100000 + Math.abs(line.score);
    return line.score;
  }
  function scoreText(line) {
    const mover = currentFen.split(' ')[1] || 'w';
    const sign = mover === gamePrefs?.myColor ? 1 : -1;
    if (line.type === 'mate') {
      const signedMate = line.score * sign;
      const moves = Math.abs(line.score);
      return signedMate >= 0 ? `Mate in ${moves}` : `Mated in ${moves}`;
    }
    const pawns = line.score * sign / 100;
    return `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`;
  }
  function classification(index, line) {
    if (index === 0) return 'Best';
    const best = latestLines[0];
    const loss = best ? scoreValue(best) - scoreValue(line) : 0;
    if (loss >= 300) return 'Blunder';
    if (loss >= 200) return 'Mistake';
    if (loss >= 100) return 'Inaccuracy';
    return 'Good';
  }
  function renderLines() {
    linesEl.replaceChildren();
    const best = latestLines[0];
    if (!best || !settings.showEval) {
      evalEl.textContent = '—';
      evalEl.className = 'eval neutral';
    } else {
      evalEl.textContent = scoreText(best);
      evalEl.className = `eval ${scoreText(best).startsWith('Mated') || scoreText(best).startsWith('-') ? 'negative' : ''}`;
    }
    for (const [index, line] of latestLines.entries()) {
      const row = document.createElement('div');
      row.className = 'line';
      const left = document.createElement('div'); left.className = 'line-main';
      const label = document.createElement('div'); label.className = 'line-label'; label.textContent = index === 0 ? 'Лучший ход' : `Вариант ${index + 1}`;
      const move = document.createElement('div'); move.className = 'move'; move.textContent = uciToMove(line.pv);
      left.append(label, move);
      const right = document.createElement('div'); right.className = 'line-right';
      const score = document.createElement('span'); score.className = 'score'; score.textContent = settings.showEval ? scoreText(line) : '';
      const badge = document.createElement('span'); const category = classification(index, line);
      badge.className = `class ${category.toLowerCase()}`; badge.textContent = category;
      right.append(score, badge); row.append(left, right); linesEl.append(row);
    }
  }
  function uciToMove(uci) { return uci ? `${uci.slice(0,2)}–${uci.slice(2,4)}${uci[4] ? `=${uci[4].toUpperCase()}` : ''}` : '—'; }
  function positionArrows() {
    if (!boardEl || !latestLines.length || !settings.enabled || !gamePrefs) return;
    const rect = boardEl.getBoundingClientRect();
    const blackBottom = detectBlackBottom(boardEl, gamePrefs.myColor);
    arrows.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
    arrows.replaceChildren();
    latestLines.slice(0, settings.lines).forEach((line, index) => {
      const from = line.pv.slice(0,2), to = line.pv.slice(2,4);
      if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return;
      const point = square => {
        let file = 'abcdefgh'.indexOf(square[0]), rank = Number(square[1]);
        if (blackBottom) { file = 7 - file; rank = 9 - rank; }
        return { x: rect.left + (file + .5) * rect.width / 8, y: rect.top + (8 - rank + .5) * rect.height / 8 };
      };
      const start = point(from), end = point(to);
      const color = index === 0 ? '#45e6ad' : index === 1 ? '#68baff' : '#c29aff';
      const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx,dy) || 1;
      const ux = dx / length, uy = dy / length;
      const tipX = end.x - ux * 13, tipY = end.y - uy * 13;
      const markerId = `arrow-${index}`;
      const defs = document.createElementNS('http://www.w3.org/2000/svg','defs');
      const marker = document.createElementNS('http://www.w3.org/2000/svg','marker');
      marker.setAttribute('id', markerId); marker.setAttribute('markerWidth','8'); marker.setAttribute('markerHeight','8');
      marker.setAttribute('refX','6'); marker.setAttribute('refY','4'); marker.setAttribute('orient','auto');
      const head = document.createElementNS('http://www.w3.org/2000/svg','path');
      head.setAttribute('d','M0,0 L8,4 L0,8 z'); head.setAttribute('fill',color); marker.append(head); defs.append(marker);
      const path = document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('d',`M ${start.x} ${start.y} L ${tipX} ${tipY}`);
      path.setAttribute('stroke',color); path.setAttribute('stroke-width',index === 0 ? '8' : '6');
      path.setAttribute('opacity',index === 0 ? '.96' : '.48'); path.setAttribute('class','arrow'); path.setAttribute('marker-end',`url(#${markerId})`);
      arrows.append(defs,path);
    });
  }

  const observer = new MutationObserver(() => { clearTimeout(scanTimer); scanTimer = setTimeout(scan, 90); });
  observer.observe(document.documentElement, { subtree:true, childList:true, attributes:true, attributeFilter:['class','data-square','data-turn','data-orientation','data-game-id','data-gameid','data-game-uuid','aria-label'] });
  window.addEventListener('resize', positionArrows);
  window.addEventListener('scroll', positionArrows, true);
  window.addEventListener('popstate', () => setTimeout(scan, 100));
  setInterval(() => { if (boardEl && !boardEl.isConnected) scan(); else positionArrows(); }, 1000);

  scan();
})();
