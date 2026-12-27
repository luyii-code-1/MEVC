/**
 * Cross-runtime IMAP service (Node.js 20+, Tencent Cloud SCF, Cloudflare Workers).
 * Uses Web Crypto SHA-1 and injectable `transportFactory` + `ImapFlow` + `PostalMime`
 * so zero Node-only built-ins are required at runtime.
 */

import { resolveAccountConfig } from './providers.js';
import { extractOtpFromEmail } from './otpExtractor.js';

const hotCache = new Map();

async function sha1Hex16(input) {
  const bytes = new TextEncoder().encode(String(input || ''));
  const digest = await globalThis.crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

export function buildHotCacheKey(mergedAccounts, options = {}) {
  const accPart = mergedAccounts
    .map((a) => String(a.email || '').trim().toLowerCase())
    .sort()
    .join(',');
  const lastUids = options.lastUids && typeof options.lastUids === 'object' ? options.lastUids : {};
  const uidPart = mergedAccounts
    .map((a) => {
      const em = String(a.email || '').trim().toLowerCase();
      return `${em}:${Number(lastUids[em] || lastUids[a.email] || 0)}`;
    })
    .sort()
    .join(',');
  return `${accPart}|${uidPart}|${Number(options.lookbackMinutes) || 30}|${Number(options.maxPerAccount) || 12}`;
}

export function clearHotCache() {
  hotCache.clear();
}

export function diagnoseImapError(err, cfg) {
  const raw = [err && err.responseText, err && err.message, err && err.code]
    .filter(Boolean)
    .join(' | ');

  if (/unsafe login/i.test(raw)) {
    return `网易邮箱拒绝登录 (Unsafe Login)：请确认已开启 IMAP 并使用客户端授权码（${cfg.host}）`;
  }
  if (/AUTHENTICATIONFAILED|Invalid credentials|login fail|authorize code|bad username/i.test(raw)) {
    if (cfg.provider === 'gmail') {
      return 'Gmail 认证失败：请确认使用 16 位「应用专用密码」（非 Google 登录密码），且已在账号中开启两步验证。';
    }
    if (cfg.provider === 'qq') {
      return 'QQ 邮箱认证失败：请确认已开启 IMAP 服务并填写 16 位授权码（非 QQ 密码）。';
    }
    if (cfg.provider.startsWith('netease')) {
      return '网易邮箱认证失败：请确认已开启 IMAP 服务并填写客户端授权密码（非邮箱登录密码）。';
    }
    return `邮箱认证失败：请检查账号与授权码/密码是否正确（${raw}）`;
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ECONNRESET|Timeout/i.test(raw)) {
    if (cfg.provider === 'gmail') {
      return '连接 Gmail 超时：若后端部署在中国大陆地域，无法直连 imap.gmail.com，请改用海外地域或 Cloudflare Worker。';
    }
    return `无法连接到 ${cfg.host}:${cfg.port}（网络超时或端口不可达）`;
  }
  return raw || '未知 IMAP 连接错误';
}

function createClient(ImapFlow, cfg, runtime = {}, timeoutMs = 12000) {
  const opts = {
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.username,
      pass: cfg.password
    },
    logger: false,
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs
  };
  if (typeof runtime.createTransport === 'function') {
    opts.transport = runtime.createTransport();
  }
  return new ImapFlow(opts);
}

async function connectAndPrepare(client, cfg) {
  await client.connect();
  if (cfg.requireImapId) {
    try {
      await client.id({
        name: 'MEVC',
        version: '2.0.0',
        vendor: 'MEVC'
      });
    } catch {
      // Proceed gracefully if server rejects or ignores ID
    }
  }
}

async function safeLogout(client) {
  try {
    await client.logout();
  } catch {
    try {
      client.close();
    } catch {
      // ignore
    }
  }
}

export function loadEnvAccounts(env = {}) {
  const raw = env.MAIL_ACCOUNTS_JSON;
  if (!raw || !String(raw).trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((a) => a && a.enabled !== false) : [];
  } catch {
    return [];
  }
}

