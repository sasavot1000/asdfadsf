/* Chess.com DOM-only position reader + local Stockfish UI. */
(() => {
  'use strict';
  if (window.__localChessAnalysisLoaded) return;
  window.__localChessAnalysisLoaded = true;

  const DEFAULTS = { depth: 16, lines: 3, showEval: true, enabled: true };
  const store = (() => { try { return JSON.parse(localStorage.getItem('localChessAnalysis') || '{}'); } catch { return {}; } })();
  const settings = { ...DEFAULTS, ...store };
  const host = document.createElement('div');
  host.id = 'local-chess-analysis-root';
  document.documentElement.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host{all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;color:#f4f6fa}
      *{box-sizing:border-box}.panel{position:fixed;top:100px;right:16px;width:278px;max-height:calc(100vh - 32px);overflow:auto;padding:13px;background:rgba(20,24,30,.91);border:1px solid #ffffff2c;border-radius:12px;box-shadow:0 8px 30px #0008;backdrop-filter:blur(10px);pointer-events:auto}
      .head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.title{font-weight:750;font-size:14px}.actions{display:flex;gap:6px}button,select{font:inherit;color:inherit;background:#ffffff16;border:1px solid #ffffff25;border-radius:6px;padding:5px 7px;cursor:pointer}button:hover{background:#ffffff29}.close{font-size:17px;line-height:1;padding:3px 7px}
      .status{color:#b8c2d1;min-height:20px;margin:4px 0 8px}.eval{font-size:21px;font-weight:750;margin:5px 0}.lines{display:grid;gap:5px}.line{display:flex;justify-content:space-between;gap:8px;padding:6px 8px;background:#ffffff0c;border-radius:6px}.move{font-weight:700;color:#e9f3ff}.score{font-variant-numeric:tabular-nums;color:#cbd5e1}.class{font-size:10px;text-transform:uppercase;letter-spacing:.05em;padding:2px 5px;border-radius:9px;background:#ffffff1c}.best{color:#6ee7a7}.good{color:#87c9ff}.inaccuracy{color:#ffe177}.mistake{color:#ffab65}.blunder{color:#ff7777}
      .controls{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:10px;padding-top:8px;border-top:1px solid #ffffff20;color:#c3ccda}.controls label{display:flex;align-items:center;gap:4px}.controls select{padding:3px}.turn{margin-top:9px;display:flex;gap:6px}.turn button{flex:1}.hint{opacity:.7;font-size:11px;margin-top:8px}.hidden{display:none!important}
      svg{position:fixed;inset:0;width:100vw;height:100vh;overflow:visible;pointer-events:none}.arrow{fill:none;stroke-width:7;stroke-linecap:round;stroke-linejoin:round;opacity:.82;filter:drop-shadow(0 1px 2px #0009)}
    </style>
    <svg id="arrows" aria-hidden="true"></svg>
    <section class="panel" id="panel">
      <header class="head"><span class="title">♟ Local Stockfish</span><span class="actions"><button id="toggle" title="Показать/скрыть (Alt+Shift+S)">−</button><button class="close" id="hide" title="Скрыть панель">×</button></span></header>
      <div id="status" class="status">Ищу шахматную доску…</div>
      <div id="eval" class="eval"></div>
      <div id="lines" class="lines"></div>
      <div id="turn" class="turn hidden"><button data-turn="w">White to move</button><button data-turn="b">Black to move</button></div>
      <div class="controls">
        <label>Depth <select id="depth"><option>12</option><option>14</option><option>16</option><option>18</option></select></label>
        <label>Линий <select id="count"><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
        <label><input id="showEval" type="checkbox"> Eval</label>
      </div>
      <div class="hint">Alt + Shift + S — вкл./выкл. · анализ только локально</div>
    </section>`;

  const $ = s => shadow.querySelector(s);
  const panel = $('#panel'), statusEl = $('#status'), evalEl = $('#eval'), linesEl = $('#lines'), turnEl = $('#turn'), arrows = $('#arrows');
  $('#depth').value = String(settings.depth);
  $('#count').value = String(settings.lines);
  $('#showEval').checked = settings.showEval;
  panel.classList.toggle('hidden', !settings.enabled);
  let boardEl = null, lastPosition = '', currentFen = '', selectedTurn = null, manualPosition = '', lastPiecesKey = '', worker = null, engineReady = false, pendingFen = '';
  let latestLines = [], scanTimer = 0;

  function persist() { try { localStorage.setItem('localChessAnalysis', JSON.stringify(settings)); } catch {} }
  function setStatus(text) { statusEl.textContent = text; }
  function setShown(show) { settings.enabled = show; panel.classList.toggle('hidden', !show); persist(); }
  $('#toggle').addEventListener('click', () => setShown(panel.classList.contains('hidden')));
  $('#hide').addEventListener('click', () => setShown(false));
  document.addEventListener('keydown', e => { if (e.altKey && e.shiftKey && e.code === 'KeyS') { e.preventDefault(); setShown(panel.classList.contains('hidden')); } });
  $('#depth').addEventListener('change', e => { settings.depth = Number(e.target.value); persist(); if (currentFen) analyze(currentFen); });
  $('#count').addEventListener('change', e => { settings.lines = Number(e.target.value); persist(); if (currentFen) analyze(currentFen); });
  $('#showEval').addEventListener('change', e => { settings.showEval = e.target.checked; persist(); renderLines(); });
  turnEl.addEventListener('click', e => { const t = e.target.dataset.turn; if (!t) return; selectedTurn = t; manualPosition = lastPiecesKey; turnEl.classList.add('hidden'); scan(); });

  function findBoard() {
    const candidates = [...document.querySelectorAll('wc-chess-board, chess-board, .board, .board-layout-chessboard, [class*="chessboard"]')];
    return candidates.filter(el => el.getBoundingClientRect().width > 120 && el.getBoundingClientRect().height > 120)
      .sort((a,b) => pieceElements(b).length - pieceElements(a).length)[0] || null;
  }
  function pieceElements(root) { return [...root.querySelectorAll('.piece')].filter(el => /\bpiece\b/i.test(el.className?.baseVal || el.className || '')); }
  function pieceCode(el) {
    const classes = typeof el.className === 'string' ? el.className : el.className?.baseVal || '';
    for (const token of classes.split(/\s+/)) {
      const m = token.match(/^([wb])([prnbqk])$/i);
      if (m) return m[1].toLowerCase() + m[2].toLowerCase();
    }
    const m = (el.getAttribute('data-piece') || '').match(/^([wb])([prnbqk])$/i);
    return m ? m[1].toLowerCase() + m[2].toLowerCase() : null;
  }
  function orientationIsBlack(board) {
    const text = [board.className?.baseVal || board.className || '', board.getAttribute('data-orientation') || '', board.getAttribute('orientation') || ''].join(' ').toLowerCase();
    if (/flipped|black|orientation-black/.test(text)) return true;
    if (/white|orientation-white/.test(text)) return false;
    // DOM coordinate labels remain available even in themed/rotated boards.
    const labels = [...board.querySelectorAll('[aria-label], [data-cy]')].map(n => `${n.getAttribute('aria-label') || ''} ${n.getAttribute('data-cy') || ''}`).join(' ').toLowerCase();
    if (/black.*bottom|bottom.*black/.test(labels)) return true;
    return false;
  }
  function extractSquare(el, board, blackBottom) {
    const cls = typeof el.className === 'string' ? el.className : el.className?.baseVal || '';
    let m = cls.match(/(?:^|\s)square-([a-h][1-8])(?:\s|$)/i);
    if (m) return m[1].toLowerCase();
    const data = el.getAttribute('data-square') || el.getAttribute('data-coord') || el.getAttribute('square');
    if (data && /^[a-h][1-8]$/i.test(data)) return data.toLowerCase();
    const label = el.getAttribute('aria-label') || '';
    m = label.match(/\b([a-h][1-8])\b/i);
    if (m) return m[1].toLowerCase();
    // Chess.com numeric square-NN classes are mapped by visual center, which also
    // handles both board orientations and markup variants consistently.
    if (/square-\d{2}/.test(cls)) {
      const r = el.getBoundingClientRect(), b = board.getBoundingClientRect();
      if (r.width && r.height && b.width && b.height) {
        const x = Math.max(0, Math.min(7, Math.floor(((r.left + r.width / 2) - b.left) / (b.width / 8))));
        const y = Math.max(0, Math.min(7, Math.floor(((r.top + r.height / 2) - b.top) / (b.height / 8))));
        return `${'abcdefgh'[blackBottom ? 7 - x : x]}${blackBottom ? y + 1 : 8 - y}`;
      }
    }
    // In 2D/3D variants piece elements are positioned over their square.
    const r = el.getBoundingClientRect(), b = board.getBoundingClientRect();
    if (r.width && r.height && b.width && b.height) {
      const x = Math.max(0, Math.min(7, Math.floor(((r.left + r.width / 2) - b.left) / (b.width / 8))));
      const y = Math.max(0, Math.min(7, Math.floor(((r.top + r.height / 2) - b.top) / (b.height / 8))));
      return `${'abcdefgh'[blackBottom ? 7 - x : x]}${blackBottom ? y + 1 : 8 - y}`;
    }
    return null;
  }
  function readPieces(board) {
    const blackBottom = orientationIsBlack(board), occupied = new Map();
    for (const el of pieceElements(board)) {
      const code = pieceCode(el), square = extractSquare(el, board, blackBottom);
      if (code && square) occupied.set(square, code);
    }
    return occupied;
  }
  function readTurn(board) {
    const sources = [board, ...board.querySelectorAll('[data-turn], [aria-label], [class*="turn"], [class*="active"]')];
    for (const el of sources) {
      const data = el.getAttribute?.('data-turn');
      if (data === 'w' || data === 'white') return 'w';
      if (data === 'b' || data === 'black') return 'b';
      const txt = `${el.getAttribute?.('aria-label') || ''} ${typeof el.className === 'string' ? el.className : el.className?.baseVal || ''}`.toLowerCase();
      if (/white[-_ ]?(to[-_ ]?move|turn)|white.*active/.test(txt)) return 'w';
      if (/black[-_ ]?(to[-_ ]?move|turn)|black.*active/.test(txt)) return 'b';
    }
    // For standard game boards the active clock commonly has an explicit active class.
    for (const el of document.querySelectorAll('[class*="clock"], [class*="player"], [data-cy*="clock"]')) {
      const c = (typeof el.className === 'string' ? el.className : el.className?.baseVal || '').toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (/active|turn/.test(c)) {
        if (/black|dark/.test(c + aria)) return 'b';
        if (/white|light/.test(c + aria)) return 'w';
      }
    }
    // A move list count is a conservative fallback (most recent complete position).
    const moves = [...document.querySelectorAll('.move-text-component, [data-ply], .node-commentary')];
    const plies = moves.filter(n => n.matches('.move-text-component, [data-ply]')).length;
    if (plies > 0) return plies % 2 ? 'b' : 'w';
    return null;
  }
  function toFen(pieces, turn) {
    const rows = [];
    for (let rank = 8; rank >= 1; rank--) {
      let row = '', empty = 0;
      for (const file of 'abcdefgh') {
        const p = pieces.get(`${file}${rank}`);
        if (p) { if (empty) row += empty; empty = 0; row += p[0] === 'w' ? p[1].toUpperCase() : p[1]; }
        else empty++;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    // Castling/en-passant rights are not consistently exposed in the rendered board DOM.
    return `${rows.join('/')} ${turn} - - 0 1`;
  }
  function isPlausible(pieces) {
    const values = [...pieces.values()];
    return pieces.size >= 2 && pieces.size <= 32 && values.filter(p => p === 'wk').length === 1 && values.filter(p => p === 'bk').length === 1;
  }
  function scan() {
    if (!settings.enabled) return;
    boardEl = findBoard();
    if (!boardEl) { setStatus('Ищу шахматную доску…'); return; }
    const pieces = readPieces(boardEl);
    if (!isPlausible(pieces)) { setStatus('Не удалось надёжно прочитать фигуры с доски.'); return; }
    const piecesKey = [...pieces].sort(([a],[b]) => a.localeCompare(b)).map(([sq,p]) => `${sq}${p}`).join(',');
    if (manualPosition && manualPosition !== piecesKey) { selectedTurn = null; manualPosition = ''; }
    lastPiecesKey = piecesKey;
    const turn = readTurn(boardEl) || selectedTurn;
    if (!turn) { currentFen = ''; turnEl.classList.remove('hidden'); setStatus('Не определён ход — выберите, кто ходит.'); return; }
    turnEl.classList.add('hidden');
    const fen = toFen(pieces, turn);
    if (fen === lastPosition) { positionArrows(); return; }
    lastPosition = fen; currentFen = fen; latestLines = []; renderLines(); arrows.replaceChildren();
    setStatus(`Позиция прочитана · ${turn === 'w' ? 'White' : 'Black'} to move · анализ…`);
    analyze(fen);
  }
  function ensureWorker() {
    if (worker) return;
    try {
      worker = new Worker(chrome.runtime.getURL('engine/stockfish-19-lite-single.js'));
      worker.onmessage = e => onEngineMessage(String(e.data || ''));
      worker.onerror = e => { setStatus(`Ошибка Stockfish: ${e.message || 'не удалось запустить WASM'}`); };
      worker.postMessage('uci');
    } catch (e) { setStatus(`Не удалось запустить Stockfish: ${e.message}`); }
  }
  function analyze(fen) {
    if (!fen) return;
    ensureWorker(); if (!worker) return;
    latestLines = []; renderLines();
    pendingFen = fen;
    if (!engineReady) { setStatus('Загружается локальный Stockfish…'); return; }
    startAnalysis(fen);
  }
  function startAnalysis(fen) {
    if (!worker || !engineReady) return;
    pendingFen = '';
    worker.postMessage('stop');
    worker.postMessage(`setoption name MultiPV value ${settings.lines}`);
    worker.postMessage(`position fen ${fen}`);
    worker.postMessage(`go depth ${settings.depth}`);
    setStatus('Stockfish анализирует…');
  }
  function onEngineMessage(msg) {
    if (msg === 'uciok') { worker.postMessage('setoption name Threads value 1'); worker.postMessage('setoption name Hash value 32'); worker.postMessage('isready'); return; }
    if (msg === 'readyok') { engineReady = true; if (pendingFen) startAnalysis(pendingFen); return; }
    if (msg.startsWith('info ')) {
      const depth = Number(msg.match(/\bdepth (\d+)/)?.[1] || 0);
      const multipv = Number(msg.match(/\bmultipv (\d+)/)?.[1] || 1);
      const scoreMatch = msg.match(/\bscore (cp|mate) (-?\d+)/);
      const pv = msg.match(/\bpv ((?:[a-h][1-8]){2}[qrbn]?)(?:\s|$)/)?.[1];
      if (!scoreMatch || !pv || multipv > settings.lines) return;
      const line = { depth, multipv, type: scoreMatch[1], score: Number(scoreMatch[2]), pv };
      const idx = latestLines.findIndex(l => l.multipv === multipv);
      if (idx < 0) latestLines.push(line); else if (depth >= latestLines[idx].depth) latestLines[idx] = line;
      latestLines.sort((a,b) => a.multipv - b.multipv);
      renderLines(); positionArrows();
      if (depth >= settings.depth) setStatus(`Готово · depth ${depth}`);
    }
  }
  function scoreText(line) {
    if (line.type === 'mate') return `M${line.score}`;
    const pawns = (line.score / 100) * (currentFen.split(' ')[1] === 'b' ? -1 : 1);
    return `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`;
  }
  function classification(i, line) {
    if (i === 0) return 'Best';
    const loss = latestLines[0] ? latestLines[0].score - line.score : 0;
    if (loss >= 300) return 'Blunder';
    if (loss >= 200) return 'Mistake';
    if (loss >= 100) return 'Inaccuracy';
    return 'Good';
  }
  function renderLines() {
    linesEl.replaceChildren();
    const main = latestLines[0];
    evalEl.textContent = settings.showEval && main ? `Eval ${scoreText(main)}` : '';
    evalEl.classList.toggle('hidden', !settings.showEval || !main);
    for (const [i, line] of latestLines.entries()) {
      const el = document.createElement('div'); el.className = 'line';
      const move = document.createElement('span'); move.className = 'move'; move.textContent = `${line.multipv}. ${uciToSanLike(line.pv)}`;
      const right = document.createElement('span'); right.style.display = 'flex'; right.style.gap = '6px'; right.style.alignItems = 'center';
      const score = document.createElement('span'); score.className = 'score'; score.textContent = settings.showEval ? scoreText(line) : '';
      const badge = document.createElement('span'); const cls = classification(i, line); badge.className = `class ${cls.toLowerCase()}`; badge.textContent = cls;
      right.append(score, badge); el.append(move, right); linesEl.append(el);
    }
  }
  function uciToSanLike(uci) { return uci ? `${uci.slice(0,2)}–${uci.slice(2,4)}${uci[4] ? `=${uci[4].toUpperCase()}` : ''}` : ''; }
  function positionArrows() {
    if (!boardEl || !latestLines.length || !settings.enabled) return;
    const b = boardEl.getBoundingClientRect(), blackBottom = orientationIsBlack(boardEl);
    arrows.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`); arrows.replaceChildren();
    latestLines.slice(0, settings.lines).forEach((line, i) => {
      const from = line.pv.slice(0,2), to = line.pv.slice(2,4);
      if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return;
      const point = sq => {
        let file = 'abcdefgh'.indexOf(sq[0]), rank = Number(sq[1]);
        if (blackBottom) { file = 7-file; rank = 9-rank; }
        return { x: b.left + (file+.5)*b.width/8, y: b.top + (8-rank+.5)*b.height/8 };
      };
      const a = point(from), z = point(to), color = ['#ffd84d','#35d5ff','#ff6f91'][i] || '#ffd84d';
      const dx=z.x-a.x,dy=z.y-a.y,len=Math.hypot(dx,dy)||1, ux=dx/len,uy=dy/len, ex=z.x-ux*12,ey=z.y-uy*12;
      const path=document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('d',`M ${a.x} ${a.y} L ${ex} ${ey}`); path.setAttribute('stroke',color); path.setAttribute('class','arrow'); path.setAttribute('marker-end',`url(#arrow${i})`);
      const defs=document.createElementNS('http://www.w3.org/2000/svg','defs'), marker=document.createElementNS('http://www.w3.org/2000/svg','marker');
      marker.setAttribute('id',`arrow${i}`);marker.setAttribute('markerWidth','7');marker.setAttribute('markerHeight','7');marker.setAttribute('refX','5');marker.setAttribute('refY','3.5');marker.setAttribute('orient','auto');
      const tip=document.createElementNS('http://www.w3.org/2000/svg','path');tip.setAttribute('d','M0,0 L7,3.5 L0,7 z');tip.setAttribute('fill',color);marker.append(tip);defs.append(marker);arrows.append(defs,path);
    });
  }
  const observer = new MutationObserver(() => { clearTimeout(scanTimer); scanTimer = setTimeout(scan, 80); });
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class','data-square','data-turn','aria-label'] });
  window.addEventListener('resize', positionArrows);
  window.addEventListener('scroll', positionArrows, true);
  // Periodic geometry check catches board resizing/reparenting without polling position data.
  setInterval(() => { if (boardEl && !boardEl.isConnected) scan(); else positionArrows(); }, 1000);
  scan();
})();
