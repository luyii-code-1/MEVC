import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractOtpFromEmail, extractExpiresInSeconds } from '../core/otpExtractor.js';
import { buildHotCacheKey } from '../core/imapService.js';
import { createRouter } from '../core/router.js';
import { PROVIDER_PRESETS, inferProviderByEmail, resolveAccountConfig } from '../core/providers.js';

describe('MEVC Core - OTP Extractor', () => {
  it('extracts Chinese verification code from QQ/NetEase style email', () => {
    const res = extractOtpFromEmail({
      subject: '【阿里云】邮箱安全验证通知',
      fromName: '阿里云',
      fromAddress: 'noreply@notice.aliyun.com',
      text: '尊敬的用户您好，您正在进行登录操作，本次验证码为：839204，5分钟内有效，请勿泄露给他人。订单号：202612269988。'
    });
    assert.ok(res);
    assert.equal(res.code, '839204');
    assert.equal(res.expiresInSeconds, 300);
    assert.equal(res.serviceName, '阿里云');
  });

  it('extracts English standalone HTML verification code', () => {
    const res = extractOtpFromEmail({
      subject: '[GitHub] Please verify your device',
      fromName: 'GitHub',
      fromAddress: 'noreply@github.com',
      html: `
        <html><head><style>.code { color: #123456; font-size: 24px; }</style></head>
        <body>
          <p>Hey there, a sign in attempt requires further verification.</p>
          <p>Your verification code:</p>
          <div class="code">482910</div>
          <p>This code expires in 15 minutes.</p>
        </body></html>
      `
    });
    assert.ok(res);
    assert.equal(res.code, '482910');
    assert.equal(res.expiresInSeconds, 900);
    assert.equal(res.serviceName, 'GitHub');
  });

  it('extracts hyphenated 6-digit code and strips hyphen cleanly', () => {
    const res = extractOtpFromEmail({
      subject: 'Your OpenAI login code is 719-304',
      fromName: 'OpenAI',
      fromAddress: 'noreply@tm.openai.com',
      text: 'Use 719-304 to finish signing in. Valid for 10 minutes.'
    });
    assert.ok(res);
    assert.equal(res.code, '719304');
    assert.equal(res.expiresInSeconds, 600);
    assert.equal(res.serviceName, 'OpenAI');
  });

  it('extracts reverse-order Chinese and English OTP phrasing', () => {
    const zh = extractOtpFromEmail({
      subject: '登录验证',
      fromAddress: 'no-reply@bilibili.com',
      text: '502841 是您的登录验证码，10 分钟内有效。'
    });
    assert.ok(zh);
    assert.equal(zh.code, '502841');
    assert.equal(zh.serviceName, 'Bilibili');

    const en = extractOtpFromEmail({
      subject: 'Sign-in verification',
      fromAddress: 'security@discord.com',
      text: '940182 is your Discord verification code.'
    });
    assert.ok(en);
    assert.equal(en.code, '940182');
    assert.equal(en.serviceName, 'Discord');
  });

  it('extracts alphanumeric Steam Guard style OTP near keyword', () => {
    const res = extractOtpFromEmail({
      subject: 'Your Steam account: Access from new computer',
      fromName: 'Steam Support',
      fromAddress: 'noreply@steampowered.com',
      text: 'Here is the Steam Guard verification code you need to login: K7P4M9'
    });
    assert.ok(res);
    assert.equal(res.code, 'K7P4M9');
  });

  it('avoids false positives from order/marketing emails', () => {
    const res = extractOtpFromEmail({
      subject: '您的快递已发货 - 订单号 884920',
      fromName: '京东商城',
      fromAddress: 'order@jd.com',
      text: '您好，您的订单号 884920 已于 2026-12-26 14:30:00 发出，总金额 1299 元，客服热线 400-6065500。'
    });
    assert.equal(res, null);
  });

  it('parses expiry duration fallbacks properly', () => {
    assert.equal(extractExpiresInSeconds('请在3分钟内完成输入'), 180);
    assert.equal(extractExpiresInSeconds('Valid for 20 mins'), 1200);
    assert.equal(extractExpiresInSeconds('1小时内有效'), 3600);
    assert.equal(extractExpiresInSeconds('No expiry mentioned'), 600);
  });
});

describe('MEVC Core - Providers, Cache Key & Router', () => {
  it('resolves NetEase Lingxi preset with requireImapId=true', () => {
    assert.ok(PROVIDER_PRESETS.neteaseLingxi);
    const cfg = resolveAccountConfig({
      provider: 'neteaseLingxi',
      email: 'user@example.com',
      password: 'mock-auth-code'
    });
    assert.equal(cfg.host, 'imaphz.qiye.163.com');
    assert.equal(cfg.port, 993);
    assert.equal(cfg.requireImapId, true);
    assert.equal(inferProviderByEmail('someone@163.com'), 'netease163');
  });

  it('builds deterministic hot-cache keys sensitive to lastUids', () => {
    const accs = [{ email: 'b@example.com' }, { email: 'a@example.com' }];
    const k1 = buildHotCacheKey(accs, { lookbackMinutes: 30, maxPerAccount: 12, lastUids: { 'a@example.com': 10 } });
    const k2 = buildHotCacheKey([...accs].reverse(), { lookbackMinutes: 30, maxPerAccount: 12, lastUids: { 'a@example.com': 10 } });
    const k3 = buildHotCacheKey(accs, { lookbackMinutes: 30, maxPerAccount: 12, lastUids: { 'a@example.com': 11 } });
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);
  });

  it('enforces API_SECRET auth and supports Headers instances (Workers + Node)', async () => {
    const mockImap = {
      async testAccountConnection() {
        return { ok: true };
      },
      async fetchCodesFromAllAccounts() {
        return { ok: true, codes: [], accountStatuses: [], cached: false, fetchedAt: Date.now() };
      }
    };
    const handleRequest = createRouter({ imapService: mockImap, runtimeName: 'cloudflare-worker' });
    const env = { API_SECRET: 'test-secret-token' };

    const health = await handleRequest({ method: 'GET', path: '/health', headers: new Headers(), env });
    assert.equal(health.statusCode, 200);
    const healthJson = JSON.parse(health.body);
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.runtime, 'cloudflare-worker');
    assert.equal(healthJson.tokenValid, false);

    const unauth = await handleRequest({
      method: 'POST',
      path: '/api/fetch-codes',
      headers: new Headers(),
      body: JSON.stringify({ accounts: [] }),
      env
    });
    assert.equal(unauth.statusCode, 401);

    const authed = await handleRequest({
      method: 'POST',
      path: '/release/api/fetch-codes',
      headers: new Headers({ 'X-API-Token': 'test-secret-token' }),
      body: JSON.stringify({ accounts: [] }),
      env
    });
    assert.equal(authed.statusCode, 200);
    const authedJson = JSON.parse(authed.body);
    assert.equal(authedJson.ok, true);
    assert.deepEqual(authedJson.codes, []);
  });
});
