'use strict';

importScripts('shared/providers.js');

const ALARM_NAME = 'mevc-poll';
const SMART_ALARM_NAME = 'mevc-smart-tick';
const { DEFAULT_SETTINGS, normalizeEndpointUrl } = self.MevcShared;

let smartBurst = {
  active: false,
  tabId: null,
  host: '',
  reason: '',
  startedAt: 0,
  endsAt: 0,
  intervalMs: 8000,
  targetAccountIds: null, // null = all accounts, array = scoped subset
  targetLabels: [],
  baselineIds: new Set()
};
let smartTimer = null;
let lastPassiveCheckAt = 0;

/**
 * Match a masked email like "luy***@gmail.com" or "145****59@qq.com" against a full email.
 */
function matchesMaskedEmail(masked, fullEmail) {
  const m = String(masked || '').trim().toLowerCase();
  const f = String(fullEmail || '').trim().toLowerCase();
  const mAt = m.lastIndexOf('@');
  const fAt = f.lastIndexOf('@');
  if (mAt === -1 || fAt === -1) return false;

  const mDomain = m.slice(mAt + 1);
  const fDomain = f.slice(fAt + 1);
  if (mDomain !== fDomain) return false;

  const mLocal = m.slice(0, mAt).replace(/[*•·]+/g, '*');
  const fLocal = f.slice(0, fAt);
  if (!mLocal.includes('*')) return mLocal === fLocal;

  const parts = mLocal.split('*');
  const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`^${escaped.join('.*')}$`, 'i');
  return re.test(fLocal);
}

/**
 * Resolve which enabled mailbox(es) should be polled based on detected/typed emails on the page.
 * Returns { accounts, targeted, labels }.
 */
function matchAccountsForPage(enabledAccounts, { typedEmail = '', candidateEmails = [] } = {}) {
  if (!Array.isArray(enabledAccounts) || enabledAccounts.length <= 1) {
    return {
      accounts: enabledAccounts,
      targeted: enabledAccounts.length === 1,
      labels: enabledAccounts.map((a) => a.label || a.email)
    };
  }

  const typed = String(typedEmail || '').trim().toLowerCase();
  const candidates = Array.isArray(candidateEmails)
    ? candidateEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
    : [];

  // 1. Exact match on typed/remembered email (highest confidence)
  if (typed) {
    const exactTyped = enabledAccounts.filter((a) => String(a.email || '').trim().toLowerCase() === typed);
    if (exactTyped.length > 0) {
      return {
        accounts: exactTyped,
        targeted: true,
        labels: exactTyped.map((a) => a.label || a.email)
      };
    }
  }

  // 2. Exact match on any email visibly displayed on the page
  const exactVisible = enabledAccounts.filter((a) => {
    const email = String(a.email || '').trim().toLowerCase();
    return candidates.includes(email);
  });
  if (exactVisible.length > 0) {
    return {
      accounts: exactVisible,
      targeted: true,
      labels: exactVisible.map((a) => a.label || a.email)
    };
  }

  // 3. Masked email match (e.g. "145****59@qq.com", "l***@gmail.com", "***@luyii.cn")
  const maskedCandidates = candidates.filter((c) => /[*•·]/.test(c));
  if (maskedCandidates.length > 0) {
    const maskedMatches = enabledAccounts.filter((a) =>
      maskedCandidates.some((m) => matchesMaskedEmail(m, a.email))
    );
    if (maskedMatches.length > 0) {
      return {
        accounts: maskedMatches,
        targeted: true,
        labels: maskedMatches.map((a) => a.label || a.email)
      };
    }
  }

  // 4. Fallback: no matching email on page -> query all enabled accounts
  return {
    accounts: enabledAccounts,
    targeted: false,
    labels: enabledAccounts.map((a) => a.label || a.email)
  };
}

