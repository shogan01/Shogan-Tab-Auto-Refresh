const STATE_PREFIX = "tab_";
const REFRESH_PREFIX = "refresh_";
const BADGE_PREFIX = "badge_";
const HISTORY_KEY = "siteHistory";
const MAX_HISTORY = 12;
const UNSEEN_KEY = "changedTabs";
const DRAFTS_KEY = "pageDrafts"; // Switches set on pages that were never started
const LOAD_LIMIT = 30000; // How long a page may keep loading before its timer carries on
const IDLE_TITLE = "Shogan Auto Refresh";
const NAV_PREFIX = "nav_"; // How the page in a tab was opened. Kept in memory only.
const JUMP_PREFIX = "jump_"; // When a tab last jumped forward. Kept in memory only.
const JUMP_PAUSE = 5 * 60 * 1000; // Shortest time between two jumps to the same tab
const LONGEST_BACKOFF = 5 * 60 * 1000;

// Scripts running inside web pages can't read what is saved.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});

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

// Only web pages, and never with a name or password in the address. Gives back "" for anything else.
function webAddress(value) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    url.username = url.password = "";
    return url.href;
  } catch {
    return "";
  }
}

// Saved data can be damaged, so it is checked every time it is read. Entries that make no sense are skipped.
function readSaved(list) {
  return (Array.isArray(list) ? list : []).flatMap(item => {
    const url = webAddress(item?.url);
    if (!url) return [];
    const goodTime = validInterval(item.intervalSeconds);
    return [{
      url,
      intervalSeconds: goodTime ? item.intervalSeconds : 60,
      autoStart: goodTime && (item.autoStart === undefined || item.autoStart === true),
      openOnChange: item.openOnChange === true,
      jumpOnChange: item.jumpOnChange === true,
      lastUsedAt: Number.isFinite(item.lastUsedAt) ? item.lastUsedAt : 0
    }];
  }).slice(0, MAX_HISTORY);
}

function readDrafts(list) {
  return (Array.isArray(list) ? list : []).flatMap(item => {
    const url = webAddress(item?.url);
    if (!url) return [];
    const draft = { url };
    for (const name of ["autoStart", "openOnChange", "jumpOnChange"]) if (typeof item[name] === "boolean") draft[name] = item[name];
    return [draft];
  }).slice(0, MAX_HISTORY);
}

function readState(state) {
  if (!state || typeof state !== "object") return null;
  const targetUrl = webAddress(state.targetUrl);
  if (state.enabled !== true && !state.ended) return state.stopped === true && (targetUrl || typeof state.page === "string") ? { ...state, enabled: false } : null;
  if (!targetUrl || !validInterval(state.intervalSeconds)) return null;
  const time = value => Number.isFinite(value) ? value : null;
  const latest = Date.now() + Math.max(state.intervalSeconds * 1000, LONGEST_BACKOFF);
  return {
    ...state,
    enabled: state.enabled === true,
    ended: state.ended ? { url: webAddress(state.ended.url), seen: state.ended.seen === true } : undefined,
    targetUrl,
    nextRefreshAt: time(state.nextRefreshAt) && Math.min(state.nextRefreshAt, latest),
    loadingSince: time(state.loadingSince) && Math.min(state.loadingSince, Date.now()),
    fails: Number.isInteger(state.fails) && state.fails > 0 ? Math.min(state.fails, 10) : 0
  };
}

// Timers in private windows are kept in memory, never on disk.
async function getState(tabId) {
  const key = stateKey(tabId);
  return readState((await chrome.storage.session.get(key))[key] || (await chrome.storage.local.get(key))[key]);
}

async function saveState(tabId, state) {
  await (state.private ? chrome.storage.session : chrome.storage.local).set({ [stateKey(tabId)]: state });
}

async function removeState(tabId) {
  await chrome.storage.session.remove(stateKey(tabId));
  await chrome.storage.local.remove(stateKey(tabId));
}

async function tabsWithState() {
  const all = { ...await chrome.storage.local.get(null), ...await chrome.storage.session.get(null) };
  return Object.keys(all).filter(key => /^tab_\d+$/.test(key)).map(key => Number(key.slice(STATE_PREFIX.length)));
}

// Stands in for an address where only "is it the same page?" matters, so the address itself isn't kept.
async function fingerprint(url) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized(url)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function stoppedOn(state, url) {
  return Boolean(state?.stopped) && state.page === await fingerprint(url);
}

