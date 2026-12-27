/**
 * High-precision bilingual (Chinese + English) email OTP / verification code extractor.
 * Pure cross-runtime ESM (Node.js, Tencent Cloud SCF, Cloudflare Workers).
 */

const OTP_CONTEXT_RE =
  /(验证码|校验码|动态码|安全码|登录码|登陆码|确认码|激活码|授权码|短信码|一次性密码|一次性代码|口令|verification\s*code|verify\s*code|security\s*code|login\s*code|sign[\s-]*in\s*code|auth(?:entication)?\s*code|confirm(?:ation)?\s*code|one[\s-]*time\s*(?:password|passcode|code)|passcode|otp\b|2fa\b|pin\s*code|code\s*(?:is|:|：))/i;

const NEGATIVE_NEARBY_RE =
  /(订单号|运单号|快递单号|流水号|发票号|工单号|编号|客服电话|热线|邮编|order\s*(?:id|#|number)|invoice\s*(?:id|#|number)|ticket\s*(?:id|#|number)|tracking\s*(?:id|#|number)|zip\s*code|postal\s*code|phone|tel|fax|ext\.?)/i;

const GENERIC_SENDER_NAMES = new Set([
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'notification',
  'notifications',
  'notify',
  'service',
  'support',
  'mail',
  'mailer',
  'account',
  'accounts',
  'security',
  'verify',
  'verification',
  'info',
  'team',
  'system',
  'admin',
  'alert',
  'alerts'
]);

export function htmlToText(html = '') {
  if (!html) return '';
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/td)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : ' ';
    });
}

