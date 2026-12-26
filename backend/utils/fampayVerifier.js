const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

function parseFamPayEmail({ subject = '', text = '', date = new Date() }) {
  const combined = `${subject}\n${text}`;
  // Match "You received ₹500.0" or "You have successfully received ₹500.0"
  const amtMatch =
    combined.match(/received\s*(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)/i) ||
    subject.match(/(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)/i);
  if (!amtMatch) return null;

  const amount = parseFloat(amtMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const txMatch = combined.match(/Transaction\s*ID\s*[:\-]?\s*([A-Z0-9]{6,})/i);
  const utrMatch = combined.match(/UTR\s*[:\-]?\s*([A-Z0-9]{6,})/i);

  const transactionId = txMatch ? txMatch[1].toUpperCase().trim() : '';
  const utr = utrMatch ? utrMatch[1].toUpperCase().trim() : '';
  if (!transactionId && !utr) return null;

  return {
    amount,
    transactionId,
    utr,
    date: date ? new Date(date) : new Date(),
  };
}

function createImapClient(email, appPassword) {
  return new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    logger: false,
    auth: {
      user: email.trim(),
      pass: String(appPassword || '').replace(/\s+/g, ''),
    },
  });
}

async function testFamPayImap({ email, appPassword }) {
  const client = createImapClient(email, appPassword);
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      return { ok: true, totalMessages: client.mailbox?.exists || 0 };
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

async function fetchRecentFamPayPayments({ email, appPassword, sinceDate }) {
  const client = createImapClient(email, appPassword);
  const payments = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      // Search recent emails from FamApp
      const since = sinceDate || new Date(Date.now() - 24 * 3600 * 1000);
      let uids = await client.search({ from: 'famapp.in', since }, { uid: true });
      if (!uids || uids.length === 0) {
        uids = await client.search({ subject: 'FamX', since }, { uid: true });
      }
      const recentUids = (uids || []).slice(-25);
      for (const uid of recentUids) {
        const msg = await client.fetchOne(uid, { source: true }, { uid: true });
        if (!msg?.source) continue;
        const parsed = await simpleParser(msg.source);
        const plainText = parsed.text || (parsed.html ? parsed.html.replace(/<[^>]+>/g, ' ') : '');
        const item = parseFamPayEmail({
          subject: parsed.subject || '',
          text: plainText,
          date: parsed.date,
        });
        if (item) payments.push(item);
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return payments;
}

module.exports = { parseFamPayEmail, testFamPayImap, fetchRecentFamPayPayments };
