# Community campaign routes

## Try the two sample routes

1. Enable **Community Addons** in **Settings → General & Plugins**. Open its settings tab or **Addons** in the companion window.
2. Choose **Import JSON** and select `essentials.json`. Inspect the text and choose **Install disabled**. Review local zone matching and allow it to enable the route.
3. Repeat with `fast.json`. Both routes use the same card and objective IDs. Checking one route leaves the other untouched.
4. Enter Clearfell with the HUD visible. The click-through HUD shows matching cards. Open settings to check objectives, hide steps and choose a corner. A repeated zone event never checks a step. There is one local progress set per route across characters.
5. To try an update, change the version to `1.1.0` in a copy and reword an objective. Import it under the same ID, inspect both versions, then confirm replacement. Approve matching again. **Roll back** restores the prior progress and discards later edits. **Remove** permanently deletes both versions and their settings.

**Disable** pauses a route. **Revoke** also forgets permission. Disabling the parent hides all community cards. The HUD shows up to three matching cards in installation order and five visible steps per card. Use **Show first** to prioritise a route when more than three cards match. Use the manager for the full list. Colliding positions use the next available corner.

## Author a route offline

Use Node.js 22.12 or newer. The portable kit contains the validator, an editor schema, this guide and both examples. From its directory run

```sh
node validate-route.mjs essentials.json fast.json
```

Copy an example and change its ID and name. Use the exact localised zone name from the companion. Keep the card and item IDs stable when changing wording. Give a different objective a new ID to avoid inheriting completion. Save as UTF-8, validate the copy and share only the JSON file. Configure your editor to associate `route.schema.json` externally. The package itself disallows extra fields including `$schema`. The validator additionally checks duplicate keys, reserved names, size and ID uniqueness.

- Use schema and host API version 1 and exactly one permission, `zone.read`. No scripts, markup rendering, network calls, game inputs or clipboard access are available to a route.
- IDs use 2–49 lowercase ASCII letters, digits or hyphens, starting with a letter or digit. Package IDs cannot match built-ins. Local IDs do not establish publisher identity.
- Use three decimal version components from 0 to 65535 without leading zeroes. A changed file needs a higher version.
- Limit each file to 256 KiB, 1–100 cards and 1–20 items per card. Names, zone labels and titles allow 80 Unicode code points, objectives 160. Avoid controls and surrounding whitespace.
- The inventory holds at most 20 routes and 4 MiB of combined state including backups. No account or GGG access is required.

## Build the kit from source

After installing the repository dependencies run `npm run routes:kit` in the root. Copy `dist/route-kit` as a unit. The validator returns 0 on success, 1 if any file fails and 2 for missing arguments. Input files are read locally. An invalid inventory is left untouched for recovery.
