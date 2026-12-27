/**
 * Built-in email provider IMAP presets for MEVC.
 * NetEase (163/126/yeah/qiye) requires sending RFC 2971 IMAP ID after login,
 * otherwise the server rejects SELECT INBOX with "Unsafe Login".
 */
export const PROVIDER_PRESETS = {
  gmail: {
    id: 'gmail',
    name: 'Gmail',
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    requireImapId: false,
    help: '需在 Google 账号开启两步验证后生成 16 位「应用专用密码」。若部署在腾讯云 SCF，请选择香港/新加坡等海外地域。'
  },
  qq: {
    id: 'qq',
    name: 'QQ 邮箱',
    host: 'imap.qq.com',
    port: 993,
    secure: true,
    requireImapId: false,
    help: '在 QQ 邮箱网页版 → 设置 → 账号 → 开启 IMAP/SMTP 服务，使用生成的 16 位授权码。'
  },
  netease163: {
    id: 'netease163',
    name: '网易 163',
    host: 'imap.163.com',
    port: 993,
    secure: true,
    requireImapId: true,
    help: '在 163 邮箱网页版 → 设置 → POP3/SMTP/IMAP → 开启 IMAP 服务，使用生成的客户端授权密码。'
  },
  netease126: {
    id: 'netease126',
    name: '网易 126',
    host: 'imap.126.com',
    port: 993,
    secure: true,
    requireImapId: true,
    help: '在 126 邮箱网页版 → 设置 → POP3/SMTP/IMAP → 开启 IMAP 服务，使用生成的客户端授权密码。'
  },
  neteaseYeah: {
    id: 'neteaseYeah',
    name: '网易 yeah.net',
    host: 'imap.yeah.net',
    port: 993,
    secure: true,
    requireImapId: true,
    help: '在 yeah.net 邮箱网页版 → 设置 → 开启 IMAP 服务，使用生成的客户端授权密码。'
  },
  neteaseLingxi: {
    id: 'neteaseLingxi',
    name: '网易灵犀 / 企业邮',
    host: 'imaphz.qiye.163.com',
    port: 993,
    secure: true,
    requireImapId: true,
    help: '在网易灵犀办公 / 企业邮箱 → 设置 → 客户端设置 → 开启 IMAP 并生成客户端授权密码（服务器 imaphz.qiye.163.com:993）。'
  },
  outlook: {
    id: 'outlook',
    name: 'Outlook / Hotmail',
    host: 'outlook.office365.com',
    port: 993,
    secure: true,
    requireImapId: false,
    help: '个人 Outlook/Hotmail 若关闭基础认证需使用应用密码或企业 IMAP 配置。'
  },
  icloud: {
    id: 'icloud',
    name: 'iCloud 邮箱',
    host: 'imap.mail.me.com',
    port: 993,
    secure: true,
    requireImapId: false,
    help: '在 appleid.apple.com 生成「App 专用密码」作为登录密码。'
  },
  aliyun: {
    id: 'aliyun',
    name: '阿里邮箱',
    host: 'imap.aliyun.com',
    port: 993,
    secure: true,
    requireImapId: false,
    help: '使用阿里邮箱地址与密码/授权码登录。'
  },
  custom: {
    id: 'custom',
    name: '自定义 IMAP',
    host: '',
    port: 993,
    secure: true,
    requireImapId: false,
    help: '填写邮件服务商提供的 IMAP 服务器地址、端口及 SSL 配置。'
  }
};

export function inferProviderByEmail(email = '') {
  const lower = String(email).trim().toLowerCase();
  const domain = lower.split('@')[1] || '';
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail';
  if (domain === 'qq.com' || domain === 'foxmail.com') return 'qq';
  if (domain === '163.com') return 'netease163';
  if (domain === '126.com') return 'netease126';
  if (domain === 'yeah.net') return 'neteaseYeah';
  if (['outlook.com', 'hotmail.com', 'live.com', 'msn.com'].includes(domain)) return 'outlook';
  if (['icloud.com', 'me.com', 'mac.com'].includes(domain)) return 'icloud';
  if (domain === 'aliyun.com') return 'aliyun';
  return 'custom';
}

export function resolveAccountConfig(account) {
  if (!account || typeof account !== 'object') {
    throw new Error('无效的邮箱账号配置');
  }
  const email = String(account.email || '').trim();
  const password = String(account.password || '').trim();
  if (!email || !password) {
    throw new Error('邮箱地址和授权码/密码不能为空');
  }

  const providerId =
    account.provider && PROVIDER_PRESETS[account.provider]
      ? account.provider
      : inferProviderByEmail(email);
  const preset = PROVIDER_PRESETS[providerId] || PROVIDER_PRESETS.custom;

  const host = String(account.host || preset.host || '').trim();
  const port = Number(account.port || preset.port || 993);
  const secure = account.secure !== undefined ? Boolean(account.secure) : preset.secure;
  const requireImapId =
    account.requireImapId !== undefined
      ? Boolean(account.requireImapId)
      : preset.requireImapId || /(163|126|yeah)\.(com|net)$/i.test(host);

  if (!host) {
    throw new Error(`账号 ${email} 缺少 IMAP 服务器地址`);
  }

  return {
    id: String(account.id || email),
    label: String(account.label || preset.name || email).trim(),
    provider: providerId,
    providerName: preset.name,
    email,
    username: String(account.username || email).trim(),
    password,
    host,
    port: Number.isFinite(port) && port > 0 ? port : 993,
    secure,
    requireImapId,
    mailbox: String(account.mailbox || 'INBOX').trim() || 'INBOX'
  };
}
