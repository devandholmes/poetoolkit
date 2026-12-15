/**
 * Sample PoE 2 clipboard items for demos and parser tests.
 *
 * @module
 */
/** A sample clipboard item used by the Price Check panel's demo picker and by tests. */
export interface SampleItemPreset {
  id: string;
  label: string;
  description: string;
  clipboardText: string;
}

/** Representative PoE 2 clipboard copies (rares, uniques, currency, waystones) in standard and advanced formats. */
export const POE2_SAMPLE_ITEMS: SampleItemPreset[] = [
  {
    id: 'rare-dualstring-bow',
    label: 'Rare Dualstring Bow (Ctrl+Alt+C)',
    description: 'High pDPS rare bow with advanced tier/tag metadata',
    clipboardText: `Item Class: Bows
Rarity: Rare
Doom Volley
Dualstring Bow
--------
Quality: +20% (augmented)
Physical Damage: 98-184 (augmented)
Critical Hit Chance: 6.80% (augmented)
Attacks per Second: 1.42 (augmented)
--------
Requirements:
Level: 65
Dex: 148
--------
Sockets: S S
--------
Item Level: 81
--------
40% increased Physical Damage (rune)
--------
Bow Attacks fire an additional Arrow (implicit)
--------
{ Prefix Modifier "Flaring" (Tier: 2) — Damage, Physical, Attack }
Adds 24(21-28) to 48(42-55) Physical Damage
{ Prefix Modifier "Tyrannical" (Tier: 2) — Damage, Physical, Attack }
162(155-169)% increased Physical Damage
{ Suffix Modifier "of Celebration" (Tier: 1) — Attack, Speed }
24(23-25)% increased Attack Speed
{ Suffix Modifier "of Incision" (Tier: 2) — Attack, Critical }
+3.45(3.01-3.60)% to Critical Hit Chance
{ Suffix Modifier "of the Tempest" (Tier: 2) — Elemental, Lightning, Resistance }
+38(36-41)% to Lightning Resistance`,
  },
  {
    id: 'unique-ingenuity',
    label: 'Unique Ingenuity Belt',
    description: 'High-value endgame unique belt',
    clipboardText: `Item Class: Belts
Rarity: Unique
Ingenuity
Utility Belt
--------
Requirements:
Level: 56
--------
Item Level: 82
--------
20% of Flask Recovery applied Instantly (implicit)
--------
74(40-80)% increased bonuses gained from Equipped Rings
--------
The finest craftsmanship is invisible until you need it most.`,
  },
  {
    id: 'waystone-t15',
    label: 'Rare Tier 15 Waystone',
    description: 'Juiced Waystone with both dangerous & valuable mods',
    clipboardText: `Item Class: Waystones
Rarity: Rare
Blighted Crucible
Waystone (Tier 15)
--------
Waystone Tier: 15
Waystone Drop Chance: +285% (augmented)
Item Rarity: +94% (augmented)
Monster Pack Size: +32% (augmented)
--------
Item Level: 80
--------
Area contains patches of Burning Ground
Monsters deal 28% of Damage as Extra Chaos Damage
Players are Cursed with Temporal Chains
42% increased number of Rare Monsters
32% increased Pack Size
94% increased Rarity of Items found in this Area`,
  },
  {
    id: 'magic-sceptre',
    label: "Magic Taskmaster's Rattling Sceptre",
    description: 'Magic item verifying prefix/suffix stripping to base Rattling Sceptre',
    clipboardText: `Item Class: Sceptres
Rarity: Magic
Taskmaster's Rattling Sceptre
--------
Spirit: 100
--------
Requirements:
Level: 38
Str: 22
Int: 46
--------
Item Level: 44
--------
Grants Skill: Level 10 Skeletal Warrior
--------
{ Prefix Modifier "Taskmaster's" (Tier: 4) — Minion }
Minions deal 44(40-49)% increased Damage`,
  },
  {
    id: 'divine-orb',
    label: 'Divine Orb (Currency)',
    description: 'High-liquidity currency item for instant poe.ninja lookup',
    clipboardText: `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 4/20
--------
Randomises the values of the random modifiers on an item
--------
Right click this item then left click a magic, rare or unique item to apply it.`,
  },
];
