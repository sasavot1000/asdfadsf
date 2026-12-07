const DEFAULT_SERVER_URL = 'http://192.168.1.100:8000';
const field = document.getElementById('serverUrl');
const statusEl = document.getElementById('status');
const currentUrlEl = document.getElementById('currentUrl');

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`.trim();
}

function normalizeUrl(raw) {
  const url = new URL(raw.trim());
  if (url.protocol !== 'http:' || url.username || url.password || url.hash) {
    throw new Error('Укажите HTTP-адрес без логина и пароля.');
  }
  return url;
}

function patternFor(url) { return `${url.protocol}//${url.hostname}/*`; }

async function loadSavedUrl() {
  const { serverUrl } = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL });
  const saved = serverUrl || DEFAULT_SERVER_URL;
  field.value = saved;
  currentUrlEl.textContent = saved;
  console.info('[Chess Analysis Relay] Popup loaded server URL from chrome.storage:', saved);
}

async function testConnection(serverUrl, requirePermission = true) {
  if (requirePermission) {
    const url = normalizeUrl(serverUrl);
    const allowed = await chrome.permissions.contains({ origins: [patternFor(url)] });
    if (!allowed) {
      setStatus('Chrome ещё не разрешил этот адрес. Нажмите «Сохранить URL и разрешить доступ».', 'error');
      return;
    }
  }

  setStatus(`Проверяю ${serverUrl}/api/state …`);
  console.info('[Chess Analysis Relay] Popup testing server URL:', `${serverUrl}/api/state`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(`${serverUrl}/api/state`, { cache: 'no-store', signal: controller.signal });
    const state = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${state.error || 'server returned an error'}`);
    const received = state.analysis ? 'Анализ уже сохранён.' : state.position ? 'Позиция есть, анализ ожидается.' : 'Сервер доступен, данных позиции пока нет.';
    setStatus(`Соединение работает. ${received}`, 'ok');
    console.info('[Chess Analysis Relay] Popup connection test succeeded:', {
      serverUrl, hasPosition: !!state.position, hasAnalysis: !!state.analysis
    });
  } catch (error) {
    const reason = error.name === 'AbortError' ? 'тайм-аут' : error.message;
    setStatus(`Нет соединения с сервером: ${reason}. Проверьте URL, firewall и Wi‑Fi.`, 'error');
    console.error('[Chess Analysis Relay] Popup connection test failed:', serverUrl, error);
  } finally {
    clearTimeout(timeout);
  }
}

loadSavedUrl().catch(error => {
  console.error('[Chess Analysis Relay] Could not read saved server URL:', error);
  setStatus(`Не удалось прочитать настройки: ${error.message}`, 'error');
  currentUrlEl.textContent = 'Не удалось прочитать';
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.serverUrl) {
    const saved = changes.serverUrl.newValue || DEFAULT_SERVER_URL;
    currentUrlEl.textContent = saved;
    console.info('[Chess Analysis Relay] Saved server URL changed:', saved);
  }
});

document.getElementById('form').addEventListener('submit', async event => {
  event.preventDefault();
  let url;
  try {
    url = normalizeUrl(field.value);
  } catch (error) {
    setStatus(error.message || 'Некорректный URL.', 'error');
    return;
  }
  setStatus('Запрашиваю доступ Chrome…');
  try {
    // Must run directly from the user gesture, before any awaited async work.
    const granted = await chrome.permissions.request({ origins: [patternFor(url)] });
    if (!granted) {
      setStatus('Chrome не выдал доступ к этому адресу. Разрешите его в запросе браузера.', 'error');
      return;
    }
    const serverUrl = url.origin;
    await chrome.storage.local.set({ serverUrl });
    field.value = serverUrl;
    currentUrlEl.textContent = serverUrl;
    console.info('[Chess Analysis Relay] Saved server URL to chrome.storage:', serverUrl);
    await testConnection(serverUrl, false);
  } catch (error) {
    setStatus(`Не удалось сохранить или проверить URL: ${error.message}`, 'error');
    console.error('[Chess Analysis Relay] Saving server URL failed:', error);
  }
});

document.getElementById('checkButton').addEventListener('click', async () => {
  let url;
  try {
    url = normalizeUrl(field.value);
  } catch (error) {
    setStatus(error.message || 'Некорректный URL.', 'error');
    return;
  }
  await testConnection(url.origin, true);
});
