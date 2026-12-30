const STATE_PREFIX = "tab_";
const REFRESH_PREFIX = "refresh_";
const BADGE_PREFIX = "badge_";
const HISTORY_KEY = "siteHistory";
const MAX_HISTORY = 12;
const UNSEEN_KEY = "changedTabs";
const DRAFTS_KEY = "pageDrafts"; // Switches set on pages that were never started
const LOAD_LIMIT = 30000; // How long a page may keep loading before its timer carries on
const IDLE_TITLE = "Shogan Auto Refresh";

// Everything that changes saved data runs one at a time, so a Stop can't be undone by a reload finishing at that moment.
let lastJob = Promise.resolve();
function inOrder(job) {
  const run = lastJob.then(job);
  lastJob = run.catch(() => {});
  return run;
}

function stateKey(tabId) { return `${STATE_PREFIX}${tabId}`; }
function refreshAlarm(tabId) { return `${REFRESH_PREFIX}${tabId}`; }
function badgeAlarm(tabId) { return `${BADGE_PREFIX}${tabId}`; }

async function getState(tabId) {
  const data = await chrome.storage.local.get(stateKey(tabId));
  return data[stateKey(tabId)] || null;
}

async function saveState(tabId, state) {
  await chrome.storage.local.set({ [stateKey(tabId)]: state });
}

async function removeState(tabId) {
  await chrome.storage.local.remove(stateKey(tabId));
}

async function getHistory() {
  const data = await chrome.storage.local.get(HISTORY_KEY);
  return Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
}

async function saveHistory(history) {
  await chrome.storage.local.set({ [HISTORY_KEY]: history.slice(0, MAX_HISTORY) });
}

// What makes two addresses the same page. "#/inbox" and "#!inbox" are whole pages on some sites; other "#" parts are only places on one.
function normalized(url) {
  try {
    const u = new URL(url);
    if (!/^#[!/]/.test(u.hash)) u.hash = "";
    return u.toString();
  } catch {
    return url;
  }
}

function sameTarget(a, b) {
  return normalized(a) === normalized(b);
}

async function rememberSite(targetUrl, intervalSeconds, autoStart = true, openOnChange = false, jumpOnChange = false) {
  const url = targetUrl;
  const history = await getHistory();
  const filtered = history.filter(item => !sameTarget(item.url, url));

  filtered.unshift({
    url,
    intervalSeconds,
    autoStart,
    openOnChange,
    jumpOnChange,
    lastUsedAt: Date.now()
  });

  await saveHistory(filtered);
}

async function removeHistorySite(targetUrl) {
  const history = await getHistory();
  await saveHistory(history.filter(item => !sameTarget(item.url, targetUrl)));
}

async function getDrafts() {
  const drafts = (await chrome.storage.local.get(DRAFTS_KEY))[DRAFTS_KEY];
  return Array.isArray(drafts) ? drafts : [];
}

// Changes a page's switches, whether or not it has been started yet.
async function setSwitches(url, switches) {
  const history = await getHistory();
  const saved = history.find(item => sameTarget(item.url, url));
  if (saved) {
    Object.assign(saved, switches);
    await saveHistory(history);
    return;
  }
  const drafts = await getDrafts();
  const draft = drafts.find(item => sameTarget(item.url, url));
  const others = drafts.filter(item => item !== draft);
  await chrome.storage.local.set({ [DRAFTS_KEY]: [{ ...draft, url, ...switches }, ...others].slice(0, MAX_HISTORY) });
}

async function forgetDraft(url) {
  const drafts = await getDrafts();
  await chrome.storage.local.set({ [DRAFTS_KEY]: drafts.filter(item => !sameTarget(item.url, url)) });
}

async function findHistorySite(url) {
  const history = await getHistory();
  return history.find(item => sameTarget(item.url, url)) || null;
}

async function clearTabAlarms(tabId) {
  await chrome.alarms.clear(refreshAlarm(tabId));
  await chrome.alarms.clear(badgeAlarm(tabId));
}

// Pages that changed and haven't been looked at yet: { tabId: url }
async function getUnseen() {
  return (await chrome.storage.local.get(UNSEEN_KEY))[UNSEEN_KEY] || {};
}

async function setUnseen(tabId, url) {
  const unseen = await getUnseen();
  if (unseen[tabId] === url || (!url && !unseen[tabId])) return;
  if (url) unseen[tabId] = url;
  else delete unseen[tabId];
  await chrome.storage.local.set({ [UNSEEN_KEY]: unseen });
  await showUnseen();
}

// The badge without a tab id shows on every tab that has no countdown of its own.
async function showUnseen() {
  const urls = Object.values(await getUnseen());
  await chrome.action.setBadgeBackgroundColor({ color: "#1F5FA8" });
  await chrome.action.setBadgeTextColor({ color: "#FFFFFF" });
  await chrome.action.setBadgeText({ text: urls.length ? "NEW" : "" });
  await chrome.action.setTitle({ title: urls.length ? `Page changed: ${urls.join(", ")}` : IDLE_TITLE });
  const all = await chrome.storage.local.get(null);
  for (const key of Object.keys(all)) {
    if (key.startsWith(STATE_PREFIX)) await updateBadge(Number(key.slice(STATE_PREFIX.length)));
  }
}

async function clearBadge(tabId) {
  try {
    await chrome.action.setBadgeText({ tabId });
    await chrome.action.setTitle({ tabId, title: IDLE_TITLE });
  } catch {}
}

async function setBadge(tabId, text, color, title) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeTextColor({ tabId, color: "#FFFFFF" });
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setTitle({ tabId, title: `${IDLE_TITLE} — ${title}` });
  } catch {}
}

