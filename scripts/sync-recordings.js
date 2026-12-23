const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(PUBLIC_DIR, 'data');
const MANUAL_DIR = path.join(PUBLIC_DIR, 'recordings', 'manual');
const MANUAL_META_FILE = path.join(MANUAL_DIR, 'metadata.json');
const NOTION_PAGES_FILE = path.join(DATA_DIR, 'notion-pages.json');
const RECORDINGS_OUT_FILE = path.join(DATA_DIR, 'recordings.json');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.webm', '.aac', '.flac']);

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function formatTitleFromFilename(filename) {
  return path
    .basename(filename, path.extname(filename))
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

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

function syncRecordings() {
  ensureDir(DATA_DIR);
  ensureDir(MANUAL_DIR);

  const manualMeta = readJsonSafe(MANUAL_META_FILE, {});
  const recordings = [];

  // 1. Collect audio files from Notion pages
  const notionData = readJsonSafe(NOTION_PAGES_FILE, { pages: [] });
  for (const page of notionData.pages || []) {
    for (const block of page.blocks || []) {
      if (block.type === 'audio' && block.url) {
        recordings.push({
          id: `notion:${block.id}`,
          source: 'notion',
          filename: block.filename || path.basename(block.url),
          url: block.url,
          title: block.caption || page.title || 'Notion Recording',
          arabic: block.arabic || '',
          transliteration: block.transliteration || '',
          meaning: block.meaning || '',
          category: page.title || 'Notion Lessons',
          level: 'All Levels',
          notes: `From Notion page: ${page.title}`,
          addedAt: page.lastEdited || notionData.syncedAt || new Date().toISOString(),
        });
      }
    }
  }

  // 2. Collect manual local audio files from public/recordings/manual/
  function walkManual(dir, relPrefix = '') {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'metadata.json') continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        walkManual(fullPath, relPath);
      } else if (AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        const meta = manualMeta[relPath] || manualMeta[entry.name] || {};
        const stats = fs.statSync(fullPath);
        recordings.push({
          id: `manual:${relPath}`,
          source: 'manual',
          filename: entry.name,
          url: `/recordings/manual/${relPath.split('/').map(encodeURIComponent).join('/')}`,
          title: meta.title || formatTitleFromFilename(entry.name),
          arabic: meta.arabic || '',
          transliteration: meta.transliteration || '',
          meaning: meta.meaning || '',
          category: meta.category || (relPrefix ? relPrefix.split('/')[0] : 'General'),
          level: meta.level || 'All Levels',
          notes: meta.notes || '',
          addedAt: meta.addedAt || stats.mtime.toISOString(),
        });
      }
    }
  }

  walkManual(MANUAL_DIR);
  recordings.sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt));

  fs.writeFileSync(
    RECORDINGS_OUT_FILE,
    JSON.stringify({ updatedAt: new Date().toISOString(), recordings }, null, 2),
    'utf8'
  );

  return recordings;
}

if (require.main === module) {
  const list = syncRecordings();
  console.log(`Synced ${list.length} recording(s) to public/data/recordings.json`);
}

module.exports = { syncRecordings, MANUAL_DIR, MANUAL_META_FILE, RECORDINGS_OUT_FILE };
