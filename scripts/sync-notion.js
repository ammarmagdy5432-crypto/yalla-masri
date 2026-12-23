const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const NOTION_AUDIO_DIR = path.join(ROOT_DIR, 'public', 'recordings', 'notion');
const DRAFT_FILE = path.join(ROOT_DIR, 'admin', 'draft-lessons.json');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.webm', '.aac', '.flac']);
const ARABIC_RE = /[\u0600-\u06FF]/;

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
    process.env[key] = val;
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
  return String(str || 'lesson')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || `lesson-${Date.now()}`;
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
  let cursor;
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

// Parse a line like "word - كلمة - kelma" or "كلمة - kelma - word" into structured fields
function parsePhraseLine(line) {
  const trimmed = line.trim();
  const sepMatch = trimmed.split(/\s+[-–—|]\s+|\s*-\s*/);
  if (sepMatch.length >= 2) {
    const parts = sepMatch.map((p) => p.trim()).filter(Boolean);
    let ar = '';
    const nonArabic = [];
    for (const p of parts) {
      if (!ar && ARABIC_RE.test(p)) {
        ar = p;
      } else {
        nonArabic.push(p);
      }
    }
    return {
      type: 'entry',
      en: nonArabic[0] || '',
      ar: ar || (parts.length === 2 && !nonArabic[1] ? '' : ''),
      translit: nonArabic[1] || '',
      text: '',
      audioUrl: '',
      audioCaption: '',
    };
  }

  if (ARABIC_RE.test(trimmed)) {
    return { type: 'entry', en: '', ar: trimmed, translit: '', text: '', audioUrl: '', audioCaption: '' };
  }
  return { type: 'entry', en: trimmed, ar: '', translit: '', text: '', audioUrl: '', audioCaption: '' };
}

async function parseBlocksToItems(blocks, pageSlug, token, audioCounterRef) {
  const items = [];

  for (const block of blocks) {
    const type = block.type;

    if (type === 'heading_1' || type === 'heading_2' || type === 'heading_3') {
      const text = richTextToPlain(block[type]?.rich_text).trim();
      if (text) {
        items.push({ id: block.id, type: 'heading', en: text, ar: '', translit: '', text, audioUrl: '', audioCaption: '' });
      }
    } else if (type === 'paragraph' || type === 'bulleted_list_item' || type === 'numbered_list_item') {
      const rawText = richTextToPlain(block[type]?.rich_text);
      const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (let i = 0; i < lines.length; i++) {
        const parsed = parsePhraseLine(lines[i]);
        items.push({ id: `${block.id}-${i}`, ...parsed });
      }
    } else if (type === 'quote' || type === 'callout') {
      const text = richTextToPlain(block[type]?.rich_text).trim();
      if (text) {
        items.push({ id: block.id, type: 'note', en: '', ar: '', translit: '', text, audioUrl: '', audioCaption: '' });
      }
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

      // Pair audio directly with the previous entry if it doesn't have audio yet
      const prev = items[items.length - 1];
      if (prev && prev.type === 'entry' && !prev.audioUrl) {
        prev.audioUrl = saved.url;
        prev.audioCaption = caption;
      } else {
        items.push({
          id: block.id,
          type: 'entry',
          en: caption || 'Recorded Note',
          ar: '',
          translit: '',
          text: '',
          audioUrl: saved.url,
          audioCaption: caption,
        });
      }
    }
  }

  return items;
}

async function fetchNotionDrafts() {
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

  const rootBlocks = await getAllChildBlocks(rootPageId, token);
  const childPageBlocks = rootBlocks.filter((b) => b.type === 'child_page');

  const drafts = [];
  let totalAudio = 0;

  // Root page direct content (if any)
  const rootAudioCounter = { count: 0 };
  const rootDirectItems = await parseBlocksToItems(
    rootBlocks.filter((b) => b.type !== 'child_page'),
    'main-lesson',
    token,
    rootAudioCounter
  );
  if (rootDirectItems.length > 0) {
    const rootInfo = await notionFetch(`/pages/${rootPageId}`, token);
    const rootTitle = richTextToPlain(rootInfo.properties?.title?.title) || 'Main Lesson';
    totalAudio += rootAudioCounter.count;
    drafts.push({
      id: rootPageId,
      slug: slugify(rootTitle),
      title: rootTitle,
      targetPage: 'lessons',
      lastEdited: rootInfo.last_edited_time,
      items: rootDirectItems,
    });
  }

  // Child pages (each child page = 1 lesson file)
  for (const cp of childPageBlocks) {
    const pageInfo = await notionFetch(`/pages/${cp.id}`, token);
    const title =
      cp.child_page?.title ||
      richTextToPlain(pageInfo.properties?.title?.title) ||
      'Untitled Lesson';
    const pageSlug = slugify(title);
    const rawBlocks = await getAllChildBlocks(cp.id, token);
    const audioCounter = { count: 0 };
    const items = await parseBlocksToItems(rawBlocks, pageSlug, token, audioCounter);
    totalAudio += audioCounter.count;

    drafts.push({
      id: cp.id,
      slug: pageSlug,
      title,
      targetPage: 'lessons',
      lastEdited: pageInfo.last_edited_time,
      items,
    });
  }

  const payload = {
    fetchedAt: new Date().toISOString(),
    drafts,
  };
  fs.writeFileSync(DRAFT_FILE, JSON.stringify(payload, null, 2), 'utf8');

  return {
    pagesCount: drafts.length,
    notionAudioCount: totalAudio,
    fetchedAt: payload.fetchedAt,
    drafts,
  };
}

if (require.main === module) {
  fetchNotionDrafts()
    .then((res) => {
      console.log(
        `Fetched ${res.pagesCount} Notion lesson draft(s) and ${res.notionAudioCount} audio file(s) into admin/draft-lessons.json`
      );
    })
    .catch((err) => {
      console.error('Notion fetch failed:', err.message);
      process.exit(1);
    });
}

module.exports = { fetchNotionDrafts, DRAFT_FILE };
