import { DEFAULT_PROFILE, findTabByOrigin, openTabAndWait, pickKeys, readEntries, writeEntries } from "./storage.js";

const $ = (id) => document.getElementById(id);
const ui = {
  source: $("source"),
  patterns: $("patterns"),
  reload: $("reload"),
  target: $("target"),
  status: $("status"),
  keys: $("keys"),
  copy: $("copy"),
  grant: $("grant"),
};

let sourceEntries = {};
// Entries read from a source tab the popup opened and closed itself, kept so typing patterns doesn't reopen it.
let backgroundRead;

function setStatus(text, kind = "") {
  ui.status.textContent = text;
  ui.status.className = kind;
  ui.grant.hidden = true;
}

async function hasAccess(origin) {
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}

function requestAccess(origins) {
  setStatus(`No access to ${origins.join(" and ")} yet.`, "error");
  ui.grant.hidden = false;
  ui.grant.onclick = async () => {
    if (await chrome.permissions.request({ origins: origins.map((origin) => `${origin}/*`) })) refresh({ focusCopy: true });
  };
}

function readProfile() {
  return {
    sourceOrigin: ui.source.value.trim().replace(/\/+$/, ""),
    patterns: ui.patterns.value.split("\n").map((p) => p.trim()).filter(Boolean),
    reload: ui.reload.checked,
  };
}

// Opened as a page (tests), the popup would be its own active tab, so the target can be named.
async function getTargetTab() {
  const tabId = Number(new URLSearchParams(location.search).get("tab"));
  if (tabId) return chrome.tabs.get(tabId);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

function formatSize(value) {
  const bytes = value.length;
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function renderKeys(keys, targetEntries) {
  ui.keys.replaceChildren(
    ...keys.map((key) => {
      const value = sourceEntries[key];
      const state = !(key in targetEntries) ? "new" : targetEntries[key] === value ? "same" : "changed";
      const li = document.createElement("li");
      const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: state !== "same", value: key });
      const name = Object.assign(document.createElement("code"), { textContent: key, title: key });
      const tag = Object.assign(document.createElement("span"), { className: `tag ${state}`, textContent: state });
      const size = Object.assign(document.createElement("span"), { className: "size", textContent: formatSize(value) });
      li.append(box, name, tag, size);
      return li;
    }),
  );
  ui.keys.hidden = keys.length === 0;
  updateCopyButton();
}

function checkedKeys() {
  return [...ui.keys.querySelectorAll("input:checked")].map((box) => box.value);
}

function updateCopyButton() {
  const count = checkedKeys().length;
  ui.copy.disabled = count === 0;
  ui.copy.textContent = count ? `Copy ${count}` : "Copy";
}

function describeError(error) {
  return String(error?.message ?? error);
}

async function readSource(origin) {
  const tab = await findTabByOrigin(origin);
  if (tab) return readEntries(tab.id);
  if (backgroundRead?.origin !== origin) {
    const promise = (async () => {
      const opened = await openTabAndWait(`${origin}/`);
      try {
        return await readEntries(opened.id);
      } catch {
        // With access granted, a failed read means Chrome shows its error page (server down, no network).
        throw new Error(`Could not load ${origin}.`);
      } finally {
        await chrome.tabs.remove(opened.id);
      }
    })();
    backgroundRead = { origin, promise };
    promise.catch(() => backgroundRead?.promise === promise && (backgroundRead = undefined));
  }
  setStatus(`Opening ${origin} in a background tab…`, "busy");
  return backgroundRead.promise;
}

async function refresh({ focusCopy = false } = {}) {
  const profile = readProfile();
  ui.keys.hidden = true;
  ui.copy.disabled = true;

  const target = await getTargetTab();
  const targetOrigin = target?.url ? new URL(target.url).origin : "";
  ui.target.textContent = targetOrigin || "(no tab)";

  if (!/^https?:/.test(targetOrigin)) return setStatus("Open the popup on the tab of the app to copy into.", "error");
  if (!profile.sourceOrigin) return setStatus("Enter the origin to copy from.");
  let sourceOrigin;
  try {
    sourceOrigin = new URL(profile.sourceOrigin).origin;
  } catch {
    return setStatus("The source must be an origin, e.g. https://dev.example.com", "error");
  }
  if (!/^https?:/.test(sourceOrigin)) return setStatus("The source must be an http or https origin.", "error");
  if (sourceOrigin === targetOrigin) return setStatus("This tab is the source; switch to the target tab.", "error");

  const missing = [];
  for (const origin of [sourceOrigin, targetOrigin]) if (!(await hasAccess(origin))) missing.push(origin);
  if (missing.length) return requestAccess(missing);

  let targetEntries;
  try {
    sourceEntries = await readSource(sourceOrigin);
  } catch (error) {
    return setStatus(describeError(error), "error");
  }
  try {
    targetEntries = await readEntries(target.id);
  } catch (error) {
    return setStatus(describeError(error), "error");
  }

  const keys = pickKeys(Object.keys(sourceEntries), profile.patterns);
  setStatus(keys.length ? "" : `No keys in ${sourceOrigin} match these patterns.`, keys.length ? "" : "error");
  renderKeys(keys, targetEntries);
  if (focusCopy && !ui.copy.disabled) ui.copy.focus();
}

async function copy() {
  const keys = checkedKeys();
  if (!keys.length) return;
  const target = await getTargetTab();
  const entries = Object.fromEntries(keys.map((key) => [key, sourceEntries[key]]));
  try {
    await writeEntries(target.id, entries, ui.reload.checked);
  } catch (error) {
    return setStatus(describeError(error), "error");
  }
  setStatus(`Copied ${keys.length} ${keys.length === 1 ? "entry" : "entries"}.`, "ok");
  ui.keys.replaceChildren();
  ui.keys.hidden = true;
  updateCopyButton();
}

const { profile = DEFAULT_PROFILE } = await chrome.storage.sync.get("profile");
ui.source.value = profile.sourceOrigin;
ui.patterns.value = profile.patterns.join("\n");
ui.reload.checked = profile.reload;

let timer;
for (const input of [ui.source, ui.patterns]) {
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => chrome.storage.sync.set({ profile: readProfile() }).then(refresh), 300);
  });
}
ui.reload.addEventListener("change", () => chrome.storage.sync.set({ profile: readProfile() }));
ui.keys.addEventListener("change", updateCopyButton);
ui.copy.addEventListener("click", copy);
ui.copy.dataset.kbd = navigator.platform.startsWith("Mac") ? "⌘↵" : "Ctrl ↵";
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    copy();
  }
});
refresh({ focusCopy: true });
