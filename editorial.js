const $ = id => document.getElementById(id);
const targetUrlEl = $("targetUrl");
const intervalEl = $("interval");
const customValue = $("customValue");
const customUnit = $("customUnit");
const messageEl = $("message");
const startBtn = $("start");
const stopBtn = $("stop");
const historyList = $("historyList");
const autoStartEl = $("autoStart");
const openOnChangeEl = $("openOnChange");
const jumpOnChangeEl = $("jumpOnChange");
const PRESETS = ["5", "30", "60", "120", "300", "600"];

let historyItems = [];
let drafts = [];
let currentTabId = null;
let selectedUrl = ""; // The page the popup is about. Typing an address doesn't change it until it's accepted.
let state = null;
let changes = [];
let running = [];
let currentTab = null;
let lastDue = 0;
let lastSeen = "";
let ticker = null;

function say(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", isError);
}

// Sends a request to the background. Shows the reason and gives back null if it failed.
async function ask(message) {
  let response;
  try { response = await chrome.runtime.sendMessage(message); } catch {}
  if (response && response.ok !== false) return response;
  say(response?.error || "That didn't work. Close this and try again.", true);
  return null;
}

// Matches normalized() in background.js.
function pageKey(value) {
  try { const url = new URL(value); url.username = url.password = ""; if (!/^#[!/]/.test(url.hash)) url.hash = ""; return url.href; } catch { return value; }
}

// What is shown on screen. Anything after "?" can hold a private code, so it stays hidden. Matches shortName() in background.js.
function shortName(value) {
  try {
    const url = new URL(value);
    const place = /^#[!/]/.test(url.hash) ? url.hash : "";
    return (url.host + (url.pathname === "/" ? "" : url.pathname) + url.search + place).replace(/\?.*/, "?…");
  } catch { return ""; }
}

// Titles can hold an address too, which would show what shortName() hides. A page without a title gets its address as one.
function pageTitle(title, address) {
  try { if (!/\s/.test(title) && title.includes(new URL(address).host)) return ""; } catch {}
  return (title || "").replace(/(\S*[./:]\S*?)\?\S+/g, "$1?…");
}

// Asks the browser to let this extension read one site. It answers at once if that was already allowed.
// Must be called straight from a click, before waiting for anything.
function allowReading(address) {
  try {
    const { protocol, hostname } = new URL(address);
    return chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] }).catch(() => false);
  } catch { return Promise.resolve(false); }
}

// Gives back { url } or { error }.
function readAddress(text) {
  const typed = text.trim();
  if (!typed) return { error: "Enter a page address." };
  const hasScheme = /^https?:\/\//i.test(typed);
  let url = null;
  if (!/\s/.test(typed)) try { url = new URL(hasScheme ? typed : "https://" + typed); } catch {}
  // Names without a dot are only for home networks, so they need http:// typed out.
  const known = url && (hasScheme || url.hostname.includes(".") || url.hostname === "localhost" || url.hostname.startsWith("["));
  if (url?.username || url?.password) return { error: "Take the name and password out of the address." };
  return known ? { url: url.href } : { error: "That isn't a page address. Try something like example.com/page." };
}

// Gives back { seconds } or { error }.
function readInterval() {
  if (intervalEl.value !== "custom") return { seconds: Number(intervalEl.value) };
  const typed = customValue.value.trim();
  const seconds = Number(typed) * Number(customUnit.value);
  if (!typed) return { error: "Enter a number." };
  if (!Number.isInteger(Number(typed))) return { error: "Use a whole number." };
  if (seconds < 5) return { error: "5 seconds is the shortest." };
  if (seconds > 86400) return { error: "24 hours is the longest." };
  return { seconds };
}

