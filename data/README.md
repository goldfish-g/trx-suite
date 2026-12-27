# Server data

Everything the server hands out, apart from the built page, lives here. The
directory is gitignored except for this file and `catalog.example.json`.

```
data/
  catalog.json            which archives and flyby levels to offer
  games/
    tr1.zip               one archive per game, named in catalog.json
    tr1-ub.zip
    …
  flyby/
    house.tr2             levels shown behind the menus
  engines/                TRX WebGL builds (ENGINES_DIR)
    manifest.json         optional: {"versions": ["1.13-13-g1b5bbf2"]}
    1.13-13-g1b5bbf2/
      trx-adapter.js
      trx-engine.js
      TRX.wasm
      TRX.data
  ten-engines/            TombEngine WebGL builds (TEN_ENGINES_DIR)
    2.0.2-70-g5d37bc8d1/
      TombEngine.js
      TombEngine.wasm
      TombEngine.data
      LICENSE
  held-back.json          optional: the levels not offered, and why
```

## Engine builds

Each build is named after the version TRX gives itself, which its log and its
saves carry too: `tools/get_version` in the TRX checkout, a release such as
`1.13` or a development build such as `1.13-13-g1b5bbf2` (13 commits after
1.13). The Docker build cannot see the checkout's git history, so it calls
itself `?` unless told; set the version on its build directory before
building, then package as usual:

```sh
v=$(git describe --dirty --always --abbrev=7 --tags --exclude latest --match 'trx-*' | sed 's/^trx-//')
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/app/" --entrypoint sh rrdash/trx-webgl:<image version> \
    -c "meson configure /app/build/trx/webgl -Dtrx_version=$v && /app/tools/shared/docker/game-webgl/entrypoint.sh build --target release"
```

TRX.data packs `data/trx/ship`, including what `tools/download_assets` puts
there (title pictures, The Golden Mask's levels, Tomb Raider's PC demo):
without them it shrinks from about 335 MB to about 19 MB.

Profiles keep the build they were made with while the server offers it. Once
`manifest.json` stops listing a build, the app moves its profiles to the
newest it lists, so leave the old directory in place until the page has been
updated everywhere.

## TombEngine's builds

