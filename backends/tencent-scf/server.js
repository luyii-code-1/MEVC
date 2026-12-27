import http from 'node:http';
import { ImapFlow } from 'imapflow';
import { createImapService } from './core/imapService.js';
import { parseMime } from './core/mimeParser.js';
import { createRouter } from './core/router.js';

const PORT = Number(process.env.PORT || 9000);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY_BYTES = 256 * 1024;

const imapService = createImapService({
  ImapFlow,
  parseMime,
  env: process.env
});

export const handleRequest = createRouter({
  imapService,
  runtimeName: 'tencent-scf'
});

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : '';
      const result = await handleRequest({
        method: req.method,
        path: req.url || '/',
        headers: req.headers,
        body,
        env: process.env
      });
      res.writeHead(result.statusCode, result.headers);
      res.end(result.body);
    } catch (err) {
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': process.env.ALLOWED_ORIGIN || '*'
      });
      res.end(JSON.stringify({ ok: false, error: err.message || 'Internal Server Error' }));
    }
  });
}

const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === process.argv[1];
if (isDirectRun) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`[MEVC Tencent SCF Web Server] Listening on http://${HOST}:${PORT}`);
  });
}
