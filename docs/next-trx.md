# What the next TRX needs from Tombs Nexus

The next TRX (1.14 in its own migration guide, not released yet) reads its
files in another way than 1.13. This page lists what that means for Tombs
Nexus: 13 points, what players would notice if nothing were done, and where to
change it. Points 1 to 3 have to be done before the first test, or no game
starts, the engine takes far too much memory, or Lara wears the wrong clothes.

It was written on 29 December 2026 against TRX develop `32c7d1f38` and
trx-suite `80af0a4`. The counts come from all 502 custom levels, converted with
the converter at `ec36e13`. TRX may change more before its release, so read its
`docs/trx/MIGRATING.md` again first.

"Seen" means that it was tried with the new engine. "Read" means that it comes
from TRX's guide or its source and was not tried.

| | Point | Without a change, players would notice |
|---|---|---|
| 1 | `--mod` is now `--game` | No game starts |
| 2 | The package list is written differently | Much more memory, phones may close the game |
| 3 | Outfits and other files moved to `cfg/` | Lara in the wrong clothes in up to 482 of 502 custom levels |
| 4 | Settings and saves are written in place | Nothing |
| 5 | A deleted save is stored at once | Nothing, it is safer |
| 6 | Path marks in game flows are gone | Nothing |
| 7 | `trx.mod` is now `trx.games` in scripts | The builders' scripts fail in 22 custom levels |
| 8 | The engine's own scripts moved | Nothing in the games, but our copy scripts need a look |
| 9 | Games and saves have one place each | Nothing, but try a single level file |
| 10 | Texts come from every game below | Nothing |
| 11 | There is a new folder `mods/` | One more switch in the settings, for the BFG |
| 12 | A game's own settings file can win | Nothing, as long as we keep our own file name |
| 13 | Pictures of the base game push in front | The wrong title or pictures in 13 custom levels on squarer screens |

## 1. `--mod` is now `--game` (seen)

The engine no longer knows `--mod`. Without the change no game starts.

Where: `engineArgs` in `src/engine/session.ts`. While players can still go back
to an older engine, the word has to depend on the engine's version.

## 2. The package list is written differently (seen)

The engine brings the pictures and levels of all games in one file of 350 MB.
Tombs Nexus reads the list of its contents out of `trx-engine.js` and hands the
engine only what the game needs. The new script is shortened: the call
`loadPackage(` is gone, and the names in the list have no quotes. Our reader
does not find it, writes "could not be read; it loads whole", and the engine
takes everything.

The games run, but need far more memory. Players on iPhones and small phones
would see the page close or start again. In a test, The Last Revelation went
over 90 % of 4 GB when it was started a second time.

Where: `findPackageMetadata` in `src/engine/package.ts`. The list is still
there. It starts with `{files:[{filename:` and ends with
`remote_package_size:<number>}`. With the list put back into the old form, all
four games and a custom level ran as before.

## 3. Outfits and other files moved to `cfg/` (seen for the outfits)

A game's `outfits.json5` is now read from its `cfg/` folder, not from the top
of its folder. The same goes for `presets/`, `base_strings*`, `object_combos`,
`object_families`, `object_links`, `poses`, `ui` and `shaders/`. These stay at
the top: `gameflow.json5`, `strings*`, `catalog_*.csv`, `weapons.json5`,
`inv_ring.json5` and the sound bank.

482 of the 502 custom levels we convert have an `outfits.json5` of their own.
Most need it for Lara's look in that level. Without the change she wears TRX's
outfit instead: in 2303 and 3809 she started in the grey training trousers.
With the file in `cfg/` her own look was back. Two levels (3421 and 3952) would
also lose the builder's settings presets.

Where: `converter/client/src/converter/`, in `gameflow.ts`
(`injectLevelDefaultOutfit`), `outfits.ts` and `settings.ts`
(`keepOwnPresets`).

Levels that players have installed keep the old places. If only the converter
changes, 482 levels have to be offered for download again. It is kinder to put
the files in the new place when a game is handed to the engine
(`src/engine/files.ts`), and only for an engine that wants them there. Then
installed levels work at once, and an older engine still finds them.

## 4. Settings and saves are written in place (seen)

They lie in `/persist/<game>/cfg` and `/persist/<game>/saves`, where they were,
but the engine writes them there directly and no longer copies them. Players
notice nothing. Other files in `cfg`, such as `shell.json5`, are now kept too.
The cloud takes only `saves/`, so nothing more is sent.

Where: `src/engine/adapters.ts`. Saving and loading worked without a change.

## 5. A deleted save is stored at once (seen)

`flushPersistence` is now also called after a save is deleted. A save that a
player deletes stays deleted, even if the page is closed right after. Nothing
to do, but the cloud should be tried once with a deleted save.

## 6. Path marks in game flows are gone (read)

Marks such as `%levels_dir%` no longer work. Our converter writes none, and
the bare file names it writes still work (seen). Players notice nothing.

## 7. `trx.mod` is now `trx.games` in scripts (seen for `trx.mod`)

The guide names these: `trx.mod` is `trx.games`, the command `/mod` is `/game`,
the setting `last_played_mod` is `last_played_game`, and the file functions of
`trx.path` moved to `trx.files`. `trx.game.screenshot`, `script_path` and
`Track:path()` now use paths inside the game.

