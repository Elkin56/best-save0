// api/bot.js
// Вебхук Telegram-бота. Одно событие = один вызов serverless-функции.
// Что бот делает ЛЕГАЛЬНО через Bot API:
//   • архивирует сообщения в группах/каналах, где он добавлен участником;
//   • ловит РЕДАКТИРОВАНИЯ (edited_message приходит боту);
//   • сохраняет копии, чтобы показать удалённое ПОЗЖЕ.
// Чего бот НЕ может (ограничение платформы, не нашей реализации):
//   • видеть личные 1-на-1 чаты пользователя с другими людьми;
//   • получать апдейт в МОМЕНТ удаления — такого события у ботов нет.

import { ensureSchema, upsertUser, upsertChat, linkChat, saveMessage, applyEdit } from '../lib/db.js';

const API = (token, method) => `https://api.telegram.org/bot${token}/${method}`;

async function tg(method, payload) {
  const token = process.env.BOT_TOKEN;
  const r = await fetch(API(token, method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return r.json();
}

function mediaTypeOf(msg) {
  if (msg.photo) return 'photo';
  if (msg.video) return 'video';
  if (msg.voice) return 'voice';
  if (msg.video_note) return 'video_note';
  if (msg.document) return 'document';
  if (msg.animation) return 'animation';
  return null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'method not allowed' });
  }

  // Секрет вебхука: Telegram шлёт его в заголовке, если задан при setWebhook.
  const secret = process.env.WEBHOOK_SECRET;
  if (secret) {
    const got = req.headers['x-telegram-bot-api-secret-token'];
    if (got !== secret) return res.status(401).json({ error: 'bad webhook secret' });
  }

  let update;
  try {
    update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: 'bad json' });
  }

  try {
    await ensureSchema();
    await route(update);
  } catch (e) {
    // Telegram ретраит при не-200; логируем и всё равно отвечаем 200,
    // чтобы не зациклить доставку на нефатальной ошибке.
    console.error('bot error:', e?.message, e?.stack);
  }
  return res.status(200).json({ ok: true });
}

async function route(update) {
  // Бота добавили/сняли/сменили права в чате
  if (update.my_chat_member) return onMyChatMember(update.my_chat_member);

  // Команды в личке с ботом
  if (update.message?.chat?.type === 'private') return onPrivate(update.message);

  // Отредактированное сообщение в группе/канале
  const edited = update.edited_message || update.edited_channel_post;
  if (edited) return onEdit(edited);

  // Новое сообщение в группе/канале
  const msg = update.message || update.channel_post;
  if (msg) return onGroupMessage(msg);
}

// ─── бота добавили в чат ───
async function onMyChatMember(ev) {
  const status = ev.new_chat_member?.status;
  const chat = ev.chat;
  const actor = ev.from; // кто добавил

  if (status === 'left' || status === 'kicked') return; // бота убрали

  const chatId = await upsertChat(chat);
  const userId = await upsertUser(actor);

  // Может ли бот читать ВСЕ сообщения?
  // В группе это даёт статус администратора (снимает Privacy Mode).
  const isAdmin = status === 'administrator';
  await linkChat(userId, chatId, isAdmin);

  const okMsg =
    '✅ Готово! Я подключён к этому чату и начал архив.\n\n' +
    'Теперь я сохраняю новые сообщения. Если что-то удалят или изменят — копия останется у вас в BestSave.';

  const needAdmin =
    '⚠️ Я добавлен, но пока вижу только команды.\n\n' +
    'Чтобы архивировать все сообщения, сделайте меня администратором ' +
    '(права на чтение сообщений). Без этого Telegram не отдаёт мне переписку — ' +
    'это ограничение платформы, обойти его нельзя.';

  await tg('sendMessage', {
    chat_id: chat.id,
    text: isAdmin ? okMsg : needAdmin,
  });
}

// ─── команды в личке ───
async function onPrivate(msg) {
  const text = (msg.text || '').trim();

  if (text.startsWith('/start')) {
    await upsertUser(msg.from);
    await tg('sendMessage', {
      chat_id: msg.chat.id,
      text:
        '👋 Привет! Я BestSave — архивирую ваши Telegram-чаты.\n\n' +
        'Как подключить чат:\n' +
        '1. Добавьте меня в вашу группу или канал\n' +
        '2. Назначьте администратором (иначе не увижу сообщения)\n' +
        '3. Готово — я начну сохранять переписку\n\n' +
        'Важно и честно: я работаю только в чатах, куда меня добавили. ' +
        'Личные переписки один-на-один с другими людьми Telegram ботам не показывает — ' +
        'и я не пытаюсь это обойти.\n\n' +
        'Открыть приложение — по кнопке меню слева.',
    });
    return;
  }

  if (text.startsWith('/help')) {
    await tg('sendMessage', {
      chat_id: msg.chat.id,
      text:
        'Я сохраняю сообщения в тех чатах, где я администратор.\n\n' +
        '• Удалили сообщение — копия останется в архиве\n' +
        '• Изменили — сохраню и старую версию\n' +
        '• Медиа — сохраню фото, видео, голосовые\n\n' +
        'Чего я не умею (ограничение Telegram, не моё):\n' +
        '• видеть ваши личные чаты с другими людьми\n' +
        '• узнавать о удалении в момент удаления — я показываю уже сохранённое',
    });
    return;
  }

  await tg('sendMessage', {
    chat_id: msg.chat.id,
    text: 'Команды: /start — начать, /help — как это работает.',
  });
}

// ─── архивация сообщения ───
async function onGroupMessage(msg) {
  const chatId = await upsertChat(msg.chat);
  const sender = msg.from || msg.sender_chat || {};
  await saveMessage({
    chatId,
    tgMsgId: msg.message_id,
    senderTgId: sender.id || null,
    senderName: sender.first_name || sender.title || null,
    text: msg.text || msg.caption || null,
    mediaType: mediaTypeOf(msg),
    sentAt: msg.date, // unix seconds
  });
}

// ─── редактирование ───
async function onEdit(msg) {
  const chatId = await upsertChat(msg.chat);
  await applyEdit({
    chatId,
    tgMsgId: msg.message_id,
    text: msg.text || msg.caption || null,
    editedAt: msg.edit_date || msg.date,
  });
}
