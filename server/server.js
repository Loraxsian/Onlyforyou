const express = require('express');
const cors = require('cors');
const dns = require('dns');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const webpush = require('web-push');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, '.env.example') });

if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

const telegramHttpsAgent = new https.Agent({
  family: 4,
  keepAlive: true,
  timeout: 15000
});

const app = express();
const PORT = process.env.PORT || 3000;
const SUBSCRIPTIONS_FILE = path.join(__dirname, 'subscriptions.json');

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '8293629800:AAH0C-FZNIwGJ1iGDa4rENVW2xoYFAyHpr4';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '6555824079';
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BNjNxN5eSBXcTLFZxC55Oy9U-44P38TWLHu3jGGWvgS4jU6FUKPurLAGxDhj0JOazPXl854WYxk5N76TPZW52Oc';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || 'EVWdCyowi4gYZ25oronb6Ii6PkYv1PAoHolTssFtz0Q';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:andrian@onlyforjessica.my.id';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'jessica-surprise-update-2026';

// Validasi & Konfigurasi Web Push VAPID
if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    VAPID_SUBJECT,
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
} else {
  console.warn('[WARN] VAPID keys belum diatur dengan benar di .env');
}

// Inisialisasi file penyimpanan langganan Web Push
if (!fs.existsSync(SUBSCRIPTIONS_FILE)) {
  fs.writeFileSync(SUBSCRIPTIONS_FILE, JSON.stringify([], null, 2));
}

// Konfigurasi CORS
const allowedOrigins = [
  process.env.ALLOWED_ORIGIN || 'https://onlyforjessica.my.id',
  'https://onlyforjessica.my.id',
  'http://localhost:3000',
  'http://localhost:8080',
  'http://127.0.0.1:5500'
];

