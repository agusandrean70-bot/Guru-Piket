// Vercel Serverless Function: jembatan aman antara browser dan Google Apps Script.
// Secret (API_SHARED_SECRET) hanya ada di server Vercel, tidak pernah dikirim ke browser.
const ALLOWED = new Set(['getDashboardData', 'getAttendanceStatus', 'saveAttendanceQuick', 'saveAttendanceByName']);

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan.' });

  const { GAS_URL, API_SHARED_SECRET, APP_PIN } = process.env;
  if (!GAS_URL || !API_SHARED_SECRET) {
    return res.status(500).json({ ok: false, error: 'Environment variable GAS_URL / API_SHARED_SECRET belum diisi di Vercel.' });
  }
  // PIN opsional: bila APP_PIN diisi, semua permintaan wajib menyertakannya.
  if (APP_PIN && String(req.headers['x-app-pin'] || '') !== String(APP_PIN)) {
    return res.status(401).json({ ok: false, error: 'PIN salah.', needPin: true });
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const action = String(body.action || '');
  if (!ALLOWED.has(action)) return res.status(400).json({ ok: false, error: 'Action tidak diizinkan.' });
  const args = Array.isArray(body.args) ? body.args : [];

  try {
    const r = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: API_SHARED_SECRET, action, args }),
      redirect: 'follow'
    });
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); }
    catch (e) {
      return res.status(502).json({ ok: false, error: 'Respons Apps Script bukan JSON. Pastikan deployment Web App = "Anyone" dan URL /exec benar.' });
    }
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({ ok: false, error: 'Gagal menghubungi Apps Script: ' + (err && err.message ? err.message : err) });
  }
};
