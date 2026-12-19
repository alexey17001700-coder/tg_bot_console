/* TG BOT CONSOLE — браузерный пульт Telegram-бота
   Рассылка + автоответчик. Токен живёт только в localStorage. */

const API = 'https://api.telegram.org/bot';
const LS = {
  token: 'tgb_token',
  offset: 'tgb_offset',
  auto: 'tgb_auto',
  fallback: 'tgb_fallback',
  rules: 'tgb_rules',
  rec: 'tgb_recipients',
};

const state = {
  token: localStorage.getItem(LS.token) || '',
  me: null,
  offset: Number(localStorage.getItem(LS.offset) || 0),
  polling: false,
  auto: localStorage.getItem(LS.auto) === '1',
  fallback: localStorage.getItem(LS.fallback) || 'Привет! Я бот-автоответчик. Напиши /help',
  rules: JSON.parse(localStorage.getItem(LS.rules) || 'null') || [
    { key: '/start', answer: 'Привет! Я на связи. Напиши вопрос — отвечу.' },
    { key: '/help', answer: 'Команды: /start, /help. Или просто напиши сообщение.' },
  ],
  recipients: JSON.parse(localStorage.getItem(LS.rec) || '[]'),
};

const $ = (id) => document.getElementById(id);
const els = {
  token: $('tokenInput'), connect: $('connectBtn'), statusDot: $('statusDot'),
  statusText: $('statusText'), botName: $('botName'),
  broadcastText: $('broadcastText'), broadcast: $('broadcastBtn'),
  clearRecipients: $('clearRecipientsBtn'), recipientsBox: $('recipientsBox'),
  autoToggle: $('autoReplyToggle'), fallback: $('fallbackInput'),
  ruleKey: $('ruleKey'), ruleAnswer: $('ruleAnswer'), addRule: $('addRuleBtn'),
  rulesBox: $('rulesBox'), logBox: $('logBox'), clearLog: $('clearLogBtn'),
  toast: $('toast'),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function save() {
  localStorage.setItem(LS.token, state.token);
  localStorage.setItem(LS.auto, state.auto ? '1' : '0');
  localStorage.setItem(LS.fallback, state.fallback);
  localStorage.setItem(LS.rules, JSON.stringify(state.rules));
  localStorage.setItem(LS.rec, JSON.stringify(state.recipients));
}

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

function logLine(text, type = 'sys') {
  const d = document.createElement('div');
  d.className = type;
  const t = new Date().toLocaleTimeString('ru-RU');
  d.textContent = `[${t}] ${text}`;
  els.logBox.appendChild(d);
  els.logBox.scrollTop = els.logBox.scrollHeight;
}

function setStatus(mode, text) {
  els.statusDot.className = 'dot' + (mode === 'on' ? ' on' : mode === 'err' ? ' err' : '');
  els.statusText.textContent = text;
}

/* ---------- Telegram API ---------- */
async function api(method, params = {}) {
  if (!state.token) throw new Error('Токен не задан');
  const res = await fetch(`${API}${state.token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  let data;
  try { data = await res.json(); } catch { throw new Error('Нет ответа от Telegram (HTTP ' + res.status + ')'); }
  if (!data.ok) throw new Error(data.description || 'Ошибка Telegram API');
  return data.result;
}

async function connect() {
  const t = els.token.value.trim();
  if (!t) return toast('Вставь токен бота');
  state.token = t;
  save();
  setStatus('', 'проверяю токен...');
  try {
    const me = await api('getMe');
    state.me = me;
    els.botName.textContent = '@' + me.username;
    setStatus('on', 'бот на связи');
    logLine(`✔ Подключён бот @${me.username} (${me.first_name})`, 'sys');
    startPolling();
  } catch (e) {
    setStatus('err', 'ошибка подключения');
    logLine('⚠ ' + e.message, 'err');
    toast('Не подключился: ' + e.message);
  }
}

async function startPolling() {
  if (state.polling) return;
  state.polling = true;
  logLine('▶ Автоответчик слушает входящие (long polling)', 'sys');
  while (state.polling) {
    try {
      const updates = await api('getUpdates', {
        offset: state.offset,
        timeout: 25,
        allowed_updates: ['message'],
      });
      for (const u of updates) {
        state.offset = u.update_id + 1;
        localStorage.setItem(LS.offset, state.offset);
        await handleUpdate(u);
      }
    } catch (e) {
      logLine('⚠ ' + e.message, 'err');
      await sleep(3000);
    }
  }
}

function addRecipient(id, name) {
  if (!state.recipients.some((r) => r.id === id)) {
    state.recipients.push({ id, name });
    save();
    renderRecipients();
  }
}

async function handleUpdate(u) {
  const m = u.message;
  if (!m) return;
  const chatId = m.chat.id;
  const name = [m.from && m.from.first_name, m.from && m.from.last_name].filter(Boolean).join(' ')
    || (m.from && m.from.username) || String(chatId);
  addRecipient(chatId, name);

  const text = (m.text || '').trim();
  if (!text) { logLine(`← ${name}: [не текст]`, 'in'); return; }
  logLine(`← ${name}: ${text}`, 'in');

  if (!state.auto) return;

  let reply = null;
  const low = text.toLowerCase();
  for (const r of state.rules) {
    if (r.key && low.includes(r.key.toLowerCase())) { reply = r.answer; break; }
  }
  if (!reply) reply = state.fallback;
  if (!reply) return;

  try {
    await api('sendMessage', { chat_id: chatId, text: reply });
    logLine(`→ ${name}: ${reply}`, 'out');
  } catch (e) {
    logLine('⚠ ' + e.message, 'err');
  }
}

async function broadcast() {
  const text = els.broadcastText.value.trim();
  if (!text) return toast('Напиши текст рассылки');
  if (!state.recipients.length) return toast('Список получателей пуст');
  if (!state.token) return toast('Сначала подключи бота');

  els.broadcast.disabled = true;
  let ok = 0, fail = 0;
  logLine(`🚀 Рассылка на ${state.recipients.length} получателей...`, 'sys');
  for (const r of state.recipients) {
    try {
      await api('sendMessage', { chat_id: r.id, text });
      ok++;
      logLine(`→ ${r.name}: ${text}`, 'out');
    } catch (e) {
      fail++;
      logLine(`⚠ ${r.name}: ${e.message}`, 'err');
    }
    await sleep(60); // лимит Telegram ~30 сообщений/сек
  }
  els.broadcast.disabled = false;
  toast(`Готово: ${ok} отправлено, ${fail} ошибок`);
  logLine(`✔ Рассылка завершена: ${ok} ок, ${fail} ошибок`, 'sys');
}

/* ---------- Рендер ---------- */
function renderRecipients() {
  els.recipientsBox.innerHTML = '';
  if (!state.recipients.length) {
    els.recipientsBox.innerHTML = '<span class="hint">Пока пусто — получатели появятся, когда кто-то напишет боту.</span>';
    return;
  }
  state.recipients.forEach((r, i) => {
    const c = document.createElement('div');
    c.className = 'chip';
    c.innerHTML = `<b>${escapeHtml(r.name)}</b><span>${r.id}</span>`;
    const x = document.createElement('span');
    x.className = 'x';
    x.textContent = '✕';
    x.onclick = () => { state.recipients.splice(i, 1); save(); renderRecipients(); };
    c.appendChild(x);
    els.recipientsBox.appendChild(c);
  });
}

function renderRules() {
  els.rulesBox.innerHTML = '';
  state.rules.forEach((r, i) => {
    const d = document.createElement('div');
    d.className = 'rule';
    d.innerHTML = `<span class="k">${escapeHtml(r.key)}</span><span class="a">${escapeHtml(r.answer)}</span>`;
    const x = document.createElement('span');
    x.className = 'x';
    x.textContent = '✕';
    x.onclick = () => { state.rules.splice(i, 1); save(); renderRules(); };
    d.appendChild(x);
    els.rulesBox.appendChild(d);
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- События ---------- */
els.connect.onclick = connect;
els.broadcast.onclick = broadcast;
els.clearRecipients.onclick = () => { state.recipients = []; save(); renderRecipients(); };
els.clearLog.onclick = () => { els.logBox.innerHTML = ''; };
els.autoToggle.onchange = () => {
  state.auto = els.autoToggle.checked;
  save();
  logLine(state.auto ? '▶ Автоответчик ВКЛ' : '⏸ Автоответчик ВЫКЛ', 'sys');
};
els.fallback.oninput = () => { state.fallback = els.fallback.value; save(); };
els.addRule.onclick = () => {
  const k = els.ruleKey.value.trim();
  const a = els.ruleAnswer.value.trim();
  if (!k || !a) return toast('Заполни ключ и ответ');
  state.rules.push({ key: k, answer: a });
  els.ruleKey.value = ''; els.ruleAnswer.value = '';
  save(); renderRules();
};

/* ---------- Старт ---------- */
els.autoToggle.checked = state.auto;
els.fallback.value = state.fallback;
if (state.token) { els.token.value = state.token; connect(); }
renderRecipients();
renderRules();
logLine('Система готова. Вставь токен бота и нажми «Подключить».', 'sys');