async function getState() {
  const data = await chrome.storage.local.get([
    'settings',
    'accounts',
    'codes',
    'dismissedIds',
    'accountStatuses',
    'lastUids',
    'lastSyncAt',
    'lastError'
  ]);
  return {
    settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
    accounts: Array.isArray(data.accounts) ? data.accounts : [],
    codes: Array.isArray(data.codes) ? data.codes : [],
    dismissedIds: Array.isArray(data.dismissedIds) ? data.dismissedIds : [],
    accountStatuses: Array.isArray(data.accountStatuses) ? data.accountStatuses : [],
    lastUids: data.lastUids && typeof data.lastUids === 'object' ? data.lastUids : {},
    lastSyncAt: data.lastSyncAt || null,
    lastError: data.lastError || ''
  };
}

function serializeSmartBurst() {
  return {
    active: Boolean(smartBurst.active),
    tabId: smartBurst.tabId,
    host: smartBurst.host,
    reason: smartBurst.reason,
    startedAt: smartBurst.startedAt,
    endsAt: smartBurst.endsAt,
    targetLabels: Array.isArray(smartBurst.targetLabels) ? smartBurst.targetLabels : []
  };
}

async function updateBadge(codesInput) {
  const codes = Array.isArray(codesInput)
    ? codesInput
    : (await chrome.storage.local.get('codes')).codes || [];
  const now = Date.now();
  const activeUncopied = codes.filter((c) => !c.copiedAt && c.expiresAt > now).length;

  if (smartBurst.active && now < smartBurst.endsAt) {
    await chrome.action.setBadgeBackgroundColor({ color: '#52c41a' });
    await chrome.action.setBadgeText({ text: activeUncopied > 0 ? String(Math.min(activeUncopied, 99)) : '…' });
    return;
  }

  await chrome.action.setBadgeBackgroundColor({ color: '#2f54eb' });
  await chrome.action.setBadgeText({
    text: activeUncopied > 0 ? String(Math.min(activeUncopied, 99)) : ''
  });
}

async function configureAlarm(settings) {
  await chrome.alarms.clear(ALARM_NAME);
  const mins = Number(settings.pollIntervalMinutes || 0);
  if (mins > 0 && normalizeEndpointUrl(settings.endpointUrl)) {
    const periodInMinutes = Math.max(0.5, mins);
    chrome.alarms.create(ALARM_NAME, { periodInMinutes });
  }
}

