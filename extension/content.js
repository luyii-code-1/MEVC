'use strict';

(() => {
  const SKIP_HOST_RE = /(?:^|\.)(mail\.google\.com|mail\.qq\.com|mail\.163\.com|mail\.126\.com|mailh?\.qiye\.163\.com|outlook\.live\.com|outlook\.office\.com|mail\.aliyun\.com|console\.cloud\.tencent\.com)$/i;
  if (SKIP_HOST_RE.test(location.hostname)) return;

  const OTP_FIELD_RE = /(验证码|校验码|动态码|安全码|短信码|邮箱验证|一次性密码|一次性代码|verification\s*code|verify\s*code|security\s*code|one[\s-]*time|passcode|\botp\b|\b2fa\b|\bmfa\b|email[\s_-]*code|auth[\s_-]*code|pin[\s_-]*code|vcode)/i;
  const EXCLUDE_FIELD_RE = /(图形验证码|图片验证码|图形码|算术验证码|滑动|滑块|captcha|recaptcha|hcaptcha|turnstile|postal|zip\s*code|邮编|邀请码|兑换码|优惠码|promo|coupon|referral|invite|product[\s_-]*key|license|序列号|推荐码|折扣码)/i;
  const SEND_CODE_BTN_RE = /(发送验证码|获取验证码|重新发送|重发验证码|发送校验码|获取动态码|发送动态码|发送邮件|发邮件|send\s*(?:verification\s*)?code|get\s*(?:verification\s*)?code|resend\s*(?:code)?|email\s*(?:me\s*)?(?:a\s*)?code|request\s*code|send\s*otp|send\s*pin)/i;

  const FULL_EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const MASKED_EMAIL_RE = /[a-zA-Z0-9._%+-]*[*•·]{2,}[a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const GENERIC_SITE_EMAIL_RE = /^(?:no-?reply|donotreply|support|help|service|contact|info|sales|privacy|legal|abuse|security|billing|admin|team|feedback|press|hr)@/i;
  const LAST_EMAIL_KEY = '__mevc_last_email__';

  let smartEnabled = true;
  let toastEnabled = true;
  let themeMode = 'system';
  let lastSignalAt = 0;
  let lastFieldReported = false;
  let observerTimer = null;
  let toastHost = null;
  let toastDismissTimer = null;

  function loadSettings() {
    try {
      chrome.storage.local.get('settings', (res) => {
        const s = (res && res.settings) || {};
        smartEnabled = s.smartDetectEnabled !== false;
        toastEnabled = s.smartNotifyToast !== false;
        themeMode = s.themeMode || 'system';
      });
    } catch {
      // Ignore invalidated extension context during reload
    }
  }

  function rememberTypedEmail(raw) {
    const val = String(raw || '').trim().toLowerCase();
    if (!val || val.length > 120) return;
    if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(val) && !GENERIC_SITE_EMAIL_RE.test(val)) {
      try {
        sessionStorage.setItem(LAST_EMAIL_KEY, val);
      } catch {
        // Ignore restricted sessionStorage
      }
    }
  }

  function getRememberedEmail() {
    try {
      return sessionStorage.getItem(LAST_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled || el.type === 'hidden') return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= 16 && rect.height >= 16;
  }

  function getAssociatedLabelText(input) {
    const parts = [];
    if (input.id) {
      const label = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (label) parts.push(label.textContent || '');
    }
    const wrappingLabel = input.closest('label');
    if (wrappingLabel) parts.push(wrappingLabel.textContent || '');

    const labelledBy = input.getAttribute('aria-labelledby');
    if (labelledBy) {
      labelledBy.split(/\s+/).forEach((id) => {
        const el = document.getElementById(id);
        if (el) parts.push(el.textContent || '');
      });
    }

    const group = input.closest('.form-item, .form-group, .ant-form-item, .el-form-item, [class*="field"], [class*="input"]');
    if (group && (group.textContent || '').length <= 80) {
      parts.push(group.textContent || '');
    }

    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function isOtpInput(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    const type = String(el.type || 'text').toLowerCase();
    if (!['text', 'tel', 'number', 'password', ''].includes(type)) return false;
    if (!isVisible(el)) return false;

    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac === 'one-time-code') return true;

    const meta = [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute('aria-label'),
      el.getAttribute('data-testid'),
      el.className,
      getAssociatedLabelText(el)
    ]
      .filter(Boolean)
      .join(' ');

    if (EXCLUDE_FIELD_RE.test(meta)) return false;
    if (OTP_FIELD_RE.test(meta)) return true;

    if (el.maxLength === 1) {
      const container = el.parentElement && el.parentElement.parentElement ? el.parentElement.parentElement : el.parentElement;
      if (container) {
        const siblings = Array.from(container.querySelectorAll('input')).filter(
          (i) => isVisible(i) && i.maxLength === 1
        );
        if (siblings.length >= 4 && siblings.length <= 8) return true;
      }
    }

    return false;
  }

  function detectOtpFieldOnPage() {
    const inputs = document.querySelectorAll('input');
    for (const input of inputs) {
      if (isOtpInput(input)) return input;
    }
    return null;
  }

  function isSendCodeControl(target) {
    if (!target || target.nodeType !== 1) return false;
    const btn = target.closest('button, a, [role="button"], input[type="button"], input[type="submit"]');
    if (!btn || !isVisible(btn)) return false;
    const text = [
      btn.textContent,
      btn.value,
      btn.getAttribute('aria-label'),
      btn.getAttribute('title')
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text.length > 40) return false;
    if (EXCLUDE_FIELD_RE.test(text)) return false;
    return SEND_CODE_BTN_RE.test(text);
  }

  function collectEmailCandidates(anchorEl) {
    let typedEmail = '';
    const found = new Set();

    const inputs = document.querySelectorAll('input');
    for (const input of inputs) {
      if (input.type === 'password' || input.type === 'hidden') continue;
      const val = String(input.value || '').trim();
      if (!val || val.length > 120) continue;
      if (val.includes('@')) {
        const fullMatches = val.match(FULL_EMAIL_RE) || [];
        for (const m of fullMatches) {
          const lower = m.toLowerCase();
          if (!GENERIC_SITE_EMAIL_RE.test(lower)) {
            if (!typedEmail) typedEmail = lower;
            rememberTypedEmail(lower);
            found.add(lower);
          }
        }
        const maskedMatches = val.match(MASKED_EMAIL_RE) || [];
        for (const m of maskedMatches) {
          found.add(m.toLowerCase());
        }
      }
    }

    if (!typedEmail) {
      const remembered = getRememberedEmail();
      if (remembered) {
        typedEmail = remembered;
        found.add(remembered);
      }
    }

    const scopes = [];
    if (anchorEl && anchorEl.closest) {
      const localContainer = anchorEl.closest('form, [role="dialog"], .modal, main, section');
      if (localContainer) scopes.push(localContainer.innerText || '');
    }
    if (document.body) {
      scopes.push((document.body.innerText || '').slice(0, 8000));
    }

    for (const txt of scopes) {
      if (!txt) continue;
      const fullMatches = txt.match(FULL_EMAIL_RE) || [];
      for (const m of fullMatches) {
        const lower = m.toLowerCase();
        if (!GENERIC_SITE_EMAIL_RE.test(lower)) {
          found.add(lower);
        }
        if (found.size >= 16) break;
      }
      const maskedMatches = txt.match(MASKED_EMAIL_RE) || [];
      for (const m of maskedMatches) {
        found.add(m.toLowerCase());
        if (found.size >= 16) break;
      }
      if (found.size >= 16) break;
    }

    return {
      typedEmail,
      candidateEmails: Array.from(found).slice(0, 16)
    };
  }

  function sendSignal(reason, anchorEl) {
    if (!smartEnabled) return;
    if (document.visibilityState !== 'visible') return;

    const now = Date.now();
    const minGap = reason === 'send_clicked' ? 4000 : reason === 'field_focused' ? 12000 : 25000;
    if (now - lastSignalAt < minGap) return;
    lastSignalAt = now;

    const { typedEmail, candidateEmails } = collectEmailCandidates(anchorEl);

    try {
      chrome.runtime.sendMessage({
        type: 'OTP_PAGE_SIGNAL',
        reason,
        host: location.hostname,
        title: (document.title || '').slice(0, 60),
        typedEmail,
        candidateEmails
      });
    } catch {
      // Ignore invalidated context
    }
  }

  function checkPage(reason) {
    if (!smartEnabled) return;
    const field = detectOtpFieldOnPage();
    if (field) {
      if (reason !== 'mutation' || !lastFieldReported) {
        lastFieldReported = true;
        sendSignal('field_detected', field);
      }
    } else {
      lastFieldReported = false;
    }
  }

  function removeToast() {
    clearTimeout(toastDismissTimer);
    if (toastHost) {
      toastHost.remove();
      toastHost = null;
    }
  }

  function resolveDarkTheme() {
    if (themeMode === 'dark') return true;
    if (themeMode === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function showOtpToast(item) {
    if (!toastEnabled || !item || !item.code) return;
    removeToast();

    const host = document.createElement('div');
    host.id = '__mevc_toast_host__';
    host.style.cssText =
      'all:initial !important;position:fixed !important;right:20px !important;bottom:20px !important;top:auto !important;left:auto !important;z-index:2147483647 !important;display:block !important;width:auto !important;height:auto !important;margin:0 !important;padding:0 !important;border:0 !important;background:transparent !important;pointer-events:none !important;transform:none !important;filter:none !important;';
    const shadow = host.attachShadow({ mode: 'open' });

    const isDark = resolveDarkTheme();
    const codeDisplay = /^\d{6}$/.test(item.code)
      ? `${item.code.slice(0, 3)} ${item.code.slice(3)}`
      : item.code;

    shadow.innerHTML = `
      <style>
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        .wrap {
          pointer-events: auto;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
          background: ${isDark ? '#131b2e' : '#ffffff'};
          color: ${isDark ? '#f8fafc' : '#1e293b'};
          border: 1px solid ${isDark ? '#1e293b' : '#e2e8f0'};
          border-radius: 10px;
          padding: 12px 14px;
          min-width: 280px;
          max-width: 348px;
          box-shadow: ${isDark ? '0 10px 28px rgba(0,0,0,0.48)' : '0 6px 16px rgba(15,23,42,0.12), 0 3px 6px -4px rgba(15,23,42,0.12)'};
          display: flex;
          flex-direction: column;
          gap: 10px;
          animation: mevcSlideIn 0.2s cubic-bezier(0.215, 0.61, 0.355, 1);
        }
        @keyframes mevcSlideIn {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          font-size: 12px;
          color: ${isDark ? '#94a3b8' : '#64748b'};
        }
        .badge {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          color: ${isDark ? '#f8fafc' : '#1e293b'};
          font-weight: 600;
        }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #52c41a;
          box-shadow: 0 0 0 3px ${isDark ? 'rgba(82,196,26,0.2)' : 'rgba(82,196,26,0.16)'};
        }
        .close {
          background: transparent;
          border: none;
          color: ${isDark ? '#64748b' : '#94a3b8'};
          font-size: 16px;
          cursor: pointer;
          line-height: 1;
          width: 22px;
          height: 22px;
          border-radius: 4px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .close:hover {
          background: ${isDark ? '#1e293b' : '#f1f5f9'};
          color: ${isDark ? '#f8fafc' : '#1e293b'};
        }
        .row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 8px 10px;
          border-radius: 6px;
          background: ${isDark ? '#0f172a' : '#f8fafc'};
          border: 1px solid ${isDark ? '#1e293b' : '#f0f0f0'};
        }
        .code {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 21px;
          font-weight: 700;
          letter-spacing: 0.08em;
          color: ${isDark ? '#f8fafc' : '#1e293b'};
          user-select: all;
          line-height: 1.1;
        }
        .copy {
          height: 28px;
          padding: 0 12px;
          border: none;
          border-radius: 6px;
          background: #2f54eb;
          color: #ffffff;
          font-size: 12.5px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
          transition: background 0.15s ease;
        }
        .copy:hover { background: #597ef7; }
        .copy.copied { background: #52c41a; }
        .meta {
          font-size: 11.5px;
          color: ${isDark ? '#94a3b8' : '#64748b'};
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
      </style>
      <div class="wrap" role="status" aria-live="polite">
        <div class="top">
          <span class="badge"><span class="dot"></span><span>MEVC · 收到新验证码</span></span>
          <button class="close" title="关闭">×</button>
        </div>
        <div class="row">
          <span class="code"></span>
          <button class="copy">复制</button>
        </div>
        <div class="meta"></div>
      </div>
    `;

    shadow.querySelector('.code').textContent = codeDisplay;
    shadow.querySelector('.meta').textContent =
      `${item.accountLabel || item.providerName || ''} · ${item.serviceName || ''}`;

    const copyBtn = shadow.querySelector('.copy');
    const closeBtn = shadow.querySelector('.close');

    closeBtn.addEventListener('click', removeToast);
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.code);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = item.code;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      copyBtn.textContent = '已复制 ✓';
      copyBtn.classList.add('copied');
      try {
        chrome.runtime.sendMessage({ type: 'MARK_COPIED', id: item.id });
      } catch {
        // ignore
      }
      setTimeout(removeToast, 1100);
    });

    (document.documentElement || document.body).appendChild(host);
    toastHost = host;
    toastDismissTimer = setTimeout(removeToast, 45000);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      const s = changes.settings.newValue || {};
      smartEnabled = s.smartDetectEnabled !== false;
      toastEnabled = s.smartNotifyToast !== false;
      themeMode = s.themeMode || 'system';
    }
  });

  document.addEventListener(
    'change',
    (e) => {
      const el = e.target;
      if (el && el.tagName === 'INPUT' && el.type !== 'password') {
        rememberTypedEmail(el.value);
      }
    },
    true
  );

  document.addEventListener(
    'click',
    (e) => {
      if (isSendCodeControl(e.target)) {
        sendSignal('send_clicked', e.target);
      }
    },
    true
  );

  document.addEventListener(
    'focusin',
    (e) => {
      if (isOtpInput(e.target)) {
        sendSignal('field_focused', e.target);
      }
    },
    true
  );

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'NEW_OTP_TOAST' && msg.code) {
      showOtpToast(msg.code);
    }
  });

  const observer = new MutationObserver(() => {
    if (!smartEnabled) return;
    clearTimeout(observerTimer);
    observerTimer = setTimeout(() => checkPage('mutation'), 1200);
  });

  loadSettings();
  setTimeout(() => checkPage('initial'), 600);
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
