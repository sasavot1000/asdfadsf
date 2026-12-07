const DEFAULT_SERVER_URL = 'http://192.168.1.100:8000';
const field = document.getElementById('serverUrl');
const statusEl = document.getElementById('status');
const currentUrlEl = document.getElementById('currentUrl');
const debugEl = document.getElementById('debugDetails');

function setStatus(text, kind = '', details = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`.trim();
  debugEl.textContent = details;
  debugEl.style.display = details ? 'block' : 'none';
}

function normalizeUrl(raw) {
  const url = new URL(raw.trim());
  if (url.protocol !== 'http:' || url.username || url.password || url.hash) {
    throw new Error('Укажите HTTP-адрес без логина и пароля.');
  }
  return url;
}

// Chrome host-permission match patterns do not support port numbers. A host
// pattern such as http://192.168.0.187/* authorizes this host on port 8000 too.
function patternFor(url) { return `${url.protocol}//${url.hostname}/*`; }

async function loadSavedUrl() {
  const { serverUrl } = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL });
  const saved = serverUrl || DEFAULT_SERVER_URL;
  field.value = saved;
  currentUrlEl.textContent = saved;
  console.info('[Chess Analysis Relay] Popup loaded server URL from chrome.storage:', saved);
}

async function permissionDiagnostics(originPattern) {
  const [allowed, all] = await Promise.all([
    chrome.permissions.contains({ origins: [originPattern] }),
    chrome.permissions.getAll()
  ]);
  return { allowed, grantedOrigins: all.origins || [], manifestOptionalOrigins: chrome.runtime.getManifest().optional_host_permissions || [] };
}