async function callBackend(endpointUrl, apiToken, path, options = {}) {
  const base = normalizeEndpointUrl(endpointUrl);
  if (!base) {
    throw new Error('请先在设置中填写腾讯云函数 URL（或本地测试地址）');
  }
  const url = `${base}${path}`;
  const headers = {
    'Content-Type': 'application/json'
  };
  if (apiToken) {
    headers['X-API-Token'] = apiToken;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 25000);

  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`云函数返回了非 JSON 响应 (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error((json && json.error) || `请求失败 (HTTP ${res.status})`);
    }
    return json;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('请求云函数超时，请检查网络或云函数地域/超时配置');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

let syncInFlight = null;

async function syncCodes(options = {}) {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const state = await getState();
    const { settings, accounts, codes: existingCodes, dismissedIds } = state;
    const base = normalizeEndpointUrl(settings.endpointUrl);

    if (!base) {
      return {
        ok: false,
        error: '尚未配置云函数 URL',
        codes: existingCodes,
        newCodes: [],
        accountStatuses: state.accountStatuses,
        lastSyncAt: state.lastSyncAt
      };
    }

    const enabledAccounts = accounts.filter((a) => a && a.enabled !== false);
    const hasFilter = Array.isArray(options.targetAccountIds) && options.targetAccountIds.length > 0;
    const targetSet = hasFilter ? new Set(options.targetAccountIds) : null;
    const selectedAccounts = targetSet
      ? enabledAccounts.filter((a) => targetSet.has(a.id) || targetSet.has(String(a.email || '').toLowerCase()))
      : enabledAccounts;
    const useEnvAccounts = hasFilter ? false : settings.useEnvAccounts;

    if (selectedAccounts.length === 0 && !useEnvAccounts) {
      return {
        ok: false,
        error: '尚未添加启用的邮箱账号',
        codes: existingCodes,
        newCodes: [],
        accountStatuses: [],
        lastSyncAt: state.lastSyncAt
      };
    }

    try {
      const payload = await callBackend(base, settings.apiToken, '/api/fetch-codes', {
        method: 'POST',
        body: {
          accounts: selectedAccounts,
          lookbackMinutes: settings.lookbackMinutes,
          maxPerAccount: settings.maxPerAccount,
          useEnvAccounts,
          lastUids: options.forceRefresh ? {} : state.lastUids,
          forceRefresh: Boolean(options.forceRefresh)
        }
      });

      const dismissedSet = new Set(dismissedIds);
      const byId = new Map();
      for (const old of existingCodes) {
        byId.set(old.id, old);
      }

      const newCodes = [];
      for (const incoming of payload.codes || []) {
        if (dismissedSet.has(incoming.id)) continue;
        const prev = byId.get(incoming.id);
        if (!prev) {
          newCodes.push(incoming);
        }
        byId.set(incoming.id, {
          ...incoming,
          copiedAt: prev ? prev.copiedAt || null : null
        });
      }

      const maxHistory = Math.max(10, Math.min(200, Number(settings.maxHistory) || 50));
      const mergedCodes = Array.from(byId.values())
        .sort((a, b) => b.receivedAt - a.receivedAt)
        .slice(0, maxHistory);

      const now = Date.now();
      const incomingStatuses = Array.isArray(payload.accountStatuses) ? payload.accountStatuses : [];
      // Persist per-mailbox highest seen UID for incremental zero-download checks
      const nextLastUids = { ...(options.forceRefresh ? {} : state.lastUids) };
      for (const st of incomingStatuses) {
        if (st && st.ok && st.email && Number(st.lastUid) > 0) {
          const em = String(st.email).toLowerCase();
          nextLastUids[em] = Math.max(Number(nextLastUids[em] || 0), Number(st.lastUid));
        }
      }
      // When querying only 1 targeted account, merge its fresh status with existing statuses
      let accountStatuses = incomingStatuses;
      if (hasFilter && state.accountStatuses.length > 0) {
        const statusMap = new Map(state.accountStatuses.map((st) => [String(st.email || '').toLowerCase(), st]));
        for (const st of incomingStatuses) {
          statusMap.set(String(st.email || '').toLowerCase(), st);
        }
        accountStatuses = Array.from(statusMap.values());
      }

      await chrome.storage.local.set({
        codes: mergedCodes,
        accountStatuses,
        lastUids: nextLastUids,
        lastSyncAt: now,
        lastError: ''
      });
      await updateBadge(mergedCodes);

      return {
        ok: true,
        codes: mergedCodes,
        newCodes: newCodes.sort((a, b) => b.receivedAt - a.receivedAt),
        accountStatuses,
        cached: Boolean(payload.cached),
        lastSyncAt: now
      };
    } catch (err) {
      const message = err.message || '同步失败';
      await chrome.storage.local.set({ lastError: message });
      return {
        ok: false,
        error: message,
        codes: existingCodes,
        newCodes: [],
        accountStatuses: state.accountStatuses,
        lastSyncAt: state.lastSyncAt
      };
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

async function stopSmartBurst() {
  clearTimeout(smartTimer);
  smartTimer = null;
  await chrome.alarms.clear(SMART_ALARM_NAME);
  smartBurst = {
    active: false,
    tabId: null,
    host: '',
    reason: '',
    startedAt: 0,
    endsAt: 0,
    intervalMs: 8000,
    targetAccountIds: null,
    targetLabels: [],
    baselineIds: new Set()
  };
  await updateBadge();
}

async function notifyTabWithCode(tabId, codeItem) {
  if (!tabId || !codeItem) return;
  try {
    const state = await getState();
    if (state.settings.smartNotifyToast === false) return;
    await chrome.tabs.sendMessage(tabId, {
      type: 'NEW_OTP_TOAST',
      code: codeItem
    });
  } catch {
    // Tab may have closed or navigated away
  }
}

async function runSmartBurstTick() {
  if (!smartBurst.active) return;
  if (Date.now() >= smartBurst.endsAt) {
    await stopSmartBurst();
    return;
  }

  const res = await syncCodes({
    targetAccountIds: smartBurst.targetAccountIds
  });
  if (res && res.ok) {
    const freshArrival = (res.newCodes || []).find(
      (c) => !smartBurst.baselineIds.has(c.id) && c.expiresAt > Date.now()
    );
    if (freshArrival) {
      const targetTabId = smartBurst.tabId;
      await stopSmartBurst();
      await notifyTabWithCode(targetTabId, freshArrival);
      return;
    }
  }

  if (Date.now() < smartBurst.endsAt && smartBurst.active) {
    clearTimeout(smartTimer);
    smartTimer = setTimeout(() => {
      runSmartBurstTick();
    }, smartBurst.intervalMs);
  } else {
    await stopSmartBurst();
  }
}

async function handleOtpPageSignal(msg, sender) {
  const state = await getState();
  const s = state.settings;
  if (s.smartDetectEnabled === false) return { ok: true, skipped: 'disabled' };
  if (!normalizeEndpointUrl(s.endpointUrl)) return { ok: false, skipped: 'no_endpoint' };

  const enabledAccounts = state.accounts.filter((a) => a && a.enabled !== false);
  if (enabledAccounts.length === 0 && !s.useEnvAccounts) {
    return { ok: false, skipped: 'no_accounts' };
  }

  const reason = msg.reason || 'field_detected';
  const tabId = sender && sender.tab ? sender.tab.id : null;
  const host = String(msg.host || '').slice(0, 80);
  const now = Date.now();

  const match = matchAccountsForPage(enabledAccounts, {
    typedEmail: msg.typedEmail,
    candidateEmails: msg.candidateEmails
  });
  const targetAccountIds = match.targeted ? match.accounts.map((a) => a.id) : null;

  if (reason === 'field_detected') {
    if (smartBurst.active || now - lastPassiveCheckAt < 20000) {
      return { ok: true, skipped: 'throttled' };
    }
    lastPassiveCheckAt = now;
    const res = await syncCodes({ targetAccountIds });
    if (res && res.ok && res.newCodes && res.newCodes.length > 0) {
      const fresh = res.newCodes.find((c) => c.expiresAt > Date.now());
      if (fresh) await notifyTabWithCode(tabId, fresh);
    }
    return {
      ok: true,
      mode: 'passive_check',
      targeted: match.targeted,
      targetLabels: match.labels,
      smartBurst: serializeSmartBurst()
    };
  }

  const maxSec = reason === 'send_clicked'
    ? Math.max(30, Math.min(300, Number(s.smartBurstMaxSeconds) || 120))
    : Math.max(30, Math.min(120, Math.floor((Number(s.smartBurstMaxSeconds) || 120) / 2)));
  const intervalMs = Math.max(5000, Math.min(20000, (Number(s.smartBurstIntervalSeconds) || 8) * 1000));

  smartBurst = {
    active: true,
    tabId,
    host,
    reason,
    startedAt: now,
    endsAt: now + maxSec * 1000,
    intervalMs,
    targetAccountIds,
    targetLabels: match.targeted ? match.labels : [],
    baselineIds: new Set(state.codes.map((c) => c.id))
  };

  await updateBadge(state.codes);

  chrome.alarms.create(SMART_ALARM_NAME, { periodInMinutes: 0.5 });

  clearTimeout(smartTimer);
  const initialDelay = reason === 'send_clicked' ? 3500 : 1200;
  smartTimer = setTimeout(() => {
    runSmartBurstTick();
  }, initialDelay);

  return {
    ok: true,
    mode: 'burst_started',
    targeted: match.targeted,
    targetLabels: match.labels,
    smartBurst: serializeSmartBurst()
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  const state = await getState();
  await configureAlarm(state.settings);
  await updateBadge(state.codes);
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getState();
  await configureAlarm(state.settings);
  await updateBadge(state.codes);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await syncCodes();
  } else if (alarm.name === SMART_ALARM_NAME) {
    if (smartBurst.active && Date.now() < smartBurst.endsAt) {
      await runSmartBurstTick();
    } else {
      await stopSmartBurst();
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case 'GET_STATE': {
        const state = await getState();
        await updateBadge(state.codes);
        sendResponse({ ok: true, ...state, smartBurst: serializeSmartBurst() });
        break;
      }

      case 'OTP_PAGE_SIGNAL': {
        const res = await handleOtpPageSignal(msg, sender);
        sendResponse(res);
        break;
      }

      case 'STOP_SMART_BURST': {
        await stopSmartBurst();
        sendResponse({ ok: true, smartBurst: serializeSmartBurst() });
        break;
      }

      case 'SYNC_NOW': {
        const res = await syncCodes({
          targetAccountIds: msg.targetAccountIds,
          forceRefresh: Boolean(msg.forceRefresh)
        });
        sendResponse({ ...res, smartBurst: serializeSmartBurst() });
        break;
      }

      case 'RESET_UID_CACHE': {
        await chrome.storage.local.set({ lastUids: {} });
        sendResponse({ ok: true });
        break;
      }

      case 'TEST_HEALTH': {
        try {
          const res = await callBackend(msg.endpointUrl, msg.apiToken, '/health', {
            method: 'GET',
            timeoutMs: 12000
          });
          sendResponse({ ok: true, data: res });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        break;
      }

      case 'TEST_ACCOUNT': {
        try {
          const state = await getState();
          const endpointUrl = msg.endpointUrl || state.settings.endpointUrl;
          const apiToken = msg.apiToken !== undefined ? msg.apiToken : state.settings.apiToken;
          const res = await callBackend(endpointUrl, apiToken, '/api/test', {
            method: 'POST',
            body: { account: msg.account },
            timeoutMs: 20000
          });
          sendResponse({ ok: true, data: res });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        break;
      }

      case 'MARK_COPIED': {
        const state = await getState();
        const now = Date.now();
        const updated = state.codes.map((c) =>
          c.id === msg.id ? { ...c, copiedAt: now } : c
        );
        await chrome.storage.local.set({ codes: updated });
        await updateBadge(updated);
        sendResponse({ ok: true, codes: updated });
        break;
      }

      case 'DELETE_CODE': {
        const state = await getState();
        const updated = state.codes.filter((c) => c.id !== msg.id);
        const dismissedIds = Array.from(new Set([...state.dismissedIds, msg.id])).slice(-200);
        await chrome.storage.local.set({ codes: updated, dismissedIds });
        await updateBadge(updated);
        sendResponse({ ok: true, codes: updated });
        break;
      }

      case 'CLEAR_EXPIRED': {
        const state = await getState();
        const now = Date.now();
        const removedIds = state.codes.filter((c) => c.expiresAt <= now).map((c) => c.id);
        const updated = state.codes.filter((c) => c.expiresAt > now);
        const dismissedIds = Array.from(new Set([...state.dismissedIds, ...removedIds])).slice(-200);
        await chrome.storage.local.set({ codes: updated, dismissedIds });
        await updateBadge(updated);
        sendResponse({ ok: true, codes: updated });
        break;
      }

      case 'CLEAR_ALL': {
        const state = await getState();
        const removedIds = state.codes.map((c) => c.id);
        const dismissedIds = Array.from(new Set([...state.dismissedIds, ...removedIds])).slice(-200);
        await chrome.storage.local.set({ codes: [], dismissedIds });
        await updateBadge([]);
        sendResponse({ ok: true, codes: [] });
        break;
      }

      case 'SETTINGS_UPDATED': {
        const state = await getState();
        await configureAlarm(state.settings);
        if (state.settings.smartDetectEnabled === false && smartBurst.active) {
          await stopSmartBurst();
        }
        await updateBadge(state.codes);
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: 'Unknown message type' });
    }
  })();

  return true;
});
