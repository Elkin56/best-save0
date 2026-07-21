// public/app.js — фронтенд Mini App BestSave (триал).
// Работает поверх Telegram WebApp SDK. Все запросы к /api/* несут initData
// в заголовке Authorization: сервер проверяет подпись.

const tg = window.Telegram?.WebApp;
const initData = tg?.initData || '';

// ─── API-клиент ───
async function api(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    headers: {
      'content-type': 'application/json',
      'authorization': 'tma ' + initData,
      ...(opts.headers || {}),
    },
  });
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body.reason || body.error || `HTTP ${r.status}`);
  }
  return r.json();
}

const S = { tab: 'chats', chats: [], chat: null, messages: [], chatFilter: 'all', loading: false, error: null };
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const fmt = (n) => Math.trunc(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');

const BOT_USERNAME = window.__BOT_USERNAME__ || 'YourBestSaveBot';

// ─── загрузка данных ───
async function loadChats() {
  S.loading = true; S.error = null; render();
  try {
    const { chats } = await api('/api/chats');
    S.chats = chats;
  } catch (e) {
    S.error = e.message;
  } finally {
    S.loading = false; render();
  }
}

async function openChat(chatId) {
  S.chat = S.chats.find((c) => c.chatId === chatId);
  S.tab = 'chat'; S.chatFilter = 'all'; S.messages = []; S.loading = true; render();
  try {
    const { messages } = await api(`/api/messages?chatId=${encodeURIComponent(chatId)}&filter=all`);
    S.messages = messages;
  } catch (e) {
    S.error = e.message;
  } finally {
    S.loading = false; render();
  }
}

async function setFilter(f) {
  S.chatFilter = f; S.loading = true; render();
  try {
    const { messages } = await api(`/api/messages?chatId=${encodeURIComponent(S.chat.chatId)}&filter=${f}`);
    S.messages = messages;
  } catch (e) {
    S.error = e.message;
  } finally {
    S.loading = false; render();
  }
}

// ─── экраны ───
function ChatsScreen() {
  if (S.loading && S.chats.length === 0) return spinner();
  if (S.error) return errorBox(S.error);

  const empty = S.chats.length === 0;
  return `
    <div class="hero">
      <div class="hero-glow"></div>
      <img class="cat" src="/cat.jpg" width="520" height="620" decoding="async" alt="BestSave">
      <div class="hero-title">Пробная версия</div>
      <div class="hero-sub">Архивируем чаты, где бот — администратор</div>
    </div>

    ${empty ? `
      <div class="card connect">
        <div class="connect-step"><span class="num">1</span> Добавьте бота в вашу группу или канал</div>
        <div class="connect-step"><span class="num">2</span> Назначьте администратором</div>
        <div class="connect-step"><span class="num">3</span> Бот начнёт сохранять переписку</div>
        <a class="btn-green" href="https://t.me/${esc(BOT_USERNAME)}?startgroup=archive" target="_blank" rel="noopener">
          Добавить бота в чат</a>
        <div class="note">
          Честно: бот видит только те чаты, куда его добавили. Личные переписки
          один-на-один с другими людьми Telegram ботам не показывает — это защита
          приватности собеседника, и мы её не обходим.
        </div>
      </div>
    ` : `
      <div class="sec">Подключённые чаты</div>
      ${S.chats.map((c) => `
        <button class="row card" data-open="${esc(c.chatId)}">
          <span class="ava">${esc((c.title || '?')[0])}</span>
          <span class="row-main">
            <span class="row-title">${esc(c.title || 'Без названия')}</span>
            <span class="row-sub">${fmt(c.stats.total)} сообщений в архиве</span>
          </span>
          <span class="row-side">
            ${c.stats.deleted ? `<span class="tag red">${c.stats.deleted}</span>` : ''}
            ${c.botIsAdmin ? '' : '<span class="tag warn">не админ</span>'}
          </span>
        </button>
      `).join('')}
      <a class="btn-ghost" href="https://t.me/${esc(BOT_USERNAME)}?startgroup=archive" target="_blank" rel="noopener">
        + Подключить ещё чат</a>
    `}
  `;
}

function ChatScreen() {
  const c = S.chat;
  const filters = [['all', 'Все'], ['deleted', 'Удалённые'], ['edited', 'Изменённые'], ['media', 'Медиа']];
  return `
    <div class="chatbar">
      <button class="back" data-back>‹</button>
      <div class="chatbar-main">
        <div class="chatbar-title">${esc(c.title || 'Чат')}</div>
        <div class="chatbar-sub">${fmt(c.stats.total)} сообщений</div>
      </div>
    </div>
    <div class="filters">
      ${filters.map(([k, l]) => `<button class="chip ${S.chatFilter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}
    </div>
    ${S.loading ? spinner() : S.messages.length === 0
      ? `<div class="empty">Здесь пока пусто. Как только в чате появятся сообщения, они сохранятся сюда.</div>`
      : S.messages.map((m) => `
        <div class="msg card ${m.isDeleted ? 'del' : ''}">
          <div class="msg-head">
            <span class="msg-who">${esc(m.senderName || 'Кто-то')}</span>
            ${m.isDeleted ? '<span class="tag red">удалено</span>' : ''}
            ${m.isEdited ? '<span class="tag violet">изменено</span>' : ''}
          </div>
          <div class="msg-text">${m.mediaType ? `[${esc(m.mediaType)}]` : esc(m.text || '')}</div>
          <div class="msg-time">${new Date(m.sentAt).toLocaleString('ru-RU')}</div>
        </div>
      `).join('')}
  `;
}

const spinner = () => `<div class="spinner"><div class="dot"></div><div class="dot"></div><div class="dot"></div></div>`;
const errorBox = (msg) => `<div class="err">Не удалось загрузить: ${esc(msg)}<br><button class="btn-ghost" data-retry>Повторить</button></div>`;

function render() {
  const app = $('app');
  app.innerHTML = S.tab === 'chat' ? ChatScreen() : ChatsScreen();
}

// ─── события ───
document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-open]');
  if (open) { openChat(open.dataset.open); return; }
  if (e.target.closest('[data-back]')) { S.tab = 'chats'; S.chat = null; render(); return; }
  const f = e.target.closest('[data-filter]');
  if (f) { setFilter(f.dataset.filter); return; }
  if (e.target.closest('[data-retry]')) { loadChats(); return; }
});

// ─── старт ───
if (tg) { tg.ready(); tg.expand(); }
if (!initData) {
  $('app').innerHTML = `<div class="err">Откройте приложение внутри Telegram — вне его нет данных авторизации.</div>`;
} else {
  loadChats();
}
