# Desktop app

`@poetoolkit/desktop` · `apps/desktop/src/`

The three surfaces a plugin's UI code touches: the renderer plugin contract, the
`window.poetoolkit` IPC API, and the renderer store.

## Renderer plugin contract

```{tsapi} apps/desktop/src/renderer/src/plugins/types.ts
```

## IPC API (`window.poetoolkit`)

```{tsapi} apps/desktop/src/main/ipc-contract.ts
```

## Renderer store

```{tsapi} apps/desktop/src/renderer/src/store/useToolkitStore.ts
```
