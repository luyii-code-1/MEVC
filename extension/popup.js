'use strict';

(() => {
  const { getProviderMeta, formatCodeDisplay, normalizeEndpointUrl, applyTheme } = window.MevcShared;

  const state = {
    settings: {},
    accounts: [],
    codes: [],
    accountStatuses: [],
    lastSyncAt: null,
    lastError: '',
    activeFilter: 'all',
    searchQuery: '',
    isSyncing: false,
    liveWatch: false,
    smartBurst: { active: false },
    copiedFlashId: null
  };

  const els = {
    syncSubtitle: document.getElementById('syncSubtitle'),
    liveWatchBtn: document.getElementById('liveWatchBtn'),
    liveWatchText: document.getElementById('liveWatchText'),
    themeToggleBtn: document.getElementById('themeToggleBtn'),
    themeIcon: document.getElementById('themeIcon'),
    refreshBtn: document.getElementById('refreshBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    errorBanner: document.getElementById('errorBanner'),
    toolbar: document.getElementById('toolbar'),
    searchInput: document.getElementById('searchInput'),
    filterPills: document.getElementById('filterPills'),
    codeList: document.getElementById('codeList'),
    emptyState: document.getElementById('emptyState'),
    accountStatusStrip: document.getElementById('accountStatusStrip'),
    clearExpiredBtn: document.getElementById('clearExpiredBtn'),
    clearAllBtn: document.getElementById('clearAllBtn'),
    toast: document.getElementById('toast')
  };

  let toastTimer = null;
  let liveWatchTimer = null;

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 2000);
  }

  function sendMessage(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res || { ok: false });
      });
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRelativeTime(ts) {
    if (!ts) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 15) return '刚刚';
    if (diffSec < 60) return `${diffSec}秒前`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}分钟前`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}小时前`;
    return `${Math.floor(hrs / 24)}天前`;
  }

  function formatCountdown(expiresAt) {
    const remainSec = Math.floor((expiresAt - Date.now()) / 1000);
    if (remainSec <= 0) {
      return { text: '已过期', cls: 'expired', expired: true };
    }
    const mins = Math.floor(remainSec / 60);
    const secs = remainSec % 60;
    const text = `剩余 ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const cls = remainSec <= 90 ? 'expiring' : 'fresh';
    return { text, cls, expired: false };
  }

  function updateThemeIcon(mode) {
    const isDark =
      mode === 'dark' ||
      (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    els.themeToggleBtn.title = `主题：${mode === 'system' ? '跟随系统' : mode === 'dark' ? '深色' : '浅色'}（点击切换）`;
    if (isDark) {
      els.themeIcon.innerHTML =
        '<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.8 6.8 0 0 0 9.8 9.8Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />';
    } else {
      els.themeIcon.innerHTML =
        '<circle cx="12" cy="12" r="4.5" stroke="currentColor" stroke-width="2" /><path d="M12 2.5v2.2M12 19.3v2.2M4.7 4.7l1.6 1.6M17.7 17.7l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.7 19.3l1.6-1.6M17.7 6.3l1.6-1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round" />';
    }
  }

  async function cycleTheme() {
    const order = ['system', 'light', 'dark'];
    const cur = state.settings.themeMode || 'system';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    state.settings = { ...state.settings, themeMode: next };
    applyTheme(next);
    updateThemeIcon(next);
    await chrome.storage.local.set({ settings: state.settings });
    showToast(`已切换为${next === 'system' ? '跟随系统' : next === 'dark' ? '深色模式' : '浅色模式'}`);
  }

  async function copyCode(codeItem) {
    try {
      await navigator.clipboard.writeText(codeItem.code);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = codeItem.code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }

    state.copiedFlashId = codeItem.id;
    showToast(`已复制 ${codeItem.code} 到剪贴板`);

    const res = await sendMessage({ type: 'MARK_COPIED', id: codeItem.id });
    if (res && res.ok && Array.isArray(res.codes)) {
      state.codes = res.codes;
    }
    renderCodeList();

    setTimeout(() => {
      if (state.copiedFlashId === codeItem.id) {
        state.copiedFlashId = null;
        renderCodeList();
      }
    }, 1400);

    if (state.settings.autoCloseAfterCopy) {
      setTimeout(() => window.close(), 350);
    }
  }

  function renderHeaderStatus() {
    const isSmartActive = Boolean(
      state.smartBurst && state.smartBurst.active && Date.now() < state.smartBurst.endsAt
    );

    if (state.isSyncing) {
      els.syncSubtitle.textContent = '正在同步最新验证码…';
      els.refreshBtn.classList.add('spinning');
      els.refreshBtn.disabled = true;
    } else {
      els.refreshBtn.classList.remove('spinning');
      els.refreshBtn.disabled = false;
      if (isSmartActive) {
        const targetHint =
          Array.isArray(state.smartBurst.targetLabels) && state.smartBurst.targetLabels.length > 0
            ? `仅查 ${state.smartBurst.targetLabels.join(' / ')}`
            : state.smartBurst.host || '全邮箱';
        els.syncSubtitle.textContent = `智能等码中 · ${targetHint}`;
      } else if (state.lastSyncAt) {
        els.syncSubtitle.textContent = `上次同步：${formatRelativeTime(state.lastSyncAt)}`;
      } else if (!normalizeEndpointUrl(state.settings.endpointUrl)) {
        els.syncSubtitle.textContent = '尚未配置后端服务';
      } else {
        els.syncSubtitle.textContent = '等待同步';
      }
    }

    els.liveWatchBtn.classList.toggle('active', state.liveWatch || isSmartActive);
    els.liveWatchText.textContent = isSmartActive ? '等码中' : '等码';

    if (state.lastError) {
      els.errorBanner.innerHTML = `<span>${escapeHtml(state.lastError)}</span>`;
      els.errorBanner.classList.remove('hidden');
    } else {
      els.errorBanner.classList.add('hidden');
    }
  }

  function renderFilterPills() {
    const groups = new Map();
    for (const acc of state.accounts) {
      if (acc.enabled === false) continue;
      groups.set(acc.email.toLowerCase(), {
        key: acc.email.toLowerCase(),
        label: acc.label || getProviderMeta(acc.provider).shortName,
        count: 0
      });
    }
    for (const c of state.codes) {
      const key = String(c.accountEmail || '').toLowerCase();
      if (!key) continue;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          label: c.accountLabel || getProviderMeta(c.provider).shortName,
          count: 0
        });
      }
      groups.get(key).count += 1;
    }

    const pills = [
      { key: 'all', label: '全部', count: state.codes.length },
      ...Array.from(groups.values())
    ];

    if (!pills.some((p) => p.key === state.activeFilter)) {
      state.activeFilter = 'all';
    }

    els.filterPills.innerHTML = pills
      .map(
        (p) => `
        <button class="pill ${p.key === state.activeFilter ? 'active' : ''}" role="tab" aria-selected="${p.key === state.activeFilter}" data-filter="${escapeHtml(p.key)}">
          <span>${escapeHtml(p.label)}</span>
          <span class="pill-count">${p.count}</span>
        </button>`
      )
      .join('');

    els.filterPills.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeFilter = btn.dataset.filter || 'all';
        renderFilterPills();
        renderCodeList();
      });
    });
  }

  function getFilteredCodes() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.codes.filter((item) => {
      if (state.activeFilter !== 'all') {
        if (String(item.accountEmail || '').toLowerCase() !== state.activeFilter) {
          return false;
        }
      }
      if (!q) return true;
      const haystack = [
        item.code,
        item.serviceName,
        item.subject,
        item.senderName,
        item.senderAddress,
        item.accountEmail,
        item.accountLabel,
        item.snippet
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  function renderCodeList() {
    const hasEndpoint = Boolean(normalizeEndpointUrl(state.settings.endpointUrl));
    const hasAccounts =
      state.accounts.some((a) => a.enabled !== false) || Boolean(state.settings.useEnvAccounts);

    if (!hasEndpoint) {
      els.toolbar.classList.add('hidden');
      els.codeList.innerHTML = '';
      els.emptyState.classList.remove('hidden');
      els.emptyState.innerHTML = `
        <div class="empty-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path d="M12 2L3 7v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-9-5Z" stroke="currentColor" stroke-width="1.9" />
            <path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
        <h2>首次使用 · 连接后端服务</h2>
        <p>支持腾讯云 SCF、Cloudflare Worker 或自建 Node.js / Docker 后端，配置完成后即可聚合收取多平台验证码。</p>
        <button id="goSettingsBtn" class="ant-btn-primary">前往设置</button>
      `;
      document.getElementById('goSettingsBtn').addEventListener('click', openOptions);
      return;
    }

    els.toolbar.classList.remove('hidden');
    const list = getFilteredCodes();

    if (list.length === 0) {
      els.codeList.innerHTML = '';
      els.emptyState.classList.remove('hidden');
      const title = state.searchQuery
        ? '没有匹配的验证码'
        : !hasAccounts
          ? '尚未添加邮箱账号'
          : '暂无近期验证码';
      const desc = state.searchQuery
        ? '尝试清空搜索关键词或切换邮箱筛选条件。'
        : !hasAccounts
          ? '前往设置添加 Gmail、QQ 邮箱、网易灵犀/163/126 等账号即可开始收信。'
          : '点击右上角刷新，或等待网页智能检测在需要收码时自动拉取。';

      els.emptyState.innerHTML = `
        <div class="empty-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.9" />
            <path d="M4 7l8 5 8-5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
          </svg>
        </div>
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(desc)}</p>
        ${!hasAccounts ? '<button id="goAddAccountBtn" class="ant-btn-primary">添加邮箱</button>' : ''}
      `;
      const addBtn = document.getElementById('goAddAccountBtn');
      if (addBtn) addBtn.addEventListener('click', openOptions);
      return;
    }

    els.emptyState.classList.add('hidden');

    els.codeList.innerHTML = list
      .map((item) => {
        const meta = getProviderMeta(item.provider);
        const cd = formatCountdown(item.expiresAt);
        const isFlashing = state.copiedFlashId === item.id;
        const copyLabel = isFlashing ? '已复制 ✓' : item.copiedAt ? '再次复制' : '复制';

        return `
          <article class="code-card ${cd.expired ? 'is-expired' : ''} ${item.copiedAt ? 'is-copied' : ''}" data-id="${escapeHtml(item.id)}">
            <div class="card-top">
              <div class="card-service">
                <span class="ant-tag" style="color:${meta.color};background:${meta.bg};border-color:${meta.border}">
                  ${escapeHtml(item.accountLabel || meta.shortName)}
                </span>
                <span class="service-name" title="${escapeHtml(item.serviceName)}">
                  ${escapeHtml(item.serviceName)}
                </span>
              </div>
              <div class="card-meta-right">
                <span class="time-ago" data-received="${item.receivedAt}">${formatRelativeTime(item.receivedAt)}</span>
                <button class="delete-btn" data-action="delete" data-id="${escapeHtml(item.id)}" title="删除此条记录">×</button>
              </div>
            </div>

            <div class="card-code-row">
              <span class="code-value" data-action="copy" data-id="${escapeHtml(item.id)}" title="点击直接复制 ${escapeHtml(item.code)}">
                ${escapeHtml(formatCodeDisplay(item.code))}
              </span>
              <div class="code-actions">
                <span class="countdown ${cd.cls}" data-expires="${item.expiresAt}">${cd.text}</span>
                <button class="copy-btn ${isFlashing ? 'copied' : ''}" data-action="copy" data-id="${escapeHtml(item.id)}">
                  ${copyLabel}
                </button>
              </div>
            </div>

            <div class="card-details">
              <div class="card-subject" title="${escapeHtml(item.subject)}">${escapeHtml(item.subject)}</div>
              <div class="card-from">
                <span title="${escapeHtml(item.senderAddress)}">发件人：${escapeHtml(item.senderName)}</span>
                <span title="${escapeHtml(item.accountEmail)}">${escapeHtml(item.accountEmail)}</span>
              </div>
              ${item.snippet ? `<div class="card-snippet">${escapeHtml(item.snippet)}</div>` : ''}
            </div>
          </article>
        `;
      })
      .join('');

    els.codeList.querySelectorAll('[data-action="copy"]').forEach((node) => {
      node.addEventListener('click', () => {
        const found = state.codes.find((c) => c.id === node.dataset.id);
        if (found) copyCode(found);
      });
    });

    els.codeList.querySelectorAll('[data-action="delete"]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const res = await sendMessage({ type: 'DELETE_CODE', id: btn.dataset.id });
        if (res && res.ok) {
          state.codes = res.codes;
          renderFilterPills();
          renderCodeList();
        }
      });
    });
  }

  function renderAccountStatusStrip() {
    if (!state.accountStatuses || state.accountStatuses.length === 0) {
      els.accountStatusStrip.innerHTML = `<span class="subtitle">已配置 ${state.accounts.filter((a) => a.enabled !== false).length} 个邮箱</span>`;
      return;
    }
    els.accountStatusStrip.innerHTML = state.accountStatuses
      .map((st) => {
        const title = st.ok
          ? st.skipped === 'up_to_date'
            ? `${st.email} · 无新邮件（增量缓存命中，${st.latencyMs}ms）`
            : `${st.email} · 扫描 ${st.scanned} 封新邮件 (${st.latencyMs}ms)`
          : `${st.email} · 错误：${st.error}`;
        return `
          <span class="status-chip ${st.ok ? 'ok' : 'err'}" title="${escapeHtml(title)}">
            <span class="dot ${st.ok ? 'ok' : 'err'}"></span>
            <span>${escapeHtml(st.label || st.providerName)}</span>
          </span>`;
      })
      .join('');

    els.accountStatusStrip.querySelectorAll('.status-chip.err').forEach((chip) => {
      chip.addEventListener('click', () => showToast(chip.title));
    });
  }

  function tickCountdowns() {
    document.querySelectorAll('.countdown[data-expires]').forEach((el) => {
      const expiresAt = Number(el.dataset.expires);
      const cd = formatCountdown(expiresAt);
      el.textContent = cd.text;
      el.className = `countdown ${cd.cls}`;
      const card = el.closest('.code-card');
      if (card) card.classList.toggle('is-expired', cd.expired);
    });
    document.querySelectorAll('.time-ago[data-received]').forEach((el) => {
      el.textContent = formatRelativeTime(Number(el.dataset.received));
    });
    const isSmartActive = Boolean(
      state.smartBurst && state.smartBurst.active && Date.now() < state.smartBurst.endsAt
    );
    if (!state.isSyncing && !isSmartActive && state.lastSyncAt) {
      els.syncSubtitle.textContent = `上次同步：${formatRelativeTime(state.lastSyncAt)}`;
    }
  }

  async function triggerSync(silent = false, forceRefresh = false) {
    if (state.isSyncing) return;
    state.isSyncing = true;
    renderHeaderStatus();

    const prevTopId = state.codes[0] ? state.codes[0].id : null;
    const res = await sendMessage({ type: 'SYNC_NOW', forceRefresh });

    state.isSyncing = false;
    if (res) {
      if (Array.isArray(res.codes)) state.codes = res.codes;
      if (Array.isArray(res.accountStatuses)) state.accountStatuses = res.accountStatuses;
      if (res.lastSyncAt) state.lastSyncAt = res.lastSyncAt;
      if (res.smartBurst) state.smartBurst = res.smartBurst;
      state.lastError = res.ok ? '' : res.error || '';

      const newTopId = state.codes[0] ? state.codes[0].id : null;
      if (res.ok && newTopId && newTopId !== prevTopId) {
        showToast(`收到新验证码：${state.codes[0].code} (${state.codes[0].serviceName})`);
      } else if (!silent && res.ok) {
        const allUpToDate =
          Array.isArray(res.accountStatuses) &&
          res.accountStatuses.length > 0 &&
          res.accountStatuses.every((st) => st.ok && st.skipped === 'up_to_date');
        showToast(res.cached ? '命中云端热缓存' : allUpToDate ? '已是最新（增量缓存跳过下载）' : '同步完成');
      }
    }

    renderHeaderStatus();
    renderFilterPills();
    renderCodeList();
    renderAccountStatusStrip();
  }

  async function toggleLiveWatch() {
    const isSmartActive = Boolean(
      state.smartBurst && state.smartBurst.active && Date.now() < state.smartBurst.endsAt
    );
    if (isSmartActive && !state.liveWatch) {
      const r = await sendMessage({ type: 'STOP_SMART_BURST' });
      if (r && r.smartBurst) state.smartBurst = r.smartBurst;
      renderHeaderStatus();
      showToast('已停止智能等码');
      return;
    }

    state.liveWatch = !state.liveWatch;
    renderHeaderStatus();
    clearInterval(liveWatchTimer);
    if (state.liveWatch) {
      showToast('已开启实时等码（每 6 秒自动拉取）');
      triggerSync(true);
      liveWatchTimer = setInterval(() => triggerSync(true), 6000);
    } else {
      showToast('已关闭实时等码');
    }
  }

  function openOptions() {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open(chrome.runtime.getURL('options.html'));
    }
  }

  async function init() {
    const res = await sendMessage({ type: 'GET_STATE' });
    if (res && res.ok) {
      state.settings = res.settings || {};
      state.accounts = res.accounts || [];
      state.codes = res.codes || [];
      state.accountStatuses = res.accountStatuses || [];
      state.lastSyncAt = res.lastSyncAt || null;
      state.lastError = res.lastError || '';
      if (res.smartBurst) state.smartBurst = res.smartBurst;
    }

    const mode = state.settings.themeMode || 'system';
    applyTheme(mode);
    updateThemeIcon(mode);

    renderHeaderStatus();
    renderFilterPills();
    renderCodeList();
    renderAccountStatusStrip();

    els.refreshBtn.addEventListener('click', () => triggerSync(false, true));
    els.liveWatchBtn.addEventListener('click', toggleLiveWatch);
    els.themeToggleBtn.addEventListener('click', cycleTheme);
    els.settingsBtn.addEventListener('click', openOptions);

    els.searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderCodeList();
    });

    els.clearExpiredBtn.addEventListener('click', async () => {
      const r = await sendMessage({ type: 'CLEAR_EXPIRED' });
      if (r && r.ok) {
        state.codes = r.codes;
        renderFilterPills();
        renderCodeList();
        showToast('已清理过期验证码');
      }
    });

    els.clearAllBtn.addEventListener('click', async () => {
      if (state.codes.length === 0) return;
      const r = await sendMessage({ type: 'CLEAR_ALL' });
      if (r && r.ok) {
        state.codes = [];
        renderFilterPills();
        renderCodeList();
        showToast('已清空所有记录');
      }
    });

    setInterval(tickCountdowns, 1000);

    const hasEndpoint = Boolean(normalizeEndpointUrl(state.settings.endpointUrl));
    const stale = !state.lastSyncAt || Date.now() - state.lastSyncAt > 12000;
    if (hasEndpoint && state.settings.autoRefreshOnOpen !== false && stale) {
      triggerSync(true);
    }
  }

  window.addEventListener('unload', () => {
    clearInterval(liveWatchTimer);
  });

  init();
})();
