const express = require('express');
const { execFile } = require('child_process');
const router = express.Router();

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isValidYouTubeUrl(url) {
  try {
    const u = new URL(url);
    const validHosts = ['www.youtube.com', 'youtube.com', 'youtu.be', 'm.youtube.com'];
    return validHosts.includes(u.hostname);
  } catch {
    return false;
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

function parseDuration(seconds) {
  if (!seconds) return 'Unknown';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatViewCount(count) {
  if (!count) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

function buildFormats(rawFormats) {
  const videoQualities = {};
  const audioQualities = {};

  // Video: group by height, keep best vcodec per height
  for (const f of rawFormats) {
    if (!f.vcodec || f.vcodec === 'none') continue;
    if (!f.height) continue;
    const key = `${f.height}p`;
    const existing = videoQualities[key];
    if (!existing || (f.filesize || 0) > (existing.filesize || 0)) {
      videoQualities[key] = {
        quality: f.height >= 2160 ? '4K (2160p)' : f.height >= 1440 ? '1440p' : `${f.height}p`,
        label: key,
        height: f.height,
        formatId: f.format_id,
        size: f.filesize ? formatBytes(f.filesize) : (f.filesize_approx ? formatBytes(f.filesize_approx) : 'Est.'),
        type: 'video',
        ext: f.ext || 'mp4',
        filesize: f.filesize || f.filesize_approx || 0
      };
    }
  }

  // Sort video qualities high to low
  const videoFormats = Object.values(videoQualities)
    .sort((a, b) => b.height - a.height);

  // Audio: MP3 equivalents
  const audioBitrates = [
    { label: '320kbps', abr: 320, formatId: 'bestaudio/best' },
    { label: '256kbps', abr: 256, formatId: 'bestaudio/best' },
    { label: '192kbps', abr: 192, formatId: 'bestaudio/best' },
    { label: '128kbps', abr: 128, formatId: 'bestaudio/best' }
  ];

  // Try to estimate audio size from best audio format
  const bestAudio = rawFormats
    .filter(f => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
    .sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];

  const audioFormats = audioBitrates.map(ab => ({
    quality: ab.label,
    label: ab.label,
    formatId: `bestaudio/best`,
    abr: ab.abr,
    size: bestAudio && bestAudio.filesize
      ? formatBytes(Math.round(bestAudio.filesize * (ab.abr / (bestAudio.abr || 128))))
      : 'Varies',
    type: 'audio',
    ext: 'mp3'
  }));

  return { videoFormats, audioFormats };
}

// ─── POST /api/formats ────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  const { url } = req.body;

  if (!url) {
    return res.status(400).json({ error: 'URL is required.' });
  }
  if (!isValidYouTubeUrl(url)) {
    return res.status(400).json({ error: 'Invalid YouTube URL. Please paste a valid YouTube link.' });
  }

  try {
    const info = await new Promise((resolve, reject) => {
      execFile(
        'yt-dlp',
        [
          '--dump-json',
          '--no-playlist',
          '--no-warnings',
          url
        ],
        { maxBuffer: 50 * 1024 * 1024, timeout: 60000 },
        (err, stdout, stderr) => {
          if (err) {
            console.error('[yt-dlp error]', stderr || err.message);
            return reject(new Error(stderr || err.message));
          }
          try {
            resolve(JSON.parse(stdout));
          } catch (parseErr) {
            reject(new Error('Failed to parse yt-dlp output.'));
          }
        }
      );
    });

    const { videoFormats, audioFormats } = buildFormats(info.formats || []);

    res.json({
      title: info.title || 'Untitled',
      channel: info.uploader || info.channel || 'Unknown',
      duration: parseDuration(info.duration),
      durationSeconds: info.duration,
      thumbnail: info.thumbnail || (info.thumbnails && info.thumbnails[info.thumbnails.length - 1]?.url),
      viewCount: formatViewCount(info.view_count),
      uploadDate: info.upload_date
        ? new Date(
            `${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}`
          ).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
        : 'Unknown',
      videoFormats,
      audioFormats
    });

  } catch (err) {
    console.error('[/api/formats error]', err.message);

    if (err.message.includes('is not recognized') || err.message.includes('ENOENT')) {
      return res.status(500).json({
        error: 'yt-dlp is not installed or not found in PATH. Please install it first. See README.md.'
      });
    }
    if (err.message.includes('Video unavailable') || err.message.includes('Private video')) {
      return res.status(400).json({ error: 'This video is private or unavailable.' });
    }

    res.status(500).json({ error: 'Failed to fetch video info. Please check the URL and try again.' });
  }
});

module.exports = router;
