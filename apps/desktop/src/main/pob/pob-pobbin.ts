/**
 * HTTPS client for `pobb.in` build import (`GET /raw`) and export (`POST /pob/api/gen`),
 * strictly limited to `https://pobb.in` with SQLite TTL caching and descriptive User-Agent.
 *
 * @module
 */
import {
  parsePobbInUrl,
  POB_SHARE_CODE_MAX_CHARS,
  POETOOLKIT_USER_AGENT,
  type FetchLike,
  type FetchResponseLike,
} from '@poetoolkit/core';
import type { LocalSqliteStore } from '@poetoolkit/native-os';

const POBBIN_CACHE_TTL_MS = 15 * 60_000; // 15 minutes
const POBBIN_UPLOAD_ENDPOINT = 'https://pobb.in/pob/api/gen';
const POBBIN_REQUEST_TIMEOUT_MS = 15_000;
const POBBIN_UPLOAD_RESPONSE_MAX_BYTES = 16 * 1024;

function assertAllowedPobbInResponseUrl(res: FetchResponseLike): void {
  const finalUrl = res.url;
  if (!finalUrl) return;
  let parsed: URL;
  try {
    parsed = new URL(finalUrl);
  } catch {
    throw new Error('pobb.in redirected to an invalid URL.');
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || (host !== 'pobb.in' && host !== 'www.pobb.in')) {
    throw new Error(`Blocked redirect from pobb.in to disallowed host "${host}".`);
  }
}

async function readBoundedText(res: FetchResponseLike, maxBytes: number): Promise<string> {
  const contentLength = Number(res.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`pobb.in response exceeds ${maxBytes} bytes.`);
  }
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(`pobb.in response exceeds ${maxBytes} bytes.`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(merged);
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`pobb.in response exceeds ${maxBytes} bytes.`);
  }
  return text;
}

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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POBBIN_REQUEST_TIMEOUT_MS);
  let shareCode: string;
  try {
    const res = await fetcher(parsed.rawUrl, {
      headers: {
        'User-Agent': POETOOLKIT_USER_AGENT,
        Accept: 'text/plain',
      },
      signal: controller.signal,
    });
    assertAllowedPobbInResponseUrl(res);
    if (!res.ok) {
      throw new Error(`pobb.in returned HTTP ${res.status} while fetching build.`);
    }
    shareCode = (await readBoundedText(res, POB_SHARE_CODE_MAX_CHARS)).trim();
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Request to pobb.in timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!shareCode || /^<!doctype\b|^<html\b/i.test(shareCode)) {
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
  if (cleaned.length > POB_SHARE_CODE_MAX_CHARS) {
    throw new Error(`PoB share code exceeds the ${POB_SHARE_CODE_MAX_CHARS}-character upload limit.`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POBBIN_REQUEST_TIMEOUT_MS);
  let bodyText: string;
  try {
    const res = await fetcher(POBBIN_UPLOAD_ENDPOINT, {
      method: 'POST',
      headers: {
        'User-Agent': POETOOLKIT_USER_AGENT,
        'Content-Type': 'text/plain; charset=utf-8',
        Accept: 'application/json, text/plain',
      },
      body: cleaned,
      signal: controller.signal,
    });
    assertAllowedPobbInResponseUrl(res);
    if (!res.ok) {
      throw new Error(`pobb.in upload failed with HTTP ${res.status}.`);
    }
    bodyText = (await readBoundedText(res, POBBIN_UPLOAD_RESPONSE_MAX_BYTES)).trim();
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Upload to pobb.in timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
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
