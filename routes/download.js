const express = require('express');
const { spawn, execSync } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');
const router = express.Router();

// ─── Get full PATH (includes winget-installed tools) ──────────────────────────
function getFullPath() {
  try {
    if (os.platform() === 'win32') {
      const m = execSync(`powershell -Command "[System.Environment]::GetEnvironmentVariable('PATH','Machine')"`, { encoding: 'utf8', timeout: 3000 }).trim();
      const u = execSync(`powershell -Command "[System.Environment]::GetEnvironmentVariable('PATH','User')"`, { encoding: 'utf8', timeout: 3000 }).trim();
      return m + ';' + u + ';' + (process.env.PATH || '');
    }
  } catch (e) { /* ignore */ }
  return process.env.PATH || '';
}

const FULL_PATH = getFullPath();

// ─── Speed flags for every yt-dlp invocation ──────────────────────────────────
const SPEED_FLAGS = [
  '--concurrent-fragments', '16',   // 16 parallel fragment downloads
  '--http-chunk-size', '10M',       // 10 MB per HTTP request
  '--buffer-size', '16K',
  '--retries', '5',
  '--fragment-retries', '5',
  '--no-part',
  '--no-warnings',
  '--no-playlist',
  '--extractor-args', 'youtube:player_client=ios,web',
  '--user-agent', 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)',
];

// Cookies flag — injected at call-time if available
function getCookieArgs() {
  const p = process.env.COOKIES_PATH || '';
  return p ? ['--cookies', p] : [];
}

// ─── Helper: spawn yt-dlp with env ─────────────────────────────────────────────
function ytdlpSpawn(args, opts = {}) {
  return spawn('yt-dlp', args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PATH: FULL_PATH },
    ...opts,
  });
}

// ─── Helper: download one stream to a temp file → resolve with real filepath ──
function downloadStream(format, tmpBasePath, url) {
  return new Promise((resolve, reject) => {
    const proc = ytdlpSpawn([
      ...SPEED_FLAGS,
      ...getCookieArgs(),
      '-f', format,
      '-o', `${tmpBasePath}.%(ext)s`,
      url,
    ]);

    let stderr = '';
    proc.stdout.on('data', d => process.stdout.write(d.toString()));
    proc.stderr.on('data', d => { stderr += d.toString(); process.stdout.write(d.toString()); });

    proc.on('error', (err) => {
      if (err.code === 'ENOENT') {
        // Fallback: python -m yt_dlp
        const py = spawn('python', ['-m', 'yt_dlp', ...SPEED_FLAGS, '-f', format, '-o', `${tmpBasePath}.%(ext)s`, url], {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, PATH: FULL_PATH },
        });
        let pyErr = '';
        py.stderr.on('data', d => { pyErr += d.toString(); process.stdout.write(d.toString()); });
        py.on('error', reject);
        py.on('close', code => {
          if (code !== 0) return reject(new Error('yt-dlp (python) failed: ' + pyErr.slice(-300)));
          findFile(tmpBasePath, resolve, reject);
        });
      } else {
        reject(err);
      }
    });

    proc.on('close', code => {
      if (code !== 0) return reject(new Error('yt-dlp failed (exit ' + code + '): ' + stderr.slice(-400)));
      findFile(tmpBasePath, resolve, reject);
    });
  });
}

function findFile(tmpBasePath, resolve, reject) {
  const dir = path.dirname(tmpBasePath);
  const base = path.basename(tmpBasePath);
  try {
    const files = fs.readdirSync(dir).filter(f => f.startsWith(base + '.'));
    if (files.length === 0) return reject(new Error('Downloaded file not found: ' + tmpBasePath));
    const found = path.join(dir, files[0]);
    if (!fs.existsSync(found) || fs.statSync(found).size === 0) return reject(new Error('Downloaded file is empty'));
    resolve(found);
  } catch (e) {
    reject(e);
  }
}

function cleanup(...files) {
  files.forEach(f => { if (f) try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (e) { /* ignore */ } });
}

