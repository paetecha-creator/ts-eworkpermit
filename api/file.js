/**
 * Vercel Serverless Function: GET /api/file?id=DOC-...&mode=download|view
 * Streams files stored in chunked Firestore documents.
 */
const { getStoredFile } = require('../lib/db');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  try {
    const urlObj = new URL(req.url, 'http://localhost');
    const id = (req.query && req.query.id) || urlObj.searchParams.get('id') || '';
    const mode = (req.query && req.query.mode) || urlObj.searchParams.get('mode') || 'view';

    if (!id) {
      res.statusCode = 400;
      res.end('Missing file id');
      return;
    }

    const file = await getStoredFile(id);
    if (!file) {
      res.statusCode = 404;
      res.end('File not found');
      return;
    }

    if (file.redirect) {
      res.statusCode = 302;
      res.setHeader('Location', file.redirect);
      res.end();
      return;
    }

    const disposition = mode === 'download' ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(file.fileName).replace(/['()]/g, escape);
    const fallbackName = file.fileName.replace(/[^\x20-\x7E]/g, '_') || 'document';

    res.statusCode = 200;
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disposition}; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.end(file.buffer);
  } catch (err) {
    console.error('[API /api/file error]', err);
    res.statusCode = 500;
    res.end('Error serving file: ' + (err && err.message ? err.message : String(err)));
  }
};
