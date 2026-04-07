const express = require('express');
const { spawn } = require('child_process');
const path = require('path');
const router = express.Router();

// ─── POST /api/download ───────────────────────────────────────────────────────
router.post('/', (req, res) => {
  const { url, formatId, type, quality } = req.body;

  if (!url || !type) {
    return res.status(400).json({ error: 'url and type are required.' });
  }

  // Build yt-dlp args
  let args = [];
  const safeTitle = `mediafetch_${Date.now()}`;

  if (type === 'audio') {
    // Extract audio as MP3 at specified bitrate
    const abr = quality ? quality.replace('kbps', '') : '192';
    args = [
      '--no-playlist',
      '--no-warnings',
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', `${abr}K`,
      '-o', '-',           // output to stdout
      url
    ];
    const filename = `${safeTitle}.mp3`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'audio/mpeg');

  } else {
    // Video download — merge video+audio into mp4
    const format = formatId && formatId !== 'bestaudio/best'
      ? `${formatId}+bestaudio/best`
      : 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best';

    args = [
      '--no-playlist',
      '--no-warnings',
      '-f', format,
      '--merge-output-format', 'mp4',
      '-o', '-',
      url
    ];
    const filename = `${safeTitle}.mp4`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'video/mp4');
  }

  // Spawn yt-dlp and pipe stdout → response
  const ytdlp = spawn('yt-dlp', args, {
    stdio: ['ignore', 'pipe', 'pipe']
  });

  ytdlp.stdout.pipe(res);

  let stderrBuffer = '';
  ytdlp.stderr.on('data', (chunk) => {
    stderrBuffer += chunk.toString();
  });

  ytdlp.on('error', (err) => {
    console.error('[yt-dlp spawn error]', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'yt-dlp not found. Please install it first.' });
    }
  });

  ytdlp.on('close', (code) => {
    if (code !== 0) {
      console.error('[yt-dlp exit]', code, stderrBuffer.slice(-500));
      if (!res.headersSent) {
        res.status(500).json({ error: 'Download failed. Check the URL and try again.' });
      }
    }
  });

  // If client disconnects, kill yt-dlp
  req.on('close', () => {
    ytdlp.kill('SIGTERM');
  });
});

module.exports = router;
