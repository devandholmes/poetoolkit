/**
 * Canonical release version and GitHub repository metadata shared across
 * `@poetoolkit/core`, HTTP User-Agent headers, GitHub Auto-Updater defaults,
 * UI About views, and installer metadata.
 *
 * @module
 */

/** Release version of PoEToolkit. Keep it equal to every workspace `package.json` version. */
export const POETOOLKIT_VERSION = '1.0.0';

/** `owner/repo` slug of the official repository (default update source). */
export const POETOOLKIT_GITHUB_REPO = 'edwardyliu/poetoolkit';

/** HTTPS URL of the official repository. */
export const POETOOLKIT_REPO_URL = `https://github.com/${POETOOLKIT_GITHUB_REPO}`;

/** `User-Agent` sent with every outbound HTTP request, as GGG's API policy requires. */
export const POETOOLKIT_USER_AGENT = `poetoolkit/${POETOOLKIT_VERSION} (${POETOOLKIT_REPO_URL})`;
