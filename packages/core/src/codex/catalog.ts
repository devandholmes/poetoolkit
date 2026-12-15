/**
 * Curated offline PoE 2 codex and its search, used by the Wiki, Boss & Guide Lookup plugin.
 *
 * @module
 */
import type { EconomyPriceEntry } from '../market/poe-ninja.js';
import {
  buildMaxrollGuideSearchUrl,
  buildMobalyticsGuideSearchUrl,
  buildPoe2DbSearchUrl,
  buildPoe2DbUrl,
  buildPoe2WikiUrl,
  buildTrade2BrowserUrl,
} from '../market/urls.js';

/** Category of an offline codex entry; the Wiki & Guides panel filters by it. */
export type CodexCategory =
  | 'Quest & Bonus'
  | 'Boss'
  | 'Guide & Mechanic'
  | 'Currency'
  | 'Rune'
  | 'Soul Core'
  | 'Omen'
  | 'Essence'
  | 'Unique'
  | 'Base Type'
  | 'Waystone / Tablet';

/** One curated, offline PoE 2 reference entry (quest, boss, mechanic, item, or base type). */
export interface CodexEntry {
  /** Stable kebab-case ID. */
  id: string;
  /** Display name. */
  name: string;
  /** Category. */
  category: CodexCategory;
  /** One-line subtitle shown under the name. */
  subtitle: string;
  /** Search keywords. */
  tags: string[];
  /** Short description. */
  summary: string;
  /** Optional location / Act metadata for quests & bosses */
  location?: string;
  /** Optional permanent bonus or key drop metadata */
  reward?: string;
  /** Concise inline step-by-step guidance or boss mechanics tips */
  guideSteps?: string[];
  /** Optional PoE2 Wiki exact article title override */
  wikiTitle?: string;
  /** Optional stash search regex for tradeable/stashable items */
  stashRegex?: string;
  /** True for items searchable on Official Trade2 */
  tradeable?: boolean;
}

/** A codex entry matched by {@link searchCodex}, with its relevance score, price, and links. */
export interface CodexSearchResult extends CodexEntry {
  /** Relevance score; results are sorted by it, highest first. */
  score: number;
  /** Live poe.ninja price, when the entry is tradeable and priced. */
  price?: EconomyPriceEntry;
  /** External lookup URLs for the entry. */
  links: {
    poe2WikiUrl: string;
    poe2dbUrl: string;
    maxrollSearchUrl: string;
    mobalyticsSearchUrl: string;
    tradeSearchUrl?: string;
  };
}

