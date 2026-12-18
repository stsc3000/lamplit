# Licence and credits

Lamplit is distributed under the **GNU General Public License, version 2** (see `LICENSE`).
The whole app has to be GPL-2.0 because it bundles the TADS and Scare interpreters, which are GPL-2.0.
The app's own code (`www/app.js`, `www/index.html`, the Android glue) may also be used under the MIT licence.

No story files are bundled. Games are added by the player, or downloaded on request from IFDB / the IF Archive.

## Interpreters (via [emglken](https://github.com/curiousdannii/emglken))

| Part | Used for | Licence |
|---|---|---|
| Emglken, RemGlk-rs, AsyncGlk | Glk layer, WebAssembly builds | MIT |
| Bocfel | Z-code | MIT |
| Git | Glulx | MIT |
| Hugo | Hugo | BSD-2-Clause |
| TADS (tads-runner) | TADS 2 and 3 | GPL-2.0 |
| Scare | ADRIFT 4 | GPL-2.0 |

## Libraries

| Part | Licence |
|---|---|
| Capacitor (Android wrapper) | MIT |
| fflate (unzipping downloaded games, loaded on demand) | MIT |

## Fonts (Google Fonts, SIL Open Font License 1.1)

Newsreader, Courier Prime, Literata, IBM Plex Mono, Source Serif 4, Inter, Atkinson Hyperlegible.

## Data

- `www/games/ifcomp.json`: IFComp entry list (title, author, year, placing, system, IFDB id), compiled from IFDB and ifcomp.org.
- Game details and download links are looked up on [IFDB](https://ifdb.org) when you tap a game.