For builders' scripts made for an older TRX, the converter adds a helper, and
each script starts by looking it up through `trx.mod.current.name`. That fails
now, with a red line on the title screen for each script ("attempt to index a
nil value (field 'mod')"). It concerns 22 custom levels: what their builders
scripted does not happen, and a level may not be possible to finish. With
`trx.games.current.name` in that line, the scripts of 3956 and 3959 ran
without an error.

The 22: 3421, 3835, 3847, 3861, 3865, 3885, 3886, 3905, 3912, 3914, 3919,
3941, 3942, 3949, 3950, 3951, 3952, 3956, 3959, 3961, 3962, 3986.

Where: `COMPAT` in `converter/client/src/converter/lua.ts`, and
`lua/trx_compat.lua` beside it, which should also translate the other names for
old scripts. As with point 3, installed levels have the old line in them. They
need the new conversion, or a `trx.mod` that our own start script puts back.

## 8. The engine's own scripts moved (read)

`modules/` is now `lua/common/`, `scripts/` is now `lua/startup/`, and the API
is in `lua/trx/`. A game keeps its own `scripts/` and `modules/`. The names our
converted games ask for, such as `common.ui.hud.overlay`, are still there.

Players notice nothing. The converter's `scripts/` that copy files out of TRX
need a look, and all of them have to run once for the new release anyway, see
"Keeping up with TRX" in the converter's README.

## 9. Games and saves have one place each (read)

Game files are found only below `games/<id>/`, and saves only below
`saves/<game>/`. Tombs Nexus keeps both there already, so players notice
nothing. One case was not tried: a single level file that a player adds, which
starts with `--level` and lies outside `games/`.

## 10. Texts come from every game below (read)

A game used to get missing texts only from the game it builds on. Now it gets
them from every game in the chain. Our custom levels build directly on Tomb
Raider I, II or III, so nothing changes for them.

## 11. There is a new folder `mods/` (read)

It holds small additions, each a folder or a zip file with a `mod.txt` in it.
TRX brings one, the BFG9000, as a zip file. Every mod gets one switch in the
gameplay settings, with the name `mods.<id>.enabled`, and scripts can ask for
mods through `trx.mods`. Players find one more switch. The list of TRX's
settings in `src/engine/trxsettings.ts` has to be written anew. The new switch
lies one level deeper in the settings file than the others (`mods`, then
`bfg`, then `enabled`), so check that our settings page reads and writes it.

## 12. A game's own settings file can win (read)

A game that brings a `cfg/TR1X.json5` (or `TR2X`, `TR3X`) replaces the
player's settings with it in some installations. We keep a builder's settings
in `starting_settings.json5` and lay them under the player's own, in 472 custom
levels. That still works, as long as the converter never writes a file of the
other name into `cfg/`.

## 13. Pictures of the base game push in front (seen)

TRX has its pictures in three shapes: wide, 3:2 and 4:3. It takes the one
closest to the screen. The next TRX looks for the shapes in the game and in the
game it builds on together. A builder's title that exists only in the wide
shape then loses to the title of Tomb Raider II in 3:2 or 4:3, if both have the
same file name.

It shows on squarer screens: 16:10, 3:2 and 4:3, so on many laptops and
tablets, and on a phone held upright. On 16:9 and wider screens all is well.
13 of the 502 custom levels are hit:

| Level | Own title hidden | Other own pictures hidden |
|---|---|---|
| 3809 Little Confuse World 2 | yes | legal |
| 3822 Dia de Muertos | yes | legal |
| 3834 The Celtic Wall | yes | legal |
| 3861 Festival of the Dark | yes | loading, credits |
| 3866 The Lost Cave | yes | legal, credits |
| 3905 Trouble in Paradise | | legal |
| 3956 Antartic Expedition | yes | legal, loading, credits, end |
| 3959 The Celtic Valley | yes | |
| 3986 Winston in Trouble (Again) | yes | legal, credits, end |
| 3865 Black Dawn | | legal |
| 3885 Underground Mystery | | credits, end |
| 3942 Las Vegas Casino | | end |
| 3952 Temple of Orca | | legal, loading, credits, end |

The titles of 3822, 3956 and 3959 were tried on the new engine at 1280x720,
1280x800 and 1024x768, and on TRX 1.13 beside it: 1.13 shows the builder's
picture on all three, the new one only on the first. The other games come from
a comparison of their files and game flows with TRX's.

This is a fault in TRX, so look first whether it is repaired there. If not, the
converter can avoid it: a picture of the builder that has the same name as one
of TRX's gets a name of its own, in the game flow too
(`converter/client/src/converter/pictures.ts`).

## Order of work

1. Points 1 and 2 in the app, both by the engine's version. Then the original
   games can be tried.
2. Point 3 where games are handed to the engine, then point 7. Then custom
   levels can be tried.
3. Point 13, if TRX still has the fault.
4. The scripts of point 8 and the list of point 11.
5. Convert and start all custom levels, as for each new TRX.

Players download the engine once more in full, about 375 MB: its data file is
new, so the short download of 1.2.1 does not apply.
