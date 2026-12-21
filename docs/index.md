# PoEToolkit

A free, open-source, Terms-of-Service-compliant overlay and companion app for **Path of Exile
2**, built as a TypeScript monorepo around a small plugin system. Every feature (price checking,
stash and vendor search, wiki lookup) is a plugin that users can switch on and off at runtime,
and you can add your own the same way.

These pages document PoEToolkit {{ release }} for people and AI agents who extend it:

- **[Architecture](guide/architecture.md)**: the three packages and their boundaries, the plugin
  lifecycle, and how a hotkey, a config change, or a toggle travels through the app.
- **[Plugin development guide](guide/plugin-development.md)**: build a complete plugin step by
  step, from Zod config schema to tested core logic to React panel, Settings tab, and HUD widget.
- **[Extending the host](guide/extending-the-host.md)**: new IPC channels, SQLite state and
  caching, native OS capabilities, and the security and ToS rules.
- **[API reference](reference/api/index.md)**: every public export, generated from the TSDoc
  comments in the source, plus [configuration schemas](reference/configuration.md),
  [error codes](reference/errors.md), and [hooks and events](reference/hooks-and-events.md).
- **[AI agent guide](contributing/agents.md)**: the repository map, invariants, and conventions
  agents must follow.

Install the app from the [GitHub releases](https://github.com/edwardyliu/poetoolkit/releases);
the [README](https://github.com/edwardyliu/poetoolkit#readme) has the feature overview.

```{toctree}
:caption: Guides
:maxdepth: 2
:hidden:

guide/architecture
guide/community-addons
guide/plugin-development
guide/extending-the-host
guide/pob-upkeep
```

```{toctree}
:caption: Reference
:maxdepth: 2
:hidden:

reference/index
```

```{toctree}
:caption: Contributing
:maxdepth: 1
:hidden:

contributing/index
contributing/agents
contributing/documentation
```
