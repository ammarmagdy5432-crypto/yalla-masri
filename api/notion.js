const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.webm', '.aac', '.flac']);

function normalizeNotionId(rawId) {
  const cleaned = String(rawId || '').trim().replace(/-/g, '');
  const match = cleaned.match(/[0-9a-fA-F]{32}/);
  if (!match) return rawId;
  const hex = match[0];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function richTextToPlain(arr) {
  return Array.isArray(arr) ? arr.map((t) => t.plain_text || '').join('') : '';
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

function getFileUrl(fileObj) {
  if (!fileObj) return null;
  if (fileObj.type === 'file' && fileObj.file) return fileObj.file.url;
  if (fileObj.type === 'external' && fileObj.external) return fileObj.external.url;
  return null;
}

function parseBlocks(blocks) {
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
    } else if (type === 'audio' || type === 'file') {
      const fileObj = block[type];
      const url = getFileUrl(fileObj);
      if (!url) continue;
      if (type === 'file') {
        const cleanPath = new URL(url).pathname.toLowerCase();
        const hasAudioExt = [...AUDIO_EXTENSIONS].some((ext) => cleanPath.endsWith(ext));
        if (!hasAudioExt) continue;
      }
      parsed.push({
        id: block.id,
        type: 'audio',
        url,
        caption: richTextToPlain(fileObj?.caption) || fileObj?.name || '',
      });
    }
  }
  return parsed;
}

async function fetchLiveNotionPages() {
  const token = process.env.NOTION_TOKEN;
  const rawRootId = process.env.NOTION_ROOT_PAGE_ID;
  if (!token || !rawRootId) {
    return { configured: false, pages: [] };
  }

  const rootId = normalizeNotionId(rawRootId);
  const rootBlocks = await getAllChildBlocks(rootId, token);
  const childPages = rootBlocks.filter((b) => b.type === 'child_page');
  const pages = [];

  const rootDirect = parseBlocks(rootBlocks.filter((b) => b.type !== 'child_page'));
  if (rootDirect.length > 0) {
    const info = await notionFetch(`/pages/${rootId}`, token);
    pages.push({
      id: rootId,
      title: richTextToPlain(info.properties?.title?.title) || 'Overview',
      lastEdited: info.last_edited_time,
      blocks: rootDirect,
    });
  }

  for (const cp of childPages) {
    const [info, blocks] = await Promise.all([
      notionFetch(`/pages/${cp.id}`, token),
      getAllChildBlocks(cp.id, token),
    ]);
    pages.push({
      id: cp.id,
      title: cp.child_page?.title || richTextToPlain(info.properties?.title?.title) || 'Lesson',
      lastEdited: info.last_edited_time,
      blocks: parseBlocks(blocks),
    });
  }

  return {
    configured: true,
    syncedAt: new Date().toISOString(),
    pages,
  };
}

module.exports = async function handler(req, res) {
  try {
    const data = await fetchLiveNotionPages();
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=60');
    res.status(200).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message, pages: [] });
  }
};

module.exports.fetchLiveNotionPages = fetchLiveNotionPages;
