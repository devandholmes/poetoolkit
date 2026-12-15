/**
 * Grinding Gear Games Terms of Service (ToS) Guardrails.
 *
 * Enforces:
 * 1. Strictly 1 physical input -> at most 1 server action.
 * 2. No chained commands, delays, loops, or multi-action sequences.
 * 3. No memory reading or automated gameplay actions.
 */

export const ALLOWED_SINGLE_ACTION_CHAT_COMMANDS = [
  '/hideout',
  '/exit',
  '/remaining',
  '/passives',
  '/deaths',
  '/oos',
  '/dnd',
  '/afk',
] as const;

export type SafeChatCommand = (typeof ALLOWED_SINGLE_ACTION_CHAT_COMMANDS)[number];

export interface TosValidationResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Validates that a chat macro represents strictly a single in-game chat message
 * or a whitelisted single-server-action slash command (no newlines, no chained commands).
 */
export function validateSingleActionChatCommand(rawCommand: string): TosValidationResult {
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Command cannot be empty.' };
  }
  if (/[\r\n]/.test(trimmed)) {
    return {
      allowed: false,
      reason: 'Multi-line or chained commands are blocked to comply with GGG 1-action-per-input ToS.',
    };
  }
  if (trimmed.length > 250) {
    return {
      allowed: false,
      reason: 'Chat/search string exceeds PoE 2 250-character input limit.',
    };
  }

  if (trimmed.startsWith('/')) {
    const commandWord = trimmed.split(/\s+/)[0].toLowerCase();
    const isWhitelisted = (ALLOWED_SINGLE_ACTION_CHAT_COMMANDS as readonly string[]).includes(
      commandWord,
    );
    const isSocialSingleAction = ['/invite', '/kick', '/tradewith', '/whois', '/leave'].includes(
      commandWord,
    );
    if (!isWhitelisted && !isSocialSingleAction) {
      return {
        allowed: false,
        reason: `Slash command "${commandWord}" is not in the ToS-reviewed single-action allowlist.`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Enforces a hard rate cap for future hardware remap actions (e.g., scroll-wheel click)
 * to protect users with unlocked free-spinning scroll wheels from triggering anti-automation flags.
 */
export const MAX_SAFE_REMAP_ACTIONS_PER_SECOND = 16;
export const MIN_SAFE_REMAP_INTERVAL_MS = Math.ceil(1000 / MAX_SAFE_REMAP_ACTIONS_PER_SECOND);
