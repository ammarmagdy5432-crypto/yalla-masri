const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { syncRecordings, MANUAL_DIR, MANUAL_META_FILE } = require('./scripts/sync-recordings');
const { syncFromNotion } = require('./scripts/sync-notion');

const execFileAsync = promisify(execFile);

const PORT = process.env.PORT || 3000;
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ADMIN_HTML = path.join(ROOT_DIR, 'admin', 'admin.html');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.webm', '.aac', '.flac']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

if (!fs.existsSync(MANUAL_DIR)) {
  fs.mkdirSync(MANUAL_DIR, { recursive: true });
}

function readManualMetadata() {
  try {
    if (fs.existsSync(MANUAL_META_FILE)) {
      return JSON.parse(fs.readFileSync(MANUAL_META_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('Failed to read metadata:', err.message);
  }
  return {};
}

function writeManualMetadata(meta) {
  fs.writeFileSync(MANUAL_META_FILE, JSON.stringify(meta, null, 2), 'utf8');
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 35 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('File too large (max 25MB audio).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

function sanitizeFilename(name) {
  const ext = path.extname(name).toLowerCase();
  const safeExt = AUDIO_EXTENSIONS.has(ext) ? ext : '.webm';
  const base =
    path
      .basename(name, path.extname(name))
      .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || `recording-${Date.now()}`;
  return `${base}${safeExt}`;
}

function serveStaticFile(req, res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  const range = req.headers.range;

  if (range && AUDIO_EXTENSIONS.has(ext)) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    if (isNaN(start) || isNaN(end) || start > end || end >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': mime,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  // LOCAL-ONLY ADMIN PAGE (outside public/, never deployed to Vercel)
  if (req.method === 'GET' && (pathname === '/admin' || pathname === '/admin.html')) {
    return serveStaticFile(req, res, ADMIN_HTML);
  }

  // LOCAL-ONLY ADMIN API: Sync from Notion
  if (req.method === 'POST' && pathname === '/api/admin/sync-notion') {
    try {
      const result = await syncFromNotion();
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // LOCAL-ONLY ADMIN API: Sync from Notion & Push to GitHub/Vercel
  if (req.method === 'POST' && pathname === '/api/admin/sync-and-publish') {
    try {
      const result = await syncFromNotion();
      await execFileAsync('git', ['add', 'public/'], { cwd: ROOT_DIR });
      const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain', 'public/'], {
        cwd: ROOT_DIR,
      });
      if (!statusOut.trim()) {
        return sendJson(res, 200, { ...result, pushed: false, gitMessage: 'No new changes to push.' });
      }
      await execFileAsync('git', ['commit', '-m', 'Sync Notion lessons and recordings'], { cwd: ROOT_DIR });
      await execFileAsync('git', ['push', 'origin', 'main'], { cwd: ROOT_DIR });
      return sendJson(res, 200, {
        ...result,
        pushed: true,
        gitMessage: 'Pushed to GitHub! Vercel is deploying now.',
      });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // LOCAL-ONLY ADMIN API: List recordings
  if (req.method === 'GET' && pathname === '/api/admin/recordings') {
    const recordings = syncRecordings();
    return sendJson(res, 200, { recordings });
  }

  // LOCAL-ONLY ADMIN API: Upload manual recording
  if (req.method === 'POST' && pathname === '/api/admin/recordings') {
    try {
      const body = await readJsonBody(req);
      if (!body.dataBase64 || !body.filename) {
        return sendJson(res, 400, { error: 'Missing filename or audio data.' });
      }
      const base64Part = body.dataBase64.includes(',')
        ? body.dataBase64.split(',')[1]
        : body.dataBase64;
      const buffer = Buffer.from(base64Part, 'base64');

      let safeName = sanitizeFilename(body.filename);
      let targetPath = path.join(MANUAL_DIR, safeName);
      if (fs.existsSync(targetPath)) {
        const ext = path.extname(safeName);
        const base = path.basename(safeName, ext);
        safeName = `${base}-${Date.now()}${ext}`;
        targetPath = path.join(MANUAL_DIR, safeName);
      }
      fs.writeFileSync(targetPath, buffer);

      const meta = readManualMetadata();
      meta[safeName] = {
        title: (body.title || '').trim() || safeName,
        arabic: (body.arabic || '').trim(),
        transliteration: (body.transliteration || '').trim(),
        meaning: (body.meaning || '').trim(),
        category: (body.category || 'Daily Phrases').trim(),
        level: (body.level || 'Beginner').trim(),
        notes: (body.notes || '').trim(),
        addedAt: new Date().toISOString(),
      };
      writeManualMetadata(meta);

      const recordings = syncRecordings();
      return sendJson(res, 201, { recordings });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // LOCAL-ONLY ADMIN API: Delete manual recording
  if (req.method === 'DELETE' && pathname.startsWith('/api/admin/recordings/')) {
    const rawId = pathname.slice('/api/admin/recordings/'.length);
    if (!rawId.startsWith('manual:')) {
      return sendJson(res, 400, { error: 'Notion recordings are managed in Notion and synced.' });
    }
    const rel = rawId.slice('manual:'.length);
    const resolved = path.resolve(MANUAL_DIR, rel);
    if (!resolved.startsWith(MANUAL_DIR + path.sep)) {
      return sendJson(res, 403, { error: 'Forbidden path.' });
    }
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
    const meta = readManualMetadata();
    delete meta[rel];
    writeManualMetadata(meta);
    return sendJson(res, 200, { recordings: syncRecordings() });
  }

  // Serve static public files (mirrors Vercel's outputDirectory: "public")
  let staticRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = path.resolve(PUBLIC_DIR, staticRel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(filePath) && !path.extname(filePath)) {
    const htmlCandidate = `${filePath}.html`;
    if (fs.existsSync(htmlCandidate)) {
      filePath = htmlCandidate;
    }
  }
  serveStaticFile(req, res, filePath);
});

server.listen(PORT, () => {
  console.log(`Yalla Masri local studio running at http://localhost:${PORT}`);
  console.log(`Ammar-only Admin & Notion Sync: http://localhost:${PORT}/admin`);
});
