/**
 * Electron `net.fetch` adapted to the {@link FetchLike} shape the `@poetoolkit/core` network
 * clients expect, so they use Chromium's network stack (proxy settings and the signed-in
 * `pathofexile.com` session cookies).
 *
 * @module
 */
import { net } from 'electron';
import type { FetchLike } from '@poetoolkit/core';

/** {@link FetchLike} backed by Electron `net.fetch`; used by every Main-process network service. */
export const electronNetFetch: FetchLike = async (url, init) => {
  const response = await net.fetch(url, {
    method: init?.method ?? 'GET',
    headers: init?.headers,
    body: init?.body,
    signal: init?.signal,
  });
  return {
    ok: response.ok,
    status: response.status,
    headers: {
      get: (name: string) => response.headers.get(name),
    },
    json: () => response.json(),
    text: () => response.text(),
    arrayBuffer: () => response.arrayBuffer(),
    body: response.body,
    url: response.url,
  };
};
