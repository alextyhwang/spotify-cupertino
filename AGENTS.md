# AGENTS.md

Notes for AI agents working on this repo. If you were only asked to **install** Spotify Cupertino on someone's Mac or PC, see "For agents installing it" at the end of this file; you don't need the rest.

## What this is

A Spicetify theme plus two small extensions that make the official Spotify desktop app on macOS and Windows look and feel like a native Mac app and use less CPU. The installers are the product: `install.sh` (macOS) and `install.ps1` (Windows) install Spotify and Spicetify if they're missing, apply the mod, and can check or uninstall it. They take the same options and should stay in step.

```
install.sh                 the macOS installer (also published as a release asset)
install.ps1                the Windows installer (also published as a release asset)
theme/user.css             layout, type, surfaces, player styles
theme/theme.js             sidebar, Home playlist grid, title bar, search-suggestions default
theme/color.ini            the "Glass" colour scheme (Apple system colours)
extensions/spotify-perf.js copy of github.com/alextyhwang/spotify-perf (that repo is the source of truth)
extensions/disable-canvas.js turns off Canvas looping videos
docs/                      README screenshots
.github/workflows/         test.yml (fresh-VM install tests, Windows lint), release.yml (tag → release + smoke tests)
```

## Rules

- **Lightweight first.** No `backdrop-filter`, no animation loops, no broad `MutationObserver`s: the player's clock changes every second, so a subtree observer fires constantly. Use `ResizeObserver`, or a short-lived observer that disconnects itself, the way `ensureHomeSoon` does.
- **Never focus or resize the user's Spotify window.** Launch it with `open -g` on macOS and `--minimized` on Windows, and pass `-n` to Spicetify commands that would otherwise restart Spotify in front. The user may be gaming. Capture screenshots with `screencapture -l <windowID>` or CDP `Page.captureScreenshot`, both of which work while the window is in the background.
- **Spotify's own buttons ignore programmatic `.click()`.** Navigate with `Spicetify.Platform.History.push(path)`.
- **Hashed class names** (e.g. `.T0fKO6B7LQSCE_VaSM1P`) only exist in the Spotify version in `TESTED_SPOTIFY` (install.sh). Prefer stable `main-*`, `encore-*` or `data-testid` selectors. When a hashed class is unavoidable, keep it in a commented block so a missing match only loses that detail.
- **Fonts:** use `system-ui`, not `-apple-system`. On Chromium, which Spotify runs on, `-apple-system` is not SF Pro; `system-ui` is, with Apple's optical sizes and tracking applied automatically.
- **Windows:** `theme.js` adds `gs-windows` to `<html>`. Spotify draws its "..." menu at the left of the title-bar strip and minimize/maximize/close at the right, 135 pt wide (`--gs-caption-w` in CSS px) and one title bar tall. Those buttons are native: they sit over the page with a translucent dark backing and take every click in their area, so nothing clickable may sit under them. Windows 11's window corner radius is 8 pt.
- **install.ps1:** keep it ASCII and working in Windows PowerShell 5.1 and PowerShell 7. Never call `exit` inside it (run through `iex`, that closes the user's window); return a code instead. Helper names must not collide with built-in aliases (`sp` is `Set-ItemProperty`, and aliases beat functions). Run programs through `Invoke-Program`, which keeps empty arguments (5.1 drops them) and closes stdin.
- **Window geometry:** `theme.js` reports a 54 pt title bar through `ControlMessageAPI.setTitlebarHeight`, so the window buttons sit 20 pt from the top and from the left. It also exposes `--gs-titlebar` and `--gs-window-r` (the window's 16 pt corner radius) in CSS px. Corners near the window's corners should be concentric with it: inner radius = window radius − inset.
- **Spacing:** every page starts its content 32 px from the sidebar and 32 px from the top (`--content-spacing`). Check new pages against that.
- **Third-party extras** (Spicy Lyrics, Marketplace, adblock.js) are downloaded from their own repos at install time. Never vendor them.
- **No AI attribution** in commits or PRs (no `Co-Authored-By`, no "Generated with" lines).
- **Privacy:** screenshots must not show the user's library, playlist names, Blend partners, account name or avatar. Use public album, artist or Browse pages, and blur the avatar.

## Testing

Static checks (CI runs these too):

```sh
bash -n install.sh && shellcheck -S warning install.sh
node --check theme/theme.js extensions/*.js
```

For `install.ps1`, CI parses it in both PowerShells, checks it is ASCII and runs PSScriptAnalyzer (see `lint-windows` in test.yml for the excluded rules).

Try the installer from a checkout without touching GitHub:

```sh
SPOTIFY_ARGS=--remote-debugging-port=9229 ./install.sh --yes --no-auto-reapply   # uses the local theme/ and extensions/
./install.sh --check
```

To inspect the running app, launch Spotify with `--remote-debugging-port=9229` (the line above does) and drive it over the Chrome DevTools Protocol from Node (`node --experimental-websocket`, `Runtime.evaluate`). `Spicetify.Platform` exposes the app's APIs. To test UI that needs focus, such as the search dropdown, call `Emulation.setFocusEmulationEnabled` first. Measure layouts with `getBoundingClientRect` rather than judging screenshots by eye.

### Windows

GitHub's Windows runners are elevated, and Spotify, Spicetify and `install.ps1` refuse to run as administrator, so CI only lints `install.ps1`; test installs by hand. Don't test on the user's own Spotify setup: use a copy, a separate Spicetify config and a separate state folder.

```powershell
robocopy "$env:APPDATA\Spotify" "$env:TEMP\sc-test\Spotify" /E /XD Users
$env:SPICETIFY_CONFIG = "$env:TEMP\sc-test\config"                    # Spicetify's own override
$env:SPOTIFY_CUPERTINO_SPOTIFY_DIR = "$env:TEMP\sc-test\Spotify"
$env:SPOTIFY_CUPERTINO_SPICETIFY = "<path to a spicetify.exe>"
$env:SPOTIFY_CUPERTINO_STATE_DIR = "$env:TEMP\sc-test\state"
$env:SPOTIFY_CUPERTINO_TASK = "SpotifyCupertinoTest"                   # scheduled task name
$env:SPOTIFY_ARGS = "--remote-debugging-port=9229"
powershell -ExecutionPolicy Bypass -File install.ps1 --yes --no-auto-reapply
```

Before launching that copy:

- It still uses the user's Spotify profile (`%LOCALAPPDATA%\Spotify`). What the theme and extensions write there (the search-suggestions flag, Canvas off, the player style) lands in the user's real profile, so note what you change and put it back afterwards. The latest Marketplace moves its `marketplace:*` localStorage keys into an IndexedDB database that older Marketplace builds can't read, so don't load `--with-marketplace` against a real profile.
- If Spotify has downloaded an update (`%LOCALAPPDATA%\Spotify\Update\update.json`), launching any copy runs that update's installer.
- Launch it on a hidden agent desktop, not the user's screen. The window buttons are native, so CDP screenshots don't show them; capture the window instead.

`test.yml` runs on fresh macOS VMs on every push: lint, plus three setups (Homebrew, Spotify DMG without Homebrew, existing Spicetify user). Each one installs with every extra, checks, re-runs, checks again and uninstalls. CI can't log in to Spotify, so it verifies files and config, not rendering.

## Releasing

1. Bump `VERSION` in `install.sh` and `install.ps1` (they must match). Update `TESTED_SPOTIFY` in both if you tuned on a new Spotify.
2. Make sure `test.yml` is green on `main`.
3. `git tag -a vX.Y.Z -m "Spotify Cupertino X.Y.Z" && git push origin vX.Y.Z`

`release.yml` checks that the tag matches both `VERSION`s, publishes `install.sh`, `install.ps1` and `spotify-cupertino.zip`, installs from the published one-liner on a fresh Mac, and checks that the published `install.ps1` runs through both Windows one-liner forms. The installer downloads the zip for its own `VERSION`, so the tag and `VERSION` must match.

## For agents installing it

Run:

```sh
curl -fsSL https://github.com/alextyhwang/spotify-cupertino/releases/latest/download/install.sh | bash -s -- --yes
curl -fsSL https://github.com/alextyhwang/spotify-cupertino/releases/latest/download/install.sh | bash -s -- --check
```

On Windows, in PowerShell (not as administrator):

```powershell
& ([scriptblock]::Create((irm https://github.com/alextyhwang/spotify-cupertino/releases/latest/download/install.ps1))) --yes
& ([scriptblock]::Create((irm https://github.com/alextyhwang/spotify-cupertino/releases/latest/download/install.ps1))) --check
```

Report the `--check` output. Ask the user before adding `--with-spicy-lyrics`, `--with-marketplace` or `--with-adblock`. Adblock is against Spotify's terms, so say so when you ask. Don't run with `sudo` or as administrator. If the installer says Spotify's files aren't writable, show the user the `chown` command it prints (macOS) and let them run it.