/** The bundled offline codex: Act 1-3 quests and permanent bonuses, bosses, mechanics, currencies, uniques, and base types. */
export const POE2_CODEX_CATALOG: CodexEntry[] = [
  // ======================== QUESTS & PERMANENT BONUSES ========================
  {
    id: 'quest-a1-beira',
    name: 'Act 1: Beira of the Rotten Pack (+10% Cold Res)',
    category: 'Quest & Bonus',
    subtitle: 'Act 1 Permanent Character Bonus',
    location: 'Clearfell (north/center of zone)',
    reward: 'Permanent +10% to Cold Resistance (Head of the Winter Wolf)',
    tags: ['quest', 'act 1', 'cold resistance', 'beira', 'permanent bonus', 'campaign', 'checklist'],
    wikiTitle: 'Beira of the Rotten Pack',
    summary: 'Optional Act 1 mini-boss in Clearfell granting permanent +10% Cold Resistance.',
    guideSteps: [
      'Enter Clearfell directly outside Clearfell Encampment.',
      'Search the center/north of Clearfell for the unique wolf Beira of the Rotten Pack.',
      'Slay Beira to automatically consume the permanent +10% Cold Resistance bonus.',
    ],
  },
  {
    id: 'quest-a1-king-mists',
    name: 'Act 1: The King in the Mists (+30 Spirit)',
    category: 'Quest & Bonus',
    subtitle: 'Act 1 Permanent Spirit Quest (Ominous Altars)',
    location: 'Freythorn (branched off Hunting Grounds)',
    reward: 'Permanent +30 Spirit (Gembloom Skull) + Uncut Spirit Gem',
    tags: ['quest', 'act 1', 'spirit', 'freythorn', 'king in the mists', 'ritual', 'permanent bonus'],
    wikiTitle: 'The King in the Mists (Freythorn)',
    summary: 'Complete the 3 Ritual Altars in Freythorn to summon and defeat The King in the Mists for +30 permanent Spirit.',
    guideSteps: [
      'From Hunting Grounds, find the entrance into Freythorn.',
      'Activate and clear all 3 Ritual Altars scattered around Freythorn.',
      'Head to the final circular arena to trigger and defeat The King in the Mists.',
      'Use the dropped Gembloom Skull in your inventory for +30 permanent Spirit.',
    ],
  },
  {
    id: 'quest-a1-crowbell',
    name: 'Act 1: The Crowbell (+2 Passive Skill Points)',
    category: 'Quest & Bonus',
    subtitle: 'Act 1 Skill Point Mini-Boss',
    location: 'Hunting Grounds',
    reward: 'Book of Specialisation (+2 Weapon Set Passive Skill Points)',
    tags: ['quest', 'act 1', 'passive', 'skill points', 'crowbell', 'hunting grounds', 'permanent bonus'],
    wikiTitle: 'The Crowbell',
    summary: 'Optional boss in Hunting Grounds awarding +2 Weapon Set Passive Skill Points.',
    guideSteps: [
      'Explore Hunting Grounds until you find a fenced boss arena with a bell.',
      'Chase The Crowbell through its short transition phases until it slams the bell.',
      'Consume the dropped Book of Specialisation for +2 Passive Skill Points.',
    ],
  },
  {
    id: 'quest-a1-una-lute',
    name: "Act 1: Una's Lute (+2 Passive Skill Points)",
    category: 'Quest & Bonus',
    subtitle: 'Act 1 Quest (The Lost Lute)',
    location: 'Ogham Farmlands → Return to Una in Clearfell Encampment',
    reward: 'Book of Specialisation (+2 Weapon Set Passive Skill Points)',
    tags: ['quest', 'act 1', 'una', 'lute', 'passive', 'skill points', 'ogham farmlands'],
    wikiTitle: 'The Lost Lute',
    summary: "Recover Una's Lute from a ruined hut in Ogham Farmlands for +2 Passive Skill Points.",
    guideSteps: [
      'Search Ogham Farmlands for the ruined hut marker on your minimap.',
      "Pick up Una's Lute from the chest inside the hut.",
      'Return to Una in Clearfell Encampment to claim +2 Passive Skill Points.',
    ],
  },
  {
    id: 'quest-a1-candlemass',
    name: 'Act 1: Candlemass (+20 Maximum Life)',
    category: 'Quest & Bonus',
    subtitle: 'Act 1 Permanent Life Bonus',
    location: 'Ogham Manor (1st Floor)',
    reward: 'Candlemass Essence (Permanent +20 Maximum Life)',
    tags: ['quest', 'act 1', 'candlemass', 'life', 'ogham manor', 'permanent bonus'],
    wikiTitle: 'Candlemass, the Living Rite',
    summary: 'Click the shrine inside Ogham Manor to summon Candlemass for +20 permanent Maximum Life.',
    guideSteps: [
      'Explore the first floor of Ogham Manor until you find the glowing ritual altar.',
      'Interact with the altar to spawn Candlemass, the Living Rite (watch for fire slams).',
      'Consume Candlemass Essence from your inventory for +20 permanent Maximum Life.',
    ],
  },
  {
    id: 'quest-a1-salvage-bench',
    name: 'Act 1: Renly & Salvage Bench Unlock',
    category: 'Quest & Bonus',
    subtitle: 'Act 1 Crafting Bench Quest (Finding the Forge)',
    location: 'Ogham Village → Return to Renly',
    reward: 'Unlocks the Salvage Bench (Artificer Shards, Armourer Scraps, Whetstones)',
    tags: ['quest', 'act 1', 'salvage bench', 'renly', 'tools', 'ogham village', 'crafting'],
    wikiTitle: 'Finding the Forge',
    summary: "Retrieve Renly's Tools from his workshop in Ogham Village to permanently unlock the Salvage Bench.",
    guideSteps: [
      "Inside Ogham Village, locate Renly's Smithy (look for the forge icon on minimap).",
      "Loot Renly's Tools and turn them in to Renly in Clearfell Encampment.",
      'Use the Salvage Bench to break down socketed/quality gear for crafting currency.',
    ],
  },
  {
    id: 'quest-a2-kabala',
    name: 'Act 2: Kabala, Constrictor Queen (+2 Passive Skill Points)',
    category: 'Quest & Bonus',
    subtitle: 'Act 2 Skill Point Mini-Boss',
    location: 'Keth',
    reward: 'Book of Specialisation (+2 Weapon Set Passive Skill Points)',
    tags: ['quest', 'act 2', 'kabala', 'keth', 'passive', 'skill points', 'permanent bonus'],
    wikiTitle: 'Kabala, Constrictor Queen',
    summary: 'Optional snake boss in Keth granting +2 Passive Skill Points.',
    guideSteps: [
      'Explore Keth to locate the circular sunken ruin pit.',
      'Defeat Kabala, Constrictor Queen (watch for poison pools and lunges).',
      'Consume the Book of Specialisation for +2 Passive Skill Points.',
    ],
  },
  {
    id: 'quest-a2-valley-titans',
    name: 'Act 2: Valley of the Titans (Ancient Vows Relic Choice)',
    category: 'Quest & Bonus',
    subtitle: 'Act 2 Permanent Relic Buff (Switchable Anytime)',
    location: 'Keth (Kabala Relic) & Bone Pits (Sun Clan Relic) → Valley of the Titans Altar',
    reward: 'Choose +30% Charm Charges Gained OR +15% Mana Recovery from Flasks',
    tags: ['quest', 'act 2', 'ancient vows', 'relic', 'valley of the titans', 'medallion', 'permanent bonus'],
    wikiTitle: 'Ancient Vows',
    summary: 'Collect both Clan Relics in Act 2 and socket them into the medallion altar in Valley of the Titans.',
    guideSteps: [
      'Loot the Kabala Clan Relic from monsters in Keth.',
      'Loot the Sun Clan Relic from monsters in The Bone Pits.',
      'Socket both relics at the medallion near the Valley of the Titans waypoint and choose your buff (you can return and swap it anytime).',
    ],
  },
  {
    id: 'quest-a2-garukhan-sisters',
    name: 'Act 2: Sisters of Garukhan (+10% Lightning Res)',
    category: 'Quest & Bonus',
    subtitle: 'Act 2 Permanent Resistance Shrine',
    location: 'The Spires of Deshar',
    reward: 'Permanent +10% to Lightning Resistance',
    tags: ['quest', 'act 2', 'lightning resistance', 'garukhan', 'spires of deshar', 'shrine', 'permanent bonus'],
    wikiTitle: 'Sisters of Garukhan',
    summary: 'Click the Sisters of Garukhan shrine inside The Spires of Deshar for permanent +10% Lightning Resistance.',
    guideSteps: [
      'While progressing through The Spires of Deshar, watch the minimap for the Sisters of Garukhan shrine.',
      'Interact with the statue to immediately gain +10% permanent Lightning Resistance.',
    ],
  },
  {
    id: 'quest-a2-final-letter',
    name: 'Act 2: Tradition’s Toll / Final Letter (+2 Passive Skill Points)',
    category: 'Quest & Bonus',
    subtitle: 'Act 2 Quest (Final Letter)',
    location: 'Deshar (Fallen Dekhara corpse) → Return to Shambrin',
    reward: 'Book of Specialisation (+2 Weapon Set Passive Skill Points)',
    tags: ['quest', 'act 2', 'final letter', 'shambrin', 'deshar', 'passive', 'skill points'],
    wikiTitle: 'Final Letter',
    summary: 'Find the Final Letter on the Fallen Dekhara body in Deshar and turn it in to Shambrin for +2 Passive Points.',
    guideSteps: [
      'Explore Deshar buildings to find the Fallen Dekhara corpse marker.',
      'Loot the Final Letter and bring it back to Shambrin on the Ardura Caravan.',
    ],
  },
  {
    id: 'quest-a3-silverfist',
    name: 'Act 3: Mighty Silverfist (+2 Passive Skill Points)',
    category: 'Quest & Bonus',
    subtitle: 'Act 3 Skill Point Mini-Boss',
    location: 'Jungle Ruins',
    reward: 'Book of Specialisation (+2 Weapon Set Passive Skill Points)',
    tags: ['quest', 'act 3', 'silverfist', 'gorilla', 'jungle ruins', 'passive', 'skill points'],
    wikiTitle: 'Mighty Silverfist',
    summary: 'Defeat the giant gorilla Mighty Silverfist in Jungle Ruins for +2 Passive Skill Points.',
    guideSteps: [
      'Search Jungle Ruins for Mighty Silverfist (he telegraphs huge physical pillar slams — dodge roll behind him).',
      'Consume the dropped Book of Specialisation for +2 Passive Skill Points.',
    ],
  },
  {
    id: 'quest-a3-venom-draught',
    name: 'Act 3: Servi’s Venom Draught (Permanent Choice Buff)',
    category: 'Quest & Bonus',
    subtitle: 'Act 3 Quest (The Slithering Dead)',
    location: 'Venom Crypts (off Jungle Ruins) → Return to Servi',
    reward: 'Normal: +25% Stun Threshold OR +30% Elemental Ailment Threshold OR +25% Mana Regen (Cruel: +10% Chaos Res / +5 All Attr / -15% Slow)',
    tags: ['quest', 'act 3', 'venom draught', 'servi', 'venom crypts', 'chaos resistance', 'permanent bonus'],
    wikiTitle: 'The Slithering Dead',
    summary: 'Retrieve the Corpse-Snake Venom from Venom Crypts and hand it to Servi for a permanent character buff.',
    guideSteps: [
      'Enter Venom Crypts from Jungle Ruins and loot the Corpse-Snake Venom.',
      'Talk to Servi in Ziggurat Encampment — choose carefully (reward choice is permanent per difficulty!).',
      'Popular picks: Mana Regen or Stun Threshold in Normal; +10% Chaos Resistance in Cruel.',
    ],
  },
  {
    id: 'quest-a3-ignagduk',
    name: 'Act 3: Ignagduk, the Bog Witch (+30/+40 Spirit)',
    category: 'Quest & Bonus',
    subtitle: 'Act 3 Permanent Spirit Boss',
    location: 'The Azak Bog',
    reward: 'Gemrot Skull (Permanent +30 Spirit in Normal, +40 Spirit in Cruel)',
    tags: ['quest', 'act 3', 'ignagduk', 'bog witch', 'spirit', 'azak bog', 'permanent bonus'],
    wikiTitle: 'Ignagduk, the Bog Witch',
    summary: 'Defeat Ignagduk in The Azak Bog for a massive permanent Spirit upgrade.',
    guideSteps: [
      'Find The Azak Bog entrance off Jungle Ruins and push toward the lit ritual bonfire arena.',
      'Stack Fire Resistance before fighting Ignagduk — she casts heavy fire waves and summons.',
      'Consume the Gemrot Skull in your inventory for permanent Spirit.',
    ],
  },
  {
    id: 'quest-a3-blackjaw',
    name: 'Act 3: Blackjaw, the Remnant (+10% Fire Res)',
    category: 'Quest & Bonus',
    subtitle: 'Act 3 Permanent Fire Resistance Boss',
    location: 'Jiquani’s Machinarium',
    reward: 'Flame Core (Permanent +10% to Fire Resistance)',
    tags: ['quest', 'act 3', 'blackjaw', 'fire resistance', 'jiquani', 'machinarium', 'permanent bonus'],
    wikiTitle: 'Blackjaw, the Remnant',
    summary: 'Optional boss inside Jiquani’s Machinarium awarding permanent +10% Fire Resistance.',
    guideSteps: [
      'Use a Small Soul Core inside Jiquani’s Machinarium to unlock the side room leading to Blackjaw.',
      'Watch for Blackjaw’s three-hit fire cleave and spin slam; dodge through his back.',
      'Consume the Flame Core for +10% permanent Fire Resistance.',
    ],
  },
  {
    id: 'quest-a3-reforging-bench',
    name: 'Act 3: Mektul & Reforging Bench Unlock',
    category: 'Quest & Bonus',
    subtitle: 'Act 3 Quest (Treasures of Utzaal)',
    location: 'The Molten Vault (off The Drowned City) → Return to Oswald',
    reward: 'Unlocks the Reforging Bench (3-to-1 item/waystone/rune combining)',
    tags: ['quest', 'act 3', 'mektul', 'molten vault', 'reforging bench', 'oswald', 'crafting'],
    wikiTitle: 'Treasures of Utzaal',
    summary: 'Defeat Mektul, the Forgemaster inside The Molten Vault to unlock the 3-to-1 Reforging Bench.',
    guideSteps: [
      'Enter The Molten Vault from The Drowned City and pull the levers to reach the foundry channel.',
      'Mektul is a DPS race against advancing molten gold — keep moving down the channel and burst him during his slam recovery.',
      'Loot the Hammer of Kamasa and return to Oswald to unlock the Reforging Bench.',
    ],
  },

  // ======================== MAJOR ACT & PINNACLE BOSSES ========================
  {
    id: 'boss-geonor',
    name: 'Count Geonor (Act 1 Final Boss)',
    category: 'Boss',
    subtitle: 'Act 1 Story Boss & Iron Citadel Endgame Boss',
    location: 'Ogham Manor (Throne Room) / Iron Citadel (Endgame)',
    reward: 'Unlocks Act 2 (Campaign) / Crisis Fragment (Iron Citadel)',
    tags: ['boss', 'act 1', 'geonor', 'wolf', 'cold', 'bleed', 'ogham manor', 'iron citadel'],
    wikiTitle: 'Count Geonor',
    summary: 'Two-phase sword & werewolf boss dealing heavy Cold and Physical/Bleed damage.',
    guideSteps: [
      'Cap or stack Cold Resistance (50–75%) + bring a Life Flask with instant recovery.',
      'Phase 1 (Human): Dodge sideways out of ice pillars and sword sweeps.',
      'Phase 2 (Wolf): During the fog/mist phase, listen to his spoken lines — dodge roll ~0.5s after each verse ends to avoid his lunging ambush.',
      'Watch for red blood-beam slams in the final 25% HP phase.',
    ],
  },
  {
    id: 'boss-jamanra',
    name: 'Jamanra, the Abomination (Act 2 Final Boss)',
    category: 'Boss',
    subtitle: 'Act 2 Story Boss & Copper Citadel Endgame Boss',
    location: 'The Dreadnought Vanguard / Copper Citadel (Endgame)',
    reward: 'Unlocks Act 3 (Campaign) / Crisis Fragment (Copper Citadel)',
    tags: ['boss', 'act 2', 'jamanra', 'lightning', 'dreadnought', 'copper citadel'],
    wikiTitle: 'Jamanra, the Abomination',
    summary: 'Multi-phase Faridun necromancer & colossus dealing intense Lightning & Physical damage.',
    guideSteps: [
      'Prioritize Lightning Resistance (50–75% makes Phase 2 dramatically easier).',
      'Sandstorm Phase: Stand strictly behind Asala’s golden barrier shield while clearing rushing adds.',
      'Phase 2: Destroy or dodge away from the linked Lightning Pylons and roll through his slow overhead cleave.',
    ],
  },
  {
    id: 'boss-doryani',
    name: 'Doryani, Royal Thaumaturge (Act 3 Final Boss)',
    category: 'Boss',
    subtitle: 'Act 3 Story Boss & Stone Citadel Endgame Boss',
    location: 'The Black Chambers / Stone Citadel (Endgame)',
    reward: 'Unlocks Cruel / Endgame Atlas (Campaign) / Crisis Fragment (Stone Citadel)',
    tags: ['boss', 'act 3', 'doryani', 'vaals', 'mech', 'fire', 'lightning', 'stone citadel'],
    wikiTitle: 'Doryani, Royal Thaumaturge',
    summary: 'Two-phase Vaal thaumaturge & mechanical construct using Fire, Cold, Lightning, and rotating laser beams.',
    guideSteps: [
      'Keep elemental resistances balanced (especially Lightning and Fire).',
      'Phase 1: Stay close to sidestep his sweeping beams and avoid standing in red rune circles.',
      'Phase 2 (Mech): Rotate smoothly with the cross-shaped laser sweep and dodge away before his arena slam.',
    ],
  },
  {
    id: 'boss-arbiter',
    name: 'The Arbiter of Ash (Pinnacle Atlas Boss)',
    category: 'Boss',
    subtitle: 'Endgame Pinnacle Boss',
    location: 'The Burning Monolith (requires 3 Crisis Fragments: Iron, Copper, Stone Citadels)',
    reward: 'Pinnacle Uniques & Atlas Boss Skill Points',
    tags: ['boss', 'pinnacle', 'arbiter of ash', 'burning monolith', 'citadel', 'crisis fragment', 'endgame'],
    wikiTitle: 'The Arbiter of Ash',
    summary: 'Endgame pinnacle boss unlocked by placing all 3 Citadel Crisis Fragments into The Burning Monolith.',
    guideSteps: [
      'Collect Faded, Ancient, and Weathered Crisis Fragments from Iron, Copper, and Stone Citadels on the Atlas.',
      'Learn the Falling Flame / Safe-Circle Corridor mechanic: immediately sprint into the glowing blue safe circle before each meteor wave.',
      'Movement Speed (30%–35% boots) or Blink makes surviving the flame corridors much more reliable.',
    ],
  },
  {
    id: 'boss-xesht',
    name: 'Xesht, We That Are One (Breach Pinnacle)',
    category: 'Boss',
    subtitle: 'Breach Endgame Pinnacle Boss',
    location: 'Twisted Domain (300 Breach Splinters → Breachstone at Realmgate)',
    reward: 'Hand of Wisdom and Action (HOWA), Breach Uniques & Breach Atlas Points',
    tags: ['boss', 'pinnacle', 'xesht', 'breach', 'breachstone', 'howa', 'endgame'],
    wikiTitle: 'Xesht, We That Are One',
    summary: 'Breach pinnacle boss accessed via a Breachstone inside the Realmgate on the Atlas.',
    guideSteps: [
      'Combine 300 Breach Splinters into a Breachstone and insert it into the Realmgate.',
      'Clear rapidly along the domain corridor to extend the timer until reaching Xesht’s arena.',
      'Cap Chaos & Elemental Resistances; dodge the massive cascading Breach hand slams.',
    ],
  },
  {
    id: 'boss-king-pinnacle',
    name: 'The King in the Mists (Ritual Pinnacle)',
    category: 'Boss',
    subtitle: 'Ritual Endgame Pinnacle Boss',
    location: 'Crux of Nothingness (An Audience with the King at Realmgate)',
    reward: 'Ingenuity Utility Belt, Ritual Uniques & Ritual Atlas Points',
    tags: ['boss', 'pinnacle', 'king in the mists', 'ritual', 'audience with the king', 'ingenuity', 'endgame'],
    wikiTitle: 'The King in the Mists',
    summary: 'Endgame Ritual pinnacle boss accessed using An Audience with the King at the Realmgate.',
    guideSteps: [
      'Buy or defer "An Audience with the King" from Ritual Altars in high-tier Waystones.',
      'Maze Phase: Follow the glowing wisps to escape the dark labyrinth before time runs out.',
      'Watch his debuff cues: move constantly during one curse and stand completely still during the stillness curse.',
    ],
  },
  {
    id: 'boss-olroth',
    name: 'Olroth, Origin of the Fall (Expedition Pinnacle)',
    category: 'Boss',
    subtitle: 'Expedition Endgame Pinnacle Boss',
    location: 'Expedition Logbooks (Area Level 79+ Boss Icon)',
    reward: 'Olroth’s Resolve, Expedition Uniques & Expedition Atlas Points',
    tags: ['boss', 'pinnacle', 'olroth', 'expedition', 'logbook', 'endgame'],
    wikiTitle: 'Olroth, Origin of the Fall',
    summary: 'Kalguuran knight boss spawning inside high-level (79+) Expedition Logbooks.',
    guideSteps: [
      'Look for the skull boss icon inside Area Level 79+ Expedition Logbooks.',
      'Avoid detonating dangerous remnants (immune to your damage type / overwhelm) before reaching Olroth.',
      'Dodge his sweeping sword arcs and arcane ground waves.',
    ],
  },
  {
    id: 'boss-zarokh',
    name: 'Zarokh, the Temporal (Trial of the Sekhemas Floor 4)',
    category: 'Boss',
    subtitle: '4th Ascendancy Boss (Sekhemas)',
    location: 'Trial of the Sekhemas — Floor 4 (4-Floor Djinn Barya, Area Level 75+)',
    reward: '4th Ascendancy (Points 7 & 8) + Temporalis / Sekhemas Uniques',
    tags: ['boss', 'zarokh', 'sekhemas', 'ascendancy', '4th ascendancy', 'honour', 'temporalis'],
    wikiTitle: 'Zarokh, the Temporal',
    summary: 'Final boss of Floor 4 Trial of the Sekhemas granting your 7th & 8th Ascendancy Points.',
    guideSteps: [
      'Stack 75% Honour Resistance + Maximum Honour on Relics before entering the 4-floor Djinn Barya.',
      'Hourglass Phase: Collect all floating hourglass orbs before time expires (Movement Speed & Blink help massively) — failing is an instant wipe.',
      'Prioritize Boons that boost Movement Speed, Damage, and Sacred Water discounts.',
    ],
  },
  {
    id: 'boss-trialmaster',
    name: 'The Trialmaster (Trial of Chaos Pinnacle)',
    category: 'Boss',
    subtitle: '4th Ascendancy Boss (Ultimatum)',
    location: 'Temple of Chaos (10-Room Ultimatum + 3 Fates: Cowardly, Deadly, Victorious)',
    reward: '4th Ascendancy (Points 7 & 8), Adorned Jewel & Ultimatum Uniques',
    tags: ['boss', 'trialmaster', 'trial of chaos', 'ultimatum', 'ascendancy', '4th ascendancy', 'fates'],
    wikiTitle: 'The Trialmaster',
    summary: 'Pinnacle Ultimatum boss unlocked behind the locked door after Room 10 using all 3 Fate fragments.',
    guideSteps: [
      'Complete a 10-trial Inscribed Ultimatum (Area Level 75+) and collect/buy all 3 Fates dropped by the Room 10 bosses.',
      'Socket Cowardly, Deadly, and Victorious Fates into the door behind Room 10.',
      'Watch for his Time-Freeze telegraph and heavy physical/chaos slams.',
    ],
  },

  // ======================== GUIDES & GAME MECHANICS ========================
  {
    id: 'guide-ascendancy',
    name: 'Ascendancy Unlock Guide (Points 1–8)',
    category: 'Guide & Mechanic',
    subtitle: 'Complete Path to All 4 Ascendancies',
    location: 'Trial of the Sekhemas (Act 2) & Trial of Chaos (Act 3)',
    reward: 'All 8 Ascendancy Passive Skill Points',
    tags: ['guide', 'ascendancy', 'points', 'sekhemas', 'chaos', 'ultimatum', 'balbala', 'barya'],
    wikiTitle: 'Ascendancy class',
    summary: 'How to unlock all 4 tiers (8 points) of your Ascendancy class in Path of Exile 2.',
    guideSteps: [
      '1st Ascendancy (2 pts): Defeat Balbala in Traitor’s Passage (Act 2) for the quest Djinn Barya → clear 1 Floor of Trial of the Sekhemas.',
      '2nd Ascendancy (4 pts): Defeat Chimeral Wetlands boss (Act 3) for Chimeral Inscribed Ultimatum → clear 4 Rooms of Trial of Chaos (OR a 2-floor Barya).',
      '3rd Ascendancy (6 pts): Clear a 3-Floor Djinn Barya (ilvl 60+) in Sekhemas OR a 10-Room Inscribed Ultimatum (ilvl 75+) in Trial of Chaos.',
      '4th Ascendancy (8 pts): Defeat Zarokh on Floor 4 of Sekhemas (ilvl 75+ Barya) OR defeat The Trialmaster after Room 10 of Trial of Chaos with all 3 Fates.',
    ],
  },
  {
    id: 'guide-atlas-waystones',
    name: 'Endgame Atlas, Towers & Waystone Sustain Guide',
    category: 'Guide & Mechanic',
    subtitle: 'Endgame Progression & Juicing',
    location: 'Ziggurat Refuge / Hideout Map Device',
    reward: 'Atlas Passive Skill Points & T15/T16 Waystone Sustain',
    tags: ['guide', 'endgame', 'atlas', 'waystones', 'towers', 'tablets', 'sustain', 'citadels', 'juicing'],
    wikiTitle: 'Atlas of Worlds',
    summary: 'How to sustain high-tier Waystones, juice overlapping Towers with Precursor Tablets, and hunt Citadels.',
    guideSteps: [
      'Always roll Waystones with Orb of Alchemy / Exalted Orbs for higher Waystone Drop Chance and Item Rarity — use Ctrl+R in PoEToolkit to filter out lethal mods!',
      'Run your highest Waystone Drop Chance maps on Boss nodes (map bosses have guaranteed Waystone drops).',
      'Clear Lost Towers first and socket Precursor Tablets with Quantity/Rarity/Breach/Ritual so overlapping tower radii stack bonuses on adjacent maps.',
      'Combine 3 lower-tier Waystones in the Reforging Bench to upgrade them by +1 Tier.',
    ],
  },
  {
    id: 'guide-sekhemas',
    name: 'Trial of the Sekhemas & Honour Guide',
    category: 'Guide & Mechanic',
    subtitle: 'Relic Setup & Room Priority Tips',
    location: 'Act 2 — Trial of the Sekhemas',
    tags: ['guide', 'sekhemas', 'honour', 'relics', 'boons', 'afflictions', 'barya', 'ascendancy'],
    wikiTitle: 'Trial of the Sekhemas',
    summary: 'Survive 3- and 4-floor Sekhemas runs cleanly by capping Honour Resistance and avoiding run-ending Afflictions.',
    guideSteps: [
      'Prioritize Relics with Honour Resistance (cap at 75%!) and Maximum Honour — this cuts Honour loss by 4×.',
      'Never pick Afflictions that hide room types ("You are not always taken to the room you select") or remove your Evasion/Armour/ES.',
      'Farm Sacred Water early and path toward Merchant rooms to buy Movement Speed, +Damage, and Max Honour Boons.',
    ],
  },
  {
    id: 'guide-crafting-poe2',
    name: 'PoE 2 Crafting Quick Guide (Essences, Omens & Runes)',
    category: 'Guide & Mechanic',
    subtitle: 'Core PoE 2 Crafting Flow',
    location: 'Hideout / Craft of Exile 2',
    tags: ['guide', 'crafting', 'essences', 'omens', 'runes', 'exalted', 'chaos', 'whittling', 'salvage'],
    wikiTitle: 'Crafting',
    summary: 'Key PoE 2 crafting mechanics: targeted Essences, Ritual Omens, Runes/Soul Cores, and Reforging.',
    guideSteps: [
      'Basic progression: Normal base → Orb of Transmutation / Essence → Augmentation → Regal / Greater Essence → Exalted Orbs.',
      'Use Ritual Omens (Omen of Whittling removes the lowest item-level mod with a Chaos Orb; Sinistral/Dextral Omens target Prefixes or Suffixes specifically).',
      'Use Artificer’s Orbs to add Rune sockets and socket Runes or Soul Cores to fix Resistances, Physical Damage, or Spirit.',
      'Use the Reforging Bench (3-to-1) on bricked rare bases of the same base type to roll a fresh item.',
    ],
  },

  // ======================== CURRENCIES, RUNES, OMENS & ITEMS ========================
  { id: 'cur-divine', name: 'Divine Orb', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'reroll', 'trade', 'high value'], stashRegex: '"divine orb"', tradeable: true, summary: 'Randomises the numeric values of random modifiers on an item.' },
  { id: 'cur-exalted', name: 'Exalted Orb', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'craft', 'add mod', 'trade'], stashRegex: '"exalted orb"', tradeable: true, summary: 'Augments a Rare item with a new random modifier.' },
  { id: 'cur-chaos', name: 'Chaos Orb', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'craft', 'replace mod'], stashRegex: '"chaos orb"', tradeable: true, summary: 'Removes a random modifier and augments a Rare item with a new random modifier.' },
  { id: 'cur-annul', name: 'Orb of Annulment', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'craft', 'remove mod'], stashRegex: '"annulment"', tradeable: true, summary: 'Removes a random modifier from an item.' },
  { id: 'cur-chance', name: 'Orb of Chance', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'unique', 'gamble'], stashRegex: '"orb of chance"', tradeable: true, summary: 'Unpredictably upgrades a Normal item into a Unique or destroys it.' },
  { id: 'cur-vaal', name: 'Vaal Orb', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'corrupt', 'implicit'], stashRegex: '"vaal orb"', tradeable: true, summary: 'Corrupts an item, modifying it unpredictably.' },
  { id: 'cur-alchemy', name: 'Orb of Alchemy', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'rare', 'waystone'], stashRegex: '"alchemy"', tradeable: true, summary: 'Upgrades a Normal item to a Rare item with 4 modifiers.' },
  { id: 'cur-regal', name: 'Regal Orb', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'magic', 'rare'], stashRegex: '"regal orb"', tradeable: true, summary: 'Upgrades a Magic item to a Rare item, adding one modifier.' },
  { id: 'cur-perfect-jeweller', name: "Perfect Jeweller's Orb", category: 'Currency', subtitle: 'Gem Socket Currency', tags: ['currency', 'gem', '6-link', 'sockets'], stashRegex: '"perfect jeweller"', tradeable: true, summary: 'Sets a Skill Gem to 5 Support Gem sockets.' },
  { id: 'cur-greater-jeweller', name: "Greater Jeweller's Orb", category: 'Currency', subtitle: 'Gem Socket Currency', tags: ['currency', 'gem', '5-link', 'sockets'], stashRegex: '"greater jeweller"', tradeable: true, summary: 'Sets a Skill Gem to 4 Support Gem sockets.' },
  { id: 'cur-mirror', name: 'Mirror of Kalandra', category: 'Currency', subtitle: 'Stackable Currency', tags: ['currency', 'mirror', 'chase'], stashRegex: '"mirror of kalandra"', tradeable: true, summary: 'Creates a mirrored copy of a non-unique, non-corrupted item.' },

  { id: 'rune-iron', name: 'Iron Rune', category: 'Rune', subtitle: 'Socketable Rune', tags: ['rune', 'physical', 'armour', 'evasion', 'es'], stashRegex: '"iron rune"', tradeable: true, summary: 'Weapon: 20% increased Physical Damage | Armour: 20% increased Armour/Evasion/ES.' },
  { id: 'rune-storm', name: 'Storm Rune', category: 'Rune', subtitle: 'Socketable Rune', tags: ['rune', 'lightning', 'resistance'], stashRegex: '"storm rune"', tradeable: true, summary: 'Weapon: Adds Lightning Damage | Armour: +12% to Lightning Resistance.' },
  { id: 'rune-glacial', name: 'Glacial Rune', category: 'Rune', subtitle: 'Socketable Rune', tags: ['rune', 'cold', 'resistance'], stashRegex: '"glacial rune"', tradeable: true, summary: 'Weapon: Adds Cold Damage | Armour: +12% to Cold Resistance.' },
  { id: 'rune-desert', name: 'Desert Rune', category: 'Rune', subtitle: 'Socketable Rune', tags: ['rune', 'fire', 'resistance'], stashRegex: '"desert rune"', tradeable: true, summary: 'Weapon: Adds Fire Damage | Armour: +12% to Fire Resistance.' },
  { id: 'sc-azcapa', name: 'Soul Core of Azcapa', category: 'Soul Core', subtitle: 'Trial of Chaos Socketable', tags: ['soul core', 'spirit', 'rarity', 'mf'], stashRegex: '"azcapa"', tradeable: true, summary: 'Martial Weapon: +15 Spirit | Armour: 10% increased Rarity of Items found.' },
  { id: 'sc-citaqualotl', name: 'Soul Core of Citaqualotl', category: 'Soul Core', subtitle: 'Trial of Chaos Socketable', tags: ['soul core', 'elemental', 'resistance'], stashRegex: '"citaqualotl"', tradeable: true, summary: 'Weapon: 30% increased Elemental Damage | Armour: +5% to all Elemental Resistances.' },
  { id: 'sc-zalatl', name: 'Soul Core of Zalatl', category: 'Soul Core', subtitle: 'Trial of Chaos Socketable', tags: ['soul core', 'mana', 'recover'], stashRegex: '"zalatl"', tradeable: true, summary: 'Weapon: Recover 2% Mana on Kill | Armour: 2% increased maximum Mana.' },

  { id: 'omen-whittling', name: 'Omen of Whittling', category: 'Omen', subtitle: 'Ritual Crafting Omen', tags: ['omen', 'chaos', 'craft', 'lowest tier'], stashRegex: '"whittling"', tradeable: true, summary: 'While in inventory, your next Chaos Orb removes the lowest item-level modifier.' },
  { id: 'omen-sinistral-annul', name: 'Omen of Sinistral Annulment', category: 'Omen', subtitle: 'Ritual Crafting Omen', tags: ['omen', 'annul', 'prefix', 'craft'], stashRegex: '"sinistral annul"', tradeable: true, summary: 'While in inventory, your next Orb of Annulment removes only a Prefix modifier.' },
  { id: 'omen-dextral-annul', name: 'Omen of Dextral Annulment', category: 'Omen', subtitle: 'Ritual Crafting Omen', tags: ['omen', 'annul', 'suffix', 'craft'], stashRegex: '"dextral annul"', tradeable: true, summary: 'While in inventory, your next Orb of Annulment removes only a Suffix modifier.' },
  { id: 'omen-sinistral-exalt', name: 'Omen of Sinistral Exaltation', category: 'Omen', subtitle: 'Ritual Crafting Omen', tags: ['omen', 'exalt', 'prefix', 'craft'], stashRegex: '"sinistral exalt"', tradeable: true, summary: 'While in inventory, your next Exalted Orb adds only a Prefix modifier.' },
  { id: 'omen-dextral-exalt', name: 'Omen of Dextral Exaltation', category: 'Omen', subtitle: 'Ritual Crafting Omen', tags: ['omen', 'exalt', 'suffix', 'craft'], stashRegex: '"dextral exalt"', tradeable: true, summary: 'While in inventory, your next Exalted Orb adds only a Suffix modifier.' },
  { id: 'omen-corruption', name: 'Omen of Corruption', category: 'Omen', subtitle: 'Ritual Crafting Omen', tags: ['omen', 'vaal', 'corrupt'], stashRegex: '"omen of corruption"', tradeable: true, summary: 'Removes the "no change" outcome from your next Vaal Orb.' },

  { id: 'ess-speed', name: 'Greater Essence of Haste', category: 'Essence', subtitle: 'Crafting Essence', tags: ['essence', 'speed', 'movement', 'attack'], stashRegex: '"essence of haste"', tradeable: true, summary: 'Upgrades a Magic item to Rare guaranteeing a Speed modifier.' },
  { id: 'ess-electric', name: 'Greater Essence of Electricity', category: 'Essence', subtitle: 'Crafting Essence', tags: ['essence', 'lightning', 'craft'], stashRegex: '"essence of electricity"', tradeable: true, summary: 'Upgrades a Magic item to Rare guaranteeing a Lightning modifier.' },
  { id: 'ess-body', name: 'Greater Essence of the Body', category: 'Essence', subtitle: 'Crafting Essence', tags: ['essence', 'life', 'craft'], stashRegex: '"essence of the body"', tradeable: true, summary: 'Upgrades a Magic item to Rare guaranteeing a Life modifier.' },

  { id: 'uniq-ingenuity', name: 'Ingenuity', category: 'Unique', subtitle: 'Utility Belt', tags: ['unique', 'belt', 'rings', 'chase'], stashRegex: '"ingenuity"', tradeable: true, summary: '40–80% increased bonuses gained from Equipped Rings.' },
  { id: 'uniq-astramentis', name: 'Astramentis', category: 'Unique', subtitle: 'Stellar Amulet', tags: ['unique', 'amulet', 'attributes', 'stat stack'], stashRegex: '"astramentis"', tradeable: true, summary: 'Massive + to all Attributes for attribute-stacking builds.' },
  { id: 'uniq-headhunter', name: 'Headhunter', category: 'Unique', subtitle: 'Heavy Belt', tags: ['unique', 'belt', 'rare monsters', 'chase'], stashRegex: '"headhunter"', tradeable: true, summary: 'Steals modifiers from slain Rare monsters for 60 seconds.' },
  { id: 'uniq-dream-fragments', name: 'Dream Fragments', category: 'Unique', subtitle: 'Sapphire Ring', tags: ['unique', 'ring', 'mana', 'freeze', 'archmage'], stashRegex: '"dream fragments"', tradeable: true, summary: '20% increased Maximum Mana, Mana Regeneration, and Cannot be Chilled/Frozen.' },
  { id: 'uniq-howa', name: 'Hand of Wisdom and Action', category: 'Unique', subtitle: 'Furtive Wraps', tags: ['unique', 'gloves', 'int', 'dex', 'lightning', 'howa'], stashRegex: '"hand of wisdom"', tradeable: true, summary: 'Adds Lightning Damage per Intelligence and Attack Speed per Dexterity.' },
  { id: 'uniq-temporalis', name: 'Temporalis', category: 'Unique', subtitle: 'Silk Robe', tags: ['unique', 'body armour', 'cooldown', 'chase'], stashRegex: '"temporalis"', tradeable: true, summary: 'Reduces skill cooldowns dramatically for blink/burst builds.' },
  { id: 'uniq-pillar', name: 'Pillar of the Caged God', category: 'Unique', subtitle: 'Long Quarterstaff', tags: ['unique', 'quarterstaff', 'attributes', 'stat stack'], stashRegex: '"pillar of the caged"', tradeable: true, summary: 'Scales AoE, Attack Speed, and Weapon Damage from Intelligence, Dexterity, and Strength.' },

  { id: 'base-dualstring', name: 'Dualstring Bow', category: 'Base Type', subtitle: 'Bow Base', tags: ['bow', 'arrow', 'base', 'craft'], stashRegex: '"dualstring bow"', tradeable: true, summary: 'Implicit: Bow Attacks fire an additional Arrow.' },
  { id: 'base-rattling-sceptre', name: 'Rattling Sceptre', category: 'Base Type', subtitle: 'Sceptre Base', tags: ['sceptre', 'minion', 'skeleton', 'spirit', 'base'], stashRegex: '"rattling sceptre"', tradeable: true, summary: 'Grants Skeletal Warrior skill and base Spirit for minion/aura builds.' },
  { id: 'base-stellar-amulet', name: 'Stellar Amulet', category: 'Base Type', subtitle: 'Amulet Base (Chance Target)', tags: ['amulet', 'attributes', 'astramentis', 'chance'], stashRegex: '"stellar amulet"', tradeable: true, summary: 'Implicit: +5–7 to all Attributes. Popular Orb of Chance target for Astramentis.' },
  { id: 'base-heavy-belt', name: 'Heavy Belt', category: 'Base Type', subtitle: 'Belt Base (Chance Target)', tags: ['belt', 'strength', 'headhunter', 'chance'], stashRegex: '"heavy belt"', tradeable: true, summary: 'Implicit: +20–30 to Strength. Popular Orb of Chance target for Headhunter.' },
  { id: 'base-breach-ring', name: 'Breach Ring', category: 'Base Type', subtitle: 'Ring Base (50% Max Quality)', tags: ['ring', 'breach', 'catalyst', 'craft'], stashRegex: '"breach ring"', tradeable: true, summary: 'Maximum Quality is 50%, enabling massive Catalyst scaling.' },
  { id: 'base-waystone-15', name: 'Waystone (Tier 15)', category: 'Waystone / Tablet', subtitle: 'Endgame Atlas Map', tags: ['waystone', 'map', 't15', 'endgame'], stashRegex: '"tier: 15"', tradeable: true, summary: 'Endgame Atlas Waystone (Area Level 79 base).' },
  { id: 'base-breach-tablet', name: 'Breach Precursor Tablet', category: 'Waystone / Tablet', subtitle: 'Precursor Tablet', tags: ['tablet', 'breach', 'tower', 'atlas'], stashRegex: '"breach precursor"', tradeable: true, summary: 'Adds Breach encounters and bonus map modifiers to surrounding Atlas maps.' },
];

