# Changes

The version is the one in `package.json`. Players see it in Settings → About,
where `1.0.0` shows as `1.0`. A patch (1.0.1) fixes something, a minor
version (1.1) adds something, and a major version (2.0) changes something
players rely on.

## 1.1.1 (2026-12-18)

- The stats count players on handheld consoles: the Tombs Nexus launcher for
  PortMaster reports visits, installs and minutes played, as anonymously as
  the app, and shows as its own system, screen and launcher.

## 1.1 (2026-12-18)

- Handheld consoles can play TRCustoms levels. The server converts a level
  for TRX, the same way the app does, and packs it with the files it needs
  from the original game, so the Tombs Nexus launcher for PortMaster can
  download it ready to play. Packages are kept for the next player
  (`PACKAGES_DIR`, `PACKAGES_MAX_GB`, 20 GB by default) and made again when
  the converter changes.
- Tombs Nexus is free software under the GPL, version 3.

## 1.0 (2026-12-01)

The first numbered version: everything until now, and:

- A game starts on a slow connection as fast as offline. The engine used to
  download its WebAssembly (32 MB) again whenever the browser's HTTP cache
  had let go of it, which kept the game on "Starting the engine" for as long
  as that took: half an hour on a plane's Wi-Fi. It now starts from the copy
  the app keeps, and puts it back in the cache while the game plays.
- Converted custom levels keep the touch controls' settings in the player's
  hands. A level whose builder hid or enforced them (Temple of Orca hides
  nearly every setting) shows them again, and a builder's settings preset no
  longer turns them off. Installed levels get this with "New conversion
  available".
- The version, in Settings → About.
