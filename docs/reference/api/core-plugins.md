# Plugin system

`@poetoolkit/core` · `packages/core/src/plugins/`

The contracts every plugin implements ({js:obj}`PluginDefinition`), the runtime that hosts
them ({js:obj}`PluginRegistry`), the coded errors it raises, hotkey derivation, and the three
built-in plugins. Start with {doc}`/guide/plugin-development` for a walkthrough.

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

## Built-in plugins

```{tsapi} packages/core/src/plugins/builtins.ts
```
