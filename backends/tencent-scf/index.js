import { handleRequest } from './server.js';

/**
 * Tencent Cloud SCF Event Function entry point (`index.main_handler`).
 * Compatible with SCF Function URL and API Gateway HTTP triggers.
 */
export async function main_handler(event = {}) {
  const method =
    event.httpMethod ||
    (event.requestContext && event.requestContext.http && event.requestContext.http.method) ||
    'GET';

  const path =
    event.path ||
    event.rawPath ||
    (event.requestContext && event.requestContext.http && event.requestContext.http.path) ||
    '/';

  const headers = event.headers || {};
  let body = event.body || '';
  if (event.isBase64Encoded && typeof body === 'string') {
    body = Buffer.from(body, 'base64').toString('utf8');
  }

  const res = await handleRequest({ method, path, headers, body, env: process.env });
  return {
    isBase64Encoded: false,
    statusCode: res.statusCode,
    headers: res.headers,
    body: res.body
  };
}