async function getHistory() {
  return readSaved((await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY]);
}

async function saveHistory(history) {
  await chrome.storage.local.set({ [HISTORY_KEY]: history.slice(0, MAX_HISTORY) });
}

// What makes two addresses the same page. "#/inbox" and "#!inbox" are whole pages on some sites; other "#" parts are only places on one.
function normalized(url) {
  try {
    const u = new URL(url);
    u.username = u.password = "";
    if (!/^#[!/]/.test(u.hash)) u.hash = "";
    return u.toString();
  } catch {
    return url;
  }
}

// What is shown on screen. Anything after "?" can hold a private code, so it stays hidden. Matches shortName() in editorial.js.
function shortName(value) {
  try {
    const url = new URL(value);
    const place = /^#[!/]/.test(url.hash) ? url.hash : "";
    return (url.host + (url.pathname === "/" ? "" : url.pathname) + url.search + place).replace(/\?.*/, "?…");
  } catch {
    return "";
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
  return readDrafts((await chrome.storage.local.get(DRAFTS_KEY))[DRAFTS_KEY]);
}

// Changes a page's switches, whether or not it has been started yet.
async function setSwitches(url, switches, isPrivate) {
  if (isPrivate) return;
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
  return (await chrome.storage.session.get(UNSEEN_KEY))[UNSEEN_KEY] || {};
}

async function setUnseen(tabId, address) {
  const url = webAddress(address);
  const unseen = await getUnseen();
  if (unseen[tabId] === url || (!url && !unseen[tabId])) return;
  if (url) unseen[tabId] = url;
  else delete unseen[tabId];
  await chrome.storage.session.set({ [UNSEEN_KEY]: unseen });
  await showUnseen();
}

// The badge without a tab id shows on every tab that has no countdown of its own.
async function showUnseen() {
  const urls = Object.values(await getUnseen());
  await chrome.action.setBadgeBackgroundColor({ color: "#1F5FA8" });
  await chrome.action.setBadgeTextColor({ color: "#FFFFFF" });
  await chrome.action.setBadgeText({ text: urls.length ? "NEW" : "" });
  await chrome.action.setTitle({ title: urls.length ? `Page changed: ${urls.map(shortName).join(", ")}` : IDLE_TITLE });
  for (const tabId of await tabsWithState()) await updateBadge(tabId);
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
    await setBadge(tabId, "NEW", "#1F5FA8", `page changed: ${unseen.map(shortName).join(", ")}`);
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

// Each failed load in a row doubles the wait, up to 5 minutes, so a site in trouble isn't hammered.
function nextDelay({ intervalSeconds, fails }) {
  const normal = intervalSeconds * 1000;
  return fails ? Math.max(normal, Math.min(normal * 2 ** fails, LONGEST_BACKOFF)) : normal;
}

async function scheduleForTab(tabId, state) {
  await clearTabAlarms(tabId);
  state.nextRefreshAt = Date.now() + nextDelay(state);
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
  await startAlarms(tabId, state.loadingSince + (state.fails ? Math.max(LOAD_LIMIT, nextDelay(state)) : LOAD_LIMIT));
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
    await saveState(tabId, { enabled: false, stopped: true, page: await fingerprint(state.targetUrl), intervalSeconds: state.intervalSeconds, private: state.private });
  }
}

async function endMoved(tabId, state, url) {
  await clearTabAlarms(tabId);
  await setUnseen(tabId, null);
  await saveState(tabId, { ...state, enabled: false, nextRefreshAt: null, loadingSince: null, ended: { url: webAddress(url) } });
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
  const key = JUMP_PREFIX + tabId;
  if (jump && !(Date.now() - (await chrome.storage.session.get(key))[key] < JUMP_PAUSE)) {
    await chrome.storage.session.set({ [key]: Date.now() });
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return;
  }
  await setUnseen(tabId, tab.url);
}

async function mayRead(url) {
  const { protocol, hostname } = new URL(url);
  return chrome.permissions.contains({ origins: [`${protocol}//${hostname}/*`] }).catch(() => false);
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
        current.changeCheckError = await mayRead(current.targetUrl)
          ? "Change detection is unavailable on this page."
          : "Not allowed to read this page yet. Turn \u201cTell me when it changes\u201d off and on to allow it.";
        await saveState(tabId, current);
      }
    });
  } finally { checkingTabs.delete(tabId); }
}

