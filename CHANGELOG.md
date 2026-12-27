# Changes

The version is the one in `package.json`. Players see it in Settings → About,
where `1.0.0` shows as `1.0`. A patch (1.0.1) fixes something, a minor
version (1.1) adds something, and a major version (2.0) changes something
players rely on.

## 1.2 (2026-12-27)

- The games run on TRX 1.13, which the TRX team released on 24 December 2026.
  The Last Revelation gains the most: a level stays as Lara left it when she
  comes back to it, and many enemies, traps and puzzles that did nothing before
  now work. See
  [what is new in TRX 1.13](https://github.com/LostArtefacts/TRX/releases/tag/trx-1.13).
- Saves, settings and installed games carry over. The app downloads the new
  engine once, about 385 MB.
- Every installed custom level is offered a new conversion: open its page and
  choose Re-download. Its saves stay. Most of what follows about custom levels
  needs it.
- More custom levels play. About forty games that stopped as soon as they
  started now run, such as Cape Fear, Tomb Raider 1 Reimagined and the second
  level of The Lost Domain. So do five Tomb Raider III games that were marked as
  not playable, such as The Lost Jungle. Eleven games, Temple of Orca among
  them, no longer stop when the app is in another language than English.
- Old Tomb Raider III levels look as they did in the original game on a PC. They
  are as bright as their builder made them: Antartic Expedition was nearly all
  white, Templars Secret far too dark. Rain, snow and the cold are back, and the
  sky is black below the horizon.
- Old Tomb Raider II levels have the contrast of the program they came with, no
  longer grow brighter during play, and show all the films they bring.
- Lara looks and moves the way the builder made her: her own clothes and body in
  old Tomb Raider II and III levels, her own moves in thirty games, and her part
  in the cutscenes.
- Lara no longer vanishes. She was invisible in Isla Nublar, in Caoz and in one
  level of Lara Croft Regresa, and flickered or disappeared in levels that reach
  very far out, such as Station in the Dark.
- The sky no longer shows through holes in Lara, objects and walls of old Tomb
  Raider II and III levels.
- Levels start with the settings their builder sent along, such as the colour of
  the water, how far one sees, and a picture while a level loads. What a player
  has set stays, also after a new conversion.
- Levels made with TRX show only the films they bring. Many opened with the logos
  and the intro of the original game.
- When the browser cannot keep a save, the game says so: "Save not kept. Storage
  is full." Tombs Nexus tries again by itself and makes room with files it can
  download again.
- In Chrome and Edge, saving on a completely full device could cost every game and
  save. Tombs Nexus now waits for room first. Chrome itself may still clear a
  large library when the device is full; saves in the cloud come back.
- When the browser has lost a game's saves, those in the cloud stay and come back.
  They could be deleted there before.
- A game that is removed and downloaded again comes back with its profiles and
  saves, also one that was removed earlier.
- A game there is no room for says so in plain words. A download that is stopped
  leaves nothing behind, and "Try again" downloads a broken file anew.
- A page left open during an update of the server reloads by itself. It came up
  empty before when the player left a game.
- In Firefox a game follows a new window size, such as full screen, and ends in
  the menu afterwards. It kept the old size and ended with an error before.
- Tombs Nexus and TRX for handheld consoles come as packages for PortMaster, with
  instructions at [portmaster.tombs.nexus](https://portmaster.tombs.nexus).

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
