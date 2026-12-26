# Plugin system

`@poetoolkit/core` · `packages/core/src/plugins/`

The contracts every plugin implements ({js:obj}`PluginDefinition`), the runtime that hosts
them ({js:obj}`PluginRegistry`), the coded errors it raises, hotkey and auto-open derivation,
snapshot helpers, and the built-in plugins. Start with {doc}`/guide/plugin-development` for a walkthrough.

## Community routes

```{tsapi} packages/core/src/addons/routes.ts
```

```{tsapi} packages/core/src/addons/commands.ts
```

```{tsapi} packages/core/src/addons/inventory.ts
```

## Plugin contracts

```{tsapi} packages/core/src/plugins/types.ts
```

## Defining plugins

```{tsapi} packages/core/src/plugins/define.ts
```

## Registry

```{tsapi} packages/core/src/plugins/registry.ts
```

## Errors

```{tsapi} packages/core/src/plugins/errors.ts
```

See {doc}`/reference/errors` for the full catalog of codes.

## Hotkey bindings

```{tsapi} packages/core/src/plugins/hotkeys.ts
```

## Auto-open triggers

```{tsapi} packages/core/src/plugins/auto-open.ts
```

## Reading snapshots

```{tsapi} packages/core/src/plugins/snapshots.ts
```

## Local session events

```{tsapi} packages/core/src/addons/session.ts
```

## Built-in plugins

```{tsapi} packages/core/src/plugins/builtins.ts
```