function sanitizeForCodeSearch(raw = '') {
  return String(raw)
    .replace(/https?:\/\/[^\s<>")]+/gi, ' ')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ')
    .replace(/#[0-9a-fA-F]{3,8}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}[日]?\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/\b\d{3,4}-\d{7,8}\b/g, ' ')
    .replace(/\b1[3-9]\d{9}\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:px|pt|em|rem|%|ms|kb|mb|gb|元|美元|USD|CNY|RMB)\b/gi, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r/g, '\n');
}

function normalizeCandidate(raw) {
  return String(raw || '').replace(/[\s-]+/g, '').trim();
}

function isLikelyYear(code) {
  return /^(?:19\d{2}|20[0-3]\d)$/.test(code);
}

function isBadAlphanumeric(code) {
  if (!/\d/.test(code)) return true;
  if (/^[a-z]+$/.test(code)) return true;
  const digits = (code.match(/\d/g) || []).length;
  if (digits < 2) return true;
  if (/^(?:utf8|sha256|md5|http2|h264|mp4|v\d+)$/i.test(code)) return true;
  return false;
}

export function extractExpiresInSeconds(text = '') {
  const s = String(text);
  const zhMin = s.match(/(\d{1,3})\s*分钟(?:内)?(?:有效|过期|失效|使用)?/);
  if (zhMin) {
    const mins = Number(zhMin[1]);
    if (mins >= 1 && mins <= 180) return mins * 60;
  }
  const zhHour = s.match(/(\d{1,2})\s*(?:个)?小时(?:内)?(?:有效|过期|失效)/);
  if (zhHour) {
    const hrs = Number(zhHour[1]);
    if (hrs >= 1 && hrs <= 24) return hrs * 3600;
  }
  const enMin = s.match(/(?:valid\s+for|expires?\s+in|within|for\s+the\s+next)\s+(\d{1,3})\s*(?:minutes?|mins?)\b/i);
  if (enMin) {
    const mins = Number(enMin[1]);
    if (mins >= 1 && mins <= 180) return mins * 60;
  }
  const enMin2 = s.match(/\b(\d{1,3})\s*(?:minutes?|mins?)\s*(?:before\s+it\s+expires|validity|to\s+expire)\b/i);
  if (enMin2) {
    const mins = Number(enMin2[1]);
    if (mins >= 1 && mins <= 180) return mins * 60;
  }
  const enHour = s.match(/(?:valid\s+for|expires?\s+in|within)\s+(\d{1,2})\s*(?:hours?|hrs?)\b/i);
  if (enHour) {
    const hrs = Number(enHour[1]);
    if (hrs >= 1 && hrs <= 24) return hrs * 3600;
  }
  return 600;
}

export function inferServiceName({ subject = '', fromName = '', fromAddress = '' }) {
  const bracketMatch = String(subject).match(/[【\[]([^】\]]{2,24})[】\]]/);
  if (bracketMatch) {
    const candidate = bracketMatch[1].trim();
    if (!/验证码|通知|安全|提醒|verification|code/i.test(candidate)) {
      return candidate;
    }
  }

  const cleanFrom = String(fromName || '')
    .replace(/["'<>]/g, '')
    .replace(/\s*(?:no-?reply|support|security|notifications?|team|account|service)\s*/gi, ' ')
    .trim();
  if (cleanFrom && cleanFrom.length >= 2 && cleanFrom.length <= 32 && !GENERIC_SENDER_NAMES.has(cleanFrom.toLowerCase())) {
    return cleanFrom;
  }

  const domain = String(fromAddress || '').split('@')[1] || '';
  if (domain) {
    const parts = domain.toLowerCase().split('.').filter(Boolean);
    let core = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    if (parts.length >= 3 && ['com', 'co', 'org', 'net', 'gov', 'edu'].includes(core)) {
      core = parts[parts.length - 3];
    }
    if (core) {
      return core.charAt(0).toUpperCase() + core.slice(1);
    }
  }

  return '邮件验证码';
}

function buildSnippet(cleanText, code) {
  const flat = String(cleanText || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  if (!code) return flat.slice(0, 120);
  const idx = flat.indexOf(code);
  if (idx === -1) return flat.slice(0, 120);
  const start = Math.max(0, idx - 36);
  const end = Math.min(flat.length, idx + code.length + 54);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

export function extractOtpFromEmail({ subject = '', text = '', html = '', fromName = '', fromAddress = '' }) {
  const plainBody = text && String(text).trim() ? String(text) : htmlToText(html);
  const combinedRaw = `${subject || ''}\n${plainBody || ''}`;
  const cleanSubject = sanitizeForCodeSearch(subject || '');
  const cleanBody = sanitizeForCodeSearch(plainBody || '');
  const combinedClean = `${cleanSubject}\n${cleanBody}`;

  const hasOtpContext = OTP_CONTEXT_RE.test(combinedRaw);
  const candidates = [];

  function addCandidate(rawCode, score, source) {
    const code = normalizeCandidate(rawCode);
    if (!code || code.length < 4 || code.length > 8) return;
    if (/^\d+$/.test(code) && isLikelyYear(code) && score < 85) return;
    if (!/^\d+$/.test(code) && isBadAlphanumeric(code)) return;
    if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(code)) return;
    candidates.push({ code, score, source });
  }

  const explicitPatterns = [
    /(?:验证码|校验码|动态码|安全码|登录码|登陆码|确认码|激活码|一次性密码|一次性代码|口令)\s*(?:为|是|：|:|为：|是：|\s)?\s*[【\["'“‘(]?\s*([0-9]{4,8}|[0-9]{3}[-\s][0-9]{3}|[A-Z0-9]{5,8})\s*[】\]"'”’)]?/gi,
    /(?:verification\s*code|verify\s*code|security\s*code|login\s*code|sign[\s-]*in\s*code|auth(?:entication)?\s*code|confirm(?:ation)?\s*code|one[\s-]*time\s*(?:password|passcode|code)|passcode|otp|2fa\s*code|pin\s*code)\s*(?:is|are|:|：|-)?\s*[【\["'“‘(]?\s*(?:[A-Z]-)?([0-9]{4,8}|[0-9]{3}[-\s][0-9]{3}|[A-Z0-9]{5,8})\s*[】\]"'”’)]?/gi,
    /\b(?:your\s+)?code\s*(?:is|:|：)\s*([0-9]{4,8}|[0-9]{3}[-\s][0-9]{3}|[A-Z0-9]{6,8})\b/gi
  ];

  for (const re of explicitPatterns) {
    let m;
    while ((m = re.exec(cleanSubject)) !== null) {
      addCandidate(m[1], 100, 'subject-explicit');
    }
  }

  for (const re of explicitPatterns) {
    let m;
    while ((m = re.exec(cleanBody)) !== null) {
      const start = Math.max(0, m.index - 24);
      const before = cleanBody.slice(start, m.index);
      const penalty = NEGATIVE_NEARBY_RE.test(before) ? 40 : 0;
      addCandidate(m[1], 95 - penalty, 'body-explicit');
    }
  }

  const reversePatterns = [
    /\b([0-9]{4,8}|[0-9]{3}-[0-9]{3})\s*(?:是您的|为您的|是你的|为你的|是|为)\s*(?:登录|登陆|安全|邮箱|账号|注册|重置|动态|本次)?(?:验证码|校验码|动态码|安全码|确认码)/gi,
    /\b([0-9]{4,8}|[0-9]{3}-[0-9]{3})\s+is\s+your\s+(?:[\w-]+\s+){0,3}(?:code|otp|passcode|pin)\b/gi
  ];
  for (const re of reversePatterns) {
    let m;
    while ((m = re.exec(combinedClean)) !== null) {
      addCandidate(m[1], 96, 'reverse-explicit');
    }
  }

  if (OTP_CONTEXT_RE.test(cleanSubject)) {
    const subDigits = cleanSubject.match(/\b(\d{4,8}|\d{3}-\d{3})\b/g) || [];
    for (const d of subDigits) {
      addCandidate(d, 90, 'subject-contextual');
    }
  }

  if (hasOtpContext) {
    const lines = cleanBody.split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(/^(?:[A-Z]-)?(\d{4,8}|\d{3}[\s-]\d{3}|[A-Z0-9]{6,8})$/);
      if (match) {
        const nearby = `${lines[i - 1] || ''} ${lines[i + 1] || ''}`;
        if (NEGATIVE_NEARBY_RE.test(nearby)) continue;
        const boost = OTP_CONTEXT_RE.test(nearby) ? 10 : 0;
        const digitBonus = /^\d{6}$/.test(normalizeCandidate(match[1])) ? 6 : 0;
        addCandidate(match[1], 80 + boost + digitBonus, 'standalone-line');
      }
    }
  }

  if (hasOtpContext && candidates.length === 0) {
    const kwRe = new RegExp(OTP_CONTEXT_RE.source, 'gi');
    let km;
    while ((km = kwRe.exec(combinedClean)) !== null) {
      const winStart = Math.max(0, km.index - 40);
      const winEnd = Math.min(combinedClean.length, km.index + km[0].length + 90);
      const snippet = combinedClean.slice(winStart, winEnd);
      if (NEGATIVE_NEARBY_RE.test(snippet)) continue;

      const nums = snippet.match(/\b(\d{4,8}|\d{3}-\d{3})\b/g) || [];
      for (const n of nums) {
        const bonus = normalizeCandidate(n).length === 6 ? 5 : 0;
        addCandidate(n, 70 + bonus, 'window-fallback-num');
      }

      const alnums = snippet.match(/\b(?=[A-Z0-9]{5,8}\b)(?=.*[A-Z])(?=(?:.*\d){2,})[A-Z0-9]{5,8}\b/g) || [];
      for (const a of alnums) {
        addCandidate(a, 68, 'window-fallback-alnum');
      }
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aIs6 = /^\d{6}$/.test(a.code) ? 1 : 0;
    const bIs6 = /^\d{6}$/.test(b.code) ? 1 : 0;
    return bIs6 - aIs6;
  });

  const best = candidates[0];
  if (best.score < 55) {
    return null;
  }

  return {
    code: best.code,
    confidence: best.score,
    expiresInSeconds: extractExpiresInSeconds(combinedRaw),
    serviceName: inferServiceName({ subject, fromName, fromAddress }),
    snippet: buildSnippet(cleanBody || cleanSubject, best.code)
  };
}
