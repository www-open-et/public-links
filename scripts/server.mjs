import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createLink } from './links.mjs';

if (!process.env.API_TOKEN || process.env.API_TOKEN.length < 32) throw new Error('Set API_TOKEN to a random secret of at least 32 characters');
const hash = value => createHash('sha256').update(value).digest();
const expected = hash(`Bearer ${process.env.API_TOKEN}`);
let queue = Promise.resolve();
const reply = (res, status, body) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));

const server = createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') return reply(res, 200, { ok: true });
  if (req.url !== '/v1/links' || req.method !== 'POST') return reply(res, 404, { error: 'Not found' });
  if (!timingSafeEqual(hash(req.headers.authorization || ''), expected)) return reply(res, 401, { error: 'Unauthorized' });
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) return reply(res, 415, { error: 'Send application/json' });
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) { reply(res, 413, { error: 'Body exceeds 8 KB' }); return; }
      chunks.push(chunk);
    }
    let input;
    try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return reply(res, 400, { error: 'Invalid JSON' }); }
    const task = queue.then(() => createLink(input));
    queue = task.catch(() => {});
    const result = await task;
    reply(res, result.duplicate ? 200 : 201, result);
  } catch (error) {
    console.error(error.message);
    reply(res, 400, { error: 'Creation failed. Check input, repository state and service logs.' });
  }
});
server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1', () => {
  console.log(`Git link service listening on ${process.env.HOST || '127.0.0.1'}:${server.address().port}`);
});
