const fs = require('fs');
const path = require('path');
const { fetchLiveNotionPages } = require('./notion');

module.exports = async function handler(req, res) {
  try {
    const recordings = [];

    // 1. Live audio blocks from Notion (always fresh URLs)
    const notionData = await fetchLiveNotionPages();
    for (const page of notionData.pages || []) {
      for (const block of page.blocks || []) {
        if (block.type === 'audio' && block.url) {
          recordings.push({
            id: `notion:${block.id}`,
            source: 'notion',
            url: block.url,
            title: block.caption || page.title || 'Notion Recording',
            category: page.title || 'Notion Lessons',
            level: 'All Levels',
            notes: `From Notion page: ${page.title}`,
            addedAt: page.lastEdited || notionData.syncedAt,
          });
        }
      }
    }

    // 2. Include any static manual recordings committed in public/data/recordings.json
    const staticFile = path.join(process.cwd(), 'public', 'data', 'recordings.json');
    if (fs.existsSync(staticFile)) {
      const staticJson = JSON.parse(fs.readFileSync(staticFile, 'utf8'));
      for (const rec of staticJson.recordings || []) {
        if (rec.source === 'manual') {
          recordings.push(rec);
        }
      }
    }

    recordings.sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt));
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=60');
    res.status(200).json({ recordings });
  } catch (err) {
    res.status(500).json({ error: err.message, recordings: [] });
  }
};
