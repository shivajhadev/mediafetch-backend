const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const rateLimit = require('express-rate-limit');

const formatsRouter  = require('./routes/formats');
const downloadRouter = require('./routes/download');
const supportRouter  = require('./routes/support');
const paymentRouter  = require('./routes/payment');

const app  = express();
const PORT = process.env.PORT || 3001;

// ─── YouTube Cookies Setup ────────────────────────────────────────────────────
const SECRET_FILE_PATH = '/etc/secrets/yt-cookies.txt';
const TMP_COOKIES_PATH = '/tmp/yt-cookies.txt';

let activeCookiesPath = '';

function writeCookies(rawContent) {
  // Normalize CRLF → LF  (Windows line endings break yt-dlp's cookie parser)
  const clean = rawContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  fs.writeFileSync(TMP_COOKIES_PATH, clean, 'utf8');
  return TMP_COOKIES_PATH;
}

if (fs.existsSync(SECRET_FILE_PATH)) {
  try {
    const raw = fs.readFileSync(SECRET_FILE_PATH, 'utf8');
    activeCookiesPath = writeCookies(raw);
    console.log('[cookies] Loaded from Render Secret File ✅ (line endings normalized)');
  } catch (e) {
    console.warn('[cookies] Failed to read Secret File:', e.message);
  }
} else if (process.env.YT_COOKIES) {
  try {
    activeCookiesPath = writeCookies(process.env.YT_COOKIES);
    console.log('[cookies] Loaded from YT_COOKIES env var ✅');
  } catch (e) {
    console.warn('[cookies] Failed to write cookies:', e.message);
  }
} else {
  console.log('[cookies] No cookies found — running without auth (may hit bot detection)');
}

process.env.COOKIES_PATH = activeCookiesPath;

// ─── Trust Proxy (needed on Render / Railway behind reverse proxy) ─────────────
app.set('trust proxy', 1);

// ─── CORS ─────────────────────────────────────────────────────────────────────
// Allow Vercel frontend, any localhost, 127.x, and file:// origins (local HTML)
const allowedOrigins = [
  /\.vercel\.app$/,           // any *.vercel.app subdomain
  /^https?:\/\/localhost/,    // local dev
  /^https?:\/\/127\./,        // 127.x.x.x
  /^https?:\/\/192\.168\./,   // LAN dev
  /^null$/,                   // file:// origin shows as "null"
];

app.use(cors({
  origin: (origin, cb) => {
    // Allow no-origin requests (curl, Postman, same-origin)
    if (!origin || origin === 'null') return cb(null, true);
    const ok = allowedOrigins.some(pattern =>
      typeof pattern === 'string' ? pattern === origin : pattern.test(origin)
    );
    if (!ok) console.warn('[CORS blocked]', origin);
    cb(ok ? null : new Error('CORS: origin not allowed'), ok);
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['Content-Disposition']
}));

app.use(express.json());

// ─── Rate Limiters ────────────────────────────────────────────────────────────
// Formats: 20 fetches per minute per IP
const formatsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' }
});

// Downloads: 10 downloads per minute per IP
const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Download limit reached. Please wait a minute before downloading again.' }
});

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/formats',  formatsLimiter,  formatsRouter);
app.use('/api/download', downloadLimiter, downloadRouter);
app.use('/api/support',  supportRouter);
app.use('/api/payment',  paymentRouter);

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Shiyos Media API is running 🚀',
    timestamp: new Date().toISOString()
  });
});

// ─── Root ─────────────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ name: 'Shiyos Media API', version: '1.0.0', health: '/api/health' });
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🟢 Shiyos Media API running on http://localhost:${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/api/health`);
  console.log(`   Env: ${process.env.NODE_ENV || 'development'}\n`);
});
