import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const extensionPath = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const page = "<!doctype html><title>fixture</title>";
const servers = [8101, 8102].map((port) => createServer((_, res) => res.end(page)).listen(port));
const SOURCE = "http://localhost:8101";
const TARGET = "http://localhost:8102";

const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), "storage-copy-")), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
});

try {
  const source = await context.newPage();
  await source.goto(SOURCE);
  await source.evaluate(() => {
    localStorage.setItem("sb-auth-auth-token", '{"access_token":"fake"}');
    localStorage.setItem("features", '{"a":true}');
    localStorage.setItem("preferences.x", "1");
    localStorage.setItem("unrelated", "source");
  });

  const target = await context.newPage();
  await target.goto(TARGET);
  await target.evaluate(() => {
    localStorage.setItem("features", '{"a":false}');
    localStorage.setItem("preferences.x", "1");
    localStorage.setItem("unrelated", "target");
    window.beforeReload = true;
  });

  // Chrome derives an unpacked extension's id from its path: sha256, first 32 hex digits as a–p.
  const extensionId = [...createHash("sha256").update(extensionPath).digest("hex").slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16)))
    .join("");

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const targetTabId = await popup.evaluate(async ({ SOURCE, TARGET }) => {
    await chrome.storage.sync.set({
      profile: { sourceOrigin: SOURCE, patterns: ["sb-*-auth-token", "features", "preferences.*"], reload: true },
    });
    return (await chrome.tabs.query({ url: `${TARGET}/*` }))[0].id;
  }, { SOURCE, TARGET });
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${targetTabId}`);

  await popup.locator("#keys li").first().waitFor({ timeout: 5000 });
  const rows = await popup.locator("#keys li").evaluateAll((lis) =>
    lis.map((li) => [li.querySelector("code").textContent, li.querySelector(".tag").textContent, li.querySelector("input").checked]),
  );
  assert.deepEqual(rows, [
    ["features", "changed", true],
    ["preferences.x", "same", false],
    ["sb-auth-auth-token", "new", true],
  ]);
  assert.equal(await popup.locator("#copy").textContent(), "Copy 2");
  assert.equal(await popup.locator("#target").textContent(), TARGET);

  await Promise.all([target.waitForEvent("load"), popup.locator("#copy").click()]);
  assert.equal(await popup.locator("#status").textContent(), "Copied 2 entries.");
  assert.deepEqual(
    await target.evaluate(() => ({ ...localStorage, reloaded: !window.beforeReload })),
    {
      "sb-auth-auth-token": '{"access_token":"fake"}',
      features: '{"a":true}',
      "preferences.x": "1",
      unrelated: "target",
      reloaded: true,
    },
  );

  // No source tab: the popup opens one in the background, reads it and closes it.
  await source.close();
  await popup.reload();
  await popup.locator("#keys li").first().waitFor({ timeout: 10000 });
  assert.deepEqual(
    await popup.locator("#keys .tag").allTextContents(),
    ["same", "same", "same"],
  );
  assert.equal(await popup.evaluate(async (SOURCE) => (await chrome.tabs.query({ url: `${SOURCE}/*` })).length, SOURCE), 0);

  const DOWN = "http://localhost:8109";
  await popup.evaluate(async (DOWN) => {
    const { profile } = await chrome.storage.sync.get("profile");
    await chrome.storage.sync.set({ profile: { ...profile, sourceOrigin: DOWN } });
  }, DOWN);
  await popup.reload();
  await popup.locator("#status.error").waitFor({ timeout: 10000 });
  assert.equal(await popup.locator("#status").textContent(), `Could not load ${DOWN}.`);
  assert.equal(await popup.evaluate(async (DOWN) => (await chrome.tabs.query({ url: `${DOWN}/*` })).length, DOWN), 0);

  // An origin outside the built-in host permissions asks for access before opening anything.
  const FOREIGN = "https://dev.example.com";
  await popup.evaluate(async (FOREIGN) => {
    const { profile } = await chrome.storage.sync.get("profile");
    await chrome.storage.sync.set({ profile: { ...profile, sourceOrigin: FOREIGN } });
  }, FOREIGN);
  await popup.reload();
  await popup.locator("#grant").waitFor();
  assert.equal(await popup.locator("#status").textContent(), `No access to ${FOREIGN} yet.`);
  assert.equal(await popup.evaluate(async () => (await chrome.tabs.query({})).some((tab) => tab.url.includes("example.com"))), false);
  console.log("smoke: ok");
} finally {
  await context.close();
  servers.forEach((s) => s.close());
}
