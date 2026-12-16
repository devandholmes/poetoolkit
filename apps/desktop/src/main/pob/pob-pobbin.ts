/**
 * HTTPS client for `pobb.in` build import (`GET /raw`) and export (`POST /pob/api/gen`),
 * strictly limited to `https://pobb.in` with SQLite TTL caching and descriptive User-Agent.
 *
 * @module
 */
import { parsePobbInUrl, POETOOLKIT_USER_AGENT, type FetchLike } from '@poetoolkit/core';
import type { LocalSqliteStore } from '@poetoolkit/native-os';

const POBBIN_CACHE_TTL_MS = 15 * 60_000; // 15 minutes
const POBBIN_UPLOAD_ENDPOINT = 'https://pobb.in/pob/api/gen';

/**
 * Fetches the raw Path of Building share code from a `pobb.in` link, caching responses
 * for 15 minutes in SQLite `api_cache`.
 *
 * @param url - User-provided `pobb.in` URL.
 * @param fetcher - Host HTTP client (`electronNetFetch`).
 * @param localDb - Optional SQLite store for TTL caching.
 * @returns Raw share code and canonical `pobb.in` URL.
 * @throws `Error` when the URL is invalid or `pobb.in` returns a non-OK status.
 */
export async function fetchPobbInShareCode(
  url: string,
  fetcher: FetchLike,
  localDb?: LocalSqliteStore,
): Promise<{ shareCode: string; canonicalUrl: string }> {
  const parsed = parsePobbInUrl(url);
  if (!parsed) {
    throw new Error('Invalid pobb.in link. Expected https://pobb.in/<id> or https://pobb.in/u/<user>/<id>.');
  }

  const cacheKey = `pob:pobbin:${parsed.canonicalUrl.toLowerCase()}`;
  const cached = localDb?.getCachedApi<string>(cacheKey);
  if (cached && cached.trim().length > 0) {
    return { shareCode: cached.trim(), canonicalUrl: parsed.canonicalUrl };
  }

  const res = await fetcher(parsed.rawUrl, {
    headers: {
      'User-Agent': POETOOLKIT_USER_AGENT,
      Accept: 'text/plain',
    },
  });

  if (!res.ok) {
    throw new Error(`pobb.in returned HTTP ${res.status} while fetching build.`);
  }

  const shareCode = (await res.text()).trim();
  if (!shareCode || shareCode.startsWith('<!DOCTYPE') || shareCode.startsWith('<html')) {
    throw new Error('pobb.in returned an empty or non-PoB response.');
  }

  localDb?.setCachedApi(cacheKey, 'pob', shareCode, POBBIN_CACHE_TTL_MS);
  return { shareCode, canonicalUrl: parsed.canonicalUrl };
}

/**
 * Uploads an encoded Path of Building share code to `pobb.in` and returns the canonical share URL.
 *
 * @param shareCode - Base64URL + zlib PoB share code.
 * @param fetcher - Host HTTP client (`electronNetFetch`).
 * @returns Canonical `https://pobb.in/<id>` share URL.
 * @throws `Error` if the upload fails or returns an invalid paste ID.
 */
export async function uploadToPobbIn(
  shareCode: string,
  fetcher: FetchLike,
): Promise<{ url: string; id: string }> {
  const cleaned = shareCode.trim();
  if (!cleaned) {
    throw new Error('Cannot upload an empty PoB share code to pobb.in.');
  }

  const res = await fetcher(POBBIN_UPLOAD_ENDPOINT, {
    method: 'POST',
    headers: {
      'User-Agent': POETOOLKIT_USER_AGENT,
      'Content-Type': 'text/plain; charset=utf-8',
      Accept: 'application/json, text/plain',
    },
    body: cleaned,
  });

  if (!res.ok) {
    throw new Error(`pobb.in upload failed with HTTP ${res.status}.`);
  }

  const bodyText = (await res.text()).trim();
  // pobb.in /pob/api/gen returns either `{ "id": "..." }` JSON or a plain ID / URL string
  let id: string | null = null;
  if (bodyText.startsWith('{')) {
    try {
      const json = JSON.parse(bodyText) as { id?: string; url?: string };
      if (typeof json.id === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(json.id)) {
        id = json.id;
      } else if (typeof json.url === 'string') {
        id = parsePobbInUrl(json.url)?.id ?? null;
      }
    } catch {
      id = null;
    }
  } else {
    const parsedUrl = parsePobbInUrl(bodyText);
    if (parsedUrl) {
      id = parsedUrl.id;
    } else if (/^[A-Za-z0-9_-]{4,64}$/.test(bodyText)) {
      id = bodyText;
    }
  }

  if (!id) {
    throw new Error('Unexpected response from pobb.in upload endpoint.');
  }

  return {
    id,
    url: `https://pobb.in/${id}`,
  };
}
