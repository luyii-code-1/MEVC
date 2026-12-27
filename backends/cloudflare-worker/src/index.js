import { connect } from 'cloudflare:sockets';
import { ImapFlow, createSocketsTransport } from 'imapflow';
import { createImapService } from '../../core/imapService.js';
import { parseMime } from '../../core/mimeParser.js';
import { createRouter } from '../../core/router.js';

/**
 * Cloudflare Worker adapter for MEVC.
 * Connects directly to IMAP servers over `cloudflare:sockets` via ImapFlow v2.15+.
 */
export default {
  async fetch(request, env) {
    const imapService = createImapService({
      ImapFlow,
      parseMime,
      createTransport: () => createSocketsTransport(connect),
      env
    });

    const handleRequest = createRouter({
      imapService,
      runtimeName: 'cloudflare-worker'
    });

    const url = new URL(request.url);
    const body =
      request.method === 'POST' || request.method === 'PUT'
        ? await request.text()
        : '';

    const res = await handleRequest({
      method: request.method,
      path: url.pathname,
      headers: request.headers,
      body,
      env
    });

    return new Response(res.body, {
      status: res.statusCode,
      headers: res.headers
    });
  }
};