export function createImapService({ ImapFlow, parseMime, createTransport, env = {} }) {
  const runtime = { createTransport };

  async function testAccountConnection(rawAccount) {
    const cfg = resolveAccountConfig(rawAccount);
    const client = createClient(ImapFlow, cfg, runtime, 12000);
    const start = Date.now();
    try {
      await connectAndPrepare(client, cfg);
      const lock = await client.getMailboxLock(cfg.mailbox);
      let exists = 0;
      try {
        exists = client.mailbox ? Number(client.mailbox.exists || 0) : 0;
      } finally {
        lock.release();
      }
      return {
        ok: true,
        email: cfg.email,
        provider: cfg.provider,
        providerName: cfg.providerName,
        mailbox: cfg.mailbox,
        messageCount: exists,
        latencyMs: Date.now() - start
      };
    } catch (err) {
      return {
        ok: false,
        email: cfg.email,
        provider: cfg.provider,
        providerName: cfg.providerName,
        error: diagnoseImapError(err, cfg),
        latencyMs: Date.now() - start
      };
    } finally {
      await safeLogout(client);
    }
  }

  async function fetchCodesFromAccount(rawAccount, options = {}) {
    const cfg = resolveAccountConfig(rawAccount);
    const lookbackMinutes = Math.min(Math.max(Number(options.lookbackMinutes) || 30, 1), 1440);
    const maxMessages = Math.min(Math.max(Number(options.maxPerAccount) || 12, 1), 40);
    const cutoffMs = Date.now() - lookbackMinutes * 60 * 1000;

    const lastUids = options.lastUids && typeof options.lastUids === 'object' ? options.lastUids : {};
    const emailLower = cfg.email.toLowerCase();
    const prevLastUid = options.forceRefresh
      ? 0
      : Math.max(0, Number(lastUids[emailLower] || lastUids[cfg.email] || 0));

    const client = createClient(ImapFlow, cfg, runtime, 14000);
    const start = Date.now();
    const codes = [];

    try {
      await connectAndPrepare(client, cfg);
      const lock = await client.getMailboxLock(cfg.mailbox);

      try {
        const total = client.mailbox ? Number(client.mailbox.exists || 0) : 0;
        const uidNext = client.mailbox ? Number(client.mailbox.uidNext || 0) : 0;

        if (total === 0) {
          return {
            status: {
              accountId: cfg.id,
              email: cfg.email,
              label: cfg.label,
              provider: cfg.provider,
              providerName: cfg.providerName,
              ok: true,
              scanned: 0,
              found: 0,
              skipped: 'empty',
              lastUid: prevLastUid,
              latencyMs: Date.now() - start
            },
            codes
          };
        }

        if (prevLastUid > 0 && uidNext > 0 && uidNext <= prevLastUid + 1) {
          return {
            status: {
              accountId: cfg.id,
              email: cfg.email,
              label: cfg.label,
              provider: cfg.provider,
              providerName: cfg.providerName,
              ok: true,
              scanned: 0,
              found: 0,
              skipped: 'up_to_date',
              lastUid: prevLastUid,
              latencyMs: Date.now() - start
            },
            codes
          };
        }

        const rangeStart = Math.max(1, total - maxMessages + 1);
        const seqRange = `${rangeStart}:${total}`;
        const recentMessages = [];
        let maxSeenUid = prevLastUid;

        for await (const msg of client.fetch(seqRange, {
          uid: true,
          envelope: true,
          internalDate: true
        })) {
          const uid = Number(msg.uid || 0);
          if (uid > maxSeenUid) maxSeenUid = uid;
          if (prevLastUid > 0 && uid <= prevLastUid) continue;

          const msgDate = msg.internalDate
            ? new Date(msg.internalDate).getTime()
            : msg.envelope && msg.envelope.date
              ? new Date(msg.envelope.date).getTime()
              : Date.now();

          if (Number.isFinite(msgDate) && msgDate >= cutoffMs) {
            recentMessages.push({
              uid,
              dateMs: msgDate,
              envelope: msg.envelope
            });
          }
        }

        recentMessages.sort((a, b) => b.dateMs - a.dateMs);

        if (recentMessages.length > 0) {
          const uidList = recentMessages.map((m) => m.uid);
          for await (const msg of client.fetch(
            uidList,
            { uid: true, envelope: true, internalDate: true, source: true },
            { uid: true }
          )) {
            const parsed = await parseMime(msg.source);
            const fromName = parsed.fromName || '';
            const fromAddress = parsed.fromAddress || '';
            const subject = String(parsed.subject || (msg.envelope && msg.envelope.subject) || '').trim();

            const extracted = extractOtpFromEmail({
              subject,
              text: parsed.text || '',
              html: parsed.html || '',
              fromName,
              fromAddress
            });
            if (!extracted) continue;

            const receivedAt = (
              parsed.date ||
              msg.internalDate ||
              (msg.envelope && msg.envelope.date) ||
              new Date()
            ).getTime();

            const id = await sha1Hex16(`${cfg.email}|${msg.uid}|${extracted.code}`);

            codes.push({
              id,
              code: extracted.code,
              confidence: extracted.confidence,
              serviceName: extracted.serviceName,
              subject: subject || '(无主题)',
              senderName: fromName || fromAddress || '未知发件人',
              senderAddress: fromAddress,
              snippet: extracted.snippet,
              accountId: cfg.id,
              accountLabel: cfg.label,
              accountEmail: cfg.email,
              provider: cfg.provider,
              providerName: cfg.providerName,
              receivedAt,
              expiresInSeconds: extracted.expiresInSeconds,
              expiresAt: receivedAt + extracted.expiresInSeconds * 1000
            });
          }
        }

        return {
          status: {
            accountId: cfg.id,
            email: cfg.email,
            label: cfg.label,
            provider: cfg.provider,
            providerName: cfg.providerName,
            ok: true,
            scanned: recentMessages.length,
            found: codes.length,
            lastUid: maxSeenUid,
            latencyMs: Date.now() - start
          },
          codes
        };
      } finally {
        lock.release();
      }
    } catch (err) {
      return {
        status: {
          accountId: cfg.id,
          email: cfg.email,
          label: cfg.label,
          provider: cfg.provider,
          providerName: cfg.providerName,
          ok: false,
          scanned: 0,
          found: 0,
          lastUid: prevLastUid,
          error: diagnoseImapError(err, cfg),
          latencyMs: Date.now() - start
        },
        codes: []
      };
    } finally {
      await safeLogout(client);
    }
  }

  async function fetchCodesFromAllAccounts(requestAccounts = [], options = {}, runtimeEnv = env) {
    const hotCacheTtlMs = Math.max(0, Number(runtimeEnv.HOT_CACHE_TTL_MS ?? 8000));
    const envAccounts = options.useEnvAccounts !== false ? loadEnvAccounts(runtimeEnv) : [];
    const merged = [];
    const seenEmails = new Set();

    for (const acc of [...(Array.isArray(requestAccounts) ? requestAccounts : []), ...envAccounts]) {
      if (!acc || acc.enabled === false) continue;
      const key = String(acc.email || '').trim().toLowerCase();
      if (!key || seenEmails.has(key)) continue;
      seenEmails.add(key);
      merged.push(acc);
    }

    if (merged.length === 0) {
      return {
        ok: true,
        codes: [],
        accountStatuses: [],
        cached: false,
        fetchedAt: Date.now()
      };
    }

    const useCache = hotCacheTtlMs > 0 && !options.forceRefresh;
    const cacheKey = useCache ? buildHotCacheKey(merged, options) : '';
    if (useCache) {
      const hit = hotCache.get(cacheKey);
      if (hit && Date.now() - hit.cachedAt < hotCacheTtlMs) {
        return {
          ...hit.payload,
          cached: true,
          cacheAgeMs: Date.now() - hit.cachedAt
        };
      }
    }

    const results = await Promise.all(
      merged.map((acc) => fetchCodesFromAccount(acc, options))
    );

    const allCodes = [];
    const accountStatuses = [];
    for (const r of results) {
      accountStatuses.push(r.status);
      allCodes.push(...r.codes);
    }

    allCodes.sort((a, b) => b.receivedAt - a.receivedAt);

    const payload = {
      ok: true,
      codes: allCodes,
      accountStatuses,
      cached: false,
      fetchedAt: Date.now()
    };

    if (useCache && accountStatuses.every((st) => st.ok)) {
      hotCache.set(cacheKey, { cachedAt: Date.now(), payload });
      if (hotCache.size > 32) {
        const oldestKey = hotCache.keys().next().value;
        hotCache.delete(oldestKey);
      }
    }

    return payload;
  }

  return {
    testAccountConnection,
    fetchCodesFromAccount,
    fetchCodesFromAllAccounts
  };
}
