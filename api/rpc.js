/**
 * Vercel Serverless Function: POST /api/rpc
 * Replaces Google Apps Script google.script.run RPC calls.
 */
const { dispatchRpc } = require('../lib/db');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed. Use POST.' }));
    return;
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      body = body ? JSON.parse(body) : {};
    } else if (!body || typeof body !== 'object') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? JSON.parse(raw) : {};
    }

    const fn = String(body.fn || '').trim();
    const args = Array.isArray(body.args) ? body.args : [];

    if (!fn) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Missing RPC function name' }));
      return;
    }

    const result = await dispatchRpc(fn, args);
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, result }));
  } catch (err) {
    console.error('[API /api/rpc error]', err);
    const message = err && err.message ? err.message : String(err || 'Internal Server Error');
    res.statusCode = 400;
    res.end(JSON.stringify({ ok: false, error: message }));
  }
};
