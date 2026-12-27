/**
 * Platform-agnostic HTTP router shared across Tencent Cloud SCF,
 * Cloudflare Workers, and generic Node.js servers.
 */

import { PROVIDER_PRESETS } from './providers.js';
import { loadEnvAccounts } from './imapService.js';

export const MEVC_VERSION = '2.0.0';

function buildCorsHeaders(env = {}) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Token, Authorization',
    'Access-Control-Max-Age': '86400'
  };
}

function getHeader(headers = {}, name) {
  const target = name.toLowerCase();
  if (typeof headers.get === 'function') {
    return String(headers.get(target) || '');
  }
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] : String(v || '');
    }
  }
  return '';
}

function safeEqual(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  const len = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < len; i++) {
    diff |= (strA.charCodeAt(i) || 0) ^ (strB.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function verifyApiToken(headers, env = {}) {
  const secret = String(env.API_SECRET || '').trim();
  if (!secret) {
    return { authorized: true, authConfigured: false };
  }
  const tokenHeader = getHeader(headers, 'x-api-token').trim();
  const authHeader = getHeader(headers, 'authorization').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const provided = tokenHeader || bearer;
  return {
    authorized: Boolean(provided) && safeEqual(provided, secret),
    authConfigured: true
  };
}

export function normalizePath(rawPath = '/') {
  const withoutQuery = String(rawPath || '/').split('?')[0];
  const apiIdx = withoutQuery.indexOf('/api/');
  if (apiIdx !== -1) return withoutQuery.slice(apiIdx);
  if (withoutQuery.endsWith('/health')) return '/health';
  return withoutQuery || '/';
}

export function createRouter({ imapService, runtimeName = 'node' }) {
  return async function handleRequest({ method = 'GET', path = '/', headers = {}, body = '', env = {} }) {
    const corsHeaders = buildCorsHeaders(env);
    const upperMethod = String(method || 'GET').toUpperCase();
    const cleanPath = normalizePath(path);

    if (upperMethod === 'OPTIONS') {
      return { statusCode: 204, headers: corsHeaders, body: '' };
    }

    const json = (statusCode, payload) => ({
      statusCode,
      headers: corsHeaders,
      body: JSON.stringify(payload)
    });

    if (upperMethod === 'GET' && (cleanPath === '/' || cleanPath === '/health')) {
      const auth = verifyApiToken(headers, env);
      return json(200, {
        ok: true,
        service: 'mevc-backend',
        runtime: runtimeName,
        version: MEVC_VERSION,
        authConfigured: auth.authConfigured,
        tokenValid: auth.authorized,
        envAccountCount: loadEnvAccounts(env).length,
        timestamp: Date.now()
      });
    }

    if (upperMethod === 'GET' && cleanPath === '/api/providers') {
      return json(200, {
        ok: true,
        providers: PROVIDER_PRESETS
      });
    }

    const auth = verifyApiToken(headers, env);
    if (!auth.authorized) {
      return json(401, {
        ok: false,
        error: '鉴权失败：请在插件设置中填写与后端环境变量 API_SECRET 一致的访问令牌。'
      });
    }

    let parsedBody = {};
    if (body && typeof body === 'string') {
      try {
        parsedBody = JSON.parse(body);
      } catch {
        return json(400, { ok: false, error: '请求体不是有效的 JSON 格式' });
      }
    } else if (body && typeof body === 'object') {
      parsedBody = body;
    }

    if (upperMethod === 'POST' && cleanPath === '/api/test') {
      try {
        const account = parsedBody.account || parsedBody;
        const result = await imapService.testAccountConnection(account);
        return json(result.ok ? 200 : 400, result);
      } catch (err) {
        return json(400, { ok: false, error: err.message || '测试账号参数无效' });
      }
    }

    if (upperMethod === 'POST' && cleanPath === '/api/fetch-codes') {
      try {
        const result = await imapService.fetchCodesFromAllAccounts(
          parsedBody.accounts || [],
          {
            lookbackMinutes: parsedBody.lookbackMinutes,
            maxPerAccount: parsedBody.maxPerAccount,
            useEnvAccounts: parsedBody.useEnvAccounts,
            lastUids: parsedBody.lastUids,
            forceRefresh: Boolean(parsedBody.forceRefresh)
          },
          env
        );
        return json(200, result);
      } catch (err) {
        return json(500, { ok: false, error: err.message || '拉取验证码失败' });
      }
    }

    return json(404, { ok: false, error: `未知接口路径: ${upperMethod} ${cleanPath}` });
  };
}