app.use(cors({
  origin: (origin, callback) => {
    // Izinkan request tanpa origin (seperti curl atau tools backend) atau domain terdaftar
    if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.github.io')) {
      callback(null, true);
    } else {
      callback(null, true); // Tetap fleksibel untuk subdomain jika diperlukan
    }
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json());

// Helper: Kirim Pesan ke Telegram (Paksa IPv4 agar tidak kena timeout IPv6 di VM)
function postTelegramIPv4(token, payloadStr) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${token}/sendMessage`,
        method: 'POST',
        family: 4,
        agent: telegramHttpsAgent,
        timeout: 15000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payloadStr)
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(new Error(`Invalid JSON from Telegram (HTTP ${res.statusCode})`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Telegram IPv4 request timeout (15s)'));
    });
    req.on('error', reject);
    req.write(payloadStr);
    req.end();
  });
}

async function sendTelegramAlert(text) {
  const token = TELEGRAM_BOT_TOKEN;
  const chatId = TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.warn('[Telegram] Token atau Chat ID belum diset.');
    return false;
  }

  const payloadStr = JSON.stringify({
    chat_id: chatId,
    text: text,
    parse_mode: 'HTML'
  });

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const result = await postTelegramIPv4(token, payloadStr);
      if (!result.ok) {
        console.error('[Telegram Error]', result);
        return false;
      }
      return true;
    } catch (err) {
      console.error(`[Telegram Request Error attempt ${attempt}]`, err.message);
      if (attempt === 2) return false;
    }
  }
  return false;
}

// Status Healthcheck
app.get('/health', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    service: 'Jessica Surprise Notification Backend'
  });
});

// 1. ENDPOINT: Log Aktivitas PIN (Masuk / Salah)
app.post('/api/log-pin', async (req, res) => {
  try {
    const { pin, status, time, userAgent } = req.body;
    const clientIp = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip;

    const isSuccess = status === 'SUCCESS';
    const statusIcon = isSuccess ? '🎉 <b>BERHASIL MASUK!</b>' : '⚠️ <b>Percobaan PIN Salah</b>';
    const formattedTime = time || new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    const message = [
      `🔔 <b>Aktivitas Pengunjung Website</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `Status: ${statusIcon}`,
      `PIN diketik: <code>${pin || '-'}</code>`,
      `Waktu: <b>${formattedTime} WIB</b>`,
      `IP: <code>${clientIp}</code>`,
      `Perangkat: <i>${(userAgent || 'Tidak diketahui').slice(0, 120)}</i>`,
      `━━━━━━━━━━━━━━━━━━`
    ].join('\n');

    // Kirim notif ke Telegram tanpa membuat response frontend menunggu
    sendTelegramAlert(message);

    res.json({ ok: true, status: 'logged' });
  } catch (error) {
    console.error('Error in /api/log-pin:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

// 2. ENDPOINT: Menerima Pendaftaran Web Push dari Browser Jessica
app.post('/api/subscribe', (req, res) => {
  try {
    const subscription = req.body;
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ ok: false, error: 'Format langganan tidak valid.' });
    }

    const data = JSON.parse(fs.readFileSync(SUBSCRIPTIONS_FILE, 'utf-8'));
    const isExist = data.some((sub) => sub.endpoint === subscription.endpoint);

    if (!isExist) {
      data.push(subscription);
      fs.writeFileSync(SUBSCRIPTIONS_FILE, JSON.stringify(data, null, 2));

      // Beri notif ke pembuat bahwa Jessica bersedia menerima notif!
      const notifMsg = `💌 <b>Kabar Baik!</b>\nJessica (atau pengunjung) baru saja <b>mengaktifkan notifikasi pembaruan</b> di browsernya!\nTotal perangkat terdaftar: <b>${data.length}</b>.`;
      sendTelegramAlert(notifMsg);
    }

    res.status(201).json({ ok: true, message: 'Langganan berhasil disimpan.' });
  } catch (error) {
    console.error('Error in /api/subscribe:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

// 2b. ENDPOINT: Terima Balasan Surat & Pilihan Voucher Kado dari Jessica -> Telegram
app.post('/api/feedback', async (req, res) => {
  try {
    const { type, choice, message, time } = req.body || {};
    const formattedTime = time || new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const escapeHtml = (str) => String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    let header = '💌 <b>Balasan Baru dari Jessica!</b>';
    if (type === 'gift_claim') {
      header = '🎁 <b>Jessica Memilih Kado 25 Desember!</b>';
    } else if (type === 'photo_like') {
      header = '❤️ <b>Jessica Menyukai Foto Kenangan!</b>';
    }

    const lines = [header, '━━━━━━━━━━━━━━━━━━'];
    if (choice) lines.push(`Pilihan: <b>${escapeHtml(choice)}</b>`);
    if (message && String(message).trim()) {
      lines.push(`Pesan: <i>"${escapeHtml(String(message).trim().slice(0, 500))}"</i>`);
    }
    lines.push(`Waktu: <b>${escapeHtml(formattedTime)} WIB</b>`);
    lines.push('━━━━━━━━━━━━━━━━━━');

    // Kirim ke Telegram via IPv4 tanpa menahan respons UI pengguna
    sendTelegramAlert(lines.join('\n'));
    res.json({ ok: true, status: 'sent' });
  } catch (error) {
    console.error('Error in /api/feedback:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

// Helper: Kirim Web Push ke Semua Perangkat Terdaftar
async function sendPushToAll(title, body, url) {
  const subscriptions = JSON.parse(fs.readFileSync(SUBSCRIPTIONS_FILE, 'utf-8'));
  if (subscriptions.length === 0) {
    return { successCount: 0, total: 0 };
  }

  const payload = JSON.stringify({
    title: title || 'Ada Cerita Baru untukmu! ✨',
    body: body || 'Buka website untuk melihat kenangan atau catatan baru.',
    url: url || 'https://onlyforjessica.my.id',
    icon: 'assets/icons/icon-192.png'
  });

  let successCount = 0;
  const activeSubscriptions = [];

  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(sub, payload);
      activeSubscriptions.push(sub);
      successCount++;
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        console.log('[WebPush] Menghapus subscription yang sudah kadaluarsa.');
      } else {
        console.error('[WebPush Error]', err.message);
        activeSubscriptions.push(sub);
      }
    }
  }

  fs.writeFileSync(SUBSCRIPTIONS_FILE, JSON.stringify(activeSubscriptions, null, 2));
  return { successCount, total: activeSubscriptions.length };
}

// 3. ENDPOINT: Broadcast Manual via API / Script
app.post('/api/broadcast', async (req, res) => {
  try {
    const { secret, title, body, url } = req.body;

    if (secret !== ADMIN_SECRET) {
      return res.status(403).json({ ok: false, error: 'Akses ditolak: ADMIN_SECRET salah.' });
    }

    const result = await sendPushToAll(title, body, url);

    res.json({
      ok: true,
      message: `Notifikasi berhasil dikirimkan ke ${result.successCount} perangkat!`,
      activeDevices: result.total
    });
  } catch (error) {
    console.error('Error in /api/broadcast:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

// 4. ENDPOINT: Otomatisasi GitHub Webhook (Saat Kamu git push)
app.post('/api/github-webhook', async (req, res) => {
  try {
    const event = req.headers['x-github-event'];

    // Tangani event ping saat pertama kali menambahkan webhook di GitHub
    if (event === 'ping') {
      console.log('[GitHub Webhook] Ping diterima dari GitHub!');
      sendTelegramAlert('🔗 <b>GitHub Webhook Berhasil Terhubung!</b>\nSetiap kamu melakukan <code>git push</code>, notifikasi otomatis dikirim ke pelihat.');
      return res.json({ ok: true, message: 'Pong! Webhook terhubung dengan sukses.' });
    }

    if (event === 'push') {
      const commitMsg = (req.body.head_commit && req.body.head_commit.message) || 'Pembaruan konten baru';
      const pusherName = (req.body.pusher && req.body.pusher.name) || 'Andrian';

      console.log(`[GitHub Webhook] Push terdeteksi dari ${pusherName}: "${commitMsg}"`);

      // 1. Auto Git Pull di VM agar file di VM selalu sinkron otomatis tanpa SSH manual
      exec('git pull && pm2 restart jessica-api --update-env', { cwd: path.join(__dirname, '..') }, (error, stdout, stderr) => {
        if (error) {
          console.error('[Auto Git Pull Error]', error.message);
        } else {
          console.log('[Auto Git Pull Success]', stdout.trim());
        }
      });

      // 2. Kirim Web Push ke semua pengunjung yang subscribe
      const pushResult = await sendPushToAll(
        'Ada Cerita Baru untukmu! ✨',
        'Website baru saja diperbarui. Yuk lihat apa yang baru!',
        'https://onlyforjessica.my.id'
      );

      // Beri notif ke Telegram pembuat
      const telegramText = [
        `🚀 <b>Pembaruan Website Terdeteksi! (git push)</b>`,
        `━━━━━━━━━━━━━━━━━━`,
        `Commit: <i>"${commitMsg}"</i>`,
        `Pengirim: <b>${pusherName}</b>`,
        `Web Push: <b>Terkirim ke ${pushResult.successCount} perangkat pelihat</b>`,
        `━━━━━━━━━━━━━━━━━━`
      ].join('\n');

      sendTelegramAlert(telegramText);

      return res.json({
        ok: true,
        message: 'Push event diproses dan notifikasi broadcast telah dikirim.',
        deliveredTo: pushResult.successCount
      });
    }

    res.json({ ok: true, message: `Event ${event} diterima tapi tidak diproses.` });
  } catch (error) {
    console.error('Error in /api/github-webhook:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`=========================================`);
  console.log(`🚀 Jessica Surprise Server berjalan!`);
  console.log(`📡 Port: ${PORT}`);
  console.log(`🤖 Telegram Bot Alert: AKTIF (Chat ID: ${TELEGRAM_CHAT_ID})`);
  console.log(`=========================================`);
});
