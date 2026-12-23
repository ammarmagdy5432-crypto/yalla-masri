const fs = require('fs');
const path = require('path');
const { syncRecordings } = require('./sync-recordings');

const ROOT_DIR = path.join(__dirname, '..');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const NOTION_AUDIO_DIR = path.join(ROOT_DIR, 'public', 'recordings', 'notion');
const NOTION_PAGES_FILE = path.join(ROOT_DIR, 'public', 'data', 'notion-pages.json');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.webm', '.aac', '.flac']);

function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  const lines = fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function normalizeNotionId(rawId) {
  const cleaned = String(rawId || '').trim().replace(/-/g, '');
  const match = cleaned.match(/[0-9a-fA-F]{32}/);
  if (!match) return rawId;
  const hex = match[0];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function slugify(str) {
  return String(str || 'page')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'page';
}

function richTextToPlain(richTextArr) {
  if (!Array.isArray(richTextArr)) return '';
  return richTextArr.map((t) => t.plain_text || '').join('');
}

async function notionFetch(endpoint, token) {
  const res = await fetch(`https://api.notion.com/v1${endpoint}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || `Notion API error (${res.status})`);
  }
  return data;
}

async function getAllChildBlocks(blockId, token) {
  const results = [];
  let cursor = undefined;
  do {
    const qs = cursor ? `?page_size=100&start_cursor=${encodeURIComponent(cursor)}` : '?page_size=100';
    const data = await notionFetch(`/blocks/${blockId}/children${qs}`, token);
    results.push(...(data.results || []));
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return results;
}

async function downloadAudio(url, targetBaseName) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download audio (${res.status})`);
  }
  const urlPath = new URL(url).pathname;
  let ext = path.extname(urlPath).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(ext)) {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('mpeg')) ext = '.mp3';
    else if (contentType.includes('wav')) ext = '.wav';
    else if (contentType.includes('mp4') || contentType.includes('m4a')) ext = '.m4a';
    else if (contentType.includes('ogg')) ext = '.ogg';
    else if (contentType.includes('webm')) ext = '.webm';
    else ext = '.mp3';
  }

  const filename = `${targetBaseName}${ext}`;
  const outPath = path.join(NOTION_AUDIO_DIR, filename);
  const buffer = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(outPath, buffer);
  return {
    filename,
    url: `/recordings/notion/${encodeURIComponent(filename)}`,
  };
}

function getFileUrl(fileBlock) {
  if (!fileBlock) return null;
  if (fileBlock.type === 'file' && fileBlock.file) return fileBlock.file.url;
  if (fileBlock.type === 'external' && fileBlock.external) return fileBlock.external.url;
  return null;
}

async function parseBlocks(blocks, pageSlug, token, audioCounterRef) {
  const parsed = [];
  for (const block of blocks) {
    const type = block.type;

    if (type === 'heading_1' || type === 'heading_2' || type === 'heading_3') {
      const text = richTextToPlain(block[type]?.rich_text);
      if (text) parsed.push({ id: block.id, type, text });
    } else if (type === 'paragraph') {
      const text = richTextToPlain(block.paragraph?.rich_text);
      if (text) parsed.push({ id: block.id, type: 'paragraph', text });
    } else if (type === 'bulleted_list_item' || type === 'numbered_list_item') {
      const text = richTextToPlain(block[type]?.rich_text);
      if (text) parsed.push({ id: block.id, type, text });
    } else if (type === 'quote' || type === 'callout') {
      const text = richTextToPlain(block[type]?.rich_text);
      if (text) parsed.push({ id: block.id, type, text });
    } else if (type === 'divider') {
      parsed.push({ id: block.id, type: 'divider' });
    } else if (type === 'audio' || type === 'file') {
      const fileObj = block[type];
      const remoteUrl = getFileUrl(fileObj);
      if (!remoteUrl) continue;

      if (type === 'file') {
        const cleanExt = path.extname(new URL(remoteUrl).pathname).toLowerCase();
        if (cleanExt && !AUDIO_EXTENSIONS.has(cleanExt)) continue;
      }

      audioCounterRef.count += 1;
      const caption = richTextToPlain(fileObj?.caption) || fileObj?.name || '';
      const baseName = `${pageSlug}-${audioCounterRef.count}-${block.id.slice(0, 6)}`;
      const saved = await downloadAudio(remoteUrl, baseName);
      parsed.push({
        id: block.id,
        type: 'audio',
        url: saved.url,
        filename: saved.filename,
        caption,
      });
    }
  }
  return parsed;
}