// ─── POST /api/download ────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  const { url, formatId, type, quality } = req.body;

  if (!url || !type) return res.status(400).json({ error: 'url and type are required.' });

  const timestamp = Date.now();
  const abr = quality ? quality.replace('kbps', '').trim() : '192';
  const qualityNum = parseInt((quality || '0').replace(/[^\d]/g, '')) || 0;

  // Set common streaming headers (no Content-Length — use chunked transfer)
  function setHeaders(mime, filename) {
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // AUDIO — pipe yt-dlp → ffmpeg(mp3) → browser  (starts in ~1–2 seconds)
  // ══════════════════════════════════════════════════════════════════════════════
  if (type === 'audio') {
    console.log(`[download] AUDIO pipe mode: ${abr}kbps`);
    setHeaders('audio/mpeg', `shiyos_audio_${timestamp}.mp3`);

    const ytdlp = ytdlpSpawn([...SPEED_FLAGS, ...getCookieArgs(), '-f', 'bestaudio/best', '-o', '-', url]);
    const ffmpeg = spawn('ffmpeg', [
      '-i', 'pipe:0',
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', `${abr}k`,
      '-threads', '0',
      '-f', 'mp3',
      'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'] });

    ytdlp.stdout.pipe(ffmpeg.stdin);
    ffmpeg.stdout.pipe(res);

    ytdlp.stderr.on('data', d => process.stdout.write(d.toString()));
    ffmpeg.stderr.on('data', d => process.stdout.write(d.toString()));

    ytdlp.on('error', err => { ffmpeg.kill(); if (!res.headersSent) res.status(500).json({ error: err.message }); });
    ffmpeg.on('error', err => { ytdlp.kill(); if (!res.writableEnded) res.end(); });

    req.on('close', () => { ytdlp.kill(); ffmpeg.kill(); });
    return;
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // VIDEO ≤ 720p — pipe yt-dlp directly → browser  (starts in ~1–2 seconds)
  // YouTube keeps merged (progressive) MP4s for ≤720p; no ffmpeg merge needed.
  // ══════════════════════════════════════════════════════════════════════════════
  if (qualityNum > 0 && qualityNum <= 720) {
    // Use the specific formatId if given; otherwise request best progressive ≤720p
    const fmt = formatId
      ? formatId
      : `best[height<=${qualityNum}][ext=mp4]/best[height<=${qualityNum}]/best`;

    console.log(`[download] PROGRESSIVE pipe mode: ${quality} → format ${fmt}`);
    setHeaders('video/mp4', `shiyos_video_${timestamp}.mp4`);

    const ytdlp = ytdlpSpawn([...SPEED_FLAGS, ...getCookieArgs(), '-f', fmt, '-o', '-', url]);
    ytdlp.stderr.on('data', d => process.stdout.write(d.toString()));
    ytdlp.stdout.pipe(res);

    ytdlp.on('error', err => {
      if (!res.headersSent) res.status(500).json({ error: err.message });
    });

    req.on('close', () => ytdlp.kill());
    return;
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // VIDEO > 720p  (DASH) — download video + audio IN PARALLEL, then
  // stream merged fragmented MP4 to browser  (2× faster than sequential)
  // ══════════════════════════════════════════════════════════════════════════════
  const videoTmpBase = path.join(os.tmpdir(), `shiyos_v_${timestamp}`);
  const audioTmpBase = path.join(os.tmpdir(), `shiyos_a_${timestamp}`);

  const videoFmt = formatId || (qualityNum > 0
    ? `bestvideo[height<=${qualityNum}][ext=mp4]/bestvideo[height<=${qualityNum}]`
    : 'bestvideo[ext=mp4]/bestvideo');
  const audioFmt = 'bestaudio[ext=m4a]/bestaudio';

  console.log(`[download] DASH parallel mode: ${quality} | video=${videoFmt}`);

  let videoFile, audioFile;

  try {
    // ── Download video stream AND audio stream at the same time ──────────
    [videoFile, audioFile] = await Promise.all([
      downloadStream(videoFmt, videoTmpBase, url),
      downloadStream(audioFmt, audioTmpBase, url),
    ]);

    console.log(`[download] ✅ Both streams ready → streaming fragmented MP4`);

    setHeaders('video/mp4', `shiyos_video_${timestamp}.mp4`);

    // ── Mux via ffmpeg → fragmented MP4 → pipe to browser instantly ──────
    const ffmpeg = spawn('ffmpeg', [
      '-i', videoFile,
      '-i', audioFile,
      '-c', 'copy',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-threads', '0',
      '-f', 'mp4',
      'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    ffmpeg.stderr.on('data', d => process.stdout.write(d.toString()));
    ffmpeg.stdout.pipe(res);

    ffmpeg.on('close', () => cleanup(videoFile, audioFile));
    ffmpeg.on('error', (err) => {
      cleanup(videoFile, audioFile);
      if (!res.headersSent) res.status(500).json({ error: 'ffmpeg error: ' + err.message });
    });

    req.on('close', () => { ffmpeg.kill(); cleanup(videoFile, audioFile); });

  } catch (err) {
    console.error('[/api/download error]', err.message);
    cleanup(videoFile, audioFile);

    if (res.headersSent) return;

    const msg = err.message || '';
    if (msg.includes('ENOENT') || msg.includes('not recognized')) {
      return res.status(500).json({ error: 'yt-dlp not installed. Run: winget install yt-dlp.yt-dlp' });
    }
    if (msg.includes('Private') || msg.includes('unavailable')) {
      return res.status(400).json({ error: 'Video is private or unavailable.' });
    }
    res.status(500).json({ error: 'Download failed: ' + msg.slice(0, 200) });
  }
});

module.exports = router;
