# Storage Copy

Chrome extension that copies chosen localStorage entries from a tab of a source origin
(e.g. a deployed dev environment) into the current tab (e.g. `localhost`), then reloads it.
Handy for carrying a login session and flags from a deployed app into a local dev server.
With no tab of the source open, it opens one in the background, reads it and closes it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/popup-dark.png" />
  <img src="docs/popup-light.png" alt="The popup: source and target origins, key patterns, the matching keys marked new, changed or same, and the Copy button" width="400" />
</picture>

- Install: `chrome://extensions` → Developer mode → Load unpacked → this folder.
- Keys are glob patterns (`sb-*-auth-token`, `features`, `preferences.*`), saved per browser profile.
- Access: `localhost` and `127.0.0.1` work out of the box; for any other origin the popup asks
  for access once (“Allow access”), and Chrome remembers it.
- Test: `PLAYWRIGHT=<path to node_modules/playwright/index.mjs> node tests/smoke.mjs`