The games made with TombEngine play on an engine of their own, built from the
browser port ([goldfish-g/TombEngine](https://github.com/goldfish-g/TombEngine),
branch `feature/webgl`) with `Tools/WebGL/build.sh`. Each build is a directory
named after its version, `git describe` without the `v`. TombEngine's licence
has to go with it, and it forbids earning anything with the engine.

The two newest directories are offered, whatever else is there. Every game plays
on the newest, on every start. To take a bad build back, remove its directory:
players get the one before it at their next start. A directory whose name
starts with a dot is passed over, so copy a new build under such a name and
rename it once it is whole. A `manifest.json`, as for TRX, lists the builds by
hand instead.

The builds are served with `TEN_GAMES` off too, so that games players have
installed go on playing.

## catalog.json

Copy `catalog.example.json` to `catalog.json` and list what you have:

```json
{
  "games": { "tr1": "games/tr1.zip", "tr1-ub": "games/tr1-ub.zip" },
  "flyby": [{ "file": "flyby/house.tr2", "name": "Croft Manor", "mod": "tr3" }]
}
```

- `games` maps an official game id to its archive: `tr1`, `tr1-ub`, `tr2`,
  `tr2-gm`, `tr3`, `tr3-la` or `tr4` (see `shared/games.ts`). Each archive
  holds the game's files as the page imports them from a file on the device.
  Ids that are not official games are ignored, and so are archives that are
  not on disk, so listing a game early does no harm.
- `flyby` lists level files every player gets for the menu background, with
  the official game they come from. The page fetches them from
  `/flyby/<mod>/<file name>`, so two levels of one game must not share a
  file name.
- Relative paths resolve against `DATA_DIR`; absolute paths work too.

The server re-reads the file when it changes, so games can be added without a
restart. Problems with it are logged as warnings.

## The ring's objects

The menu shows each game as an object from the game itself: the Scion, the
Dagger of Xian, the Infada Stone, an ankh, a statue of Bastet, the Golden
Mask, the Hand of Rathmore, and a compass for custom levels. When it starts,
and again whenever a listed archive changes, the server opens the archives in
`games`, reads the level each object is in, and cuts the object out (its
meshes and just the texels it uses), serving the result at
`/ring/manifest.json` and `/ring/<entry>.<hash>.json`. Which object of which
level stands for each entry is set in `shared/ring/sources.ts`;
`/dev/objects.html?level=<url>` lays out every object of a level with its
number, for choosing others.

An entry whose game is not here falls back to the next source listed, then
to a drawn artifact of the page's own. The Hand of Rathmore is only in The
Lost Artifact's last level, so without `tr3-la` the ring draws a hand.

## Who may download what

`GET /api/catalog` lists every game whose archive is here. Downloads from
`/api/gamedata/<id>` go to:

- everyone, for Unfinished Business (`tr1-ub`) and The Golden Mask
  (`tr2-gm`), which their publisher gave away;
- players signed in with a Steam account that owns the game, for the
  rest. Which Steam apps unlock which game is set in `shared/games.ts`:
  The Lost Artifact, for example, comes only with the remastered I–III.

The server checks on every request, each Range request of a download
included. What an account owns is checked with the store when the player
signs in and kept in the signed session cookie; signing in again refreshes it.

Engine builds, flyby levels and the ring's objects go to everyone.

## Environment

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3002` | Port to listen on. |
| `HOST` | `0.0.0.0` | Address to listen on. |
| `PUBLIC_URL` | `http://localhost:$PORT` | The address players open, without a trailing slash. Steam sends players back to `$PUBLIC_URL/auth/steam/callback`, so behind a proxy, or anywhere but localhost, it must be set. When it is https on a real domain name, every answer tells browsers to always use https there (`Strict-Transport-Security`). |
| `SESSION_SECRET` | random per start | Signs session cookies. Required, at least 32 characters, when `NODE_ENV=production`; without it every restart signs everyone out. Generate one with `openssl rand -base64 48`. |
| `SESSION_SECRET_FILE` | none | A file holding the session secret instead. |
| `STEAM_API_KEY` | none | A Steam Web API key (<https://steamcommunity.com/dev/apikey>). Steam sign-in is off without it. |
| `STEAM_API_KEY_FILE` | none | A file holding the key instead, such as a mounted Docker secret, which keeps it out of the container's environment. |
| `DATA_DIR` | `./data` | This directory. |
| `ENGINES_DIR` | `$DATA_DIR/engines` | The engine builds. Without `manifest.json` in it, its subdirectories are the versions. |
| `TEN_ENGINES_DIR` | `$DATA_DIR/ten-engines` | TombEngine's builds, for the games made with it. The two newest are offered. |
| `STATIC_DIR` | `./dist` | The built page (`pnpm build`). |
| `HTTPS_KEY`, `HTTPS_CERT` | none | PEM files to serve https directly, for testing on phones on the LAN: browsers only run the engine in secure contexts. A local CA such as mkcert works. |
| `AUTH_MOCK` | off | `1` offers `POST /api/auth/mock`, which signs in a made-up account owning whatever it says. For end-to-end tests only: it unlocks every game for anyone, and the server refuses it when `NODE_ENV=production`. |
| `LOG_LEVEL` | `info` | Fastify's log level. |
| `CLOUD_DIR` | `$DATA_DIR/cloud` | Where the cloud saves of players signed in with Steam are kept. Back it up: it is the only copy of their saves the server has. |
| `CLOUD_QUOTA_MB` | `256` | What one account may keep in the cloud, in megabytes. |
| `STATS` | on | `0` turns the public stats off: the server then counts nothing. |
| `STATS_DIR` | `<DATA_DIR>/stats` | Where the stats (`stats.db`) and the country database are kept. |
| `STATS_HOST` | `stats.<PUBLIC_URL's host>` | The host name the stats page answers on; the proxy must send it here too. Empty for none. |
| `STATS_GEO_URL` | DB-IP's free country database | Where the monthly country database comes from (`{YYYY}`, `{MM}`); empty for no countries. |
| `TRCUSTOMS_URL` | `https://trcustoms.org` | The TRCustoms the custom levels browser lists. The server asks it for levels and streams their archives, since TRCustoms sends no CORS headers. |
| `TRCUSTOMS_MEDIA_URL` | `https://data.trcustoms.org/media` | Where TRCustoms keeps its screenshots. The server passes them on, as their missing CORP header keeps a cross-origin isolated page from showing them, and keeps the latest 64 MB in memory. |
| `TEN_GAMES` | off | `1` offers the games made with TombEngine: a TEN tab beside TR1, TR2 and TR3. Off, no player sees them. |
| `HELD_BACK_FILE` | `$DATA_DIR/held-back.json` | The levels not offered, and why: see below. |
| `CHECKER_PATH` | `./server-dist/checker/check.mjs` | The converter as a Node script (`pnpm build` makes it). When a player's conversion says TRX cannot play a TRCustoms level, the server downloads that file and runs this on it, one level at a time, before the lists grey the level out. Without it, such reports are passed over. |
| `TEN_CHECKER_PATH` | `./server-dist/checker/check-ten.mjs` | The same for games made with TombEngine. |
| `UNPLAYABLE_DIR` | `$DATA_DIR/unplayable` | Where the verdicts on reported levels (`checks.json`) and the archive being checked are kept. |

Paths are relative to the directory the server starts in.

## held-back.json

The levels Tombs Nexus does not offer. The server reads the file again when it
changes, so holding a level back, or offering it again, needs no new version
and no restart; browsers follow within two minutes. Without the file, the list
that comes with the server counts (`server/held-back.json`), which is also the
place to start from.

```json
{
  "reasons": { "keyboard": { "card": "Needs a keyboard", "page": "This game uses keys that …" } },
  "games": {
    "3808": { "why": "rights" },
    "3930": { "why": "keyboard", "on": "phone" },
    "3922": { "note": "online" }
  }
}
```

- `games` goes by TRCustoms' number of the level. `why` names the reason it is
  held back for. With `"on": "phone"` only phones and tablets without a keyboard
  go without it. `note` names a reason to show beside a level that is offered.
- `reasons` has a few words for the card and a sentence for the page. Those of
  the server's own list need not be repeated; the same name replaces one.
- A level held back everywhere is not handed out by the server either. One that a
  player already has still plays.
- A mistake in the file changes nothing: the last list that could be read stays,
  and the log says what is wrong.

## Signing in

**Steam** uses OpenID: the app opens Steam's sign-in page, Steam sends the
player back to `/auth/steam/callback`, and the app collects the result by
polling. Steam only tells the server what an account owns when the profile's
*Game details* are public (Steam → Edit Profile → Privacy Settings); otherwise
the account signs in owning nothing, and the app can say why.

## Cloud saves

Players signed in with Steam keep their profiles, saves and the list of
custom levels they added in `CLOUD_DIR`, a directory per account:

```
cloud/steam/<steam id>/
  index.json        the look picked in the settings; profiles, each with its
                    save files by hash and revision;
                    custom levels (where to download them, never the files);
                    what was deleted, so other devices delete it too
  files/<sha256>    the save files, named by their contents
```

Changes to one account go one at a time, and `index.json` is replaced
whole, so a crash never leaves half of it. A save file nothing points to
any more is deleted a quarter of an hour after it was sent. Only the
player's own session reaches their directory: every `/api/cloud` route
takes the account from the signed session cookie.

## Running

```bash
pnpm build                  # the page, into dist/
node server/src/main.ts     # Node 22.18 or later runs the TypeScript as is
```

Behind a reverse proxy, set `PUBLIC_URL`, pass `X-Forwarded-Proto` through,
leave the `Cross-Origin-*` headers alone, and do not compress or buffer
`/api/gamedata`, `/engines` and `/ten-engines`: downloads resume with Range requests.

## Legal

The server sends a game's files only to players who have shown, through
Steam, that they own that game, and the free expansions to everyone. That
limits who receives them; it does not give you the right to distribute them.
Hosting the games' files for others still needs permission from their rights
holders. The same goes for the background levels and the ring's objects,
which every visitor receives, whether or not they own the game. Make sure you have it before putting a server where others can reach
it.
