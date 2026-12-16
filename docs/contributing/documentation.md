# Writing documentation

This site is the single source of truth for PoEToolkit's developer documentation. It is built with
[Sphinx](https://www.sphinx-doc.org/) and the [Furo](https://pradyunsg.me/furo/) theme from the
Markdown pages in `docs/` (parsed by [MyST](https://myst-parser.readthedocs.io/)) and from the
TSDoc comments in the TypeScript source, and is published to GitHub Pages from `main`.

## How the API reference is generated

Sphinx's `autodoc` and `napoleon` extensions read Python docstrings, so they cannot document a
TypeScript codebase. The same job is done in two steps:

1. `scripts/docs/extract-api.mjs` runs [TypeDoc](https://typedoc.org/) (configured by
   `typedoc.json` and `tsconfig.docs.json`) over the public entry points of `@poetoolkit/core`,
   `@poetoolkit/native-os`, the desktop plugin surfaces, and the Main-process host context
   (`MainContext`). It writes a JSON model of every
   export (signatures, types, and TSDoc comments) to `docs/_build/api.json`, imports the built
   `@poetoolkit/core` to tabulate the Zod schemas and error codes, and **fails when a public
   export, method, or contract property has no TSDoc summary**.
2. The local Sphinx extension `docs/_ext/tsapi.py` runs that script when the build starts, then
   expands blocks in the Markdown pages into Sphinx JavaScript-domain objects. Every symbol gets a
   permalink, an index entry, a search result, a **[source]** link to GitHub, and
   cross-references.

The blocks available in pages are:

````md
```{tsapi} packages/core/src/plugins/registry.ts
:only: PluginRegistry
```

```{tsapi-schema} AppSettingsSchema
```

```{tsapi-errors}
```
````

`{tsapi}` documents every export of one source file in source order (`:only:` and `:exclude:`
take space-separated names; `:no-module-doc:` hides the file's `@module` comment).
`{tsapi-schema}` renders the field table of a Zod object schema, and `{tsapi-errors}` the
{js:obj}`PLUGIN_ERROR_CODES` table. Link to any documented symbol with
`` {js:obj}`PluginRegistry` `` or `` {js:obj}`label <PluginRegistry.setEnabled>` ``.

The build warns (and therefore fails under `-W`) when a source file in the API model is not
rendered on any page, so new modules cannot be forgotten.

## Writing TSDoc

TSDoc is the TypeScript counterpart of Google- or NumPy-style docstrings: a summary, then tagged
sections that tools (and this site) understand. Every exported symbol needs at least a summary
sentence. For functions and methods, also document parameters, the return value, and thrown
errors:

```ts
/**
 * Enables or disables a plugin at runtime and notifies listeners.
 *
 * Disabling first cascade-disables every enabled plugin that depends on this one.
 *
 * @param id - ID of the plugin to toggle.
 * @param enabled - Target state.
 * @returns The plugin's snapshot after the transition.
 * @throws {@link PluginRegistryError} `UNKNOWN_PLUGIN` for an unregistered ID.
 *
 * @example
 * ```ts
 * await registry.setEnabled('session-tracker', false);
 * ```
 */
```

| Tag | Use for |
| :--- | :--- |
| `@param name - text` | Each parameter; `@param options.field - text` for option objects |
| `@typeParam T - text` | Each generic type parameter |
| `@returns text` | What the function returns |
| `@throws {@link ErrorType} text` | Each error callers must handle, with its code |
| `@example` | A short, runnable fenced code block |
| `@remarks` | Longer background after the summary |
| `@deprecated text` | What to use instead |
| `{@link Symbol}` | A cross-reference; rendered as a link on this site |
| `@module` | The first comment of a file, describing the whole module |

Field comments on Zod schemas (`/** ... */` above each key of `z.object({...})`) become the
descriptions in {doc}`/reference/configuration`; write them for users configuring the app.

## Guides

Guides are Markdown files in `docs/guide/` that read well on GitHub too. Links to other pages use
relative `.md` paths; links to source files use relative repository paths
(`../../packages/core/...`), which the build rewrites to GitHub URLs. Code that a guide teaches
should live in `docs/examples/` so it is type-checked by the docs build and tested by `npm test`;
include it with `literalinclude` and `:start-after:` / `:end-before:` markers.

## Building locally

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r docs/requirements.txt
npm run docs
```

`npm run docs` runs `python -m sphinx -W --keep-going -b html docs docs/_build/html` with the
active Python, so any warning fails the build, exactly as in CI. Open `docs/_build/html/index.html` to read the result. Set
`TSAPI_ALLOW_UNDOCUMENTED=1` to turn missing TSDoc into warnings while drafting.

## Publishing

`.github/workflows/docs.yml` builds the site on every push and pull request and deploys `main` to
GitHub Pages. The repository's wiki is disabled; this site replaces it.
