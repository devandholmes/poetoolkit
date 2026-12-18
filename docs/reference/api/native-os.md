# Native OS layer

`@poetoolkit/native-os` · `packages/native-os/src/`

OS-agnostic contracts and their implementations. Application code depends only on the
interfaces and {js:obj}`createNativeOSBridge`; the Windows and stub classes are documented for
maintainers of this package.

## Contracts

```{tsapi} packages/native-os/src/interfaces.ts
```

## Factory

```{tsapi} packages/native-os/src/factory.ts
```

## Client.txt watcher

```{tsapi} packages/native-os/src/client-log-watcher.ts
```

## PoE 2 in-game Build Planner (`.build`) file sync

```{tsapi} packages/native-os/src/build-planner.ts
```

## League and account detection

```{tsapi} packages/native-os/src/league-detector.ts
```

## SQLite store

```{tsapi} packages/native-os/src/storage/sqlite-store.ts
```

## Windows adapters

### Overlay

```{tsapi} packages/native-os/src/windows/overlay-adapter.ts
```

### Input

```{tsapi} packages/native-os/src/windows/input-adapter.ts
```

### Browser

```{tsapi} packages/native-os/src/windows/browser-adapter.ts
```

### Paths

```{tsapi} packages/native-os/src/windows/paths.ts
```

## Linux and macOS stubs

```{tsapi} packages/native-os/src/stubs/future-platforms.ts
```
