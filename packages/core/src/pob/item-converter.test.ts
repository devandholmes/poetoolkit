import { describe, expect, it } from 'vitest';
import { POE2_SAMPLE_ITEMS } from '../item-parser/samples.js';
import { createBlankPobBuild } from './codec.js';
import {
  equipItemOnBuildDocument,
  inferCandidatePobSlots,
  normalizeClipboardItemForPob,
  parsePobItemDetails,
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

  it('parses PoB XML rare items into properties, implicits, runes, prefixes, and suffixes', () => {
    const pobBow = `Rarity: RARE
Storm Song
Dualstring Bow
Unique ID: 73c1f99a
Item Level: 82
Quality: 20
Sockets: S S
Rune: Greater Iron Rune
LevelReq: 78
Physical Damage: 82-154
Critical Hit Chance: 5.00%
Attacks per Second: 1.45
Implicits: 2
{enchant}Gain 5% of Damage as Extra Cold Damage
{tags:attack}Bow Attacks fire an additional Arrow
{tags:physical_damage,damage,physical,attack}{range:0.742}155% increased Physical Damage
{tags:physical_damage,damage,physical,attack}{range:0.5}Adds 24 to 42 Physical Damage
{tags:elemental_damage,damage,elemental,lightning,attack}{range:0.8}{fractured}Adds 12 to 240 Lightning Damage
{tags:speed,attack}{range:0.5}22% increased Attack Speed
{tags:critical,attack}{range:0.5}+3.42% to Critical Hit Chance
{tags:gem,attack}{desecrated}+4 to Level of all Projectile Skills
Corrupted`;

    const details = parsePobItemDetails(pobBow);
    expect(details.name).toBe('Storm Song');
    expect(details.baseType).toBe('Dualstring Bow');
    expect(details.rarity).toBe('Rare');
    expect(details.itemLevel).toBe(82);
    expect(details.levelReq).toBe(78);
    expect(details.quality).toBe(20);
    expect(details.sockets).toBe('S S');
    expect(details.corrupted).toBe(true);
    expect(details.properties).toEqual([
      { label: 'Phys', value: '82-154' },
      { label: 'Crit', value: '5.00%' },
      { label: 'APS', value: '1.45' },
    ]);
    expect(details.runes.map((r) => r.text)).toEqual(['Greater Iron Rune']);
    expect(details.enchants.map((e) => e.text)).toEqual([
      'Gain 5% of Damage as Extra Cold Damage',
    ]);
    expect(details.implicits.map((i) => i.text)).toEqual([
      'Bow Attacks fire an additional Arrow',
    ]);
    expect(details.prefixes.map((p) => p.text)).toEqual([
      '155% increased Physical Damage',
      'Adds 24 to 42 Physical Damage',
      'Adds 12 to 240 Lightning Damage',
    ]);
    expect(details.prefixes[2].fractured).toBe(true);
    expect(details.suffixes.map((s) => s.text)).toEqual([
      '22% increased Attack Speed',
      '+3.42% to Critical Hit Chance',
      '+4 to Level of all Projectile Skills',
    ]);
    expect(details.suffixes[2].desecrated).toBe(true);
  });

  it('uses PoB Crafted Prefix/Suffix metadata and filters Unique Selected Variants', () => {
    const craftedChest = `Rarity: RARE
New Item
Vile Robe
Crafted: true
Prefix: {range:0.5}LocalIncreasedEnergyShieldPercent8
Prefix: {range:0.5}LocalIncreasedEnergyShield8
Prefix: None
Suffix: {range:0.5}FireResistance7
Suffix: {range:0.5}ChaosResistance5
Suffix: None
Quality: 20
LevelReq: 75
Implicits: 1
{rune}40% increased Armour, Evasion and Energy Shield
112% increased Energy Shield
+95 to maximum Energy Shield
+38% to Fire Resistance
{crafted}+21% to Chaos Resistance`;

    const chestDetails = parsePobItemDetails(craftedChest);
    expect(chestDetails.runes.map((r) => r.text)).toEqual([
      '40% increased Armour, Evasion and Energy Shield',
    ]);
    expect(chestDetails.prefixes).toHaveLength(2);
    expect(chestDetails.suffixes).toHaveLength(2);
    expect(chestDetails.suffixes[1].crafted).toBe(true);

    const uniqueBelt = `Rarity: UNIQUE
Ingenuity
Utility Belt
Variant: Pre 0.2.0
Variant: Current
Selected Variant: 2
LevelReq: 56
Implicits: 1
20% of Flask Recovery applied Instantly
{variant:1}75% increased bonuses gained from Equipped Rings
{variant:2}30% increased bonuses gained from Equipped Rings
+15% to Fire Resistance`;

    const beltDetails = parsePobItemDetails(uniqueBelt);
    expect(beltDetails.rarity).toBe('Unique');
    expect(beltDetails.implicits).toHaveLength(1);
    expect(beltDetails.prefixes).toHaveLength(0);
    expect(beltDetails.suffixes).toHaveLength(0);
    expect(beltDetails.uniqueMods.map((m) => m.text)).toEqual([
      '30% increased bonuses gained from Equipped Rings',
      '+15% to Fire Resistance',
    ]);
  });

  it('preserves Ctrl+Alt+C advanced Prefix/Suffix headers, tiers, and requirements', () => {
    const advTooltip = `Item Class: Rings
Rarity: Rare
Dread Band
Ruby Ring
--------
Requirements:
Level: 64
Str: 45
Dex: 20
Int: 15
--------
{ Implicit Modifier }
+25(20-30)% to Fire Resistance (implicit)
--------
{ Prefix Modifier "Vigorous" (Tier: 1) }
+85(80-89) to maximum Life
{ Suffix Modifier "of the Rainbow" (Tier: 2) }
+14(12-16)% to all Elemental Resistances
{ Suffix Modifier "of Crafting" }
+22% to Cold Resistance (crafted)`;

    const details = parsePobItemDetails(advTooltip);
    expect(details.levelReq).toBe(64);
    expect(details.reqStr).toBe(45);
    expect(details.reqDex).toBe(20);
    expect(details.reqInt).toBe(15);
    expect(details.implicits[0].text).toBe('+25% to Fire Resistance');
    expect(details.prefixes[0]).toMatchObject({
      text: '+85 to maximum Life',
      affixName: 'Vigorous',
      tier: 'T1',
      kind: 'prefix',
    });
    expect(details.suffixes[0]).toMatchObject({
      text: '+14% to all Elemental Resistances',
      affixName: 'of the Rainbow',
      tier: 'T2',
      kind: 'suffix',
    });
    expect(details.suffixes[1].crafted).toBe(true);
  });

  it('handles enchants, desecrated/fractured tags, inline Requires lines, and unclassified explicit fallback', () => {
    const raw = `
Item Class: Helmets
Rarity: Rare
Spirit Crown
Kamasan Tiara
Item Level: 80
Sockets: S
Corrupted
Mirrored
--------
Requires Level 68, 45 Str, 60 Dex, 112 Int
--------
{ Enchant Modifier }
15% increased Fire Damage (enchant)
{ Rune Modifier }
+12% to Lightning Resistance (rune)
{ Implicit Modifier }
+25 to maximum Energy Shield (implicit)
--------
{desecrated}+30 to Spirit
(Reminder text ignored)
Mysterious Custom Effect Without Known Keywords
{enchant}Allocates Deep Trance
{implicit}+10 to maximum Mana
`.trim();

    const details = parsePobItemDetails(raw);
    expect(details.corrupted).toBe(true);
    expect(details.levelReq).toBe(68);
    expect(details.reqStr).toBe(45);
    expect(details.reqDex).toBe(60);
    expect(details.reqInt).toBe(112);
    expect(details.enchants.map((m) => m.text)).toEqual(
      expect.arrayContaining(['15% increased Fire Damage', 'Allocates Deep Trance']),
    );
    expect(details.runes.map((m) => m.text)).toContain('+12% to Lightning Resistance');
    expect(details.implicits.map((m) => m.text)).toEqual(
      expect.arrayContaining(['+25 to maximum Energy Shield', '+10 to maximum Mana']),
    );
    expect(details.prefixes.some((m) => m.text === '+30 to Spirit' && m.desecrated)).toBe(true);
    expect(details.otherExplicits.map((m) => m.text)).toContain(
      'Mysterious Custom Effect Without Known Keywords',
    );
  });
});
