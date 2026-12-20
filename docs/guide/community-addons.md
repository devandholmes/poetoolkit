# Community campaign routes

## Try the sample routes

In the desktop **Addons** panel, expand **Bundled routes** and choose **Clearfell and camp**.
Review the preview, install disabled and allow local zone matching. You can also import the files directly.
Start with `navigator.json` to see distinct checklists for Clearfell and Clearfell Encampment.
The two smaller examples below demonstrate independent progress.

1. Enable **Community Addons** in **Settings → General & Plugins**. Open its settings tab or **Addons** in the companion window.
2. Choose **Import JSON** and select `essentials.json`. Inspect the text and choose **Install disabled**. Review local zone matching and allow it to enable the route.
3. Repeat with `fast.json`. Both routes use the same card and objective IDs. Checking one route leaves the other untouched.
4. Enter Clearfell with the HUD visible. The click-through HUD shows matching cards. Open settings to check objectives, hide steps and choose a corner. A repeated zone event never checks a step. There is one local progress set per route across characters.
5. To try an update, change the version to `1.1.0` in a copy and reword an objective. Import it under the same ID, inspect both versions, then confirm replacement. Approve matching again. **Roll back** restores the prior progress and discards later edits. **Remove** permanently deletes both versions and their settings.

**Disable** pauses a route. **Revoke** also forgets permission. Disabling the parent hides all community cards. The HUD shows up to three matching cards in installation order and five visible steps per card. Use **Show first** to prioritise a route when more than three cards match. Use the manager for the full list. Colliding positions use the next available corner.

## Track a play session

Open **Addons** and choose **Session trackers**. Start a session to use the two built-in tools.
They share an in-memory session. Leaving the panel keeps it running. Disabling Community Addons
or quitting the app clears it. End the session before switching characters.

- **Death Tracker** records your current zone and elapsed time when you select **Record death**.
  Undo removes the most recent recorded death.
- **Map Session Tracker** uses the current zone when you press **Start map**.
  Confirm completion or abandon the run yourself. Travelling through a portal does not end a run.
  Average time uses completed runs. Maps per hour uses all elapsed session time, including breaks.
  Finish or abandon an open run before ending the session.

Both histories retain the newest 25 records while totals cover the whole session. The host updates
the zone from the game log and shows level changes only when the existing character filter confirms
ownership. The host does not infer deaths or map completion from chat or zone changes.

## Create and preview a route

Open `preview.html` directly from the extracted kit. Select a file and simulate zones to test your
cards. Use **Outside this route** to verify that the cards disappear. Preview progress is temporary.
The page works offline with three templates. Choose **Use template** or open an existing file.

1. Set the route name and ID. Use a new ID for an independent copy.
2. Select a card, edit the exact zone and title, then add or reorder objectives.
3. Simulate each zone. Rewording or moving an objective keeps its ID. Removing it and adding a replacement creates a fresh objective.
4. For an update, open your previously exported file and increase the version. Choose **Export JSON** and save the file. Check the download before closing the tab.
5. Import the saved JSON in the desktop manager. Export includes only the route definition. Preview progress stays in the browser tab.

With Node.js 22.12 or later, run these commands in the extracted folder.

```sh
node create-poe-addon.mjs my-route
node validate-route.mjs my-route.json
node replay.mjs
```

The generator creates a new file and refuses to overwrite it. The replay uses synthetic events
and prints one death and a 60-second completed map. Import `decodeRoute`, `matchingCards`
and `applySession` from `./route-sdk.mjs` for offline tests. TypeScript declarations are included.
Use the same clock origin throughout a replay. Only validated JSON can be imported in the desktop
app. SDK scripts run separately and receive no live data.

## Author a route offline

Use Node.js 22.12 or newer. The portable kit contains the validator, an editor schema, this guide and all three examples. From its directory run

```sh
node validate-route.mjs essentials.json fast.json
```

Copy an example and change its ID and name. Use the exact localised zone name from the companion. Keep the card and item IDs stable when changing wording. Give a different objective a new ID to avoid inheriting completion. Save as UTF-8, validate the copy and share only the JSON file. Configure your editor to associate `route.schema.json` externally. The package itself disallows extra fields including `$schema`. The validator additionally checks duplicate keys, reserved names, size and ID uniqueness.

- Use schema and host API version 1 and exactly one permission, `zone.read`. No scripts, markup rendering, network calls, game inputs or clipboard access are available to a route.
- IDs use 2–49 lowercase ASCII letters, digits or hyphens, starting with a letter or digit. Package IDs cannot match built-ins. Local IDs do not establish publisher identity.
- Use three decimal version components from 0 to 65535 without leading zeroes. A changed file needs a higher version.
- Limit each file to 256 KiB, 1–100 cards and 1–20 items per card. Names, zone labels and titles allow 80 Unicode code points, objectives 160. Avoid controls and surrounding whitespace.
- The inventory holds at most 20 routes and 4 MiB of combined state including backups. No account or GGG access is required.

## Test the editor

After building the kit, run `npm run routes:check` for portable command checks.
The optional browser simulation uses jsdom 31.3.0. With that package available on the Node
module path, run `node scripts/check-route-editor.cjs` from the repository root. This exercises
the generated page, checks progress across zones, edits and exports a route, and decodes the
result with the SDK. The distributed editor has no jsdom dependency.

## Build the kit from source

After installing the repository dependencies run `npm run routes:kit` in the root. Copy `dist/route-kit` as a unit. The validator returns 0 on success, 1 if any file fails and 2 for missing arguments. Input files are read locally. An invalid inventory is left untouched for recovery.