async function updateBadge(tabId) {
  const state = await getState(tabId);
  if (state?.ended && !state.ended.seen) {
    await setBadge(tabId, "!", "#555555", "stopped, this tab left the selected page");
    return;
  }
  if (!state?.enabled) {
    await clearBadge(tabId);
    return;
  }

  const unseen = Object.values(await getUnseen());
  if (unseen.length) {
    await setBadge(tabId, "NEW", "#1F5FA8", `page changed: ${unseen.join(", ")}`);
    return;
  }

  // A normal reload keeps its number. Only a slow one shows that it is waiting.
  if (!state.nextRefreshAt || (state.loadingSince && Date.now() - state.loadingSince > 5000)) {
    await setBadge(tabId, "…", "#D71920", "waiting for the page to load");
    return;
  }

  const remaining = Math.max(0, Math.ceil((state.nextRefreshAt - Date.now()) / 1000));
  let text;

  if (remaining < 100) {
    text = String(remaining);
  } else {
    const mins = Math.ceil(remaining / 60);
    text = mins < 100 ? `${mins}m` : "99+";
  }

  await setBadge(tabId, text, "#D71920", `${remaining}s until refresh`);
}

async function startAlarms(tabId, when) {
  await chrome.alarms.create(refreshAlarm(tabId), { when });
  await chrome.alarms.create(badgeAlarm(tabId), {
    delayInMinutes: 1 / 60,
    periodInMinutes: 1 / 60
  });
}

async function scheduleForTab(tabId, state) {
  await clearTabAlarms(tabId);
  state.nextRefreshAt = Date.now() + state.intervalSeconds * 1000;
  state.loadingSince = null;
  await saveState(tabId, state);
  await startAlarms(tabId, state.nextRefreshAt);
  await updateBadge(tabId);
}

// While a page loads, the refresh alarm is the time limit. Finishing sooner replaces it with the normal timer.
async function waitForLoad(tabId, state) {
  await clearTabAlarms(tabId);
  state.loadingSince = Date.now();
  await saveState(tabId, state);
  await startAlarms(tabId, state.loadingSince + LOAD_LIMIT);
  await updateBadge(tabId);
}

async function forgetTab(tabId) {
  await clearTabAlarms(tabId);
  await removeState(tabId);
  await clearBadge(tabId);
  await setUnseen(tabId, null);
}

// Remembering the stop keeps auto-start from undoing it when the same tab is reloaded.
async function stopTab(tabId) {
  const state = await getState(tabId);
  await forgetTab(tabId);
  if (state?.enabled) {
    await saveState(tabId, { enabled: false, stopped: true, targetUrl: state.targetUrl, intervalSeconds: state.intervalSeconds });
  }
}

async function endMoved(tabId, state, url) {
  await clearTabAlarms(tabId);
  await setUnseen(tabId, null);
  await saveState(tabId, { ...state, enabled: false, nextRefreshAt: null, loadingSince: null, ended: { url } });
  await updateBadge(tabId);
}

