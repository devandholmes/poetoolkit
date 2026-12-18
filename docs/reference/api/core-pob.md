# Path of Building (PoE 2)

`@poetoolkit/core` · `packages/core/src/pob/` & `packages/core/src/plugins/pob.ts`

Canonical Path of Building (PoE 2) data schemas, bidirectional share-code / XML / `pobb.in`
codec, clipboard item normalization & slot inference, passive tree BFS pathing & progression
queue utilities, runtime smoke-check validator, and the built-in `pob` plugin definition.

## Plugin definition & configuration

```{tsapi} packages/core/src/plugins/pob.ts
```

## Build, calculation, delta, tree & runtime types

```{tsapi} packages/core/src/pob/types.ts
```

## Build codec (XML, Base64 + zlib, pobb.in, deltas)

```{tsapi} packages/core/src/pob/codec.ts
```

## Native PoE 2 in-game Build Planner (`.build` JSON) codec

```{tsapi} packages/core/src/pob/ingame-build-codec.ts
```

## Clipboard item normalization & equipping

```{tsapi} packages/core/src/pob/item-converter.ts
```

## Build migration planner

```{tsapi} packages/core/src/pob/migration.ts
```

## Passive tree graph pathing & progression queue

```{tsapi} packages/core/src/pob/tree-graph.ts
```

## Incremental passive tree edits

```{tsapi} packages/core/src/pob/tree-edit.ts
```

## Passive tree artwork & drift report

```{tsapi} packages/core/src/pob/tree-art.ts
```

## Runtime file set & upstream manifest

```{tsapi} packages/core/src/pob/runtime-files.ts
```

## Runtime smoke-check verification

```{tsapi} packages/core/src/pob/smoke-build.ts
```
