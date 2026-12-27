# Changes

The version is the one in `package.json`. Players see it in Settings → About,
where `1.0.0` shows as `1.0`. A patch (1.0.1) fixes something, a minor
version (1.1) adds something, and a major version (2.0) changes something
players rely on.

## Next

- 65 old Tomb Raider II levels show as far as their builders saw them: the
  castle across the lake in Tomb Raider II Silver, the snowy hills at the end
  of The Lost Stone, the mountains behind the wall in Sabatu's Tomb Raider 2.
  They came with a version of the original game that shows 100 blocks and more,
  and here everything beyond 30 was black. The new conversion puts this right.
  A view distance the player has set stays as it is.

## 1.2 (2026-12-25)

- The games run on TRX 1.13, which the TRX team released on 24 December 2026.
  The Last Revelation gains the most: a level stays as Lara left it when she
  comes back to it, and many enemies, traps and puzzles that did nothing before
  now work, from the crocodiles and the spinning blades to the torch and the
  game of senet. Many smaller things are put right in all the games: see
  [what is new in TRX 1.13](https://github.com/LostArtefacts/TRX/releases/tag/trx-1.13).
  Saves, settings and installed custom levels carry over, and nothing has to
  be downloaded again apart from the engine itself.
- The app offers a new conversion for every installed custom level, made for
  TRX 1.13. Saves stay. In levels with monks or other allies of Lara's, the
  statistics no longer count them among the enemies to kill.
- Tomb Raider III levels whose builder raised the brightness before TRX 1.11
  look the way the builder saw them again. Antartic Expedition was nearly all
  white, Underground Mystery twice as bright as it should be, and Lara was too
  dark in the Black Pyramid demo. The new conversion puts this right.
- Custom levels that stopped as soon as they started now play: Cape Fear, the
  second level of The Lost Domain, The Alatyr Stone demo, the second demo of
  Folklorist Diary II, Tomb Raider 1 Reimagined and about forty other games.
- Lara was invisible in Isla Nublar, in Caoz and in the level Riosegura of Lara
  Croft Regresa. The new conversion shows her.
- In old Tomb Raider III levels Lara looks the way her builder made her again.
  Every part of her body showed the same piece before. She needs the new
  conversion for it, so all of these levels come out different with it.
- Custom levels that come with the translations of the original game start in
  every language. Eleven of them stopped at once in most languages but English,
  such as Temple of Orca and Natla Technologies.
- In Why do you bother, Lara is a van that rolls along the road by itself. It stood
  still under a black sky. After the new conversion it rolls again, and the sky is
  yellow.
- Films that come with old Tomb Raider II levels play where the file has another ending
  than the level's script gives it: the intro of The Dragon Pearls, six films in The Lost
  Stone. Monk Raider: Maria Origins starts with its film again. This needs the new
  conversion too.
- In the cutscenes of old Tomb Raider II and III levels Lara plays her part again. She was
  missing or stood still in Escape from the Base, Theft of the Dagger of Xian, Bartolis
  Resurrection and two others. The new conversion puts this right.
- In Winston in Trouble AGAIN Lara wears the green jumper her builder gave her. She wore a
  leopard suit, and a brown bar floated beside her. The new conversion puts this
  right.
- A page left open while the server moved to another version no longer comes up
  empty when the player leaves a game: it reloads.
- A download that is stopped leaves nothing behind. Up to 8 MB of it stayed on the
  device before.
- A game that is removed and downloaded again comes back with its profiles and saves.
  They stayed on the device before, but no longer showed. Those of games removed
  earlier show again too, beside the ones made since.
- A custom level that is removed while the cloud has not got its last saves yet, after
  playing offline, keeps them on the device until it has.
- A game or level there is no room for says so in plain words, and what was
  downloaded of it goes away again.
- When the file that arrives is no archive, "Try again" downloads it anew. It tried
  the same file again before, and failed every time.
- Tombs Nexus and TRX for handheld consoles come as packages that PortMaster
  installs, with instructions: see
  [tombs-nexus-portmaster](https://github.com/goldfish-g/tombs-nexus-portmaster).
- In old Tomb Raider II and III levels, the sky and the room behind showed
  through holes in Lara, objects and walls where the original games paint black,
  for example at Lara's hips in Cape Fear. The holes are gone. This needs the
  new conversion too.
- Below the horizon, the sky of old Tomb Raider III levels is black again, as in
  the original game. It had the colour of the clouds before: pink ground under the
  evening sky of Missile Panic in Kuru. This needs the new conversion too.
- Old Tomb Raider III levels start with the light of the original PC game, half as
  bright as before. The light TRX starts Tomb Raider III with, the PlayStation's,
  is still there: Graphics, Rendering, Lighting model, Saturate.
- It rains and snows again in old Tomb Raider III levels, wherever it did in the
  game they were made for: rain in Hindenburg 2, snow in Ice Heart 1. The cold, floors
  that electrocute, rapids, and the colour of the water are back with it. This needs
  the new conversion too.
- The boat at the start of The Legend Of Hawksmoor Demo is lit again. It was black, and
  objects in seven other old Tomb Raider III games came out too dark or too bright the
  same way. This needs the new conversion too.
- Old Tomb Raider II levels start with the lighting contrast of the program they came
  with. For the original game's, bright walls were washed out before, and Lara's skin
  was pale yellow in some of them. Graphics, Rendering, Lighting contrast still
  changes it.
- Old Tomb Raider I levels without a script of their own start with their first level:
  Recovering the Scion, Rebirth and Amazon Jungle began with a cutscene or the end
  before, and most of them stopped there. The Call of Cthulhu starts too.
- Old Tomb Raider II levels keep their light. Some dark rooms grew brighter the
  longer Lara stayed in the level.
- When the browser cannot keep a save, the game says so: "Save not kept. Storage is
  full." It went unnoticed before. Tombs Nexus first tries again by itself and makes
  room with files it can download again, and tells when the save is kept after all.
- When the browser drops its connection to the storage, the saves made after it are
  kept all the same. They were lost before, without a word.
- In Chrome and Edge, a save refused on a completely full device could cost every game
  and save the next time the browser started. Tombs Nexus now waits for room first; the
  menu says so, and goes on by itself. Chrome itself may still clear a large library when
  the device is full; saves in the cloud come back.
- When the browser lost a game's saves, starting it while the cloud did not answer could
  delete them from the cloud too. They stay there now, and come back.
- In Firefox, a game starts again when there is no room to keep the engine's files.
- Levels made with TRX show only the films they bring. Many opened with the logos and
  the intro of Tomb Raider or Tomb Raider II, which their builders never put in: A Night
  Sneaking Into A Party, for example. Games that rebuild the whole original, such as
  Restless Dream, still show its films. A film that is missing no longer stops a
  conversion. This needs the new conversion too.
- Five Tomb Raider III games that were marked as not playable now play: The Lost
  Jungle, Poseidon's Sanctum and its Reboot, Jungle, and TR3 Test levels. They hold
  objects the original game only draws, such as a second Willard and a circular
  blade. The mark goes away by itself.
- In thirty old Tomb Raider II and III games Lara has the moves their builders gave her
  again: in TR3OD: Escape from Paris, for example, she kicks doors open. Ten of them have
  a whole set of their own, as Return to the search for the Golden Mask with its
  backflip, and Lara still sprints, crouches and crawls in them. This needs the new
  conversion too.
- Old levels start with the settings their builder sent along, as they did for whoever
  unpacked the download on a PC. In Tomb Raider III that is the brightness: Templars
  Secret was far too dark. In Tomb Raider II it is the colour of the water, a picture
  while a level loads, as in Shattered Memories, and Lara's barefoot steps in The
  Backtombs. In Tomb Raider I it is the colour of the water, how far one sees, as in
  Lost Ruins of Atlantis, and the field of view. This needs the new conversion too.
- What a player has set in a level stays when a new conversion brings other settings to
  start with. All of the builder's settings went over the player's before.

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
