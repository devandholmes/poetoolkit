# RFC 0001 · Independently installable addons for PoEToolkit

**Draft for Edward Liu and contributors · 18 December 2026 · [Issue #3](https://github.com/edwardyliu/poetoolkit/issues/3) · [Reviewed revision](https://github.com/edwardyliu/poetoolkit/tree/7952061396a2a51e4f3dd426164b6ce558f5902d)**

## Decision requested

Can we add one opt-in, built-in **Community Addons** plugin that loads local, data-only packages? Can we use two independently maintained campaign routes to test it before committing to a registry or an executable SDK?

A player imports a route, previews its contents, grants access to the current zone and enables it. Entering Clearfell shows the author's checklist. The player ticks an objective, moves the widget and hides an unwanted step. When the author publishes a revised route, the player imports the new file and keeps their progress and layout. Neither route author needs a desktop release or a pull request to change a step.

This is the first test of the ecosystem Edward described [in his reply](https://github.com/edwardyliu/poetoolkit/issues/3#issuecomment-7828779756). The work should reduce the amount of code the maintainer has to review per league. A new **capability** needs host review. A new **route** using existing capabilities can travel independently.

### Decisions for review

| Decision | Proposed default | Consequence |
| --- | --- | --- |
| Where do addons run? | One trusted host plugin interprets a closed JSON format. | The first version supports checklists. Arbitrary UI and calculations stay with reviewed built-ins. |
| How do players install? | Explicit local file import, preview, then enable. | No account, background downloads, remote service or GGG API registration. |
| Who controls customisation? | Author defaults plus local overrides keyed by stable IDs. | Updates preserve preferences. Authors cannot overwrite player choices. |
| How do we distribute later? | Start with a static, reviewed index of immutable releases. | No paid infrastructure commitment. A public catalogue needs an owner and a revocation process first. |

## 1. What the current source permits

This is a static review of the linked revision. Source links below resolve inside this checkout. Observations describe existing code. The remaining sections propose changes.

| Finding | Implication |
| --- | --- |
| [PluginRegistry](../packages/core/src/plugins/registry.ts) validates IDs and defaults, orders dependencies and supports enable, disable and whole-registry initialisation and disposal. [Bootstrap](../apps/desktop/src/main/bootstrap.ts) restores registered plugins before exporting state. | A new registration alone does not initialise a plugin or mount UI. Re-running global initialisation for each import risks repeating built-in hooks. Keep external lifetimes separate. |
| [Built-in definitions](../packages/core/src/plugins/builtins.ts) and [renderer descriptors](../apps/desktop/src/renderer/src/plugins/index.ts) are enumerated separately. [App.tsx](../apps/desktop/src/renderer/src/App.tsx) filters that list and mounts HUD components. | Register one matched pair once. Its HUD maps enabled addon view models to host-owned components. No downloaded React components. |
| [Plugin IDs](../packages/core/src/plugins/types.ts), [overlay panels](../packages/core/src/overlay/layout.ts) and [settings schemas](../packages/core/src/modules/manifest.ts) bind panel defaults and hotkeys to a finite set. | Add one normal panel with size limits. Keep child widget geometry in addon state. No change to the type safety of existing panel IDs. |
| [SettingsStore](../apps/desktop/src/main/settings-store.ts) merges plugin entries. [Plugin IPC](../apps/desktop/src/main/ipc/plugins.ts) exports registry state when toggling plugins. | Omitting an ID from a patch does not erase saved data. Keep child records in a separate, explicitly replaceable [SQLite JSON value](../packages/native-os/src/storage/sqlite-store.ts). |
| [Log watcher](../packages/native-os/src/client-log-watcher.ts) recognises both area and scene lines. [Main event handling](../apps/desktop/src/main/bridge-events.ts) records the current zone and uses PoB to classify level-ups. | Derive visibility from the latest zone. Repeated events must be harmless. Avoid a dependency on PoB or assumptions about which party member levelled. |
| [Window creation](../apps/desktop/src/main/window.ts) sets context isolation and disables Node integration but sets `sandbox: false`. [Preload](../apps/desktop/src/preload/index.ts) exposes app controls, settings, clipboard and trade functions to the trusted renderer. | React error boundaries help recover from rendering errors. They cannot confine untrusted code. Keep package content inert and give it no bridge reference. |

The [Trade2 client](../packages/core/src/market/trade2-client.ts) makes website requests. This review establishes no permission to redistribute that access. Exclude trade, OAuth, cookies and network providers from the addon interface. Recheck [GGG policy](https://www.pathofexile.com/developer/docs) before proposing any additional data source. A data-only addon can operate offline even if existing desktop integrations are unavailable.

## 2. One trusted integration point

```mermaid
flowchart TD
    File["Local JSON file"] --> Preview["Main · read once and validate"]
    Preview --> Approval{"Player confirms?"}
    Approval -->|No| Discard["Discard preview"]
    Approval -->|Yes| Store["SQLite · package and player state"]
    Store --> Manager["Main · addon manager"]
    Zone["Existing zone event"] --> Manager
    Manager -->|Visible cards only| HUD["Trusted React HUD"]
    HUD -->|Validated player edits| Manager
```

- **Core** owns strict schemas, version comparisons, deterministic matching, state reconciliation and view projection. Keep this code pure and independent of Electron.
- **Desktop Main** owns the file picker, bounded reads, staged previews, grants, storage and a single subscription to the existing zone stream. Add a service to `MainContext` and wire it through bootstrap. Follow existing [plugin IPC](../apps/desktop/src/main/ipc/plugins.ts) conventions. No second log watcher.
- **Renderer** supplies a manager panel, settings tab and HUD through the [existing descriptor contract](../apps/desktop/src/renderer/src/plugins/types.ts). Render plain text and native checklist controls. Isolate errors per card. Editing is available only in interactive mode. Preserve click-through, Escape, focus and existing hotkey behaviour.
- **Authors** ship a single file. The host owns all rendering, subscriptions and persistence. There are no addon callbacks, package dependencies, scripts, arbitrary expressions, HTML, CSS, remote assets or installer steps.

**Why this shape?** Compiling every community route into the app keeps reviews simple but ties authors to host releases. Dynamically importing arbitrary renderer modules gives authors more power than this use case needs. A single interpreter means one bounded review for each new widget type. Its cost is deliberate limits on expressiveness. Revisit that trade-off when real addons cannot be expressed with the available controls.

## 3. Package format and author experience

Save this illustrative package as `clearfell.route.json`. Version 1 describes one route containing multiple zone cards.

```json
{
  "schemaVersion": 1,
  "id": "devandholmes-clearfell",
  "version": "1.0.0",
  "name": "Clearfell essentials",
  "requiresHostApi": 1,
  "permissions": ["zone.read"],
  "cards": [
    {
      "id": "clearfell",
      "zone": "Clearfell",
      "title": "Before leaving Clearfell",
      "items": [
        { "id": "beira", "text": "Defeat Beira" },
        { "id": "reward", "text": "Collect the reward" }
      ]
    }
  ]
}
```

A second author can use `community-clearfell-fast` with the same card ID and different objectives. The host scopes every card to its package. An ID is a local key, never proof of authorship.

**Proposed TypeScript contracts.** The first SDK is a published schema, types, example files and offline validation. Generate types and editor completions from one versioned schema when implementing. These illustrative types describe the boundary. Runtime validation remains mandatory.

```ts
type Objective = Readonly<{ id: string, text: string }>
type Card = Readonly<{
  id: string
  zone: string
  title: string
  items: readonly Objective[]
}>
type RouteV1 = Readonly<{
  schemaVersion: 1
  id: string
  version: string
  name: string
  requiresHostApi: 1
  permissions: readonly ["zone.read"]
  cards: readonly Card[]
}>
type VisibleCard = Readonly<{
  packageId: string
  cardId: string
  title: string
  items: readonly Readonly<Objective & { done: boolean }>[]
  position: Readonly<{ x: number, y: number }>
}>
type HostEdit =
  | { kind: "check", cardId: string, itemId: string, done: boolean }
  | { kind: "hide", cardId: string, itemId: string, hidden: boolean }
  | { kind: "move", cardId: string, x: number, y: number }
type EditRequest = Readonly<{
  packageId: string
  revision: number
  edit: HostEdit
}>
```

### Validation rules

- Read at most 256 KiB of UTF-8 from a regular local file. Reject malformed input, duplicate object keys, nesting over eight levels, unknown fields at every level and unsupported schema, API or permission values. Reject duplicate keys during decoding, before a normal JSON parser can collapse them.
- Use the [existing ID pattern](../packages/core/src/plugins/registry.ts) for package, card and item IDs. Reserve built-in package IDs and the host ID. Require unique card IDs per package and unique item IDs per card. Use maps for untrusted keys. An empty ID, dotted name or path is invalid.
- Accept only three decimal version components, each 0–65535, no leading zeroes except zero itself. Compare numerically. Package version describes content, schema version describes the file, and host API version describes capabilities. Version 1 requires exact support for both API and schema.
- Proposed starting limits are 20 installed packages, 100 cards per package, 20 items per card, at least one card and one item per card, 80 characters per name, zone or title and 160 per objective. Reject blank or control-containing strings. Count Unicode code points. Cap the combined stored record, including rollback data, at 4 MiB before committing. Revisit limits using representative route files.
- Match trimmed, NFC-normalised zone names exactly. No regex or guesses about translations. Authors can provide separate localised routes. An unknown zone hides cards and explains the missing match in the manager. Cap the visible HUD at three cards with an overflow selector. Order by player preference, then package and card ID.

## 4. Player controls and permission boundary

A preview shows package ID, version, source marked **unverified local file**, content sample, changes, size and the reason for `zone.read`. Installing leaves a package disabled. Enabling requests permission to match the current zone locally. Declining leaves it installed and inactive. Grants belong to a single installed package and content digest. A replacement requires explicit confirmation and a fresh grant before activation.

| Host operation | Checks and result |
| --- | --- |
| `addons:preview` | Trusted manager opens a picker. Main reads and validates once, retains the parsed candidate and digest for five minutes, and returns an opaque, single-use preview ID bound to the requesting window. Cancel or expiry discards it. |
| `addons:commit` | Recheck the sender, preview, inventory revision, compatibility and quota. Commit the staged bytes only. No caller-provided path or second file read. |
| `addons:setEnabled` | Check parent state, package revision and a matching grant. Disabling clears cards immediately and stops matching. Revoking also clears the grant. |
| `addons:edit` | Accept only a validated `EditRequest` from the trusted UI. Resolve IDs against the installed package, reject stale revisions, and clamp finite positions to the viewport. |
| `addons:rollback` and `addons:remove` | Require explicit user interaction and an exact revision. Show affected progress before removal. Return a refreshed inventory after success. |
| `event:addonCards` | Send a revision and visible card models only. On renderer reload, request a fresh snapshot. Never send raw log lines through this channel. |

The IPC names above are proposals for the trusted UI. Addons cannot invoke IPC. Validate the expected main frame and window for every request. Reject calls after shutdown and discard stale snapshots. Log a stable error code and package ID without contents, paths, character names or log lines. Example codes include `INVALID_PACKAGE`, `UNSUPPORTED_API`, `STALE_REVISION`, `GRANT_REQUIRED` and `STORAGE_LIMIT`.

The host alone consumes `zone-entered` and reads `zoneName`. It never infers a kill, reward or quest completion from entering an area. Only a player can tick an objective. Repeated events recompute the same view. The current zone is transient and no zone history is stored. External packages cannot send inputs, issue chat commands, capture the screen or clipboard, access credentials, open URLs, or request filesystem or network access.

## 5. State, updates and recovery

Use the existing SQLite `kv_state` store under `plugin:community-addons:inventory:v1`. Main serialises mutations through one writer. Keep the built-in enable flag in normal plugin settings. Store the inventory revision, validated package data, grants, enabled flags, override maps, per-route progress and one prior version in the inventory. The first release has one local progress set per route. Offer **Reset progress** separately from **Reset layout**. Character detection, account sync and multiple profiles are out of scope.

1. **Install.** An identical ID and digest is a no-op. Reject different content at an identical version. A higher version with the same ID opens a replacement preview, even if the displayed author name matches. Block arbitrary downgrade imports. Offer the retained prior version through rollback.
2. **Reconcile.** Key progress and hidden steps by package, card and objective IDs. Keep them if a step is reordered or its wording is corrected. Authors must use a new ID when its meaning changes. Show changed text alongside retained completion in the preview and offer a reset. New steps start unchecked. Retired steps survive only in the rollback snapshot. Positions follow card IDs. Clamp them after resolution changes.
3. **Persist.** Build the next immutable inventory and its rollback snapshot in memory, validate size and revision, then use one atomic `setJson` upsert. Publish the new view only after success. Save a drag on release, never on each frame. Zone changes cause no writes. A failed write leaves the previous package and progress intact. If a disable or revocation cannot persist, suppress the card for the session and display a retry warning about restart.
4. **Recover.** Keep one previous package with its pre-update progress and overrides, without nested backups or grants. Rollback restores that snapshot disabled and warns that edits made since the update will be discarded. Uninstall removes active and backup records, grants and overrides together. Reinstall starts clean.
5. **Restart.** Validate each entry independently. Quarantine invalid entries and show recovery controls. If the entire record is unreadable or from a newer storage format, keep it untouched and start the manager inactive. Never block built-in startup. Disabling the parent cancels pending imports, detaches listeners, clears the HUD and preserves child preferences. Re-enable once using the current zone. Uninstall remains distinct from disable.

The single JSON record avoids an initial schema migration and gives atomic replacement. Its cost is rewriting a bounded record on edits. Measure the worst case before release. If large inventories stall Main, move to per-package rows and transactional writes before increasing limits. No changes to legacy plugin settings migrations are required for child packages.

## 6. Delivery and review gates

| Proposed change | Scope | Evidence required before moving on |
| --- | --- | --- |
| PR 1 · Contract | Pure schema, decoder, version comparison, matching, reconciliation and two route fixtures. | Invalid input tests, stable error codes and deterministic output from recorded synthetic events. No desktop behaviour change. |
| PR 2 · Lifecycle | Opt-in host plugin, Main service, picker, preview, grants, inventory and manager panel. | Restart, cancellation, storage failure, downgrade, rollback, removal and parent disable tested with the existing Main test harness. |
| PR 3 · HUD | Trusted checklist widget, zone projection, customisation and an author guide. | Two independently authored files work against one packaged desktop build. Existing plugins, hotkeys, focus and click-through pass Windows smoke checks. |
| PR 4 · Author tools | Publish schema, types and fixture validator once the contract stabilises. | A contributor outside the repository authors, validates and installs a route using only the guide and schema. |
| Later decision · Catalogue | Static index, release provenance, review and revocation. | Named maintainers accept operational duties and pass a compromised-release exercise before automatic distribution. |
| Separate RFC · Executable addons | Only after a concrete use case exceeds the declarative format. | Independent security review, isolation tests and an explicit go/no-go decision. |

### Acceptance walkthrough for PR 3

Run against a clean profile, then repeat with an existing profile containing custom hotkeys and PoB settings. Use fixture events in tests, followed by a real Windows overlay session.

| Exercise | Pass condition |
| --- | --- |
| Import two routes with overlapping local IDs and enable only one. | The first route alone appears in Clearfell. Granting the second shows both. Ticking one objective leaves its counterpart unchanged. |
| Enter Clearfell twice, change zones and return. | No duplicate cards, persistence writes from zone events or automatic completion. Last player edits survive. |
| Import malformed JSON, an unknown permission, script-like text and an oversized file. | Invalid packages cause no writes. Valid plain text containing markup renders literally. No code or URL runs. |
| Replace the source file after preview and commit twice. | Only the staged candidate is installed once. Replayed or expired previews fail. |
| Upgrade 1.0.0 to 1.1.0 with a reordered step, a new step and a removed step. | Preview shows the differences. Old preferences survive for stable IDs. New permissions cannot activate silently. Rollback recovers the old step and progress. |
| Simulate failed storage, restart with a damaged entry, then uninstall a valid route. | No partial version or cross-package data loss. Damaged entry is isolated. Removed data stays absent after restart. |
| Disable the host during import, re-enable it ten times and close the app. | No late activation, abandoned cards, listener growth or remaining subscriptions after shutdown. |
| Exercise the host at its storage cap and three visible cards. | Record idle CPU, memory, edit latency and zone-to-HUD latency against the same build with the host off. Investigate any added polling, UI stalls or missed clicks before merge. |

For implementation PRs, run `npm run ci`, `npm run smoke` on Windows, `npm run dist:check` and `npm run docs`. Maintain the [contribution coverage thresholds](../CONTRIBUTING.md) and document exported contracts. These are future merge gates. This RFC does not claim runtime or performance results.

## 7. Distribution and programmable addons

**Distribution.** Start with independently shared JSON. Later, use a curated index linking immutable releases from authors' own repositories. Bind publisher identity to a package namespace before accepting updates. A digest checks content integrity. Publisher identity requires a trusted signing key and a documented rotation process. Verify a signed catalogue, release digest, version compatibility and revocation status before preview. Reject stale catalogue versions and block new downloads on expired metadata. Keep installed offline packages usable subject to the last known revocations. Explain that an offline client cannot learn of a new revocation. Never silently replace a local package with a catalogue entry of the same name.

The author maintains content and compatibility. Catalogue reviewers handle identity, abuse reports and takedowns. Host maintainers own the capability model and migration policy. Start with explicit updates and a changelog. Add automatic updates only after rollback, key recovery and emergency disable have been demonstrated. Keep the registry optional so a service outage cannot prevent local use.

**Programmability.** Collect actual requests first. A configurable timer may justify another host-provided widget. An independent build calculator might justify a compute runtime. For the latter, require a separately confined process with denied ambient OS access, bounded CPU and memory, a watchdog, explicit message schemas, package-scoped storage and revocable capabilities. Return validated view models to the trusted renderer. A worker thread, React boundary or the existing PoB integration alone provides insufficient evidence of isolation for arbitrary third-party programs. Never pass `window.poetoolkit` or shared login state to a package.

**Maintenance.** Version the public file format independently of desktop releases. Keep v1 fixtures as compatibility tests. Any breaking change needs an explicit migration, preview and rollback plan. Defer separate SDK, CLI and registry repositories until each has users and a maintainer. Keep the initial deliverable free and compatible with the project's MIT contribution model.

## 8. Questions for Edward

1. Does a single Community Addons plugin fit the way you want players to manage built-ins and independently installed content? The proposed manager lists child packages separately within its own panel.
2. Is a campaign checklist a useful first proof, or is there a different plugin you already plan to build that would test the same capability with less overlap?
3. Would you prefer the core schema and two fixtures as the first small PR, with the desktop work held until we agree on that contract?

**Proposed stopping point for this discussion** — agreement on the integration point and first proof. No marketplace infrastructure, new GGG access or executable runtime is required to make that decision.
