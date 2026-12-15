# Error codes

Every operation the {js:obj}`PluginRegistry` rejects throws a {js:obj}`PluginRegistryError` with
a stable `code`. Failures that are recorded instead of thrown (a crashing lifecycle hook, a saved
config that no longer validates) appear on the plugin's snapshot as
{js:obj}`PluginRuntimeSnapshot.lastErrorCode`, using the same codes.

The table is generated from {js:obj}`PLUGIN_ERROR_CODES` at build time.

```{tsapi-errors}
```

## Handling errors

Branch on the code, not on the message:

```ts
import { isPluginRegistryError } from '@poetoolkit/core';

try {
  await registry.setEnabled('session-tracker', true);
} catch (err) {
  if (isPluginRegistryError(err, 'MISSING_DEPENDENCIES')) {
    // Ask the user to enable the dependency first.
  } else {
    throw err;
  }
}
```

Across IPC, the renderer receives a {js:obj}`PluginMutationResult` with `ok: false` and the
error's message in `error`; `useToolkitStore` shows it as a warning toast. In the renderer, read
`snapshot.lastErrorCode` to explain why a plugin is in the `error` or `disabled` state.
