# Offline companion demo

From the workspace root with dependencies installed, run `npm run demo` and open http://127.0.0.1:4373. Run it again after editing. Use one tab at a time. The preview build serves only static files on loopback and does not launch Electron.

## Try it

1. Load a sample or paste copied item text. Search samples for three illustrative listings. Prices are fixed fixtures and do not reflect market values.
2. In Regex, choose a base, then preview a vendor or stash search. Both use the five sample items. Check the result at the top. Load starter presets or save your own.
3. Search for Beira in Wiki & Guides. Local guides work offline. Remote articles and online publishing are unavailable.
4. In PoB create a build, change its level, export XML or a share code and paste it into Import. The display uses 50 plus 12 life per level and level times (10 plus 5 per skill group) for DPS. Do not use these numbers for build decisions. Lua, passive tree downloads, gear deltas and native file operations require the desktop app.
5. Install Clearfell and camp or choose a JSON file. Review and grant zone matching, tick an objective and select HUD. Change zone to Clearfell Encampment. To exercise rollback, import a copy with a higher version, then roll back and grant consent again.
6. Start a session, change zones, record a death and finish a map. Switch to Move panels to reposition panels. Change a hotkey in Settings. Shortcuts work only while this page has focus and some are reserved by the browser.
7. Reload to check settings, presets, builds, routes, session and zone. Reset demo clears only this origin's demo storage after confirmation. Storage is unencrypted and subject to browser quota. Use sample data.

## Isolation checks

- With Electron closed, inspect Network while searching and highlighting. Expect no API requests. The page sets `connect-src 'none'`. Inspect Application storage for `poetoolkit.browser.v1`.
- Compare the desktop profile before and after. The entry point imports the renderer and core without Electron preload, SQLite, native keyboard hooks or game APIs. File selection reads only a chosen route. Copy buttons can write the system clipboard. Paste uses normal browser input.
- Verify Minimize and Quit are disabled, and vendor and stash actions only update the demo results. Live testing is tracked separately in #18.
- Run `npm run ci` and `npm run demo:build` before submitting changes.
