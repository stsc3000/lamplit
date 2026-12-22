# Lamplit roadmap

A minimal, beautiful interactive fiction player for Android (a PWA).

## Done

- Library in browser storage (IndexedDB): add story files, continue last game, remove games, persistent storage request
- Formats via emglken: Z-code (Bocfel), Glulx (Git), TADS 2/3, Hugo, ADRIFT 4 (Scare); interpreters load on demand
- Play screen: status line in the header, echoed commands, faded earlier turns, layered text entrance, game prompt hidden
- Clean keyboard (password field, text and block cursor drawn by the app) and "swipe & voice" mode
- Autocomplete: ghost text, three-slot suggestion bar, words seen in the story, command history, tap any word to insert
- Z-code dictionary filtering (spoiler-safe: only words already seen, checked against the game's dictionary)
- Grammar-aware suggestions: prepositions after verb + noun (ask X about, put X in/on, give X to, unlock X with, look at, talk to …)
- Save and restore at the prompt (`> save as …`), restore offers existing saves
- ⋯ menu: undo, save, restore, restart, keyboard mode, keyboard height, fullscreen, theme
- Scrolling keeps the start of new text in view, including when the keyboard covers the page
- **Status windows and menus**: multi-line status bars and quote boxes shown under the header; full-screen game menus shown as tappable rows (with ↑ ↓ select back keys), key presses via the key bar or by typing
- Reading: directions highlighted in the newest text; 1px reading-progress line above the input (replaces the bottom fade); header bar hides itself and slides back in when useful; drag-scroll in suggestions and input
- Keys: `.` picks the first suggestion (also with no letters typed yet); `.` / `,` on an empty line scroll down / up
- Compact input area (suggestions 34px, input 36px)
- All seven prototype themes (Lamplight, Vellum, Lantern, Phosphor, Amber CRT, Paperback, Night) + Auto, fonts loaded on demand
- Library shows saves per game; **continue** restores the newest save automatically (Bocfel's replayed history shown as earlier text); "new game" starts over
- Fixed: starting a second game left the first game's input handlers attached (one Enter went to both)
- Logo: symmetric prompt chevron + amber block cursor in a lamp glow (dark); web icons + manifest; Android launcher icons (adaptive), dark splash. Name stays **Lamplit** (wordmark set in Newsreader)
- Library: buttons for add / continue / new game / play / remove; storage note removed
- In-game menu: keyboard options removed (always the clean keyboard, height measured automatically)
- Find games: about 3,000 games with blurb, rating and length; search, filters (good first games, under 2 hours, IFComp by year), language, and "surprise me". Play downloads the game from the IF Archive (which allows it, unlike IFDB) and starts it. The list is built by `tools/build-shelf.mjs`; zips are unpacked in the browser (`www/unzip.js`), also with + add
- Capacitor Android wrapper (since dropped in favour of the PWA): visible-password + no-suggestions input, no Chrome autofill bar, page resizes for the keyboard, GitHub Actions APK build

## MVP — must have

1. ~~Autosave and resume~~ — done. After every turn the engine's whole memory is stored (Asyncify keeps the call stack in there too), so **continue** brings back the exact spot, undo included. The engines are patched for this by `tools/patch-engines.mjs`: run it again after updating emglken and raise `CACHE` in `www/sw.js`. An autosave only fits the engine build that made it; otherwise continue falls back to the newest named save.
2. ~~Full status window and menus~~ — done. Test with real menu games (Inform 6 DoMenu, Inform 7 Menus extension).
3. **Clickable links** — hyperlink support for Glulx games that use tappable words.
4. **Game end and errors** — clear restart / restore / undo choice after death or the end; readable interpreter crash and `quit` handling.
5. **Titles from the game file** — title, author and cover from Blorb metadata instead of the filename.
6. ~~Credits and licences~~ — done: LICENSE (GPL-2.0), CREDITS.md, and *credits & licenses* in the app, linked from every page outside the games and from the ⋯ menu.
7. **Format smoke test** — one or two games per format (Z-code, Glulx, TADS 2 and 3, Hugo, ADRIFT); fix what breaks.

## MVP — should have

8. **Settings screen** (as in the mockup): theme (all seven), text size, keyboard mode, keyboard height, text entrance animation.
9. **Saves per game in the library**: list, rename, delete.
10. **Glulx dictionary** for spoiler-safe autocomplete (scan for the Inform dictionary table; 1-byte and 4-byte character variants).
11. **Backup and restore** of the whole library as one file.
12. **Installable app**: web manifest and offline support for the browser version, and/or the Capacitor APK.
13. **Author filter** in find games: tap an author to see all their games, with a link to share (such as everything by Ryan Veeder).
14. **Typo rescue**: when the game doesn't know a word ("exmaine lamp"), offer the corrected command to tap. Z-code first, using the game's own dictionary; Glulx needs no. 10.
15. **Tap a thing, get verbs**: tap *lamp* in the story and get whole commands to tap (examine lamp, take lamp, light lamp), so many turns need no keyboard and the story gets the space. First version done: **hold** a word (right-click with a mouse) for its commands; a tap still adds it to the command. Examine comes first, then take and a verb that fits the word (`ACTIONS` in `app.js`). Holding an empty spot or a small word opens a **compass** (flick to walk). Next: things with more than one word (brass lamp), more fitting verbs, the holding time after trying it on a phone.
16. **Notes**: one page of plain text per game, saved as you type and kept across saves and new games.
    - Typing `* key is under the doormat` at the prompt saves a note instead of sending a command; the current place is added in front.
    - Mobile and narrow windows: ⋯ → Notes opens the page to read and edit. Desktop: always visible in the margin beside the story.
    - Mention the `*` on the empty page and in the help. Later: press and hold a sentence to copy it into the notes; include notes in the backup (no. 11).

## Later

- Map (manual, assisted: suggested next room, free placement, irregular links, up/down area tags, walk here)
- Pictures and sound inside games
- "Open with" for story files (native wrapper)
- Slot-aware suggestions from game grammar tables (Inform), inventory tracking
- Extra themes and the slow animation mode for development

## Open questions

- Default keyboard mode in Chrome: clean (no predictions, but autofill bar, no swipe/voice) vs. swipe & voice (Gboard predictions in its own row)
- Hosting for the browser version (GitHub Pages?) and the app name
