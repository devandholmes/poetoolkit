/**
 * Deterministic Path of Exile 2 smoke-test build XML and validation helpers used by the
 * GitHub `PathOfBuilding-PoE2` runtime auto-updater before atomically swapping in a new release.
 *
 * @module
 */
import type { PobCalculationSummary, PobTreeGraph } from './types.js';

/**
 * Minimal, valid `<PathOfBuilding2>` XML build (Level 50 Ranger with a rare Dualstring Bow
 * and Lightning Arrow) used to verify an upstream `PathOfBuilding-PoE2` runtime before activation.
 */
export const POB_SMOKE_TEST_BUILD_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
\t<Build level="50" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
\t<Tree activeSpec="1">
\t\t<Spec title="SmokeTest" treeVersion="1_0" classId="2" ascendClassId="0" nodes="50459"/>
\t</Tree>
\t<Items activeItemSet="1">
\t\t<Item id="1">
Rarity: Rare
Storm Song
Dualstring Bow
Quality: 20
Item Level: 60
Physical Damage: 45-95
Critical Hit Chance: 5.00%
Attacks per Second: 1.25
Adds 12 to 24 Physical Damage
+25 to Dexterity
+60 to maximum Life
+30 to Spirit
\t\t</Item>
\t\t<ItemSet id="1" title="Default">
\t\t\t<Slot name="Weapon 1" itemId="1"/>
\t\t</ItemSet>
\t</Items>
\t<Skills activeSkillSet="1">
\t\t<SkillSet id="1">
\t\t\t<Skill enabled="true" includeInFullDPS="true" slot="Weapon 1" mainActiveSkill="1">
\t\t\t\t<Gem nameSpec="Lightning Arrow" level="12" quality="0" enabled="true" count="1"/>
\t\t\t</Skill>
\t\t</SkillSet>
\t</Skills>
\t<Config activeConfigSet="1">
\t\t<ConfigSet id="1" title="Default"/>
\t</Config>
</PathOfBuilding2>`;

/** Outcome of verifying a staged upstream `PathOfBuilding-PoE2` runtime with a smoke calculation. */
export interface PobSmokeValidationResult {
  /** `true` when both the passive tree and calculation summary pass all sanity checks. */
  ok: boolean;
  /** Human-readable failure reasons when `ok` is `false`. */
  reasons: string[];
}

/**
 * Validates the outputs of a headless smoke calculation against sanity invariants before
 * promoting a newly downloaded `PathOfBuilding-PoE2` runtime version to active.
 *
 * @param summary - Calculation output from running {@link POB_SMOKE_TEST_BUILD_XML}.
 * @param tree - Passive tree graph loaded from the staged runtime.
 * @returns Validation pass/fail verdict and any failure reasons.
 */
export function validatePobSmokeResult(
  summary: PobCalculationSummary | null | undefined,
  tree: PobTreeGraph | null | undefined,
): PobSmokeValidationResult {
  const reasons: string[] = [];

  if (!tree || !Array.isArray(tree.nodes) || tree.nodes.length < 500) {
    reasons.push(`Passive tree load failed or returned too few nodes (${tree?.nodes?.length ?? 0}).`);
  } else {
    const sample = tree.nodes.slice(0, 25);
    if (!sample.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))) {
      reasons.push('Passive tree contains non-finite node coordinates.');
    }
  }

  if (!summary) {
    reasons.push('Calculation engine returned no summary.');
    return { ok: false, reasons };
  }

  if (!Number.isFinite(summary.life) || summary.life <= 0) {
    reasons.push(`Expected positive finite Life, got ${summary.life}.`);
  }
  if (!Number.isFinite(summary.ehp) || summary.ehp <= 0) {
    reasons.push(`Expected positive finite EHP, got ${summary.ehp}.`);
  }
  if (!Number.isFinite(summary.combinedDps) || summary.combinedDps <= 0) {
    reasons.push(`Expected positive finite Combined DPS, got ${summary.combinedDps}.`);
  }
  if (!Number.isFinite(summary.spirit) || summary.spirit < 0) {
    reasons.push(`Expected non-negative finite Spirit, got ${summary.spirit}.`);
  }
  if (
    !Number.isFinite(summary.str) ||
    !Number.isFinite(summary.dex) ||
    !Number.isFinite(summary.int) ||
    summary.dex <= 0
  ) {
    reasons.push(
      `Expected valid character attributes (Str=${summary.str}, Dex=${summary.dex}, Int=${summary.int}).`,
    );
  }

  return {
    ok: reasons.length === 0,
    reasons,
  };
}
