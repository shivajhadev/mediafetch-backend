const express = require('express');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');

const formatsRouter  = require('./routes/formats');
const downloadRouter = require('./routes/download');
const supportRouter  = require('./routes/support');

const app  = express();
const PORT = process.env.PORT || 3001;

// ─── Trust Proxy (needed on Render / Railway behind reverse proxy) ─────────────
app.set('trust proxy', 1);

// ─── CORS — allow Vercel frontend + local dev ─────────────────────────────────
const allowedOrigins = [
  /\.vercel\.app$/,           // any *.vercel.app subdomain
  /^https?:\/\/localhost/,    // local dev
  /^https?:\/\/127\.0\.0\.1/  // local dev
];

app.use(cors({
  origin: (origin, cb) => {
    // allow requests with no origin (e.g. curl, Postman)
    if (!origin) return cb(null, true);
    const ok = allowedOrigins.some(pattern =>
      typeof pattern === 'string' ? pattern === origin : pattern.test(origin)
    );
    cb(ok ? null : new Error('CORS: origin not allowed'), ok);
  },
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type']
}));

app.use(express.json());

// ─── Rate Limiters ────────────────────────────────────────────────────────────
// Formats: 15 fetches per minute per IP
const formatsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' }
});

// Downloads: 5 downloads per minute per IP
const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Download limit reached. Please wait a minute before downloading again.' }
});

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/formats',  formatsLimiter,  formatsRouter);
app.use('/api/download', downloadLimiter, downloadRouter);
app.use('/api/support',  supportRouter);

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'MediaFetch API is running 🚀', timestamp: new Date().toISOString() });
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🟢 MediaFetch API running on http://localhost:${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/api/health`);
  console.log(`   Env: ${process.env.NODE_ENV || 'development'}\n`);
});