async function syncFromNotion() {
  loadEnv();
  const token = process.env.NOTION_TOKEN;
  const rawRootId = process.env.NOTION_ROOT_PAGE_ID;

  if (!token || token.includes('your_notion_integration_token') || token.includes('paste_your_notion_token_here')) {
    throw new Error('Missing NOTION_TOKEN in .env file.');
  }
  if (!rawRootId || rawRootId.includes('your_notion_parent_page_id')) {
    throw new Error('Missing NOTION_ROOT_PAGE_ID in .env file.');
  }

  const rootPageId = normalizeNotionId(rawRootId);
  if (!fs.existsSync(NOTION_AUDIO_DIR)) {
    fs.mkdirSync(NOTION_AUDIO_DIR, { recursive: true });
  }

  // Clean previous Notion audio files so removed clips don't stay stale
  for (const f of fs.readdirSync(NOTION_AUDIO_DIR)) {
    fs.unlinkSync(path.join(NOTION_AUDIO_DIR, f));
  }

  const rootBlocks = await getAllChildBlocks(rootPageId, token);
  const childPageBlocks = rootBlocks.filter((b) => b.type === 'child_page');

  const pages = [];
  let totalAudio = 0;

  // Also check if the root page itself has audio/text blocks directly
  const rootAudioCounter = { count: 0 };
  const rootDirectBlocks = await parseBlocks(
    rootBlocks.filter((b) => b.type !== 'child_page'),
    'root',
    token,
    rootAudioCounter
  );
  if (rootDirectBlocks.length > 0) {
    const rootInfo = await notionFetch(`/pages/${rootPageId}`, token);
    const rootTitle =
      richTextToPlain(rootInfo.properties?.title?.title) || 'Overview';
    totalAudio += rootAudioCounter.count;
    pages.push({
      id: rootPageId,
      title: rootTitle,
      slug: 'overview',
      lastEdited: rootInfo.last_edited_time,
      blocks: rootDirectBlocks,
    });
  }

  for (const cp of childPageBlocks) {
    const pageInfo = await notionFetch(`/pages/${cp.id}`, token);
    const title =
      cp.child_page?.title ||
      richTextToPlain(pageInfo.properties?.title?.title) ||
      'Untitled Lesson';
    const pageSlug = slugify(title);
    const rawBlocks = await getAllChildBlocks(cp.id, token);
    const audioCounter = { count: 0 };
    const blocks = await parseBlocks(rawBlocks, pageSlug, token, audioCounter);
    totalAudio += audioCounter.count;

    pages.push({
      id: cp.id,
      title,
      slug: pageSlug,
      lastEdited: pageInfo.last_edited_time,
      blocks,
    });
  }

  const payload = {
    syncedAt: new Date().toISOString(),
    pages,
  };
  fs.writeFileSync(NOTION_PAGES_FILE, JSON.stringify(payload, null, 2), 'utf8');

  const allRecordings = syncRecordings();
  return {
    pagesCount: pages.length,
    notionAudioCount: totalAudio,
    totalRecordingsCount: allRecordings.length,
    syncedAt: payload.syncedAt,
  };
}

if (require.main === module) {
  syncFromNotion()
    .then((res) => {
      console.log(
        `Notion sync complete: ${res.pagesCount} page(s), ${res.notionAudioCount} Notion audio file(s), ${res.totalRecordingsCount} total recordings.`
      );
    })
    .catch((err) => {
      console.error('Notion sync failed:', err.message);
      process.exit(1);
    });
}

module.exports = { syncFromNotion };