// Runs in the page's isolated world. Only a digest leaves the page.
async function pageSignature(wait) {
  const read = () => (document.body?.innerText || "").replace(/\s+/g, " ").trim();
  await new Promise(resolve => setTimeout(resolve, wait));
  let text = read();
  for (let i = 0; !text && i < 4; i++) {
    await new Promise(resolve => setTimeout(resolve, wait / 4));
    text = read();
  }
  if (!text) return { url: location.href, hash: null };
  // Two independent 32-bit hashes work on HTTP pages too (no secure-context API).
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  }
  return {url: location.href, hash: `${text.length}:${a >>> 0}:${b >>> 0}`};
}

// Jumps only when the page was steady before, so a clock or view counter can't keep pulling the tab forward.
async function reportChange(tabId, tab, jump) {
  const win = await chrome.windows.get(tab.windowId);
  if (tab.active && win.focused) return;
  if (jump) {
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return;
  }
  await setUnseen(tabId, tab.url);
}

const checkingTabs = new Set();
async function checkPageChange(tabId) {
  if (checkingTabs.has(tabId)) return;
  const before = await getState(tabId);
  if (!before?.enabled || !before.openOnChange) return;
  checkingTabs.add(tabId);
  try {
    // Many pages fill in their text after loading, so give them time, but be done before a short timer refreshes again.
    const wait = Math.min(4000, before.intervalSeconds * 400);
    const [sample] = await chrome.scripting.executeScript({target:{tabId}, func:pageSignature, args:[wait]});
    const result = sample?.result;
    await inOrder(async () => {
      const current = await getState(tabId);
      const tab = await chrome.tabs.get(tabId);
      // Never revive stopped timers or act on a new page/session after an async read.
      if (!current?.enabled || !current.openOnChange || current.watchId !== before.watchId ||
          !result || !sameTarget(result.url, current.targetUrl) || !sameTarget(tab.url, current.targetUrl) || tab.status === "loading") return;
      if (!result.hash) {
        current.changeCheckError = "This page has no text to check for changes.";
        await saveState(tabId, current);
        return;
      }
      const changed = Boolean(current.pageHash && current.pageHash !== result.hash);
      const wasSteady = !current.changedLastTime;
      current.pageHash = result.hash;
      current.changedLastTime = changed;
      current.changeCheckError = null;
      await saveState(tabId, current);
      if (changed) await reportChange(tabId, tab, current.jumpOnChange === true && wasSteady);
    });
  } catch {
    await inOrder(async () => {
      const current = await getState(tabId);
      if (current?.enabled && !current.loadingSince && current.openOnChange && current.watchId === before.watchId) {
        current.changeCheckError = "Change detection is unavailable on this page.";
        await saveState(tabId, current);
      }
    });
  } finally { checkingTabs.delete(tabId); }
}

// A second tab of a page that is already being refreshed doesn't start another timer by itself.
async function runsElsewhere(tabId, url) {
  return (await getRunning()).some(item => item.tabId !== tabId && sameTarget(item.url, url) && sameTarget(item.tabUrl, url));
}

async function startSavedSiteIfMatched(tabId, tabUrl) {
  if (!tabUrl?.startsWith("http://") && !tabUrl?.startsWith("https://")) return;

  const existing = await getState(tabId);
  if ((existing?.enabled || existing?.stopped) && sameTarget(existing.targetUrl, tabUrl)) return;

  const saved = await findHistorySite(tabUrl);
  if (!saved?.autoStart || await runsElsewhere(tabId, tabUrl)) return;

  await scheduleForTab(tabId, {
    enabled: true,
    intervalSeconds: saved.intervalSeconds,
    targetUrl: saved.url,
    autoStarted: true,
    openOnChange: saved.openOnChange === true,
    jumpOnChange: saved.jumpOnChange === true,
    watchId: crypto.randomUUID()
  });
}

async function getRunning() {
  const all = await chrome.storage.local.get(null);
  const found = await Promise.all(Object.entries(all).map(async ([key, state]) => {
    if (!key.startsWith(STATE_PREFIX) || !state?.enabled) return null;
    const tabId = Number(key.slice(STATE_PREFIX.length));
    try {
      const { title, url: tabUrl } = await chrome.tabs.get(tabId);
      return { tabId, url: state.targetUrl, tabUrl: tabUrl || "", title, nextRefreshAt: state.nextRefreshAt, loading: Boolean(state.loadingSince) };
    } catch { return null; }
  }));
  return found.filter(Boolean);
}

function validInterval(seconds) {
  return Number.isInteger(seconds) && seconds >= 5 && seconds <= 86400;
}

