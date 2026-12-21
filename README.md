# Lamplit

A minimal interactive fiction player for phones, as a plain static web app / PWA. Everything is in `www/`; there is no build step.

## Run

    npm install
    npm start

Open http://localhost:8000; the page reloads whenever a file in `www/` changes. (A service worker needs `localhost` or HTTPS.) In VS Code the same thing is the default build task (Cmd+Shift+B).

## Claude in a container

With Docker running:

    npm run claude

This starts the dev container (`.devcontainer/`) and opens Claude Code in it. Log in once; the login is kept in the `lamplit-claude` volume. `npm start` inside the container is reachable from the host at http://localhost:8001. In VS Code, *Reopen in Container* uses the same setup.

## Install on a phone

`www/` is deployed to GitHub Pages by `.github/workflows/pages.yml` on every push to `main` (Settings → Pages → Source: *GitHub Actions*). Any static HTTPS host works too. Open the site it in Chrome and choose *Add to Home screen* / *Install app*. After the first visit the app and engines work offline (`www/sw.js`). Games and saves live in the browser's storage.

## Notes

- The ⋯ menu has a "swipe & voice" keyboard mode; the default clean keyboard hides predictions in Chrome as far as the browser allows.
- The "find games" list is built in: `node tools/build-shelf.mjs` rebuilds `www/games/shelf.json` from the newest IFDB database copy on the IF Archive (every three months or so; add `--check` to test every download link, about ten minutes). Games are downloaded from the IF Archive only when a player taps play.
- The app speaks English and German, following the browser; Language in the ⋯ menu changes it. Texts are in `www/lang/`; to add a language, copy `de.js`, translate it and list it in `www/i18n.js`. The good first games are `PICKS` in `tools/build-shelf.mjs`.
- Links to a game: `?play=<IFDB id>` or `?play=<title>`, for example `?play=9:05`. **share** under a game makes one.