// A second tab of a page that is already being refreshed doesn't start another timer by itself.
async function runsElsewhere(tabId, url) {
  return (await getRunning()).some(item => item.tabId !== tabId && sameTarget(item.url, url) && sameTarget(item.tabUrl, url));
}

async function startSavedSiteIfMatched(tabId, tabUrl, isPrivate) {
  if (!tabUrl?.startsWith("http://") && !tabUrl?.startsWith("https://")) return;

  const existing = await getState(tabId);
  if (existing?.enabled && sameTarget(existing.targetUrl, tabUrl)) return;
  if (await stoppedOn(existing, tabUrl)) return;

  const saved = await findHistorySite(tabUrl);
  if (!saved?.autoStart || await runsElsewhere(tabId, tabUrl)) return;

  await scheduleForTab(tabId, {
    enabled: true,
    intervalSeconds: saved.intervalSeconds,
    targetUrl: saved.url,
    autoStarted: true,
    private: isPrivate,
    openOnChange: saved.openOnChange === true,
    jumpOnChange: saved.jumpOnChange === true,
    watchId: crypto.randomUUID()
  });
}

async function getRunning() {
  const found = await Promise.all((await tabsWithState()).map(async tabId => {
    const state = await getState(tabId);
    if (!state?.enabled) return null;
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
    const address = webAddress(targetUrl);
    if (!address) return { ok: false, error: "That page can't be refreshed." };

    const tab = await chrome.tabs.get(tabId);
    const state = {
      enabled: true,
      intervalSeconds,
      targetUrl: address,
      private: tab.incognito === true,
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
    if (!state.private) {
      await rememberSite(state.targetUrl, intervalSeconds, autoStart === true, state.openOnChange, state.jumpOnChange);
      await forgetDraft(state.targetUrl);
    }
    return { navigating, private: state.private };
  },

  async SET_INTERVAL({ tabId, intervalSeconds }) {
    if (!validInterval(intervalSeconds)) return { ok: false, error: "Choose between 5 seconds and 24 hours." };
    const state = await getState(tabId);
    if (!state?.enabled) return { ok: false, error: "The timer has already stopped." };
    state.intervalSeconds = intervalSeconds;
    if (state.loadingSince) await saveState(tabId, state);
    else await scheduleForTab(tabId, state);
    if (state.private) return;
    const history = await getHistory();
    const item = history.find(x => sameTarget(x.url, state.targetUrl));
    if (item) { item.intervalSeconds = intervalSeconds; await saveHistory(history); }
  },

  async SET_OPEN_ON_CHANGE({ tabId, targetUrl, openOnChange, jumpOnChange }) {
    const address = webAddress(targetUrl);
    if (!address) return { ok: false, error: "Choose a page first." };
    await setSwitches(address, { openOnChange: openOnChange === true, jumpOnChange: jumpOnChange === true }, (await chrome.tabs.get(tabId)).incognito);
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
    // Pages that tabs have left. Timers that are still running have to keep their page.
    for (const tabId of await tabsWithState()) {
      if ((await getState(tabId))?.ended) await forgetTab(tabId);
    }
  },

  // Undo. Anything started again in the meantime keeps its newer settings.
  async PUT_BACK(message) {
    const items = readSaved(message.items), drafts = readDrafts(message.drafts);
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

  async SET_HISTORY_AUTOSTART({ tabId, targetUrl, autoStart }) {
    const address = webAddress(targetUrl);
    if (!address) return { ok: false, error: "Choose a page first." };
    if ((await chrome.tabs.get(tabId)).incognito) return { ok: false, error: "Saved pages can't be changed from a private window." };
    await setSwitches(address, { autoStart: Boolean(autoStart) });
  }
};

// For the popup. A stopped page is saved without its address, so say whether it's the one in the tab.
async function stateForPopup(tabId) {
  const state = await getState(tabId);
  if (!state?.stopped) return state;
  const url = webAddress((await chrome.tabs.get(tabId)).url);
  return await stoppedOn(state, url) ? { ...state, targetUrl: url } : null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only the extension's own popup may give commands, not a script inside a web page.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return;
  (async () => {
    if (message.type === "GET_STATE") {
      const changes = Object.entries(await getUnseen()).map(([id, url]) => ({ tabId: Number(id), url }));
      return { state: await stateForPopup(message.tabId), changes, running: await getRunning() };
    }
    if (message.type === "GET_HISTORY") return { history: await getHistory(), drafts: await getDrafts() };

    if (!Object.hasOwn(actions, message.type)) throw new Error("Unknown request");
    const result = await inOrder(() => actions[message.type](message));
    if (message.type === "START" || message.type === "SET_OPEN_ON_CHANGE") checkPageChange(message.tabId);
    return result;
  })().then(
    result => sendResponse({ ok: true, ...result }),
    () => sendResponse({ ok: false, error: "That didn't work. Close this and try again." })
  );

  return true;
});

async function getOpened(tabId) {
  const key = NAV_PREFIX + tabId;
  return (await chrome.storage.session.get(key))[key];
}

// Reloading a page that came from a form would send the form again, so unless the page is known to be an ordinary one, it's opened fresh.
// Whether the tab is still on its way to the page we asked for. The first of refreshTab's two steps leaves out the "#/" part.
function goingToTarget(tab, state) {
  return sameTarget(tab.pendingUrl, state.targetUrl) || Boolean(state.reopening) && tab.pendingUrl === state.targetUrl.split("#")[0];
}

async function refreshTab(tabId, state) {
  const opened = await getOpened(tabId);
  const place = /^#[!/]/.test(new URL(state.targetUrl).hash);
  // Opening a "#/" address again wouldn't load anything, so that takes two steps: the page itself, then its place (see pageLoaded).
  if (opened !== "normal" && place) await saveState(tabId, { ...state, reopening: true });
  // Someone may have started going elsewhere a moment ago.
  const tab = await chrome.tabs.get(tabId);
  if (!sameTarget(tab.url || "", state.targetUrl) || (tab.pendingUrl && !(state.slow && goingToTarget(tab, state)))) return;
  if (opened === "normal") await chrome.tabs.reload(tabId);
  else await chrome.tabs.update(tabId, { url: tab.url.split("#")[0] });
}

async function refreshNow(tabId) {
  const state = await getState(tabId);
  if (!state?.enabled) return;

  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { await forgetTab(tabId); return; }

  const onPage = sameTarget(tab.url || "", state.targetUrl);
  if (tab.pendingUrl) {
    const ours = goingToTarget(tab, state) && (state.loadingSince || state.slow);
    // Someone is on their way to another page or has just sent a form. Let it finish; pageLoaded decides what happens next.
    if (!ours) { await waitForLoad(tabId, state); return; }
    state.fails += 1;
    if (!onPage) {
      // The selected page never answered, so ask for it again.
      await chrome.tabs.update(tabId, { url: state.targetUrl });
      state.slow = true;
      await waitForLoad(tabId, state);
      return;
    }
  }
  if (!onPage) { await endMoved(tabId, state, tab.url); return; }

  if (state.loadingSince) {
    state.slow = true;
    await scheduleForTab(tabId, state);
    return;
  }

  await waitForLoad(tabId, state);
  try { await refreshTab(tabId, state); } catch { await forgetTab(tabId); }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith(REFRESH_PREFIX)) {
    return inOrder(() => refreshNow(Number(alarm.name.slice(REFRESH_PREFIX.length))));
  }
  if (alarm.name.startsWith(BADGE_PREFIX)) {
    return inOrder(() => updateBadge(Number(alarm.name.slice(BADGE_PREFIX.length))));
  }
});

// Whether the site refused or couldn't be reached. The site's own answer can only be read where permission was given.
async function loadFailed(tabId) {
  if (!(await getState(tabId))?.enabled) return false;
  if (await getOpened(tabId) === "failed") return true;
  const read = chrome.scripting.executeScript({
    target: { tabId },
    func: () => performance.getEntriesByType("navigation")[0]?.responseStatus,
    injectImmediately: true
  }).then(([sample]) => sample?.result >= 400, () => false);
  return Promise.race([read, new Promise(resolve => setTimeout(resolve, 2000, false))]);
}

async function pageLoaded(tabId, failed = false) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return; }
  if (tab.status !== "complete") return; // Already on its way somewhere else

  const state = await getState(tabId);
  if (state?.enabled && state.reopening) {
    state.reopening = false;
    // Second step of refreshTab: the page is back, so go to the place in it.
    if (!sameTarget(tab.url || "", state.targetUrl) && (tab.url || "").split("#")[0] === state.targetUrl.split("#")[0]) {
      await chrome.tabs.update(tabId, { url: state.targetUrl });
      state.fails = failed ? state.fails + 1 : 0;
      await scheduleForTab(tabId, state);
      return;
    }
  }
  if (state?.enabled) {
    if (sameTarget(tab.url || "", state.targetUrl)) {
      state.slow = false;
      state.fails = failed ? state.fails + 1 : 0;
      await scheduleForTab(tabId, state);
      return;
    }
    await endMoved(tabId, state, tab.url);
  } else if (state?.ended?.seen && !sameTarget(tab.url || "", state.ended.url)) {
    await removeState(tabId);
  }
  await startSavedSiteIfMatched(tabId, tab.url, tab.incognito === true);
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  // Navigation can reset tab-specific action presentation in the browser.
  if (changeInfo.status === "loading") await inOrder(() => updateBadge(tabId));
  if (changeInfo.status !== "complete") return;
  const failed = await loadFailed(tabId);
  await inOrder(() => pageLoaded(tabId, failed));
  await checkPageChange(tabId);
});

