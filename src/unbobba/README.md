# Unbobba

Turns Habbo Origins **Keystone** clients back into plain files. Keystone is Sulake's native
replacement for the Shockwave projector, shipped on Steam. Unbobba finds the cast keys in
`habbo_client.exe` and decrypts the `.hcb` casts and `runtime.pack`. It writes the Lingo syntax
trees, both entry movies (`habbo` and `habbo-xl`) and the client's plain files into one store per
build, so other tools can read a build without knowing anything about Keystone.

It's written in TypeScript and compiles to plain JavaScript for Node ≥ 20 and Electron. Its only
dependency is `fzstd`. It's a separate project from Shockless; Shockless reads its store but
doesn't import its code.

## The store

The store is the same on every OS. `~` is the home folder (`C:\Users\<name>` on Windows), and
`UNBOBBA_HOME` moves the `~/.unbobba` root.

```
~/.unbobba/client/origins/
  selected-client.json              { revision, entryMovie }: which build consumers should use
  <revision>/                       e.g. origins-prod-46 (the build name in the client certificate)
    unbobba.json                    revision manifest: build, exe SHA-256, VERSIONCHECK number,
                                    entry movies, counts,
                                    failures, layout. Written last, so it only exists when complete
    keys.json                       the key analysis
    casts/<cast>/                   _table.json + bitmap/<n>.png (.ink8.png, .ink36.png, .idx),
                                    text/<n>.txt, script/<n>.ls (older builds)
    runtime-pack/                   scripts.json (Lingo ASTs), palettes, furniture-inks,
                                    furniture-aliases, cast-index
    movies/habbo.json               movie.json for each entry movie, with its own Internal cast and
    movies/habbo-xl.json              "display" size (960x540 / 1920x1080; the stage stays 960x540)
    client/                         the client's plain files as shipped: client-data/{movie.json,
                                    cast-index.json,config,media}, resources/{audio,fonts,config}
    lingo/                          (--lingo) every script printed as .ls
```

- **Revision names:** a revision is named after its build. If a different exe arrives with the
  same build name, it's stored as `<build>-<sha8>` instead.
- **Re-importing** overwrites files in place; nothing is deleted.
- **Entry movies:**
  - Each entry movie's display size is read from its own Lingo: its last
    `(the stage).drawRect = rect(…)`. If it has none, it's the stage size from `movie.json`.
    In Director, `drawRect` sets where the stage is drawn and scales it to fit, so the stage
    stays 960×540 in both movies.
  - `default` marks the movie that `client-data/movie.json` boots.
  - `habbo-xl` draws the same 960×540 movie at 1920×1080 (2×). Keystone ships it, but build 1148
    boots `habbo`.

## CLI

```sh
npm install
npm run unbobba -- import                          # the Steam install, if found
npm run unbobba -- import "<Steam>/steamapps/common/Habbo Hotel Origins" --select --lingo
npm run unbobba -- list                            # imported revisions; * = selected
npm run unbobba -- select origins-prod-46 --entry-movie habbo-xl
npm run unbobba -- where
npm run unbobba -- keys    <client>                # keys only, merged into keystone-keys.json
npm run unbobba -- extract <client> --out DIR      # the old keystone-keys.py layout
npm run unbobba -- lingo   <scripts.json> [NAME] [--handler TEXT] [--grep TEXT] [--all DIR]
npm run unbobba -- sulek list                      # Keystone releases sulek.dev knows of
npm run unbobba -- sulek pull 1148 --username U --import
npm run unbobba -- steam pull 8180325589000013927 --username U --import   # by depot manifest id
npm run unbobba -- sulek check                     # re-import every download, report failures
npm run unbobba -- furni pull table_plasto_bigsquare   # furniture bundles, by class or bundle key
npm run unbobba -- furni pull --all                # all of them (about 1,850 bundles, 100 MB)
npm run unbobba -- furni list                      # the index vs what's decoded
# after `npm run build`: node dist/cli.js ...
```

- **Default client:** with no client folder, `import`, `keys` and `extract` look for
  Origins in every Steam library (from `libraryfolders.vdf`), in the folder Steam's
  `appmanifest_3809900.acf` names or a known one (`Habbo Hotel Origins`, `Habbo Origins`),
  subfolders included:
  - Windows: `Program Files (x86)\Steam` and its libraries on other drives;
  - macOS: `~/Library/Application Support/Steam`;
  - Linux: `~/.steam/steam`, `~/.local/share/Steam`, Flatpak and Snap Steam.
- **Selection:** the first import is selected automatically; later ones only with `--select`.

## Pulling clients without Steam installed

Keystone is a Windows-only Steam beta, so on macOS/Linux (or to get older builds) `sulek pull` and
`steam pull` fetch clients into `~/.unbobba/downloads/origins/`:

