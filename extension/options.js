'use strict';

(() => {
  const {
    PROVIDER_PRESETS,
    BACKEND_TYPES,
    DEFAULT_SETTINGS,
    getProviderMeta,
    normalizeEndpointUrl,
    applyTheme
  } = window.MevcShared;

  let settings = { ...DEFAULT_SETTINGS };
  let accounts = [];
  let editingId = null;

  const els = {
    themeSegmented: document.getElementById('themeSegmented'),
    backendSegmented: document.getElementById('backendSegmented'),
    backendHint: document.getElementById('backendHint'),
    endpointUrl: document.getElementById('endpointUrl'),
    apiToken: document.getElementById('apiToken'),
    toggleTokenBtn: document.getElementById('toggleTokenBtn'),
    useEnvAccounts: document.getElementById('useEnvAccounts'),
    testScfBtn: document.getElementById('testScfBtn'),
    saveScfBtn: document.getElementById('saveScfBtn'),
    scfTestResult: document.getElementById('scfTestResult'),

    accountList: document.getElementById('accountList'),
    accountEditor: document.getElementById('accountEditor'),
    editorTitle: document.getElementById('editorTitle'),
    cancelEditBtn: document.getElementById('cancelEditBtn'),
    providerHelp: document.getElementById('providerHelp'),
    accProvider: document.getElementById('accProvider'),
    accLabel: document.getElementById('accLabel'),
    accEmail: document.getElementById('accEmail'),
    accPassword: document.getElementById('accPassword'),
    accHost: document.getElementById('accHost'),
    accPort: document.getElementById('accPort'),
    accMailbox: document.getElementById('accMailbox'),
    accSecure: document.getElementById('accSecure'),
    testEditorAccountBtn: document.getElementById('testEditorAccountBtn'),
    saveAccountBtn: document.getElementById('saveAccountBtn'),
    accountTestResult: document.getElementById('accountTestResult'),

    smartDetectEnabled: document.getElementById('smartDetectEnabled'),
    smartNotifyToast: document.getElementById('smartNotifyToast'),
    pollIntervalMinutes: document.getElementById('pollIntervalMinutes'),
    lookbackMinutes: document.getElementById('lookbackMinutes'),
    maxHistory: document.getElementById('maxHistory'),
    maxPerAccount: document.getElementById('maxPerAccount'),
    autoRefreshOnOpen: document.getElementById('autoRefreshOnOpen'),
    autoCloseAfterCopy: document.getElementById('autoCloseAfterCopy'),
    resetCacheBtn: document.getElementById('resetCacheBtn'),
    savePrefsBtn: document.getElementById('savePrefsBtn'),
    prefSaveResult: document.getElementById('prefSaveResult')
  };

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

  function setStatus(el, text, kind = '') {
    el.textContent = text;
    el.className = `status-text ${kind}`.trim();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderThemeSegmented(mode) {
    els.themeSegmented.querySelectorAll('.seg-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeVal === mode);
    });
  }

  function renderBackendSegmented(backendType) {
    const type = BACKEND_TYPES[backendType] ? backendType : 'tencent-scf';
    const meta = BACKEND_TYPES[type];
    els.backendSegmented.querySelectorAll('.seg-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.backend === type);
    });
    els.endpointUrl.placeholder = meta.placeholder;
    els.backendHint.textContent = meta.hint;
    settings.backendType = type;
  }

  function populateProviderSelect() {
    els.accProvider.innerHTML = Object.values(PROVIDER_PRESETS)
      .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
      .join('');
  }

  function applyProviderPresetToForm(providerId, keepUserValues = false) {
    const preset = getProviderMeta(providerId);
    els.providerHelp.textContent = preset.help;
    if (!keepUserValues) {
      els.accHost.value = preset.host || '';
      els.accPort.value = preset.port || 993;
      els.accSecure.checked = preset.secure !== false;
      if (!els.accLabel.value.trim()) {
        els.accLabel.value = preset.name;
      }
    }
  }

  function renderAccountList() {
    if (accounts.length === 0) {
      els.accountList.innerHTML = `
        <div class="empty-accounts">
          尚未添加本地邮箱账号。点击上方预设快速添加，或仅使用后端环境变量 <code>MAIL_ACCOUNTS_JSON</code>。
        </div>`;
      return;
    }

    els.accountList.innerHTML = accounts
      .map((acc) => {
        const meta = getProviderMeta(acc.provider);
        const enabled = acc.enabled !== false;
        return `
          <div class="account-row ${enabled ? '' : 'disabled'}" data-id="${escapeHtml(acc.id)}">
            <div class="account-info">
              <span class="provider-badge" style="color:${meta.color};background:${meta.bg};border-color:${meta.border}">
                ${escapeHtml(meta.shortName)}
              </span>
              <div class="account-main">
                <div class="account-title">
                  <span>${escapeHtml(acc.label || meta.name)}</span>
                  ${enabled ? '' : '<span style="font-size:11px;color:var(--ant-color-text-quaternary)">(已停用)</span>'}
                </div>
                <div class="account-sub">
                  ${escapeHtml(acc.email)} · ${escapeHtml(acc.host)}:${acc.port}
                </div>
              </div>
            </div>
            <div class="account-actions">
              <button type="button" class="mini-btn" data-act="test" data-id="${escapeHtml(acc.id)}">测试</button>
              <button type="button" class="mini-btn" data-act="toggle" data-id="${escapeHtml(acc.id)}">${enabled ? '停用' : '启用'}</button>
              <button type="button" class="mini-btn" data-act="edit" data-id="${escapeHtml(acc.id)}">编辑</button>
              <button type="button" class="mini-btn danger" data-act="delete" data-id="${escapeHtml(acc.id)}">删除</button>
            </div>
          </div>`;
      })
      .join('');

    els.accountList.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => handleAccountAction(btn.dataset.act, btn.dataset.id, btn));
    });
  }

  async function persistAccounts() {
    await chrome.storage.local.set({ accounts });
    await sendMessage({ type: 'SETTINGS_UPDATED' });
    renderAccountList();
  }

  async function handleAccountAction(action, id, btnEl) {
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx === -1) return;
    const acc = accounts[idx];

    if (action === 'toggle') {
      accounts[idx] = { ...acc, enabled: acc.enabled === false };
      await persistAccounts();
      return;
    }

    if (action === 'delete') {
      if (!confirm(`确定删除邮箱 ${acc.email} 吗？`)) return;
      accounts.splice(idx, 1);
      await persistAccounts();
      return;
    }

    if (action === 'edit') {
      openEditor(acc);
      return;
    }

    if (action === 'test') {
      const origText = btnEl.textContent;
      btnEl.disabled = true;
      btnEl.textContent = '测试中…';
      const res = await sendMessage({
        type: 'TEST_ACCOUNT',
        endpointUrl: normalizeEndpointUrl(els.endpointUrl.value) || settings.endpointUrl,
        apiToken: els.apiToken.value.trim() || settings.apiToken,
        account: acc
      });
      btnEl.disabled = false;
      btnEl.textContent = origText;

      if (res && res.ok && res.data && res.data.ok) {
        alert(`连接成功！\n邮箱：${acc.email}\n收件箱邮件数：${res.data.messageCount}\n耗时：${res.data.latencyMs}ms`);
      } else {
        alert(`连接失败：${(res && res.error) || '请检查后端 URL、令牌与邮箱授权码'}`);
      }
    }
  }

  function openEditor(accountOrPreset) {
    setStatus(els.accountTestResult, '');
    els.accountEditor.classList.remove('hidden');

    if (typeof accountOrPreset === 'string') {
      editingId = null;
      els.editorTitle.textContent = `添加 ${getProviderMeta(accountOrPreset).name}`;
      els.accProvider.value = accountOrPreset;
      els.accLabel.value = getProviderMeta(accountOrPreset).name;
      els.accEmail.value = '';
      els.accPassword.value = '';
      els.accMailbox.value = 'INBOX';
      applyProviderPresetToForm(accountOrPreset, false);
    } else {
      editingId = accountOrPreset.id;
      els.editorTitle.textContent = `编辑邮箱 · ${accountOrPreset.email}`;
      els.accProvider.value = accountOrPreset.provider || 'custom';
      els.accLabel.value = accountOrPreset.label || '';
      els.accEmail.value = accountOrPreset.email || '';
      els.accPassword.value = accountOrPreset.password || '';
      els.accHost.value = accountOrPreset.host || '';
      els.accPort.value = accountOrPreset.port || 993;
      els.accMailbox.value = accountOrPreset.mailbox || 'INBOX';
      els.accSecure.checked = accountOrPreset.secure !== false;
      applyProviderPresetToForm(els.accProvider.value, true);
    }

    els.accountEditor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function closeEditor() {
    editingId = null;
    els.accountEditor.classList.add('hidden');
  }

  function readEditorAccount() {
    const provider = els.accProvider.value || 'custom';
    const preset = getProviderMeta(provider);
    const email = els.accEmail.value.trim();
    const password = els.accPassword.value.trim();
    const host = els.accHost.value.trim() || preset.host;
    const port = Number(els.accPort.value) || 993;

    if (!email || !email.includes('@')) {
      throw new Error('请输入有效的邮箱地址');
    }
    if (!password) {
      throw new Error('请输入授权码 / 应用专用密码');
    }
    if (!host) {
      throw new Error('请输入 IMAP 服务器地址');
    }

    return {
      id: editingId || `acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      provider,
      label: els.accLabel.value.trim() || preset.name,
      email,
      password,
      host,
      port,
      secure: els.accSecure.checked,
      requireImapId: Boolean(preset.requireImapId),
      mailbox: els.accMailbox.value.trim() || 'INBOX',
      enabled: true
    };
  }

  async function saveBackendConfig() {
    settings = {
      ...settings,
      endpointUrl: normalizeEndpointUrl(els.endpointUrl.value),
      apiToken: els.apiToken.value.trim(),
      useEnvAccounts: els.useEnvAccounts.checked
    };
    await chrome.storage.local.set({ settings });
    await sendMessage({ type: 'SETTINGS_UPDATED' });
    setStatus(els.scfTestResult, '已保存后端连接配置 ✓', 'ok');
  }

  async function testBackendConfig() {
    const endpointUrl = normalizeEndpointUrl(els.endpointUrl.value);
    const apiToken = els.apiToken.value.trim();
    if (!endpointUrl) {
      setStatus(els.scfTestResult, '请先填写后端服务 URL', 'err');
      return;
    }

    els.testScfBtn.disabled = true;
    setStatus(els.scfTestResult, '正在检测后端健康状态…');
    const start = Date.now();
    const res = await sendMessage({ type: 'TEST_HEALTH', endpointUrl, apiToken });
    els.testScfBtn.disabled = false;

    if (!res || !res.ok) {
      setStatus(els.scfTestResult, `连接失败：${(res && res.error) || '未知错误'}`, 'err');
      return;
    }

    const d = res.data || {};
    const ms = Date.now() - start;
    if (d.authConfigured && !d.tokenValid) {
      setStatus(
        els.scfTestResult,
        `服务可达 (${ms}ms)，但 API_SECRET 令牌不匹配！请检查访问令牌。`,
        'err'
      );
      return;
    }
    const runtimeNote = d.runtime ? ` · ${d.runtime}` : '';
    const envNote = d.envAccountCount > 0 ? `，云端环境变量账号 ${d.envAccountCount} 个` : '';
    setStatus(els.scfTestResult, `连接成功 (${ms}ms${runtimeNote})，鉴权通过${envNote} ✓`, 'ok');
  }

  async function savePrefs() {
    settings = {
      ...settings,
      smartDetectEnabled: els.smartDetectEnabled.checked,
      smartNotifyToast: els.smartNotifyToast.checked,
      pollIntervalMinutes: Number(els.pollIntervalMinutes.value),
      lookbackMinutes: Number(els.lookbackMinutes.value),
      maxHistory: Number(els.maxHistory.value),
      maxPerAccount: Number(els.maxPerAccount.value),
      autoRefreshOnOpen: els.autoRefreshOnOpen.checked,
      autoCloseAfterCopy: els.autoCloseAfterCopy.checked
    };
    await chrome.storage.local.set({ settings });
    await sendMessage({ type: 'SETTINGS_UPDATED' });
    setStatus(els.prefSaveResult, '偏好设置已保存 ✓', 'ok');
  }

  async function init() {
    populateProviderSelect();

    const data = await chrome.storage.local.get(['settings', 'accounts']);
    settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
    accounts = Array.isArray(data.accounts) ? data.accounts : [];

    const mode = applyTheme(settings.themeMode || 'system');
    renderThemeSegmented(mode);
    renderBackendSegmented(settings.backendType || 'tencent-scf');

    els.endpointUrl.value = settings.endpointUrl || '';
    els.apiToken.value = settings.apiToken || '';
    els.useEnvAccounts.checked = settings.useEnvAccounts !== false;

    els.smartDetectEnabled.checked = settings.smartDetectEnabled !== false;
    els.smartNotifyToast.checked = settings.smartNotifyToast !== false;
    els.pollIntervalMinutes.value = String(settings.pollIntervalMinutes);
    els.lookbackMinutes.value = String(settings.lookbackMinutes);
    els.maxHistory.value = String(settings.maxHistory);
    els.maxPerAccount.value = String(settings.maxPerAccount);
    els.autoRefreshOnOpen.checked = settings.autoRefreshOnOpen !== false;
    els.autoCloseAfterCopy.checked = Boolean(settings.autoCloseAfterCopy);

    renderAccountList();

    els.themeSegmented.querySelectorAll('.seg-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = applyTheme(btn.dataset.themeVal);
        settings = { ...settings, themeMode: next };
        renderThemeSegmented(next);
        await chrome.storage.local.set({ settings });
      });
    });

    els.backendSegmented.querySelectorAll('.seg-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        renderBackendSegmented(btn.dataset.backend);
      });
    });

    els.toggleTokenBtn.addEventListener('click', () => {
      const hidden = els.apiToken.type === 'password';
      els.apiToken.type = hidden ? 'text' : 'password';
      els.toggleTokenBtn.textContent = hidden ? '隐藏' : '显示';
    });

    els.saveScfBtn.addEventListener('click', saveBackendConfig);
    els.testScfBtn.addEventListener('click', testBackendConfig);
    els.resetCacheBtn.addEventListener('click', async () => {
      await sendMessage({ type: 'RESET_UID_CACHE' });
      setStatus(els.prefSaveResult, '已重置各邮箱 UID 增量缓存 ✓', 'ok');
    });
    els.savePrefsBtn.addEventListener('click', savePrefs);

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => openEditor(btn.dataset.preset));
    });

    els.accProvider.addEventListener('change', () => {
      applyProviderPresetToForm(els.accProvider.value, false);
    });

    els.cancelEditBtn.addEventListener('click', closeEditor);

    els.testEditorAccountBtn.addEventListener('click', async () => {
      let candidate;
      try {
        candidate = readEditorAccount();
      } catch (err) {
        setStatus(els.accountTestResult, err.message, 'err');
        return;
      }

      const endpointUrl = normalizeEndpointUrl(els.endpointUrl.value) || settings.endpointUrl;
      const apiToken = els.apiToken.value.trim() || settings.apiToken;
      if (!endpointUrl) {
        setStatus(els.accountTestResult, '请先在上方填写并保存后端服务 URL', 'err');
        return;
      }

      els.testEditorAccountBtn.disabled = true;
      setStatus(els.accountTestResult, '正在通过后端测试 IMAP 登录…');
      const res = await sendMessage({
        type: 'TEST_ACCOUNT',
        endpointUrl,
        apiToken,
        account: candidate
      });
      els.testEditorAccountBtn.disabled = false;

      if (res && res.ok && res.data && res.data.ok) {
        setStatus(
          els.accountTestResult,
          `IMAP 登录成功！收件箱共 ${res.data.messageCount} 封邮件 (${res.data.latencyMs}ms) ✓`,
          'ok'
        );
      } else {
        setStatus(
          els.accountTestResult,
          `登录失败：${(res && res.error) || '未知错误'}`,
          'err'
        );
      }
    });

    els.saveAccountBtn.addEventListener('click', async () => {
      let acc;
      try {
        acc = readEditorAccount();
      } catch (err) {
        setStatus(els.accountTestResult, err.message, 'err');
        return;
      }

      const idx = accounts.findIndex((a) => a.id === acc.id);
      if (idx >= 0) {
        acc.enabled = accounts[idx].enabled !== false;
        accounts[idx] = acc;
      } else {
        accounts.push(acc);
      }
      await persistAccounts();
      closeEditor();
    });
  }

  init();
})();
