// Stand-in for every outside service during write tests (Paymob, Meta, Telegram, Bosta, email), so nothing real is
// ever called. Each request is kept in memory; GET /__log returns them, POST /__reset clears them.
// Emails arrive at POST /__mail as {to, subject, html, text} (from the Worker, or from PHP via sendmail-stub.mjs).
// Usage: node mock.mjs [port]
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8098);
let log = [];
let n = 0;

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  const url = new URL(req.url, 'http://mock');
  const reply = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

  if (url.pathname === '/__log') return reply(200, log);
  if (url.pathname === '/__reset') { log = []; n = 0; return reply(200, { ok: true }); }
  if (url.pathname === '/__mail') { log.push({ kind: 'mail', ...JSON.parse(raw) }); return reply(200, { ok: true }); }

  let body = raw;
  try { body = JSON.parse(raw); } catch {
    if ((req.headers['content-type'] ?? '').includes('urlencoded')) body = Object.fromEntries(new URLSearchParams(raw));
  }
  log.push({ kind: 'http', method: req.method, path: url.pathname + url.search, auth: req.headers.authorization ?? '', body });

  // Paymob: a payment intention.
  if (url.pathname === '/v1/intention/') return reply(201, { client_secret: 'mock_cs_' + (++n), id: 'pi_mock_' + n });
  // Meta Conversions API.
  if (/\/events$/.test(url.pathname)) return reply(200, { events_received: Array.isArray(body?.data) ? body.data.length : 1 });
  // Bosta.
  if (url.pathname === '/bosta/pickup-locations') return reply(200, { success: true, data: { list: [{ _id: 'loc1', locationName: 'MQR warehouse', isDefault: true, address: { city: { name: 'Giza' } } }] } });
  if (url.pathname === '/bosta/deliveries' && req.method === 'POST') { n++; return reply(201, { success: true, data: { _id: 'bosta' + n, trackingNumber: 'TRK' + (1000 + n), state: { code: 10 } } }); }
  if (url.pathname.startsWith('/bosta/deliveries/business/') && url.pathname.endsWith('/terminate')) return reply(200, { success: true });
  if (url.pathname.startsWith('/bosta/deliveries/business/')) return reply(200, { success: true, data: { trackingNumber: url.pathname.split('/').pop(), state: { code: 24 } } });
  if (url.pathname === '/bosta/deliveries/mass-awb') return reply(200, { success: true, data: Buffer.from('%PDF-1.4 mock waybill').toString('base64') });
  // Telegram Bot API.
  if (/^\/bot[^/]+\/getMe$/.test(url.pathname)) return reply(200, { ok: true, result: { id: 42, is_bot: true, username: 'wts_test_bot' } });
  if (url.pathname.startsWith('/bot')) return reply(200, { ok: true, result: { message_id: ++n } });
  // Claude (Messages API): a short JSON answer, like the shop's assistant gives.
  if (url.pathname === '/v1/messages') {
    const last = JSON.stringify(body?.messages?.at(-1)?.content ?? '');
    const handover = /شكوى|complaint/.test(last);
    return reply(200, { id: 'msg_mock_' + (++n), type: 'message', role: 'assistant', model: body?.model ?? 'claude-haiku-5-5', stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify({ reply: handover ? 'حد من الفريق هيرد عليك حالًا 🙏' : 'الستاند أكريليك ومناسب جوه المحل 👌', handover, product_id: handover ? '' : 'nfc-qr-stand' }) }],
      usage: { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 1100 } });
  }
  // WhatsApp Cloud API and the Messenger Platform (Graph API).
  let g;
  if ((g = url.pathname.match(/^\/v[\d.]+\/(\d+)\/messages$/)) && req.method === 'POST') {
    if (body?.messaging_product === 'whatsapp') return reply(200, body.status ? { success: true } : { messaging_product: 'whatsapp', messages: [{ id: 'wamid.OUT' + (++n) }] });
    return reply(200, body?.sender_action ? { recipient_id: body?.recipient?.id } : { recipient_id: body?.recipient?.id, message_id: 'mid.OUT' + (++n) });
  }
  if (/^\/v[\d.]+\/\d+\/media$/.test(url.pathname) && req.method === 'POST') return reply(200, { id: 'media' + (++n) });
  if ((g = url.pathname.match(/^\/v[\d.]+\/(\d+)\/message_templates$/))) {
    if (req.method === 'POST') return reply(200, { id: 'tpl' + (++n), status: 'PENDING', category: body?.category });
    return reply(200, { data: [{ name: 'wts_follow_up', language: 'ar', status: 'APPROVED', category: 'MARKETING' }, { name: 'wts_order_shipped', language: 'ar', status: 'APPROVED', category: 'UTILITY' }] });
  }
  if (/^\/v[\d.]+\/\d+\/subscribed_apps$/.test(url.pathname)) return reply(200, req.method === 'POST' ? { success: true } : { data: [{ id: '777', subscribed_fields: ['messages'] }] });
  if (/^\/v[\d.]+\/\d+$/.test(url.pathname) && url.searchParams.get('fields') === 'access_token') return reply(200, { access_token: 'page-own-' + url.pathname.split('/').pop(), id: url.pathname.split('/').pop() });
  if (/^\/v[\d.]+\/PSID\d+$/.test(url.pathname)) return reply(200, { first_name: 'Sara', last_name: 'Messenger', id: url.pathname.split('/').pop() });
  if (/^\/v[\d.]+\/IGSID\d+$/.test(url.pathname)) return reply(200, { name: 'Insta Person', username: 'insta.person', id: url.pathname.split('/').pop() });
  return reply(200, { ok: true });
}).listen(port, '127.0.0.1', () => console.log('mock on', port));
