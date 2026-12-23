const { fetchLiveNotionPages } = require('../lib/notion');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const data = await fetchLiveNotionPages();
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=60');
    res.statusCode = 200;
    res.end(JSON.stringify(data));
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err.message, pages: [] }));
  }
};