// Each returns what the popup should be told. Runs through inOrder.
const actions = {
  async START({ tabId, intervalSeconds, targetUrl, autoStart, openOnChange, jumpOnChange }) {
    if (!validInterval(intervalSeconds)) return { ok: false, error: "Choose between 5 seconds and 24 hours." };
    if (!/^https?:\/\//i.test(targetUrl)) return { ok: false, error: "That page can't be refreshed." };

    const tab = await chrome.tabs.get(tabId);
    const state = {
      enabled: true,
      intervalSeconds,
      targetUrl: new URL(targetUrl).href,
      nextRefreshAt: null,
      autoStarted: false,
      openOnChange: openOnChange === true,
      jumpOnChange: jumpOnChange === true,
      watchId: crypto.randomUUID()
    };
    const navigating = !sameTarget(tab.url || "", state.targetUrl);
    if (navigating) {
      await chrome.tabs.update(tabId, { url: state.targetUrl });
      // Moving to another "#" part doesn't load the page again, so there is nothing to wait for.
      if ((tab.url || "").split("#")[0] === state.targetUrl.split("#")[0]) await scheduleForTab(tabId, state);
      else await waitForLoad(tabId, state);
    } else {
      await scheduleForTab(tabId, state);
    }
    await rememberSite(state.targetUrl, intervalSeconds, autoStart === true, state.openOnChange, state.jumpOnChange);
    await forgetDraft(state.targetUrl);
    return { navigating };
  },

  async SET_INTERVAL({ tabId, intervalSeconds }) {
    if (!validInterval(intervalSeconds)) return { ok: false, error: "Choose between 5 seconds and 24 hours." };
    const state = await getState(tabId);
    if (!state?.enabled) return { ok: false, error: "The timer has already stopped." };
    state.intervalSeconds = intervalSeconds;
    if (state.loadingSince) await saveState(tabId, state);
    else await scheduleForTab(tabId, state);
    const history = await getHistory();
    const item = history.find(x => sameTarget(x.url, state.targetUrl));
    if (item) { item.intervalSeconds = intervalSeconds; await saveHistory(history); }
  },

  async SET_OPEN_ON_CHANGE({ tabId, targetUrl, openOnChange, jumpOnChange }) {
    await setSwitches(targetUrl, { openOnChange: openOnChange === true, jumpOnChange: jumpOnChange === true });
    const current = await getState(tabId);
    if (!current?.enabled || !sameTarget(current.targetUrl, targetUrl)) return;
    if (current.openOnChange !== (openOnChange === true)) {
      current.pageHash = null;
      current.changedLastTime = false;
      current.changeCheckError = null;
      current.watchId = crypto.randomUUID();
    }
    current.openOnChange = openOnChange === true;
    current.jumpOnChange = jumpOnChange === true;
    await saveState(tabId, current);
  },

  async STOP({ tabId }) { await stopTab(tabId); },

  // The popup has shown why the timer stopped, so the "!" has done its job.
  async SAW_ENDED({ tabId }) {
    const state = await getState(tabId);
    if (!state?.ended) return;
    state.ended.seen = true;
    await saveState(tabId, state);
    await updateBadge(tabId);
  },

  async GO_TO_TAB({ tabId }) {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    await setUnseen(tabId, null);
  },

  async REMOVE_HISTORY({ targetUrl }) { await removeHistorySite(targetUrl); },

  async CLEAR_HISTORY() {
    await saveHistory([]);
    await chrome.storage.local.remove(DRAFTS_KEY);
  },

  // Undo. Anything started again in the meantime keeps its newer settings.
  async PUT_BACK({ items, drafts = [] }) {
    const history = await getHistory();
    const newer = await getDrafts();
    const missing = items.filter(item => !history.some(x => sameTarget(x.url, item.url)))
      .map(item => ({ ...item, ...newer.find(x => sameTarget(x.url, item.url)), url: item.url }));
    await saveHistory([...history, ...missing].sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0)));
    // A page is either saved or a draft, never both.
    const saved = await getHistory();
    const lost = drafts.filter(item => !newer.some(x => sameTarget(x.url, item.url)));
    const kept = [...newer, ...lost].filter(item => !saved.some(x => sameTarget(x.url, item.url)));
    await chrome.storage.local.set({ [DRAFTS_KEY]: kept.slice(0, MAX_HISTORY) });
  },

  async SET_HISTORY_AUTOSTART({ targetUrl, autoStart }) {
    await setSwitches(targetUrl, { autoStart: Boolean(autoStart) });
  }
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message.type === "GET_STATE") {
      const changes = Object.entries(await getUnseen()).map(([id, url]) => ({ tabId: Number(id), url }));
      return { state: await getState(message.tabId), changes, running: await getRunning() };
    }
    if (message.type === "GET_HISTORY") return { history: await getHistory(), drafts: await getDrafts() };

    const result = await inOrder(() => actions[message.type](message));
    if (message.type === "START" || message.type === "SET_OPEN_ON_CHANGE") checkPageChange(message.tabId);
    return result;
  })().then(
    result => sendResponse({ ok: true, ...result }),
    () => sendResponse({ ok: false, error: "That didn't work. Close this and try again." })
  );

  return true;
});

