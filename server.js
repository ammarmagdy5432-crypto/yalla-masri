const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { fetchNotionDrafts, DRAFT_FILE } = require('./scripts/sync-notion');

const execFileAsync = promisify(execFile);

const PORT = process.env.PORT || 3000;
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ADMIN_HTML = path.join(ROOT_DIR, 'admin', 'admin.html');
const PUBLISHED_FILE = path.join(PUBLIC_DIR, 'data', 'published-lessons.json');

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

function readJsonSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (err) {
    console.error(`Failed reading ${filePath}:`, err.message);
  }
  return fallback;
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function slugify(str) {
  return String(str || 'lesson')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || `lesson-${Date.now()}`;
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
        reject(new Error('Payload too large.'));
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

async function pushPublicToVercel() {
  await execFileAsync('git', ['add', 'public/'], { cwd: ROOT_DIR });
  const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain', 'public/'], {
    cwd: ROOT_DIR,
  });
  if (!statusOut.trim()) {
    return { pushed: false, gitMessage: 'Saved locally (no new file changes to push).' };
  }
  await execFileAsync('git', ['commit', '-m', 'Publish edited lessons and recordings'], {
    cwd: ROOT_DIR,
  });
  await execFileAsync('git', ['push', 'origin', 'main'], { cwd: ROOT_DIR });
  return { pushed: true, gitMessage: 'Pushed to GitHub! Vercel is deploying now.' };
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

  // LOCAL-ONLY ADMIN PAGE
  if (req.method === 'GET' && (pathname === '/admin' || pathname === '/admin.html')) {
    return serveStaticFile(req, res, ADMIN_HTML);
  }

  // GET drafts + published lessons
  if (req.method === 'GET' && pathname === '/api/admin/state') {
    const draftData = readJsonSafe(DRAFT_FILE, { drafts: [] });
    const pubData = readJsonSafe(PUBLISHED_FILE, { lessons: [] });
    return sendJson(res, 200, {
      drafts: draftData.drafts || [],
      published: pubData.lessons || [],
    });
  }

  // Fetch from Notion into Drafts (without publishing yet)
  if (req.method === 'POST' && pathname === '/api/admin/fetch-notion') {
    try {
      const result = await fetchNotionDrafts();
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // Confirm, edit & publish a lesson to public/data/published-lessons.json
  if (req.method === 'POST' && pathname === '/api/admin/publish-lesson') {
    try {
      const body = await readJsonBody(req);
      const lesson = body.lesson;
      if (!lesson || !lesson.title) {
        return sendJson(res, 400, { error: 'Lesson title is required.' });
      }

      const cleanSlug = slugify(lesson.slug || lesson.title);
      const pubData = readJsonSafe(PUBLISHED_FILE, { updatedAt: null, lessons: [] });
      const lessons = pubData.lessons || [];

      const record = {
        id: lesson.id || cleanSlug,
        slug: cleanSlug,
        title: lesson.title.trim(),
        targetPage: lesson.targetPage || 'lessons',
        items: Array.isArray(lesson.items) ? lesson.items : [],
        publishedAt: new Date().toISOString(),
      };

      const existingIdx = lessons.findIndex(
        (l) => l.id === record.id || l.slug === record.slug
      );
      if (existingIdx >= 0) {
        lessons[existingIdx] = record;
      } else {
        lessons.unshift(record);
      }

      writeJson(PUBLISHED_FILE, { updatedAt: new Date().toISOString(), lessons });

      // Remove from drafts if it came from drafts
      const draftData = readJsonSafe(DRAFT_FILE, { drafts: [] });
      if (Array.isArray(draftData.drafts)) {
        draftData.drafts = draftData.drafts.filter((d) => d.id !== record.id);
        writeJson(DRAFT_FILE, draftData);
      }

      let gitResult = { pushed: false, gitMessage: 'Published locally to public/.' };
      if (body.pushToVercel) {
        gitResult = await pushPublicToVercel();
      }

      return sendJson(res, 200, {
        lesson: record,
        published: lessons,
        drafts: draftData.drafts || [],
        ...gitResult,
      });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // Delete a published lesson
  if (req.method === 'DELETE' && pathname.startsWith('/api/admin/published-lesson/')) {
    const slug = pathname.slice('/api/admin/published-lesson/'.length);
    const pubData = readJsonSafe(PUBLISHED_FILE, { updatedAt: null, lessons: [] });
    pubData.lessons = (pubData.lessons || []).filter((l) => l.slug !== slug && l.id !== slug);
    pubData.updatedAt = new Date().toISOString();
    writeJson(PUBLISHED_FILE, pubData);
    return sendJson(res, 200, { published: pubData.lessons });
  }

  // Upload an image or audio asset directly from Admin editor into public/
  if (req.method === 'POST' && pathname === '/api/admin/upload-asset') {
    try {
      const body = await readJsonBody(req);
      if (!body.dataBase64 || !body.filename || !body.kind) {
        return sendJson(res, 400, { error: 'Missing asset data, filename, or kind.' });
      }
      const isImage = body.kind === 'image';
      const targetDir = path.join(PUBLIC_DIR, isImage ? 'images' : 'recordings', 'manual');
      fs.mkdirSync(targetDir, { recursive: true });

      const ext = path.extname(body.filename).toLowerCase() || (isImage ? '.png' : '.mp3');
      const base =
        path
          .basename(body.filename, path.extname(body.filename))
          .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 50) || 'asset';
      const finalName = `${base}-${Date.now()}${ext}`;
      const base64Part = body.dataBase64.includes(',')
        ? body.dataBase64.split(',')[1]
        : body.dataBase64;
      fs.writeFileSync(path.join(targetDir, finalName), Buffer.from(base64Part, 'base64'));

      const publicUrl = `/${isImage ? 'images' : 'recordings'}/manual/${encodeURIComponent(finalName)}`;
      return sendJson(res, 201, { url: publicUrl });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // Push public/ to GitHub/Vercel manually
  if (req.method === 'POST' && pathname === '/api/admin/push-vercel') {
    try {
      const gitResult = await pushPublicToVercel();
      return sendJson(res, 200, gitResult);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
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
  console.log(`Ammar-only Admin & Notion Review: http://localhost:${PORT}/admin`);
});
