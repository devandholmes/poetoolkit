# Desktop app

`@poetoolkit/desktop` · `apps/desktop/src/`

The three surfaces a plugin's UI code touches: the renderer plugin contract, the
`window.poetoolkit` IPC API, and the renderer store; plus the Main-process host context that
IPC handlers and services receive (see {doc}`../../guide/extending-the-host`).

## Renderer plugin contract

```{tsapi} apps/desktop/src/renderer/src/plugins/types.ts
```

## IPC API (`window.poetoolkit`)

```{tsapi} apps/desktop/src/main/ipc-contract.ts
```

## Renderer store

```{tsapi} apps/desktop/src/renderer/src/store/useToolkitStore.ts
```

## Main-process host context

```{tsapi} apps/desktop/src/main/context.ts
```

```{tsapi} apps/desktop/src/main/ipc/handle-ipc.ts
```
