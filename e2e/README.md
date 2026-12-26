# Browser tests

End-to-end checks in Chromium (Playwright), run against a running server
started with `AUTH_MOCK=1` and a catalog that offers The Golden Mask, the
default flyby level and an engine build. Each script says what it checked
and fails (exit code 1) when anything was wrong. Screenshots go to `$SHOTS`
(default `.work/shots`).

```bash
BASE=https://localhost:5173 node e2e/play.mjs     # dev server: free download, play, back to the menu, test sign-in
BASE=https://localhost:5173 node e2e/input.mjs    # gamepad (simulated), mouse, keyboard
BASE=https://localhost:8080 node e2e/offline.mjs  # built app (pnpm build && pnpm start): installs, downloads, plays offline
BASE=https://localhost:5173 node e2e/saves.mjs    # saves the browser refuses, for want of room, and keeps later
```

`menu.mjs` holds what they share. WebGL runs in SwiftShader, so frames are
slow; the scripts allow for that. `ANGLE=gl-egl` uses the graphics card.
`offline.mjs` needs `--ignore-certificate-errors` for a self-signed
certificate, because Chromium refuses to register a service worker over one.