async function testConnection(serverUrl) {
  let url;
  try {
    url = normalizeUrl(serverUrl);
  } catch (error) {
    setStatus(error.message || 'Некорректный URL.', 'error');
    return;
  }

  const endpoint = `${url.origin}/api/state`;
  const originPattern = patternFor(url);
  let permissions;
  try {
    permissions = await permissionDiagnostics(originPattern);
  } catch (error) {
    setStatus(`Не удалось проверить разрешение Chrome: ${error.message}`, 'error', `URL: ${endpoint}\nPermission pattern: ${originPattern}\nExtension ID: ${chrome.runtime.id}`);
    console.error('[Chess Analysis Relay] Permission inspection failed:', error);
    return;
  }
  const manifest = chrome.runtime.getManifest();
  const diagnostic = [
    `Fetch URL: ${endpoint}`,
    `Permission pattern sent to Chrome: ${originPattern}`,
    `Permission granted: ${permissions.allowed}`,
    `Port coverage: host permission patterns ignore ports; this rule covers :${url.port || (url.protocol === 'https:' ? '443' : '80')}`,
    `Required host permissions: ${(manifest.host_permissions || []).join(', ') || '(none)'}`,
    `Optional permissions in manifest: ${permissions.manifestOptionalOrigins.join(', ') || '(none)'}`,
    `Granted origins: ${permissions.grantedOrigins.join(', ') || '(none)'}`,
    `Extension ID: ${chrome.runtime.id}`
  ].join('\n');
  console.info('[Chess Analysis Relay] Testing server from popup context:', { endpoint, ...permissions });
  if (!permissions.allowed) {
    setStatus('Доступ к этому IP ещё не выдан. Нажмите «Сохранить URL и разрешить доступ».', 'error', diagnostic);
    return;
  }

  setStatus(`Проверяю ${endpoint} …`, '', diagnostic);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal
    });
    const responseText = await response.text();
    let state;
    try { state = JSON.parse(responseText); } catch (_) { state = null; }
    const responseDetails = `${diagnostic}\nHTTP status: ${response.status} ${response.statusText}\nServer header: ${response.headers.get('server') || '(missing)'}\nAccess-Control-Allow-Origin: ${response.headers.get('access-control-allow-origin') || '(missing)'}\nAccess-Control-Allow-Private-Network: ${response.headers.get('access-control-allow-private-network') || '(missing)'}\nContent-Type: ${response.headers.get('content-type') || '(missing)'}\nResponse: ${responseText.slice(0, 500) || '(empty)'}`;
    if (!response.ok) {
      setStatus(`Сервер ответил HTTP ${response.status} ${response.statusText || ''}.`, 'error', responseDetails);
      console.error('[Chess Analysis Relay] Server returned non-2xx response:', responseDetails);
      return;
    }
    if (!state || typeof state !== 'object' || !('position' in state) || !('analysis' in state)) {
      setStatus('Адрес ответил, но это не API сервера Chess Analysis Relay.', 'error', responseDetails);
      console.error('[Chess Analysis Relay] Unexpected /api/state response:', responseDetails);
      return;
    }
    const received = state.analysis ? 'Анализ уже сохранён.' : state.position ? 'Позиция есть, анализ ожидается.' : 'Сервер доступен, данных позиции пока нет.';
    setStatus(`Соединение успешно. ${received}`, 'ok', responseDetails);
    console.info('[Chess Analysis Relay] Popup connection test succeeded:', {
      endpoint, status: response.status, hasPosition: !!state.position, hasAnalysis: !!state.analysis
    });
  } catch (error) {
    const reason = error.name === 'AbortError' ? 'истёк тайм-аут 5 секунд' : `${error.name || 'Error'}: ${error.message || String(error)}`;
    const explanation = error.name === 'AbortError'
      ? 'Сервер не ответил в срок.'
      : 'Браузер не получил доступный HTTP-ответ. Для fetch это обычно host permission, CORS/Private Network Access, IP/порт или firewall; при такой сетевой ошибке HTTP status недоступен.';
    const details = `${diagnostic}\nFetch error: ${reason}\n${explanation}\nНа сервере ищите строку [CORS PREFLIGHT]. Если она есть — убедитесь, что ответ OPTIONS содержит Access-Control-Allow-Private-Network: true; если её нет, браузер не дошёл до preflight/сервера. Проверьте также Server header /api/state через обычный браузер. Перезапустите server.py после обновления файлов.`;
    setStatus(`Нет соединения с сервером: ${reason}`, 'error', details);
    console.error('[Chess Analysis Relay] Popup fetch failed (no HTTP response):', { endpoint, error, details });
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

  const originPattern = patternFor(url);
  setStatus(`Запрашиваю доступ Chrome: ${originPattern}`,
    '', `Fetch URL: ${url.origin}/api/state\nPermission pattern actually passed to chrome.permissions.request: ${originPattern}\nChrome match patterns do not accept a port; the requested host rule applies to port ${url.port || '80'} too.`);
  console.info('[Chess Analysis Relay] Calling chrome.permissions.request with exact origin pattern:', {
    origins: [originPattern], fetchUrl: `${url.origin}/api/state`, hostPermissionPatternsArePortAgnostic: true
  });
  try {
    // This API must be called directly from the user gesture (before async work).
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    const confirmed = granted && await chrome.permissions.contains({ origins: [originPattern] });
    console.info('[Chess Analysis Relay] Optional host permission request:', { originPattern, granted, confirmed });
    if (!granted || !confirmed) {
      setStatus('Chrome не выдал разрешение. Разрешите доступ к локальному адресу в системном запросе браузера.', 'error',
        `Requested: ${originPattern}\nchrome.permissions.request: ${granted}\nchrome.permissions.contains: ${confirmed}\nПроверьте optional_host_permissions в manifest.json и перезагрузите расширение.`);
      return;
    }

    const serverUrl = url.origin;
    await chrome.storage.local.set({ serverUrl });
    field.value = serverUrl;
    currentUrlEl.textContent = serverUrl;
    console.info('[Chess Analysis Relay] Saved server URL to chrome.storage:', serverUrl);
    await testConnection(serverUrl);
  } catch (error) {
    const details = `URL: ${url.origin}\nPermission pattern: ${originPattern}\n${error.stack || error.message}`;
    setStatus(`Не удалось сохранить или проверить URL: ${error.message}`, 'error', details);
    console.error('[Chess Analysis Relay] Saving server URL failed:', error);
  }
});

document.getElementById('checkButton').addEventListener('click', async () => {
  try {
    const url = normalizeUrl(field.value);
    await testConnection(url.origin);
  } catch (error) {
    setStatus(error.message || 'Некорректный URL.', 'error');
  }
});
