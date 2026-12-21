import { z } from 'zod';
import { ProgressSchema, RouteSchema, type Route } from './routes.js';
import { PLUGIN_ID_PATTERN } from '../plugins/registry.js';

const id = z.string().regex(PLUGIN_ID_PATTERN);
const revision = z.number().int().nonnegative();
const target = {
  /** Local package ID. */
  id,
  /** Last inventory version observed by the editor. */
  revision,
};

/** Strict command boundary for the trusted host renderer. */
export const AddonCommandSchema = z.union([
  z.strictObject({
    /** Non-mutating commands. */
    action: z.enum(['list', 'preview', 'cancel']),
  }),
  z.strictObject({
    /** Preview a bundled route without opening the file picker. */
    action: z.literal('sample'),
    /** Closed set of built-in templates. */
    sample: z.enum(['navigator', 'essentials', 'fast']),
  }),
  z.strictObject({
    /** Apply the staged file once. */
    action: z.literal('commit'),
    /** Window-bound preview nonce. */
    token: z.string().uuid(),
    /** Version at preview time. */
    revision,
  }),
  z.strictObject({
    ...target,
    /** Grant enables matching for this version, revoke clears consent. */
    action: z.enum(['grant', 'disable', 'revoke', 'remove', 'rollback', 'reset', 'layout', 'first']),
  }),
  z.strictObject({
    ...target,
    /** Update a single objective. */
    action: z.enum(['done', 'hidden']),
    /** Card to edit. */
    card: id,
    /** Objective to edit. */
    item: id,
    /** Explicit state makes retries idempotent. */
    value: z.boolean(),
  }),
  z.strictObject({
    ...target,
    /** Commit a position only after editing. */
    action: z.literal('move'),
    /** Card to move. */
    card: id,
    /** Horizontal fraction. */
    x: z.number().min(0).max(1),
    /** Vertical fraction. */
    y: z.number().min(0).max(1),
  }),
]);

/** Request from the manager or HUD. */
export type AddonCommand = z.infer<typeof AddonCommandSchema>;

const snapshot = z.strictObject({
  /** Installed data. */
  route: RouteSchema,
  /** SHA-256 of the original bytes. */
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  /** Local player choices. */
  progress: ProgressSchema,
});

/** Persisted route with one bounded backup. */
export const InstallationSchema = snapshot.extend({
  /** Explicit consent for this digest. */
  grant: z.string().nullable(),
  /** Whether the route participates in local matching. */
  enabled: z.boolean(),
  /** Single pre-update version without historical permissions. */
  previous: snapshot.optional(),
}).refine(v => (!v.enabled || v.grant === v.digest) &&
  (!v.previous || v.previous.route.id === v.route.id));

/** An installed route and its private state. */
export type Installation = z.infer<typeof InstallationSchema>;

/** Manager snapshot containing only validated, local content. */
export type AddonView = {
  /** Monotonic inventory version. */
  revision: number;
  /** Packages in installation order. */
  entries: Installation[];
  /** Invalid records retained for recovery. */
  quarantined: number;
  /** Single-use candidate returned only after file selection. */
  preview?: { token: string; route: Route; bundled?: boolean };
};
