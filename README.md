# Lamplit (Android)

The Lamplit web player (in `www/`) wrapped with Capacitor.

What the wrapper adds over the browser version:
- **No keyboard predictions and no Chrome autofill bar**: the command line is reported to the keyboard as a visible password with no suggestions (`NoSuggestWebView.java`). Swipe typing may be off in that mode on some keyboards; switch to "swipe & voice" in the ⋯ menu if you need it.
- **The page shrinks for the keyboard** (`MainActivity.java`), so nothing is pushed off screen.
- Games and saves live in the app's own storage.

## Build an APK

Easiest: push this folder to a GitHub repository. The workflow in `.github/workflows/android.yml` builds a debug APK on every push; download it from the run's *Artifacts* and install it on your phone (allow "install unknown apps").

Locally (needs JDK 21 and the Android SDK):

    npm ci
    npx cap sync android
    cd android && ./gradlew assembleDebug
    # APK: android/app/build/outputs/apk/debug/app-debug.apk

After changing anything in `www/`, run `npx cap sync android` again.

## Licence

GPL-2.0 (because of the bundled TADS and Scare interpreters). See LICENSE and CREDITS.md. No story files are included.