// Remembers whether the page in each tab came from a form. Reloading such a page by hand keeps it one.
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, transitionType }) => {
  if (frameId !== 0) return;
  // A reload after a failed load could be a form being sent again, so what is there now isn't known.
  if (transitionType === "reload") return getOpened(tabId).then(opened => opened === "failed" && chrome.storage.session.remove(NAV_PREFIX + tabId));
  return chrome.storage.session.set({ [NAV_PREFIX + tabId]: transitionType === "form_submit" ? "form" : "normal" });
});
chrome.webNavigation.onErrorOccurred.addListener(({ tabId, frameId, error }) => {
  if (frameId !== 0 || error === "net::ERR_ABORTED") return;
  return chrome.storage.session.set({ [NAV_PREFIX + tabId]: "failed" });
});

// Permission to read a site can arrive after its timer has started.
chrome.permissions.onAdded.addListener(async () => {
  for (const { tabId } of await getRunning()) checkPageChange(tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => inOrder(async () => {
  await forgetTab(tabId);
  await chrome.storage.session.remove(NAV_PREFIX + tabId);
  await chrome.storage.session.remove(JUMP_PREFIX + tabId);
}));

chrome.tabs.onActivated.addListener(({ tabId }) => inOrder(() => setUnseen(tabId, null)));

chrome.windows.onFocusChanged.addListener((windowId) => inOrder(async () => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) await setUnseen(tab.id, null);
}));

