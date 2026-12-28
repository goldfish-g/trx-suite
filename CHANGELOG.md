# Changes

The version is the one in `package.json`. Players see it in Settings → About,
where `1.0.0` shows as `1.0`. A patch (1.0.1) fixes something, a minor
version (1.1) adds something, and a major version (2.0) changes something
players rely on.

## 1.2.1 (2026-12-28)

- New flights behind the menu, through every official game: longer, each to something
  worth seeing, such as the Great Wall, the Sphinx or the rivers of gold. One follows
  the other, mostly within one game and its expansion so that the music has time to
  play, and none comes again before you have seen all others of its game. When the game
  changes, the old music fades out with the picture and the new one starts with the next.
- The levels behind the menu live: water and waterfalls, lamps, fires, smoke, clouds,
  rain and snow move as they do in the games. Boats rock, washing sways, rotors turn,
  and the desert runs past the train.
- The picture behind the menu has depth of field, like a film camera's. A device that
  is too slow for it goes without by itself.
- The artifacts of the menu look like worn metal and stone instead of plastic, stand in
  the light of the level behind them, and all face you.
- Title pictures, loading pictures, logos and credits show whole, with black bars
  where their shape differs from your screen. Tomb Raider's title comes in 4:3 on a
  screen of that shape.
- On a phone the heading of the item ring stands below the two buttons at the top,
  and turning the phone no longer squeezes the picture behind the ring.
- Four custom levels show Lara in the clothes their builder played them in, such as
  the bomber jacket in The Celtic Valley.
- Old levels that begin with a scene Lara plays show the whole scene, such as the
  dinner in Winston in Trouble (Again).
- Lara changes her look during a level where its builder made her do it, such as at
  the wardrobe in Lara Croft Returns Remake.
- Old Tomb Raider II levels show as far as their builder saw them, such as the
  castle across the lake in Tomb Raider II Silver.
- Custom levels that change say "New conversion available" in your library, and only
  those: choose Re-download on the level's page. The saves stay.
- If you have the engine of 1.2, the new one is a small download of about 34 MB.
- The account page says when the cloud refused a save, and why.
- In Firefox, profiles and saves from another device appear right after a download.
- Smaller repairs: a press exactly on a key symbol was lost, some levels wrote
  program messages on the picture, a nearly full device downloaded a new engine over
  and over, and a full one showed an internal error after a restart of the browser.

## 1.2 (2026-12-27)

- The games run on TRX 1.13, and The Last Revelation gains the most:
  [what is new in TRX 1.13](https://github.com/LostArtefacts/TRX/releases/tag/trx-1.13).
- Your saves, settings and games stay. The new engine comes once, about 385 MB.
- Installed custom levels are offered a new conversion: choose Re-download on the
  level's page. The saves stay.
- More than forty custom levels that did not start now play, such as Cape Fear and
  The Lost Jungle.
- Old Tomb Raider III levels are as bright as their builder made them, and have
  their rain, snow and cold back.
- Old Tomb Raider II levels keep the contrast of the program they came with, and
  show all their films.
- Twenty old games have the level names, music and rewards their builder gave
  them, such as Lara's Final Adventure.
- In old games Lara starts with the weapons, medipacks and flares she had in the
  original, no more and no less.
- Keys, quest items and pickups in old levels have the names their builder gave
  them.
- Lara wears the clothes and makes the moves the builder gave her, and no longer
  vanishes in some levels.
- Levels start with the settings their builder sent along. What you have set stays.
- With black bars around the picture, the touch buttons now react where you see
  them, and they use the whole screen.
- On a full device Tombs Nexus makes room before it saves, and the game tells you
  when a save is not kept.
- Saves no longer undo each other when you play on two devices or in two tabs.
- Saves in the cloud stay when the browser has lost its own.
- A game that you remove and download again still has its profiles and saves.
- In Firefox a game follows the size of the window and ends in the menu without an
  error.
- Handheld consoles play with the packages from
  [portmaster.tombs.nexus](https://portmaster.tombs.nexus).
- Smaller repairs: the page of a level that was removed and downloaded again, the
  account page after an outage, a page left open during an update, holes in walls
  and in Lara, films of the original game in levels made with TRX, and clearer
  words when there is no room.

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
