import { createClient } from './supabase-sdk.js';
import { ANALYSIS_ID, ANALYSIS_TABLE, SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase-config.js';

const statusEl = document.getElementById('status');
const checkButton = document.getElementById('checkButton');
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

function showStatus(message, kind = '') {
  statusEl.textContent = message;
  statusEl.className = `status ${kind}`.trim();
}

checkButton.addEventListener('click', async () => {
  checkButton.disabled = true;
  showStatus('Проверяю Supabase…');
  console.info('[Chess Analysis Relay] Popup Supabase check started:', {
    project: SUPABASE_URL, table: ANALYSIS_TABLE, id: ANALYSIS_ID
  });
  try {
    const { data, error } = await supabase
      .from(ANALYSIS_TABLE)
      .select('id,updated_at')
      .eq('id', ANALYSIS_ID)
      .maybeSingle();
    if (error) throw error;
    showStatus(data
      ? `Supabase доступен. Запись id=${ANALYSIS_ID} найдена; updated_at=${data.updated_at || 'не задан'}.`
      : `Supabase доступен, запись id=${ANALYSIS_ID} пока не создана.`, 'ok');
    console.info('[Chess Analysis Relay] Popup Supabase check passed:', data || '(empty table)');
  } catch (error) {
    showStatus(`Ошибка Supabase: ${error.message || error}`, 'error');
    console.error('[Chess Analysis Relay] Popup Supabase check failed:', {
      message: error.message, code: error.code, details: error.details, hint: error.hint
    });
  } finally {
    checkButton.disabled = false;
  }
});
