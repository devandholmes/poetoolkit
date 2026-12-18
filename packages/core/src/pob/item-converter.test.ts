import { describe, expect, it } from 'vitest';
import { POE2_SAMPLE_ITEMS } from '../item-parser/samples.js';
import { createBlankPobBuild } from './codec.js';
import {
  equipItemOnBuildDocument,
  inferCandidatePobSlots,
  normalizeClipboardItemForPob,
  prepareClipboardItemForPob,
} from './item-converter.js';

describe('PoB clipboard item converter', () => {
  it('strips Ctrl+Alt+C advanced headers, roll brackets, and reminder lines', () => {
    const raw = `Item Class: Bows
Rarity: Rare
Storm Song
Dualstring Bow
--------
Physical Damage: 82-154 (augmented)
Critical Hit Chance: 5.00%
Attacks per Second: 1.25
--------
{ Prefix Modifier "Tyrannical" (Tier: 1) — Damage, Physical }
164(155-169)% increased Physical Damage
{ Suffix Modifier "of the Tempest" (Tier: 2) — Attribute }
+32(30-35) to Dexterity
{ Fractured Modifier "of Heat" (Tier: 1) }
-10(-15--5)% to Fire Resistance
{ Desecrated Modifier "of Chaos" (Tier: 1) }
+12% to Chaos Resistance
(Augmented values include modifiers from runes)
Note: ~price 2 divine`;

    const normalized = normalizeClipboardItemForPob(raw);
    expect(normalized).not.toContain('Prefix Modifier');
    expect(normalized).not.toContain('Fractured Modifier');
    expect(normalized).not.toContain('Desecrated Modifier');
    expect(normalized).not.toContain('(155-169)');
    expect(normalized).not.toContain('(-15--5)');
    expect(normalized).not.toContain('(augmented)');
    expect(normalized).not.toContain('Note:');
    expect(normalized).toContain('164% increased Physical Damage');
    expect(normalized).toContain('+32 to Dexterity');
    expect(normalized).toContain('-10% to Fire Resistance');
    expect(normalized).toContain('Physical Damage: 82-154');
  });

  it('infers candidate PoE 2 slots for gear and excludes non-equippable items', () => {
    expect(inferCandidatePobSlots({ itemClass: 'Bows', rarity: 'Rare' })).toEqual([
      'Weapon 1',
      'Weapon 1 Swap',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Rings', rarity: 'Rare' })).toEqual([
      'Ring 1',
      'Ring 2',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Charms', rarity: 'Magic' })).toEqual([
      'Charm 1',
      'Charm 2',
      'Charm 3',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Sceptres', rarity: 'Rare' })).toEqual([
      'Weapon 1',
      'Weapon 2',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Spears', rarity: 'Rare' })).toEqual([
      'Weapon 1',
      'Weapon 2',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Flails', rarity: 'Rare' })).toEqual([
      'Weapon 1',
      'Weapon 2',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Shields', rarity: 'Unique' })).toEqual([
      'Weapon 2',
      'Weapon 2 Swap',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Body Armours', rarity: 'Rare' })).toEqual([
      'Body Armour',
    ]);
    expect(inferCandidatePobSlots({ itemClass: 'Stackable Currency', rarity: 'Currency' })).toEqual([]);
    expect(inferCandidatePobSlots({ itemClass: 'Waystones', rarity: 'Rare' })).toEqual([]);
    expect(inferCandidatePobSlots({ itemClass: 'UnknownThing', rarity: 'Rare' })).toEqual([]);
  });

  it('prepares sample clipboard items and equips them cleanly into a build document', () => {
    const bowSample = POE2_SAMPLE_ITEMS[0];
    const prepared = prepareClipboardItemForPob(bowSample.clipboardText);
    expect(prepared).not.toBeNull();
    expect(prepared?.candidateSlots).toContain('Weapon 1');

    expect(prepareClipboardItemForPob('not an item')).toBeNull();

    const doc = createBlankPobBuild({ id: 'b1', nowMs: 100 });
    const { doc: updated, item } = equipItemOnBuildDocument(doc, {
      slot: 'Weapon 1',
      pobItemText: prepared!.pobItemText,
      nowMs: 200,
    });
    expect(item.id).toBe(1);
    expect(updated.items).toHaveLength(1);
    expect(updated.itemSets[0].slots['Weapon 1']).toBe(1);
    expect(updated.updatedAtMs).toBe(200);

    // Equipping into a doc with missing activeItemSetId creates that set
    const orphanDoc = { ...updated, activeItemSetId: 2 };
    const { doc: updated2, item: item2 } = equipItemOnBuildDocument(orphanDoc, {
      slot: 'Weapon 1 Swap',
      pobItemText: prepared!.pobItemText,
      nowMs: 300,
    });
    expect(item2.id).toBe(2);
    expect(updated2.itemSets.find((s) => s.id === 2)?.slots['Weapon 1 Swap']).toBe(2);
  });
});
