/**
 * PoE account-name detection and the visible `pathofexile.com` sign-in window.
 *
 * Detection is non-interactive and never bypasses Cloudflare or CAPTCHA: it reads the local
 * game config, then the already-authenticated Electron session. When both fail, the user signs
 * in through a visible official window and the account name is captured from that page.
 *
 * @module
 */
import { BrowserWindow, net } from 'electron';
import {
  parseAccountNameFromPoeHtml,
  parseAccountNameFromPoeProfileUrl,
  POETOOLKIT_USER_AGENT,
  type AppSettings,
} from '@poetoolkit/core';
import { detectLocalPoE2AccountName } from '@poetoolkit/native-os';
import { sendToRenderer, type MainContext } from '../context.js';
import type { AccountDetectionResult, StashAccountDetectedPayload } from '../ipc-contract.js';

/**
 * Saves a detected account name as `stashSearch.accountName` and pushes
 * `event:stashAccountDetected`.
 *
 * @param ctx - Host context.
 * @param accountName - Detected `AccountName#1234`.
 * @param source - Where it was found.
 * @returns The updated settings.
 */
export function saveAndEmitDetectedAccount(
  ctx: MainContext,
  accountName: string,
  source: 'config-ini' | 'poe-session',
): AppSettings {
  const current = ctx.settings.get();
  const next = ctx.settings.update({
    stashSearch: {
      ...current.stashSearch,
      accountName,
    },
  });
  sendToRenderer(ctx, 'event:stashAccountDetected', {
    accountName,
    source,
    settings: next,
  } satisfies StashAccountDetectedPayload);
  return next;
}

/**
 * Attempts non-interactive PoE 2 account-name detection from:
 *
 * 1. the local `poe2_production_Config.ini` (`[LOGIN] account_name=`), standalone client;
 * 2. the already-authenticated Electron `pathofexile.com` session (`/my-account`), Steam and
 *    standalone.
 *
 * A detected name is saved and announced with {@link saveAndEmitDetectedAccount}.
 *
 * @param ctx - Host context.
 * @returns The account name and its source, or `source: 'login-required'`.
 */
export async function detectPoeAccountSilent(ctx: MainContext): Promise<AccountDetectionResult> {
  const fromIni = detectLocalPoE2AccountName(ctx.nativeBridge.paths.getGameConfigPath());
  if (fromIni) {
    saveAndEmitDetectedAccount(ctx, fromIni, 'config-ini');
    return {
      accountName: fromIni,
      source: 'config-ini',
      detail: 'Detected from poe2_production_Config.ini',
    };
  }

  try {
    const res = await net.fetch('https://www.pathofexile.com/my-account', {
      redirect: 'follow',
      headers: {
        Accept: 'text/html',
        'User-Agent': POETOOLKIT_USER_AGENT,
      },
    });
    const fromUrl = parseAccountNameFromPoeProfileUrl(res.url);
    if (fromUrl) {
      saveAndEmitDetectedAccount(ctx, fromUrl, 'poe-session');
      return {
        accountName: fromUrl,
        source: 'poe-session',
        detail: 'Detected from your signed-in pathofexile.com session',
      };
    }
    if (res.ok) {
      const html = await res.text();
      const fromHtml = parseAccountNameFromPoeHtml(html);
      if (fromHtml) {
        saveAndEmitDetectedAccount(ctx, fromHtml, 'poe-session');
        return {
          accountName: fromHtml,
          source: 'poe-session',
          detail: 'Detected from your signed-in pathofexile.com session',
        };
      }
    }
  } catch {
    // Offline or Cloudflare challenge -> user can sign in via visible window
  }

  return {
    accountName: null,
    source: 'login-required',
    detail: 'Sign in once via Steam or GGG on pathofexile.com to auto-detect your AccountName#1234.',
  };
}

/** Options for {@link openPoeAuthWindow}. */
export interface PoeAuthWindowOptions {
  /** Official `pathofexile.com` page to open. */
  url: string;
  /** Window title. */
  title: string;
  /** Close the window shortly after the account name has been captured. */
  autoCloseOnAccountDetect: boolean;
}

/**
 * Opens a visible official `pathofexile.com` window (for Trade2 auth or account detection) and
 * captures the signed-in `AccountName#1234` once login finishes. No anti-bot bypassing.
 *
 * @param ctx - Host context.
 * @param options - Page, title, and auto-close behaviour.
 * @returns Resolves when the page has loaded.
 */
export async function openPoeAuthWindow(
  ctx: MainContext,
  options: PoeAuthWindowOptions,
): Promise<void> {
  const authWin = new BrowserWindow({
    width: 1080,
    height: 760,
    title: options.title,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  let detected = false;
  const inspectAuthWindow = async () => {
    if (detected || authWin.isDestroyed()) return;
    try {
      const currentUrl = authWin.webContents.getURL();
      let account = parseAccountNameFromPoeProfileUrl(currentUrl);

      if (!account && currentUrl.startsWith('https://www.pathofexile.com/')) {
        const headerHtml = (await authWin.webContents.executeJavaScript(
          `(() => {
            const el = document.querySelector('.profile-link, #loggedInStatus');
            return el ? el.outerHTML : '';
          })()`,
        )) as string;
        account = parseAccountNameFromPoeHtml(headerHtml || '');
      }

      if (account) {
        detected = true;
        saveAndEmitDetectedAccount(ctx, account, 'poe-session');
        if (options.autoCloseOnAccountDetect && !authWin.isDestroyed()) {
          setTimeout(() => {
            if (!authWin.isDestroyed()) authWin.close();
          }, 550);
        }
      }
    } catch {
      // Ignore transient script errors during login navigation
    }
  };

  authWin.webContents.on('did-navigate', () => void inspectAuthWindow());
  authWin.webContents.on('did-finish-load', () => void inspectAuthWindow());

  await authWin.loadURL(options.url);
}
