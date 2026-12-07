const DEFAULT_SERVER_URL = 'http://192.168.1.100:8000';
const field = document.getElementById('serverUrl');
const statusEl = document.getElementById('status');

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`.trim();
}
function patternFor(url) { return `${url.protocol}//${url.hostname}/*`; }

chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL }).then(({ serverUrl }) => {
  field.value = serverUrl || DEFAULT_SERVER_URL;
});

document.getElementById('form').addEventListener('submit', async event => {
  event.preventDefault();
  setStatus('Проверяю адрес…');
  let url;
  try {
    url = new URL(field.value.trim());
    if (url.protocol !== 'http:' || url.username || url.password || url.hash) throw new Error('Укажите HTTP-адрес без логина и пароля.');
  } catch (error) {
    setStatus(error.message || 'Некорректный URL.', 'error');
    return;
  }

  const originPattern = patternFor(url);
  try {
    // Call request directly from the form's click gesture; Chrome may reject it
    // if transient user activation is lost after an earlier await.
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    if (!granted) {
      setStatus('Chrome не выдал доступ к этому адресу. Разрешите его в запросе браузера.', 'error');
      return;
    }
    const serverUrl = url.origin;
    await chrome.storage.local.set({ serverUrl });
    setStatus('Адрес сохранён. Проверяю сервер…');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const response = await fetch(`${serverUrl}/api/state`, { cache: 'no-store', signal: controller.signal });
      clearTimeout(timeout);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setStatus('Сервер доступен — можно открывать его страницу на телефоне.', 'ok');
    } catch (error) {
      clearTimeout(timeout);
      setStatus('Адрес сохранён, но сервер пока недоступен. Запустите server.py и проверьте IP.', 'error');
    }
  } catch (error) {
    setStatus(`Не удалось сохранить настройки: ${error.message}`, 'error');
  }
});