- `sulek pull VERSION` uses sulek.dev's release record. When sulek mirrors the files it downloads
  them from its CDN and checks each sha256; Keystone releases so far are Steam-only there, so it
  runs [DepotDownloader](https://github.com/SteamRE/DepotDownloader) on the recorded depot manifest.
- `steam pull MANIFEST` downloads a depot manifest directly (app 3809900, depot 3809901, `beta`
  branch), for builds sulek doesn't list.
- DepotDownloader: `brew install depotdownloader` (macOS/Linux), `winget install SteamRE.DepotDownloader`
  (Windows), the release zip, or `--depotdownloader PATH` / `UNBOBBA_DEPOTDOWNLOADER`. It asks for
  the Steam password and Steam Guard code itself; Unbobba never sees them.
- Each download gets `unbobba-source.json` (release, app, depot, manifest), which `import` copies
  into `unbobba.json` as `source.release`.

## Furniture

Keystone doesn't ship its furniture. `habbo_client.exe` downloads it per class from
`https://images.habbo.com/habbo-origins/keystone/` (`HABBO_FURNITURE_CONTENT_BASE`;
`UNBOBBA_FURNITURE_BASE` overrides it here):

- `furniture-index.json` (`habbo-furniture-content-index` v1) maps every class to a bundle key
  (`x_small` classes are aliases of `x`) and every bundle to `{ revision, path, sha256, byteLength }`.
- Each bundle is at `<base><path>`, `furniture/<key>/<revision>-<sha256[0..12]>.hcb`: a HABBOCB1
  cast named `hh_furni_xx_<key>`, opened with the passphrase newer exes keep at `keyring:0`, so any
  imported revision's `keys.json` provides it (or set `UNBOBBA_CB1_PASSPHRASE`).
- Besides bitmaps (with ink8/ink36/idx) and fields, bundles carry occluder masks
  (`occluder-mask/<member>.mask`, one byte per pixel of the member's crop) described in
  `_table.json`'s `bundle.furnitureOccluderProxies`.

Bundles are shared by every client revision, so they're stored beside the revisions:

```
~/.unbobba/furniture/origins/
  furniture-index.json              the index as last fetched
  bundles/furniture/<key>/<rev>-<sha>.hcb   the downloads, kept (re-decoding works --offline)
  casts/hh_furni_xx_<key>/          the same layout as a revision's casts/
  furniture.json                    classes (alias -> key), decoded bundles (revision, sha256,
                                    member count), failures
```

`furni pull` checks each download's length and SHA-256 against the index, skips bundles already
decoded at the indexed revision (`--force` re-decodes), and overwrites a cast when its revision
changes.

## Platforms

Windows, macOS and Linux, Node 20+. Paths go through `node:path`, the store is under
`os.homedir()`, zips are read in JS (no `tar`/`unzip`), and every member and script name is checked
for Windows-illegal names and case clashes (`src/portable.ts`): problems land in `nonPortable` in
`unbobba.json` and are printed by `import`. `.github/workflows/test.yml` runs the tests on all three
OSes with Node 20/22/24, natively and with `UNBOBBA_PORTABLE=1`. origins-prod-46 and -39 have no
non-portable names, and prod-46 imported onto a case-sensitive volume boots in Shockless.

## Library

```ts
import { importClient } from 'unbobba';
const { manifest, dir } = await importClient(steamDir, { select: true });
```

The lower-level decoders work on buffers and do no file IO:

```ts
import { analyzeClient, keyMaterial, castFiles, decodeCast, castMembers, decodeRuntimePack } from 'unbobba';
const km = keyMaterial(await analyzeClient(clientDir));
const cast = decodeCast(await readFile(file), km);       // { format, table, data }
for (const m of castMembers(cast)) { /* m.id, m.path ('bitmap/12.png'), m.bytes */ }
const pack = decodeRuntimePack(await readFile(join(clientDir, 'runtime.pack')), km.keys);
```

Store helpers: `listRevisions`, `readRevision`, `readSelected`, `selectClient`, `revisionDir`,
`clientsRoot`, `unbobbaHome`.

## Runtimes

| | ChaCha20 | zstd |
|---|---|---|
| Node ≥ 22.15 | `node:crypto` | `node:zlib` |
| Electron 32 (Node 20, BoringSSL) | built-in JS | `fzstd` |

`UNBOBBA_PORTABLE=1` forces the JS paths, which is what Electron runs. Both paths give identical
output, and a whole client decodes in a few seconds either way.

## Formats

`HABBOCB2` (build 1148+) and `HABBOCB1` casts, and `HPAK` v1/v2. From origins-prod-117, `runtime.pack`
holds `scripts` as a binary Lingo script image (`HLSI`, described in `src/lingo/image.ts`); it's
written as the same `scripts.json`. The image has no parameter or local names and no line numbers,
so those are made up (`me`, `arg1`, `loc1`; `line` counts statements).
 Each format is described at the
top of `src/formats.ts`, and the key derivation in `src/keys.ts`. Key IDs, labels and blobs are
found in each build's exe; nothing is hard-coded per build. If Sulake changes the scheme, the key
step reports it and nothing guesses.

## Checks

- `npm test`:
  - portable names, Steam library parsing, zip extraction, the DepotDownloader command;
  - ChaCha20 against RFC 8439, and JS against native;
  - HABBOCB1, HABBOCB2 and HPAK round trips;
  - fzstd;
  - Python-style float formatting and printer cases.
- `npm run parity -- A_BUILD_DIR B_BUILD_DIR` compares two decoded trees.
  - On origins-prod-46 and origins-prod-39, the store is byte-identical to the Python
    `keystone-keys.py` output, apart from a file modified after the Python run.
  - The printed Lingo is identical apart from whole floats (below).
- `tsx scripts/digest.ts CLIENT` hashes all decoded output, to compare backends.

## Keystone is the reference

This started as a port of `keystone-keys.py` and `lingo-print.py`. Where they disagree with
Keystone's data, Unbobba follows Keystone:

- **Whole floats:** the Lingo printer writes them as `0.0`. Keystone stores a float zero as `0`,
  but the node is `kind: "float"`, and in Lingo `0` and `0.0` are different values.
- **Tables:** `_table.json` is `JSON.stringify(…, null, 1)`. The content is the same as the
  Python output; only the formatting differs.