async function refreshNow(tabId) {
  const state = await getState(tabId);
  if (!state?.enabled) return;

  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { await forgetTab(tabId); return; }

  if (!sameTarget(tab.url || "", state.targetUrl)) {
    // The selected page never answered, so ask for it again.
    if (state.loadingSince && tab.status === "loading") {
      await chrome.tabs.update(tabId, { url: state.targetUrl });
      state.slow = true;
      await waitForLoad(tabId, state);
    } else {
      await endMoved(tabId, state, tab.url);
    }
    return;
  }

  if (state.loadingSince) {
    state.slow = true;
    await scheduleForTab(tabId, state);
    return;
  }

  await waitForLoad(tabId, state);
  try { await chrome.tabs.reload(tabId); } catch { await forgetTab(tabId); }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith(REFRESH_PREFIX)) {
    return inOrder(() => refreshNow(Number(alarm.name.slice(REFRESH_PREFIX.length))));
  }
  if (alarm.name.startsWith(BADGE_PREFIX)) {
    return inOrder(() => updateBadge(Number(alarm.name.slice(BADGE_PREFIX.length))));
  }
});

async function pageLoaded(tabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return; }
  if (tab.status !== "complete") return; // Already on its way somewhere else

  const state = await getState(tabId);
  if (state?.enabled) {
    if (sameTarget(tab.url || "", state.targetUrl)) {
      state.slow = false;
      await scheduleForTab(tabId, state);
      return;
    }
    await endMoved(tabId, state, tab.url);
  } else if (state?.ended?.seen && !sameTarget(tab.url || "", state.ended.url)) {
    await removeState(tabId);
  }
  await startSavedSiteIfMatched(tabId, tab.url);
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  // Navigation can reset tab-specific action presentation in the browser.
  if (changeInfo.status === "loading") await inOrder(() => updateBadge(tabId));
  if (changeInfo.status !== "complete") return;
  await inOrder(() => pageLoaded(tabId));
  await checkPageChange(tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => inOrder(() => forgetTab(tabId)));

chrome.tabs.onActivated.addListener(({ tabId }) => inOrder(() => setUnseen(tabId, null)));

chrome.windows.onFocusChanged.addListener((windowId) => inOrder(async () => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) await setUnseen(tab.id, null);
}));

// Runs every time the browser wakes this script, so timers that are still going keep their time.
async function restore(browserStarted) {
  if (browserStarted) await chrome.storage.local.remove(UNSEEN_KEY);
  const all = await chrome.storage.local.get(null);

  for (const [key, state] of Object.entries(all)) {
    if (!key.startsWith(STATE_PREFIX)) continue;
    const tabId = Number(key.slice(STATE_PREFIX.length));

    let tab;
    try { tab = await chrome.tabs.get(tabId); } catch { await forgetTab(tabId); continue; }

    if (!state?.enabled) {
      // Tab numbers start over with the browser, so old notes would land on the wrong tab.
      if (browserStarted) await forgetTab(tabId);
      else await updateBadge(tabId);
      continue;
    }

    const onPage = sameTarget(tab.url || "", state.targetUrl);
    if (!onPage && !(state.loadingSince && tab.status === "loading")) {
      if (browserStarted) await forgetTab(tabId);
      else await endMoved(tabId, state, tab.url);
      await startSavedSiteIfMatched(tabId, tab.url);
      continue;
    }

    if (!await chrome.alarms.get(refreshAlarm(tabId))) {
      const due = state.loadingSince ? state.loadingSince + LOAD_LIMIT : state.nextRefreshAt || 0;
      await startAlarms(tabId, Math.max(due, Date.now() + 1000));
    }
    await updateBadge(tabId);
  }
  await showUnseen();
}

chrome.runtime.onStartup.addListener(() => inOrder(() => restore(true)));
inOrder(() => restore(false));
