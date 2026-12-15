import { describe, expect, it } from 'vitest';
import { parsePoE2Item, isPoEItemClipboard } from './parser.js';
import { POE2_SAMPLE_ITEMS } from './samples.js';

describe('parsePoE2Item', () => {
  it('parses an advanced Ctrl+Alt+C Rare Bow with tiers, ranges, tags, rune, implicit, and pDPS', () => {
    const bowSample = POE2_SAMPLE_ITEMS.find((s) => s.id === 'rare-dualstring-bow')!;
    expect(isPoEItemClipboard(bowSample.clipboardText)).toBe(true);

    const parsed = parsePoE2Item(bowSample.clipboardText);
    expect(parsed).not.toBeNull();
    expect(parsed!.isAdvancedCopy).toBe(true);
    expect(parsed!.itemClass).toBe('Bows');
    expect(parsed!.rarity).toBe('Rare');
    expect(parsed!.name).toBe('Doom Volley');
    expect(parsed!.baseType).toBe('Dualstring Bow');
    expect(parsed!.quality).toBe(20);
    expect(parsed!.itemLevel).toBe(81);
    expect(parsed!.socketsCount).toBe(2);
    expect(parsed!.requirements).toEqual({ level: 65, dex: 148 });
    expect(parsed!.weapon?.physicalDps).toBe(200.2);
    expect(parsed!.weapon?.totalDps).toBe(200.2);
    expect(parsed!.weapon?.critChance).toBe(6.8);

    const runeMod = parsed!.mods.find((m) => m.origin === 'rune');
    expect(runeMod?.displayText).toBe('40% increased Physical Damage');

    const implicitMod = parsed!.mods.find((m) => m.origin === 'implicit');
    expect(implicitMod?.displayText).toBe('Bow Attacks fire an additional Arrow');

    const flaringMod = parsed!.mods.find((m) => m.affixName === 'Flaring');
    expect(flaringMod).toBeDefined();
    expect(flaringMod!.affixType).toBe('prefix');
    expect(flaringMod!.tier).toBe(2);
    expect(flaringMod!.tags).toEqual(['Damage', 'Physical', 'Attack']);
    expect(flaringMod!.values).toEqual([
      { value: 24, min: 21, max: 28 },
      { value: 48, min: 42, max: 55 },
    ]);
    expect(flaringMod!.template).toBe('Adds # to # Physical Damage');
  });

  it('parses a Unique item while stripping flavour text', () => {
    const uniqueSample = POE2_SAMPLE_ITEMS.find((s) => s.id === 'unique-ingenuity')!;
    const parsed = parsePoE2Item(uniqueSample.clipboardText)!;
    expect(parsed.rarity).toBe('Unique');
    expect(parsed.name).toBe('Ingenuity');
    expect(parsed.baseType).toBe('Utility Belt');
    expect(parsed.mods.length).toBe(2);
    expect(parsed.mods.some((m) => m.displayText.includes('craftsmanship'))).toBe(false);
    expect(parsed.mods[1].values[0]).toEqual({ value: 74, min: 40, max: 80 });
  });

  it('parses a Rare Tier 15 Waystone (plain Ctrl+C format)', () => {
    const wsSample = POE2_SAMPLE_ITEMS.find((s) => s.id === 'waystone-t15')!;
    const parsed = parsePoE2Item(wsSample.clipboardText)!;
    expect(parsed.isAdvancedCopy).toBe(false);
    expect(parsed.itemClass).toBe('Waystones');
    expect(parsed.waystone?.tier).toBe(15);
    expect(parsed.waystone?.waystoneDropChance).toBe(285);
    expect(parsed.waystone?.itemRarity).toBe(94);
    expect(parsed.waystone?.packSize).toBe(32);
    expect(parsed.mods.length).toBe(6);
  });

  it('strips Magic prefixes, suffixes, and Superior prefix to resolve true baseType', () => {
    const magicSceptre = POE2_SAMPLE_ITEMS.find((s) => s.id === 'magic-sceptre')!;
    const parsedAdv = parsePoE2Item(magicSceptre.clipboardText)!;
    expect(parsedAdv.rarity).toBe('Magic');
    expect(parsedAdv.name).toBe("Taskmaster's Rattling Sceptre");
    expect(parsedAdv.baseType).toBe('Rattling Sceptre');

    // Also test plain Ctrl+C (no Ctrl+Alt+C affix headers) with Superior + prefix + suffix
    const plainMagic = `Item Class: Sceptres
Rarity: Magic
Superior Taskmaster's Rattling Sceptre of the Tempest
--------
Spirit: 100
--------
Item Level: 44
--------
Minions deal 44% increased Damage
+22% to Lightning Resistance`;
    const parsedPlain = parsePoE2Item(plainMagic)!;
    expect(parsedPlain.baseType).toBe('Rattling Sceptre');

    // Ctrl+Alt+C with both non-possessive prefix and suffix headers
    const advBothAffixes = `Item Class: Sceptres
Rarity: Magic
Heavy Rattling Sceptre of Skill
--------
{ Prefix Modifier "Heavy" (Tier: 2) — Damage }
50% increased Damage
{ Suffix Modifier "of Skill" (Tier: 3) — Gem }
+1 to Level of all Minion Skills`;
    const parsedBoth = parsePoE2Item(advBothAffixes)!;
    expect(parsedBoth.baseType).toBe('Rattling Sceptre');
  });

  it('parses Stackable Currency stack size', () => {
    const divine = POE2_SAMPLE_ITEMS.find((s) => s.id === 'divine-orb')!;
    const parsed = parsePoE2Item(divine.clipboardText)!;
    expect(parsed.rarity).toBe('Currency');
    expect(parsed.name).toBe('Divine Orb');
    expect(parsed.stackSize).toBe(4);
    expect(parsed.maxStackSize).toBe(20);
  });

  it('parses elemental/chaos weapons, defences, inline requirements, flags, and mod origins', () => {
    const complexItem = `Item Class: Body Armours
Rarity: Rare
Aegis Shroud
Expert Waxed Jacket
--------
Armour: 420 (augmented)
Evasion Rating: 510 (augmented)
Energy Shield: 185 (augmented)
Block chance: 22%
Spirit: 45
Elemental Damage: 12-30 (augmented), 10-20 (augmented)
Chaos Damage: 5-15
Attacks per Second: 1.50
Item Quantity: +12%
Revives Available: 3
Area Level: 80
Gem Level: 19
--------
Requirements:
Level: 72, Str: 44, Dex: 96, Int: 60
--------
{ Enchant Modifier "Anointed" — Speed }
10% increased Skill Speed (enchant)
{ Implicit Modifier "Vaal" — Life }
+25 to maximum Life (implicit)
{ Rune Modifier "Soul" — Spirit }
+15 to Spirit
{ Prefix Modifier "Prime" (Tier: 1) — Life }
+110(100-119) to maximum Life (fractured)
(Reminder text in parentheses)
+14% to Chaos Resistance (desecrated)
+8% to Cold Resistance (crafted)
--------
Corrupted
--------
Mirrored
--------
Unidentified
--------
Note: ~price 10 divine`;

    const parsed = parsePoE2Item(complexItem)!;
    expect(parsed.defences).toEqual({
      armour: 420,
      evasion: 510,
      energyShield: 185,
      blockChance: 22,
      spirit: 45,
    });
    expect(parsed.weapon?.elementalDps).toBe(54);
    expect(parsed.weapon?.chaosDps).toBe(15);
    expect(parsed.weapon?.totalDps).toBe(69);
    expect(parsed.waystone).toEqual({ itemQuantity: 12, revivesAvailable: 3 });
    expect(parsed.areaLevel).toBe(80);
    expect(parsed.gemLevel).toBe(19);
    expect(parsed.requirements).toEqual({ level: 72, str: 44, dex: 96, int: 60 });
    expect(parsed.corrupted).toBe(true);
    expect(parsed.mirrored).toBe(true);
    expect(parsed.unidentified).toBe(true);
    expect(parsed.mods.map((m) => m.origin)).toEqual([
      'enchant',
      'implicit',
      'rune',
      'fractured',
      'desecrated',
      'crafted',
    ]);
  });

  it('handles Gem items, missing header titles, and invalid non-PoE clipboard text', () => {
    const gem = `Item Class: Skill Gems
Rarity: Gem
Lightning Arrow
--------
Level: 20
Quality: +20%
--------
Fires a charged arrow that chains lightning.`;
    const parsedGem = parsePoE2Item(gem)!;
    expect(parsedGem.rarity).toBe('Gem');
    expect(parsedGem.gemLevel).toBe(20);
    expect(parsedGem.mods).toEqual([]);

    const missingName = `Item Class: Rings\nRarity: UnknownType\n--------\nCorrupted`;
    const parsedMissing = parsePoE2Item(missingName)!;
    expect(parsedMissing.rarity).toBe('Unknown');
    expect(parsedMissing.parseWarnings.length).toBe(1);

    expect(parsePoE2Item('Hello world from browser')).toBeNull();
    expect(isPoEItemClipboard('')).toBe(false);
  });
});