function showFieldError(input, errorEl, error) {
  errorEl.textContent = error || "";
  if (error) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function openEditor(open) {
  $("pageEditor").classList.toggle("hidden", !open);
  $("editPage").setAttribute("aria-expanded", String(open));
  $("editPage").textContent = open ? "Cancel" : "Edit";
  targetUrlEl.value = selectedUrl;
  showFieldError(targetUrlEl, $("urlError"), "");
  if (open) targetUrlEl.focus();
}

// The page's saved settings, or the switches set on it before it was ever started.
function savedFor(address) {
  const same = item => pageKey(item.url) === pageKey(address);
  const draft = drafts.find(same);
  return historyItems.find(same) || (draft && { ...draft, autoStart: draft.autoStart === true });
}

function showSavedInterval(otherwise) {
  const seconds = savedFor(selectedUrl)?.intervalSeconds || otherwise;
  if (seconds) setIntervalUI(seconds);
}

function updatePage() {
  const name = $("pageName");
  const address = $("pageAddress");
  const title = pageKey(currentTab?.url) === pageKey(selectedUrl) ? pageTitle(currentTab?.title, currentTab?.url) : "";
  name.textContent = (selectedUrl && title) || shortName(selectedUrl) || "Choose a page";
  address.textContent = name.textContent === shortName(selectedUrl) ? "" : shortName(selectedUrl);
  name.title = address.title = shortName(selectedUrl);
  address.classList.toggle("hint", !selectedUrl);
  if (!selectedUrl) address.textContent = "This tab can't be refreshed. Press Edit to enter an address, or use a recent page.";
  const saved = savedFor(selectedUrl);
  const source = state?.enabled ? state : saved;
  autoStartEl.checked = Boolean(saved) && saved.autoStart !== false;
  openOnChangeEl.checked = source?.openOnChange === true;
  jumpOnChangeEl.checked = source?.jumpOnChange === true;
  $("jumpRow").classList.toggle("hidden", !openOnChangeEl.checked);
}

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;
  return tab;
}