/**
 * Searches the offline codex by name, tags, location, and summary.
 *
 * With an empty query, returns quests, bosses, and guides first (browse mode).
 *
 * @param query - Search text (whitespace-separated terms).
 * @param options - League for trade links, optional category filter, optional price lookup
 *   (usually `PoeNinjaEconomyService.lookupByName`), and a result limit (default 30).
 * @returns Matches with links, best first.
 */
export function searchCodex(
  query: string,
  options: {
    league: string;
    category?: CodexCategory | 'All';
    priceLookup?: (name: string) => EconomyPriceEntry | undefined;
    limit?: number;
  },
): CodexSearchResult[] {
  const q = query.trim().toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);
  const limit = options.limit ?? 30;
  const results: CodexSearchResult[] = [];

  for (const entry of POE2_CODEX_CATALOG) {
    if (options.category && options.category !== 'All' && entry.category !== options.category) {
      continue;
    }

    let score = 0;
    if (!q) {
      // Surface Quests, Bosses & Guides cleanly at the top when browsing All
      score =
        entry.category === 'Quest & Bonus'
          ? 12
          : entry.category === 'Boss'
            ? 11
            : entry.category === 'Guide & Mechanic'
              ? 10
              : 5;
    } else {
      const nameLower = entry.name.toLowerCase();
      const haystack = [
        entry.name,
        entry.subtitle,
        entry.category,
        entry.location ?? '',
        entry.reward ?? '',
        entry.summary,
        ...entry.tags,
        ...(entry.guideSteps ?? []),
      ]
        .join(' ')
        .toLowerCase();

      if (nameLower === q) score = 120;
      else if (nameLower.startsWith(q)) score = 95;
      else if (nameLower.includes(q)) score = 80;
      else if (entry.tags.some((t) => t.toLowerCase().includes(q))) score = 60;
      else if (haystack.includes(q)) score = 45;
      else if (terms.length > 1 && terms.every((t) => haystack.includes(t))) {
        score = 50;
      }
    }

    if (score > 0) {
      const lookupTerm = entry.wikiTitle ?? entry.name;
      results.push({
        ...entry,
        score,
        price: entry.tradeable ? options.priceLookup?.(entry.name) : undefined,
        links: {
          poe2WikiUrl: buildPoe2WikiUrl(lookupTerm),
          poe2dbUrl: entry.tradeable ? buildPoe2DbUrl(entry.name) : buildPoe2DbSearchUrl(lookupTerm),
          maxrollSearchUrl: buildMaxrollGuideSearchUrl(lookupTerm),
          mobalyticsSearchUrl: buildMobalyticsGuideSearchUrl(lookupTerm),
          ...(entry.tradeable
            ? { tradeSearchUrl: buildTrade2BrowserUrl(options.league, { term: entry.name }) }
            : {}),
        },
      });
    }
  }

  return results
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit);
}
