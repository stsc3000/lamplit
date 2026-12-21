# Licence and credits

Lamplit is only an interface. The hard parts were done by others: the authors of the games, the makers of the interpreters, and the people behind the IF Archive and IFDB. The app says so on every page outside the games, under *credits & licenses*; the full licence texts are in `www/licenses/`.

Lamplit is distributed under the **GNU General Public License, version 2** (see `LICENSE`).
The whole app has to be GPL-2.0 because it bundles the TADS and Scare interpreters, which are GPL-2.0.
The app's own code (`www/app.js`, `www/index.html`) may also be used under the MIT licence.

No story files are bundled. Games are added by the player, or downloaded from the [IF Archive](https://ifarchive.org) to the player's device when they tap play. Each game belongs to its author; without a licence of its own it is for personal use only.

## Interpreters (via [emglken](https://github.com/curiousdannii/emglken))

The builds in `www/engines/` are those of emglken 0.7.2, with autosave added to the JavaScript loaders by `tools/patch-engines.mjs`. When updating them, also update the source links in `www/licenses/third-party.txt`.

| Part | Used for | Licence |
|---|---|---|
| Emglken, RemGlk-rs, AsyncGlk | Glk layer, WebAssembly builds | MIT |
| Bocfel | Z-code | MIT |
| Git | Glulx | MIT |
| Hugo | Hugo | BSD-2-Clause |
| TADS (tads-runner) | TADS 2 and 3 | GPL-2.0 |
| Scare | ADRIFT 4 | GPL-2.0 |

## Fonts (SIL Open Font License 1.1)

Served from `www/fonts/`, not from Google, so that no visitor's IP address goes there. IBM Plex Mono is IBM's own unmodified build; the others are the web versions from Google Fonts.

Newsreader, Courier Prime, Literata, IBM Plex Mono, Source Serif 4, Inter, Atkinson Hyperlegible.

## Data

- `www/games/shelf.json`: the games lamplit can run, with title, author, year, IFComp placing, average rating, play time, genre, language, blurb and download link. From the [Interactive Fiction Database](https://ifdb.org) and its contributors, licensed [CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/). Changes: a selection, with formatting removed and long blurbs shortened. Built by `tools/build-shelf.mjs` from the database copy on the IF Archive.
- Cover art is not covered by that licence and is not used.