function webAddress(tab) {
  if (!/^https?:\/\//i.test(tab?.url || "")) return "";
  const url = new URL(tab.url);
  url.username = url.password = "";
  return url.href;
}

let pickedTime = false; // Whether the time on show was picked by hand, not filled in
function setIntervalUI(seconds) {
  pickedTime = false;
  if (PRESETS.includes(String(seconds))) {
    intervalEl.value = String(seconds);
  } else {
    intervalEl.value = "custom";
    fillCustom(seconds);
  }
  showInterval();
}

function fillCustom(seconds) {
  const minutes = seconds % 60 === 0;
  customValue.value = minutes ? seconds / 60 : seconds;
  customUnit.value = minutes ? "60" : "1";
}

// While a timer runs, the label and the lit button always show the interval it is really using.
function showInterval() {
  const { seconds, error } = readInterval();
  const real = state?.enabled ? state.intervalSeconds : seconds;
  const lit = state?.enabled ? (PRESETS.includes(String(real)) ? String(real) : "custom") : intervalEl.value;
  $("customRow").classList.toggle("hidden", intervalEl.value !== "custom");
  document.querySelectorAll("[data-interval]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.interval === lit)));
  document.querySelector("[data-interval=custom]").textContent = lit === "custom" && real ? formatInterval(real) : "Custom";
  showFieldError(customValue, $("customError"), error);
  updateDisplay();
}

function formatInterval(seconds) {
  if (seconds % 3600 === 0) return `${seconds / 3600} hr`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} sec`;
}

function showDigits(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = seconds >= 6000;
  const total = hours ? Math.ceil(seconds / 60) : seconds;
  const text = [Math.floor(total / 60), total % 60].map(n => String(n).padStart(2, "0")).join("");
  $("countdown").dataset.unit = hours ? "hours" : "minutes";
  const spoken = hours ? `${Math.floor(total / 60)} hours ${total % 60} minutes` : `${Math.floor(total / 60)} minutes ${total % 60} seconds`;
  $("countdown").setAttribute("aria-label", `${spoken} until the next refresh`);
  document.querySelectorAll("#countdown i").forEach((digit, i) => { if (digit.textContent !== text[i]) digit.textContent = text[i]; });
}

// The one moment that moves: each look plays its own when the page has just been refreshed.
let refreshedTimer = null;
function showRefreshed() {
  document.body.classList.add("refreshed");
  clearTimeout(refreshedTimer);
  refreshedTimer = setTimeout(() => document.body.classList.remove("refreshed"), 900);
}

function updateDisplay() {
  const on = Boolean(state?.enabled);
  const waiting = on && (Boolean(state.loadingSince) || !state.nextRefreshAt);
  let caption = "Stopped";
  if (waiting) caption = "Waiting for the page to load";
  else if (on && state.fails) caption = "Page not loading, so trying less often";
  else if (on && state.slow) caption = "Running, but this page is slow to load";
  else if (on) caption = "Running";

  document.body.dataset.state = waiting ? "waiting" : on ? "running" : "stopped";
  $("timerCaption").textContent = caption;
  const left = waiting ? 0 : on ? Math.max(0, state.nextRefreshAt - Date.now()) : (readInterval().seconds || 0) * 1000;
  showDigits(left);
  const share = on ? Math.min(1, left / (state.intervalSeconds * 1000)) : 1;
  document.body.dataset.left = Math.ceil(share * 4);
  document.body.style.setProperty("--gone", (1 - share).toFixed(3));
  // The same timer with a later deadline means a refresh just finished.
  if (on && !waiting) {
    if (lastDue && lastDue <= Date.now() && state.nextRefreshAt > lastDue) showRefreshed();
    lastDue = state.nextRefreshAt;
  } else if (!on) lastDue = 0;

  startBtn.classList.toggle("hidden", on);
  stopBtn.classList.toggle("hidden", !on);
  $("editPage").style.visibility = on ? "hidden" : ""; // Keeps its space so nothing jumps
  $("changeCheckError").textContent = (on && state.changeCheckError) || "";

  const ended = !on && state?.ended;
  $("ended").classList.toggle("hidden", !ended);
  if (ended) $("endedText").textContent = `This tab left ${shortName(state.targetUrl)}, so its timer stopped. Start will refresh the page it's on now.`;
  showChanges();
  showRunning();
}

function showChanges() {
  const box = $("changes");
  const wanted = JSON.stringify(changes);
  if (box.dataset.shown === wanted) return;
  box.dataset.shown = wanted;
  box.classList.toggle("hidden", !changes.length);
  box.replaceChildren(...changes.map(change => {
    const line = document.createElement("p");
    const go = document.createElement("button");
    go.className = "text-button";
    go.textContent = "Go to it";
    go.setAttribute("aria-label", `Go to ${shortName(change.url)}`);
    go.addEventListener("click", () => ask({ type: "GO_TO_TAB", tabId: change.tabId }));
    line.append(`${shortName(change.url)} changed. `, go);
    return line;
  }));
}

function clockText(item) {
  if (item.loading || !item.nextRefreshAt) return "loading";
  const seconds = Math.max(0, Math.ceil((item.nextRefreshAt - Date.now()) / 1000));
  return seconds < 6000 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : `${Math.ceil(seconds / 3600)} hr`;
}

function button(className, text, label, onClick) {
  const element = document.createElement("button");
  element.className = className;
  element.textContent = text;
  if (label) element.setAttribute("aria-label", label);
  element.addEventListener("click", onClick);
  return element;
}

// Rows are only rebuilt when the timers change, so a button never disappears under the pointer.
function showRunning() {
  const list = $("runningList");
  const wanted = JSON.stringify(running.map(item => [item.tabId, item.url, item.title]));
  if (list.dataset.shown !== wanted) {
    list.dataset.shown = wanted;
    $("runningCount").textContent = running.length;
    list.replaceChildren(...running.map(item => {
      const row = document.createElement("div");
      row.className = "item item-top";
      const title = pageTitle(item.title, item.tabUrl || item.url) || shortName(item.url);
      const name = button("item-name", title, "", () => ask({ type: "GO_TO_TAB", tabId: item.tabId }));
      name.title = `Go to ${shortName(item.url)}`;
      const time = document.createElement("span");
      time.className = "item-time";
      const stop = button("small-button", "Stop", `Stop ${title}`, async () => {
        await ask({ type: "STOP", tabId: item.tabId });
        await refreshState();
        $("running").querySelector("summary").focus();
      });
      row.append(name, time, stop);
      return row;
    }));
    if (!running.length) list.innerHTML = '<div class="empty">No timers are running.</div>';
  }
  list.querySelectorAll(".item-time").forEach((time, i) => { time.textContent = clockText(running[i]); });
}

async function refreshState() {
  if (!currentTabId) return;

  const response = await chrome.runtime.sendMessage({ type: "GET_STATE", tabId: currentTabId });
  state = response.state;
  changes = response.changes || [];
  running = response.running || [];

  // Only a real change to the timer moves the controls, so typing isn't disturbed.
  const now = JSON.stringify([state?.enabled, state?.targetUrl, state?.intervalSeconds, state?.ended?.url]);
  if (now !== lastSeen) {
    lastSeen = now;
    if (state?.enabled) selectedUrl = state.targetUrl;
    else if (state?.ended) {
      selectedUrl = webAddress(await getCurrentTab()) || state.ended.url;
      say("");
    }
    if (state?.enabled || state?.ended) {
      openEditor(false);
      setIntervalUI(state.intervalSeconds);
      if (state.ended && pageKey(selectedUrl) !== pageKey(state.targetUrl)) showSavedInterval(60);
      updatePage();
    } else if (state?.stopped && pageKey(selectedUrl) === pageKey(state.targetUrl)) {
      setIntervalUI(state.intervalSeconds);
    }
    if (state?.ended && !state.ended.seen) await ask({ type: "SAW_ENDED", tabId: currentTabId });
  }
  updateDisplay();
}

async function renderHistory() {
  const response = await chrome.runtime.sendMessage({ type: "GET_HISTORY" });
  const history = response.history || [];
  historyItems = history;
  drafts = response.drafts || [];
  $("historyCount").textContent = history.length;

  if (!history.length) {
    historyList.innerHTML = '<div class="empty">Pages you start are kept here.</div>';
    return;
  }

  historyList.replaceChildren(...history.map(item => {
    const name = shortName(item.url);
    const row = document.createElement("div");
    row.className = "item";
    const top = document.createElement("div");
    top.className = "item-top";

    const label = document.createElement("span");
    label.className = "item-name";
    label.textContent = name;
    label.title = name;

    const time = document.createElement("span");
    time.className = "item-time";
    time.textContent = formatInterval(item.intervalSeconds);

    const use = button("small-button", "Use", `Use ${name}`, () => {
      if (state?.enabled) {
        const same = pageKey(item.url) === pageKey(state.targetUrl);
        say(same ? "This page is already being refreshed." : "Stop the timer first, then choose another page.");
        return;
      }
      selectedUrl = item.url;
      openEditor(false);
      setIntervalUI(item.intervalSeconds);
      updatePage();
      say("Page chosen. Press Start when you're ready.");
    });

    const remove = button("small-button", "×", `Remove ${name} from recent pages`, async () => {
      await ask({ type: "REMOVE_HISTORY", targetUrl: item.url });
      await renderHistory();
      offerUndo(`Removed ${name}.`, [item]);
    });
    remove.title = "Remove";
    top.append(label, time, use, remove);

    const auto = document.createElement("label");
    auto.className = "auto";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = item.autoStart !== false;
    checkbox.addEventListener("change", async () => {
      if (!await ask({ type: "SET_HISTORY_AUTOSTART", tabId: currentTabId, targetUrl: item.url, autoStart: checkbox.checked })) {
        checkbox.checked = !checkbox.checked;
        return;
      }
      item.autoStart = checkbox.checked;
      if (pageKey(item.url) === pageKey(selectedUrl)) autoStartEl.checked = checkbox.checked;
    });
    auto.append(checkbox, "Start when I open it");
    row.append(top, auto);
    return row;
  }));
}

let removed = {};
function offerUndo(text, items, itemDrafts = []) {
  removed = { items, drafts: itemDrafts };
  $("undoText").textContent = text;
  const any = items.length + itemDrafts.length > 0;
  $("undoRow").classList.toggle("hidden", !any);
  if (any) $("undo").focus();
}

$("undo").addEventListener("click", async () => {
  if (!await ask({ type: "PUT_BACK", ...removed })) return;
  offerUndo("", []);
  await renderHistory();
  if (!state?.enabled && !pickedTime) showSavedInterval();
  updatePage();
  $("recent").querySelector("summary").focus();
});

async function loadState() {
  const tab = await getCurrentTab();
  currentTabId = tab.id;
  selectedUrl = webAddress(tab);

  await renderHistory();
  await refreshState();
  openEditor(false);
  showInterval();
  if (!state?.enabled && !state?.ended) showSavedInterval();
  updatePage();

  if (ticker) clearInterval(ticker);
  ticker = setInterval(() => refreshState().catch(() => {}), 500);
}

async function applyInterval() {
  const { seconds } = readInterval();
  if (!state?.enabled || !seconds || seconds === state.intervalSeconds) return;
  if (await ask({ type: "SET_INTERVAL", tabId: currentTabId, intervalSeconds: seconds })) {
    say(`Now refreshing every ${formatInterval(seconds)}.`);
  }
  await refreshState();
  await renderHistory();
}

document.querySelectorAll("[data-interval]").forEach(button => button.addEventListener("click", async () => {
  const opening = button.dataset.interval === "custom" && intervalEl.value !== "custom";
  intervalEl.value = button.dataset.interval;
  pickedTime = true;
  if (state?.enabled && opening) {
    fillCustom(state.intervalSeconds);
    say("Type a time, then press Enter.");
  }
  showInterval();
  await applyInterval();
}));
customValue.addEventListener("input", () => { pickedTime = true; showInterval(); });
customValue.addEventListener("change", applyInterval);
customUnit.addEventListener("change", () => { pickedTime = true; showInterval(); applyInterval(); });

// Takes on the settings saved for the new page, so the last page's never land on it. A time picked by hand wins.
function acceptAddress() {
  const { url, error } = readAddress(targetUrlEl.value);
  if (error) {
    showFieldError(targetUrlEl, $("urlError"), error);
    targetUrlEl.focus();
    return false;
  }
  const samePage = pageKey(url) === pageKey(selectedUrl);
  selectedUrl = url;
  openEditor(false);
  if (!samePage) {
    if (!pickedTime) showSavedInterval(60);
    updatePage();
  }
  return true;
}

$("editPage").addEventListener("click", () => openEditor($("pageEditor").classList.contains("hidden")));
$("usePage").addEventListener("click", () => { 
  if (!acceptAddress()) return;
  $("editPage").focus();
});
targetUrlEl.addEventListener("input", () => showFieldError(targetUrlEl, $("urlError"), ""));

autoStartEl.addEventListener("change", async () => {
  if (!await ask({ type: "SET_HISTORY_AUTOSTART", tabId: currentTabId, targetUrl: selectedUrl, autoStart: autoStartEl.checked })) updatePage();
  await renderHistory();
});

async function saveChangeOptions() {
  const wanted = openOnChangeEl.checked;
  $("jumpRow").classList.toggle("hidden", !wanted);
  // The browser's question can close this popup, so the choice is saved without waiting for the answer.
  const allowed = wanted && selectedUrl ? allowReading(selectedUrl) : true;
  const save = () => ask({
    type: "SET_OPEN_ON_CHANGE",
    tabId: currentTabId,
    targetUrl: selectedUrl,
    openOnChange: openOnChangeEl.checked,
    jumpOnChange: jumpOnChangeEl.checked
  });
  const saved = await save();
  if (saved && !await allowed) {
    openOnChangeEl.checked = false;
    $("jumpRow").classList.add("hidden");
    if (await save()) say("Checking for changes needs your permission to read that site.");
  }
  await refreshState();
  await renderHistory();
  if (!saved) updatePage();
}
openOnChangeEl.addEventListener("change", saveChangeOptions);
jumpOnChangeEl.addEventListener("change", saveChangeOptions);

async function start(targetUrl, intervalSeconds, options) {
  say("");
  if (options.openOnChange) allowReading(targetUrl);
  const response = await ask({ type: "START", tabId: currentTabId, intervalSeconds, targetUrl, ...options });
  if (response) say([
    response.navigating && "Opening the page. Its timer starts when it loads.",
    response.private && "This is a private window, so the page isn't saved."
  ].filter(Boolean).join(" "));
  await renderHistory();
  await refreshState();
  if (response && state?.enabled) stopBtn.focus();
}

startBtn.addEventListener("click", async () => {
  const editing = !$("pageEditor").classList.contains("hidden");
  if (editing) {
    if (!acceptAddress()) return;
  } else if (!selectedUrl) {
    openEditor(true);
    showFieldError(targetUrlEl, $("urlError"), "Enter a page address.");
    return;
  }

  const { seconds, error } = readInterval();
  if (error) {
    showInterval();
    customValue.focus();
    return;
  }

  await start(selectedUrl, seconds, {
    autoStart: autoStartEl.checked,
    openOnChange: openOnChangeEl.checked,
    jumpOnChange: openOnChangeEl.checked && jumpOnChangeEl.checked
  });
});

$("goBack").addEventListener("click", () => {
  const saved = savedFor(state.targetUrl);
  return start(state.targetUrl, state.intervalSeconds, {
    autoStart: Boolean(saved) && saved.autoStart !== false,
    openOnChange: state.openOnChange,
    jumpOnChange: state.jumpOnChange
  });
});

stopBtn.addEventListener("click", async () => {
  if (await ask({ type: "STOP", tabId: currentTabId })) say("Stopped. It stays stopped in this tab until you press Start.");
  await refreshState();
  if (!state?.enabled) startBtn.focus();
});

$("clearHistory").addEventListener("click", async () => {
  const items = historyItems, itemDrafts = drafts;
  if (!await ask({ type: "CLEAR_HISTORY" })) return;
  await refreshState();
  await renderHistory();
  updatePage();
  const cleared = items.length ? `Cleared ${items.length} ${items.length === 1 ? "page" : "pages"}.` : itemDrafts.length ? "Cleared saved options." : "";
  offerUndo(cleared, items, itemDrafts);
  if (running.length) say("Running timers keep their page until you stop them.");
});

// Fuse keeps Start beside the clock, and Split keeps it above the times. Moving the real button keeps Tab in the order you see.
function placeStart() {
  const look = document.documentElement.dataset.look;
  $(look === "fuse" ? "clockRow" : look === "split" ? "aboveTimes" : "belowTimes").append(document.querySelector(".buttons"));
  document.querySelectorAll("#looks button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.pick === look)));
}

$("looks").append(...Object.entries(LOOKS).map(([name, text]) => {
  const pick = button("", text, "", () => {
    localStorage.setItem("look", name);
    useLook(name);
    placeStart();
  });
  pick.dataset.pick = name;
  const swatch = document.createElement("span");
  swatch.className = `swatch swatch-${name}`;
  pick.prepend(swatch);
  return pick;
}));
placeStart();

$("version").textContent = chrome.runtime.getManifest().version;

document.querySelector("[data-reload-extension]").addEventListener("click", () => chrome.runtime.reload());

loadState().catch(() => say("Could not load this tab. Close and reopen the popup to try again.", true));
