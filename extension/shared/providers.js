/* Shared provider presets, backend hints & theme helper for MEVC extension */
(function initMevcShared(global) {
  const PROVIDER_PRESETS = {
    gmail: {
      id: 'gmail',
      name: 'Gmail',
      shortName: 'Gmail',
      color: '#cf1322',
      bg: 'rgba(207, 19, 34, 0.10)',
      border: 'rgba(207, 19, 34, 0.25)',
      host: 'imap.gmail.com',
      port: 993,
      secure: true,
      requireImapId: false,
      help: '前往 Google 账号 → 安全性 → 开启「两步验证」→ 搜索「应用专用密码」生成 16 位密码。若后端部署在腾讯云 SCF，请选择香港/新加坡等海外地域。'
    },
    qq: {
      id: 'qq',
      name: 'QQ 邮箱',
      shortName: 'QQ',
      color: '#1677ff',
      bg: 'rgba(22, 119, 255, 0.10)',
      border: 'rgba(22, 119, 255, 0.25)',
      host: 'imap.qq.com',
      port: 993,
      secure: true,
      requireImapId: false,
      help: '登录 QQ 邮箱网页版 → 设置 → 账号与安全 → 安全设置 → 开启「IMAP/SMTP 服务」，使用生成的 16 位授权码（非 QQ 登录密码）。'
    },
    netease163: {
      id: 'netease163',
      name: '网易 163',
      shortName: '163',
      color: '#d4380d',
      bg: 'rgba(212, 56, 13, 0.10)',
      border: 'rgba(212, 56, 13, 0.25)',
      host: 'imap.163.com',
      port: 993,
      secure: true,
      requireImapId: true,
      help: '登录 163 邮箱网页版 → 设置 → POP3/SMTP/IMAP → 开启「IMAP/SMTP 服务」，使用生成的授权密码。后端会自动发送 RFC 2971 IMAP ID。'
    },
    netease126: {
      id: 'netease126',
      name: '网易 126',
      shortName: '126',
      color: '#389e0d',
      bg: 'rgba(56, 158, 13, 0.10)',
      border: 'rgba(56, 158, 13, 0.25)',
      host: 'imap.126.com',
      port: 993,
      secure: true,
      requireImapId: true,
      help: '登录 126 邮箱网页版 → 设置 → POP3/SMTP/IMAP → 开启「IMAP/SMTP 服务」，使用生成的授权密码。'
    },
    neteaseYeah: {
      id: 'neteaseYeah',
      name: '网易 yeah.net',
      shortName: 'yeah',
      color: '#08979c',
      bg: 'rgba(8, 151, 156, 0.10)',
      border: 'rgba(8, 151, 156, 0.25)',
      host: 'imap.yeah.net',
      port: 993,
      secure: true,
      requireImapId: true,
      help: '登录 yeah.net 邮箱网页版 → 设置 → POP3/SMTP/IMAP → 开启 IMAP 服务并使用授权密码。'
    },
    neteaseLingxi: {
      id: 'neteaseLingxi',
      name: '网易灵犀 / 企业邮',
      shortName: '灵犀',
      color: '#2f54eb',
      bg: 'rgba(47, 84, 235, 0.10)',
      border: 'rgba(47, 84, 235, 0.25)',
      host: 'imaphz.qiye.163.com',
      port: 993,
      secure: true,
      requireImapId: true,
      help: '登录网易灵犀办公 / 企业邮箱 → 设置 → 账号与安全 → 客户端设置 → 开启 IMAP 并生成专属客户端授权密码（imaphz.qiye.163.com:993）。'
    },
    outlook: {
      id: 'outlook',
      name: 'Outlook / Hotmail',
      shortName: 'Outlook',
      color: '#0958d9',
      bg: 'rgba(9, 88, 217, 0.10)',
      border: 'rgba(9, 88, 217, 0.25)',
      host: 'outlook.office365.com',
      port: 993,
      secure: true,
      requireImapId: false,
      help: '填写 Outlook/Hotmail 邮箱及应用密码（若个人微软账号禁用了基本认证，请确认 IMAP 访问权限或使用支持应用密码的账号）。'
    },
    icloud: {
      id: 'icloud',
      name: 'iCloud 邮箱',
      shortName: 'iCloud',
      color: '#096dd9',
      bg: 'rgba(9, 109, 217, 0.10)',
      border: 'rgba(9, 109, 217, 0.25)',
      host: 'imap.mail.me.com',
      port: 993,
      secure: true,
      requireImapId: false,
      help: '前往 appleid.apple.com → 登录和安全 →「App 专用密码」生成专用密码。'
    },
    aliyun: {
      id: 'aliyun',
      name: '阿里邮箱',
      shortName: '阿里',
      color: '#d46b08',
      bg: 'rgba(212, 107, 8, 0.10)',
      border: 'rgba(212, 107, 8, 0.25)',
      host: 'imap.aliyun.com',
      port: 993,
      secure: true,
      requireImapId: false,
      help: '使用阿里邮箱完整地址和邮箱密码/第三方客户端安全密码。'
    },
    custom: {
      id: 'custom',
      name: '自定义 IMAP',
      shortName: 'IMAP',
      color: '#531dab',
      bg: 'rgba(83, 29, 171, 0.10)',
      border: 'rgba(83, 29, 171, 0.25)',
      host: '',
      port: 993,
      secure: true,
      requireImapId: false,
      help: '支持任意企业邮箱、腾讯企业邮（imap.exmail.qq.com）、飞书/Zoho/自建邮箱等标准 IMAP 服务。'
    }
  };

  const BACKEND_TYPES = {
    'tencent-scf': {
      label: '腾讯云 SCF',
      placeholder: 'https://xxxx.ap-hongkong.tencentscf.com',
      hint: '支持腾讯云 Web 函数或事件函数；如需收取 Gmail，请选择中国香港 / 新加坡 / 东京等海外地域。'
    },
    'cloudflare-worker': {
      label: 'Cloudflare Worker',
      placeholder: 'https://mevc-backend.<your-subdomain>.workers.dev',
      hint: '基于 cloudflare:sockets 与 ImapFlow v2.15+ 原生直连 IMAP，全球边缘部署免服务器。'
    },
    node: {
      label: '通用 Node.js / Docker',
      placeholder: 'http://localhost:9000 或 https://your-server.example.com',
      hint: '可在任意 VPS、NAS、群晖或本地电脑通过 Node.js 20+ 或 Docker Compose 直接运行。'
    }
  };

  const DEFAULT_SETTINGS = {
    backendType: 'tencent-scf',
    endpointUrl: '',
    apiToken: '',
    useEnvAccounts: true,
    themeMode: 'system', // 'system' | 'light' | 'dark'
    pollIntervalMinutes: 0,
    smartDetectEnabled: true,
    smartNotifyToast: true,
    smartBurstIntervalSeconds: 8,
    smartBurstMaxSeconds: 120,
    lookbackMinutes: 30,
    maxPerAccount: 12,
    maxHistory: 50,
    autoRefreshOnOpen: true,
    autoCloseAfterCopy: false
  };

  function getProviderMeta(providerId) {
    return PROVIDER_PRESETS[providerId] || PROVIDER_PRESETS.custom;
  }

  function normalizeEndpointUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function formatCodeDisplay(code) {
    const raw = String(code || '').trim();
    if (/^\d{6}$/.test(raw)) {
      return `${raw.slice(0, 3)} ${raw.slice(3)}`;
    }
    return raw;
  }

  function applyTheme(mode) {
    const resolved = mode === 'light' || mode === 'dark' ? mode : 'system';
    if (typeof document !== 'undefined') {
      if (resolved === 'system') {
        document.documentElement.removeAttribute('data-theme');
      } else {
        document.documentElement.setAttribute('data-theme', resolved);
      }
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('mevc-theme', resolved);
      }
    } catch {
      // ignore
    }
    return resolved;
  }

  global.MevcShared = {
    PROVIDER_PRESETS,
    BACKEND_TYPES,
    DEFAULT_SETTINGS,
    getProviderMeta,
    normalizeEndpointUrl,
    formatCodeDisplay,
    applyTheme
  };
})(typeof self !== 'undefined' ? self : window);
