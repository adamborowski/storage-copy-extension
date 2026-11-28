export const DEFAULT_PROFILE = {
  sourceOrigin: "",
  patterns: ["sb-*-auth-token", "features", "preferences.*"],
  reload: true,
};

export function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

export function pickKeys(keys, patterns) {
  const matchers = patterns.map(globToRegExp);
  return keys.filter((key) => matchers.some((m) => m.test(key))).sort();
}

export async function findTabByOrigin(origin) {
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  return tabs.find((tab) => new URL(tab.url).origin === origin);
}

export async function openTabAndWait(url, timeoutMs = 20000) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await new Promise((resolve, reject) => {
      const done = (error) => {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        error ? reject(error) : resolve();
      };
      const onUpdated = (id, info) => id === tab.id && info.status === "complete" && done();
      const timer = setTimeout(() => done(new Error(`${url} did not load within ${timeoutMs / 1000} s.`)), timeoutMs);
      chrome.tabs.onUpdated.addListener(onUpdated);
      chrome.tabs.get(tab.id).then((current) => current.status === "complete" && done());
    });
  } catch (error) {
    await chrome.tabs.remove(tab.id);
    throw error;
  }
  return tab;
}

export async function readEntries(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])),
  });
  return result;
}

export async function writeEntries(tabId, entries, reload) {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [entries, reload],
    // The app keeps the session and flags in memory, so a reload makes it read the new values.
    func: (entries, reload) => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
      if (reload) location.reload();
    },
  });
}