// Runs every time the browser wakes this script, so timers that are still going keep their time.
async function restore(browserStarted) {
  if (browserStarted) await chrome.storage.session.remove(UNSEEN_KEY);
  await chrome.storage.local.remove(UNSEEN_KEY); // Kept here before 4.7.0
  // Saves the checked versions, so nothing that is skipped or hidden when reading stays on disk.
  await saveHistory(await getHistory());
  await chrome.storage.local.set({ [DRAFTS_KEY]: await getDrafts() });
  for (const tabId of await tabsWithState()) {
    // One bad record must not hold up the others.
    try { await restoreTab(tabId, browserStarted); } catch { await forgetTab(tabId); }
  }
  await showUnseen();
}

async function restoreTab(tabId, browserStarted) {
  const tab = await chrome.tabs.get(tabId);
  let state = await getState(tabId);
  if (!state) { await forgetTab(tabId); return; }

  if (!state.enabled) {
    // Tab numbers start over with the browser, so old notes would land on the wrong tab.
    if (browserStarted) { await forgetTab(tabId); return; }
    // Before 4.7.0 a stopped page was saved with its address.
    if (state.stopped && state.targetUrl) {
      const { targetUrl, ...rest } = state;
      await saveState(tabId, { ...rest, page: await fingerprint(targetUrl) });
    } else await saveState(tabId, state);
    await updateBadge(tabId);
    return;
  }

  const onPage = sameTarget(tab.url || "", state.targetUrl);
  if (!onPage && !(state.loadingSince && tab.status === "loading")) {
    if (browserStarted) await forgetTab(tabId);
    else await endMoved(tabId, state, tab.url);
    await startSavedSiteIfMatched(tabId, tab.url, tab.incognito === true);
    return;
  }

  await saveState(tabId, state);
  if (!await chrome.alarms.get(refreshAlarm(tabId))) {
    const due = state.loadingSince ? state.loadingSince + LOAD_LIMIT : state.nextRefreshAt || 0;
    await startAlarms(tabId, Math.max(due, Date.now() + 1000));
  }
  await updateBadge(tabId);
}

chrome.runtime.onStartup.addListener(() => inOrder(() => restore(true)));
inOrder(() => restore(false));
