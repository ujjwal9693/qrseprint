function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveTelegramCreds(settings) {
  const tg = settings?.telegram || {};
  const botToken = (tg.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (tg.chatId || process.env.TELEGRAM_CHAT_ID || '').trim();
  const enabled = tg.enabled ?? Boolean(botToken && chatId);
  return { enabled, botToken, chatId };
}

async function postTelegramMessage(botToken, chatId, htmlText, replyMarkup = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const payload = {
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };
    if (replyMarkup) payload.reply_markup = replyMarkup;

    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    clearTimeout(timer);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      throw new Error(data.description || `Telegram HTTP ${resp.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function sendNewOrderTelegram({ settings, job }) {
  try {
    const { enabled, botToken, chatId } = resolveTelegramCreds(settings);
    if (!enabled || !botToken || !chatId) return;

    const addOnsList = [];
    if (job.addOns?.lamination) addOnsList.push('Lamination');
    if (job.addOns?.binding) addOnsList.push('Spiral Binding');
    if (job.addOns?.urgent) addOnsList.push('⚡ URGENT');

    const typeLabel =
      job.printType === 'id_card'
        ? `ID Card (${(job.cardPreset || 'aadhaar').toUpperCase()})`
        : 'PDF / Document';

    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
    const timeStr = new Date(job.createdAt || Date.now()).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    const lines = [
      `🖨️ <b>New Print Order Received!</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `🎫 <b>Order ID:</b> <code>${escapeHtml(job.tokenNumber)}</code>`,
      `🏪 <b>Shop:</b> ${escapeHtml(settings?.shopName || 'QR Se Print')}`,
      `👤 <b>Customer:</b> ${escapeHtml(job.customerName)}${job.customerPhone ? ` (${escapeHtml(job.customerPhone)})` : ''}`,
      `📄 <b>Print Type:</b> ${escapeHtml(typeLabel)}`,
      `🎨 <b>Color Mode:</b> ${job.colorMode === 'color' ? '🌈 Color' : '⬛ Black & White'}`,
      `📑 <b>Pages / Copies:</b> ${job.pageCount} page(s) × ${job.copies} copy`,
      ...(addOnsList.length > 0 ? [`✨ <b>Add-ons:</b> ${escapeHtml(addOnsList.join(', '))}`] : []),
      ...(job.notes ? [`📝 <b>Note:</b> ${escapeHtml(job.notes)}`] : []),
      `💰 <b>Amount:</b> ₹${job.totalAmount} (${(job.paymentMethod || 'cash').toUpperCase()})`,
      `🕒 <b>Time:</b> ${escapeHtml(timeStr)}`,
      `━━━━━━━━━━━━━━━━━━`,
      `👉 <a href="${frontendUrl}/admin">Open Admin Dashboard to Approve</a>`,
    ];

    const inlineRows = [
      [
        { text: '✅ Approve & Print', callback_data: `approve:${job._id}` },
        { text: '❌ Reject', callback_data: `reject:${job._id}` },
      ],
    ];
    if (frontendUrl.startsWith('https://')) {
      inlineRows.push([{ text: '📱 Open Mobile Admin', url: `${frontendUrl}/admin?token=${job.tokenNumber}` }]);
    }

    const sent = await postTelegramMessage(botToken, chatId, lines.join('\n'), {
      inline_keyboard: inlineRows,
    });
    if (sent?.result?.message_id && typeof job.save === 'function') {
      job.telegramChatId = String(sent.result.chat?.id || chatId);
      job.telegramMessageId = sent.result.message_id;
      await job.save().catch(() => {});
    }
  } catch (err) {
    console.warn('Telegram notification skipped:', err.message);
  }
}

async function syncTelegramOrderStatus({ settings, job, statusText }) {
  try {
    if (!job?.telegramChatId || !job?.telegramMessageId) return;
    const { botToken } = resolveTelegramCreds(settings);
    if (!botToken) return;

    await fetch(`https://api.telegram.org/bot${botToken}/editMessageReplyMarkup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: job.telegramChatId,
        message_id: job.telegramMessageId,
        reply_markup: { inline_keyboard: [[{ text: statusText, callback_data: 'noop' }]] },
      }),
    });
  } catch (err) {
    console.warn('Telegram status sync skipped:', err.message);
  }
}

async function sendTestTelegram({ botToken, chatId, shopName }) {
  const text = [
    `✅ <b>Telegram Bot Connected!</b>`,
    `🏪 <b>Shop:</b> ${escapeHtml(shopName || 'QR Se Print')}`,
    `You will now receive instant formatted alerts for every new print order.`,
  ].join('\n');
  return postTelegramMessage(botToken, chatId, text);
}

module.exports = { sendNewOrderTelegram, sendTestTelegram, syncTelegramOrderStatus };
