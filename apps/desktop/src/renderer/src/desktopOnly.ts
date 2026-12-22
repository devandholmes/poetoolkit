/** Apply last on controls that require the Electron bridge. */
export const desktopOnly = import.meta.env.MODE === 'browser-demo'
  ? { disabled: true, title: 'Requires the desktop app' }
  : {};
