import { describe, expect, it } from 'vitest';
import {
  exportPobBuildStagesToInGameJson,
  exportPobBuildToInGameJson,
  formatItemAdditionalTextMarkup,
  importInGameBuildJsonToPob,
  POB_INGAME_BUILD_MAX_BYTES,
  resolvePobBuildStages,
  sanitizeInGameBuildFilename,
  sanitizeInGameMarkupText,
  stripInGameMarkupTags,
  type InGameBuildCodecContext,
} from './ingame-build-codec.js';
import { PobBuildDocumentSchema, type PobBuildDocument, type PobTreeGraph, type PobPlannerCatalog } from './types.js';

function makeSampleTreeGraph(): PobTreeGraph {
  return {
    version: '1_0',
    runtimeVersion: '0.26.0',
    bounds: { minX: -100, maxX: 100, minY: -100, maxY: 100 },
    nodes: [
      {
        id: 10,
        stringId: 'warrior_start',
        name: 'Warrior Start',
        kind: 'class-start',
        x: 0,
        y: 0,
        group: 1,
        orbit: 0,
        orbitIndex: 0,
        stats: [],
        neighbors: [11],
        classStartIndex: 4,
      },
      {
        id: 11,
        stringId: 'strength89',
        name: 'Strength',
        kind: 'attribute',
        x: 10,
        y: 0,
        group: 1,
        orbit: 1,
        orbitIndex: 0,
        stats: ['+5 to any Attribute'],
        neighbors: [10, 12, 13],
        isAttributeChoice: true,
      },
      {
        id: 12,
        stringId: 'weapon_damage_notable_1',
        name: 'Crushing Blows',
        kind: 'notable',
        x: 20,
        y: 0,
        group: 1,
        orbit: 1,
        orbitIndex: 1,
        stats: ['25% increased Physical Damage'],
        neighbors: [11],
      },
      {
        id: 13,
        stringId: 'weapon_swap_node_2',
        name: 'Shield Mastery',
        kind: 'normal',
        x: 20,
        y: 10,
        group: 1,
        orbit: 1,
        orbitIndex: 2,
        stats: ['+5% Block Chance'],
        neighbors: [11],
      },
      {
        id: 50,
        stringId: 'AscendancyWarrior1Notable4',
        name: 'Hulking Form',
        kind: 'ascendancy',
        x: -50,
        y: -50,
        group: 2,
        orbit: 1,
        orbitIndex: 0,
        stats: ['50% increased effect of Small Passive Skills'],
        neighbors: [],
        ascendancyName: 'Titan',
      },
    ],
    edges: [],
    classes: [
      {
        id: 4,
        name: 'Warrior',
        startNodeId: 10,
        ascendancies: [
          { id: 1, name: 'Titan', internalId: 'Warrior1', startNodeId: 50 },
          { id: 2, name: 'Warbringer', internalId: 'Warrior2' },
        ],
      },
    ],
  };
}

function makeSampleCatalog(): PobPlannerCatalog {
  return {
    runtimeVersion: '0.26.0',
    gems: [
      {
        gemId: 'Metadata/Items/Gems/SkillGemEarthquake',
        gameId: 'Metadata/Items/Gems/SkillGemEarthquake',
        name: 'Earthquake',
        variantId: 'Earthquake',
        grantedEffectId: 'EarthquakePlayer',
        isSupport: false,
        isMeta: false,
      },
      {
        gemId: 'Metadata/Items/Gems/SkillGemRollingSlam',
        gameId: 'Metadata/Items/Gems/SkillGemRollingSlam',
        name: 'Rolling Slam',
        variantId: 'RollingSlam',
        grantedEffectId: 'RollingSlamPlayer',
        isSupport: false,
        isMeta: false,
      },
      {
        // Real upstream mismatch: gemId !== gameId
        gemId: 'Metadata/Items/Gems/SkillGemCompressedDurationSupport',
        gameId: 'Metadata/Items/Gems/SupportGemFastForward',
        name: 'Compressed Duration I',
        variantId: 'CompressedDurationSupport',
        grantedEffectId: 'CompressedDurationSupportPlayer',
        isSupport: true,
        isMeta: false,
      },
      {
        gemId: 'Metadata/Items/Gems/SkillGemBrutalitySupport',
        gameId: 'Metadata/Items/Gems/SupportGemBrutality',
        name: 'Brutality',
        variantId: 'BrutalitySupport',
        grantedEffectId: 'BrutalitySupportPlayer',
        isSupport: true,
        isMeta: false,
      },
      {
        gemId: 'Metadata/Items/Gems/SkillGemBlasphemy',
        gameId: 'Metadata/Items/Gems/MetaGemBlasphemy',
        name: 'Blasphemy',
        variantId: 'Blasphemy',
        grantedEffectId: 'BlasphemyPlayer',
        isSupport: false,
        isMeta: true,
      },
    ],
    uniques: [
      {
        name: "Kalandra's Touch",
        baseType: 'Gold Ring',
        rawText: "Rarity: Unique\nKalandra's Touch\nGold Ring\nImplicits: 1\n10% increased Rarity of Items found\nReflects your other Ring",
      },
    ],
  };
}

function makeSampleBuild(): PobBuildDocument {
  return PobBuildDocumentSchema.parse({
    id: 'build-1',
    name: 'Slam Titan',
    className: 'Warrior',
    ascendancyName: 'Titan',
    level: 88,
    notes: 'Use Earthquake for bosses.',
    sourceUrl: 'https://pobb.in/AbCd1234',
    mainSocketGroup: 1,
    activeSpecIndex: 1,
    activeItemSetId: 2,
    activeSkillSetId: 2,
    treeSpecs: [
      {
        title: 'Act 1',
        treeVersion: '1_0',
        classId: 4,
        ascendClassId: 0,
        nodes: [10, 11],
        plannedNodes: [],
        weaponSet1Nodes: [],
        weaponSet2Nodes: [],
        sockets: {},
        attributeChoices: { '11': 'str' },
      },
      {
        title: 'Endgame',
        treeVersion: '1_0',
        classId: 4,
        ascendClassId: 1,
        nodes: [10, 11, 12, 13, 50],
        plannedNodes: [],
        weaponSet1Nodes: [12],
        weaponSet2Nodes: [13],
        sockets: {},
        attributeChoices: { '11': 'str' },
      },
    ],
    items: [
      {
        id: 1,
        name: 'Doom Crusher',
        baseType: 'Cultist Greathammer',
        rarity: 'Rare',
        rawText: [
          'Rarity: Rare',
          'Doom Crusher',
          'Cultist Greathammer',
          'Item Level: 82',
          'Implicits: 1',
          '{enchant}15% increased Physical Damage',
          '{range:0.5}+120 to Maximum Life {crafted}',
          '180% increased Physical Damage',
        ].join('\n'),
      },
      {
        id: 2,
        name: "Kalandra's Touch",
        baseType: 'Gold Ring',
        rarity: 'Unique',
        rawText: "Rarity: Unique\nKalandra's Touch\nGold Ring\nImplicits: 0\nReflects your other Ring",
      },
      {
        id: 3,
        name: 'Starter Hammer',
        baseType: 'Felled Greatclub',
        rarity: 'Magic',
        rawText: 'Rarity: Magic\nStarter Hammer\nFelled Greatclub\nImplicits: 0\n+15% increased Physical Damage',
      },
    ],
    itemSets: [
      { id: 1, title: 'Act 1', slots: { 'Weapon 1': 3 } },
      { id: 2, title: 'Endgame', slots: { 'Weapon 1': 1, 'Ring 1': 2 } },
    ],
    skillGroups: [
      {
        label: 'Main',
        slot: 'Weapon 1',
        enabled: true,
        includeInFullDps: true,
        mainActiveSkill: 1,
        gems: [
          {
            nameSpec: 'Earthquake',
            gemId: 'Metadata/Items/Gems/SkillGemEarthquake',
            level: 20,
            quality: 20,
            enabled: true,
            count: 1,
          },
          {
            nameSpec: 'Compressed Duration I',
            gemId: 'Metadata/Items/Gems/SkillGemCompressedDurationSupport',
            level: 1,
            quality: 0,
            enabled: true,
            count: 1,
          },
          {
            nameSpec: 'Brutality',
            level: 20,
            quality: 10,
            enabled: true,
            count: 1,
          },
        ],
      },
      {
        label: 'Meta Aura',
        slot: '',
        enabled: true,
        includeInFullDps: false,
        mainActiveSkill: 1,
        gems: [{ nameSpec: 'Blasphemy', level: 18, quality: 0, enabled: true, count: 1 }],
      },
    ],
    skillSets: [
      {
        id: 1,
        title: 'Act 1',
        skillGroups: [
          {
            label: 'Leveling',
            slot: '',
            enabled: true,
            includeInFullDps: true,
            mainActiveSkill: 1,
            gems: [{ nameSpec: 'Rolling Slam', level: 4, quality: 0, enabled: true, count: 1 }],
          },
        ],
      },
      {
        id: 2,
        title: 'Endgame',
        skillGroups: [],
      },
    ],
    config: { enemyIsBoss: 'None', entries: {} },
    passthroughXml: [],
    createdAtMs: 1000,
    updatedAtMs: 2000,
  });
}

describe('PoE 2 native in-game Build Planner (.build) codec', () => {
  const ctx: InGameBuildCodecContext = {
    treeGraph: makeSampleTreeGraph(),
    catalog: makeSampleCatalog(),
  };

  it('sanitizes filenames against traversal, invalid characters, and Windows reserved device names', () => {
    expect(sanitizeInGameBuildFilename('Slam Titan / Act 1: Boss?')).toBe('Slam Titan - Act 1- Boss.build');
    expect(sanitizeInGameBuildFilename('..\\..\\evil.build')).toBe('evil.build');
    expect(sanitizeInGameBuildFilename('CON')).toBe('CON-build.build');
    expect(sanitizeInGameBuildFilename('nul.build')).toBe('nul-build.build');
    expect(sanitizeInGameBuildFilename('   ...   ')).toBe('PoE2 Build.build');
  });

  it('sanitizes and strips PoE 2 inline markup cleanly', () => {
    expect(sanitizeInGameMarkupText('{crafted} +50 Life')).toBe('crafted +50 Life');
    expect(stripInGameMarkupTags('<yellow>{<b>{Doom Crusher}}')).toBe('Doom Crusher');
    expect(stripInGameMarkupTags('<rgb(255, 100, 0)>{+10 Fire}')).toBe('+10 Fire');
    const rare = makeSampleBuild().items[0];
    const markup = formatItemAdditionalTextMarkup(rare);
    expect(markup).toContain('<yellow>{<b>{Doom Crusher\nCultist Greathammer}}');
    expect(markup).toContain('<silver>{<i>{15% increased Physical Damage}}');
    expect(markup).toContain('<blue>{+120 to Maximum Life}');
    expect(markup).toContain('<blue>{180% increased Physical Damage}');
  });

  it('exports a PoB build stage with stringId passives, WeaponSets, gameId gems, Uniques, rare markup, and meta-gem warning', () => {
    const doc = makeSampleBuild();
    const exported = exportPobBuildToInGameJson(doc, ctx, { author: 'Exile' });

    expect(exported.build.name).toBe('Slam Titan');
    expect(exported.build.author).toBe('Exile');
    expect(exported.build.link).toBe('https://pobb.in/AbCd1234');
    expect(exported.build.description).toBe('Use Earthquake for bosses.');
    expect(exported.build.ascendancy).toBe('Warrior1');
    expect(exported.suggestedFilename).toBe('Slam Titan.build');

    // Passives map numeric IDs -> PassiveSkills stringIds and preserve weapon sets
    expect(exported.build.passives).toEqual([
      { id: 'warrior_start', weapon_set: 0 },
      { id: 'strength89', weapon_set: 0, additional_text: '+5 Strength' },
      { id: 'weapon_damage_notable_1', weapon_set: 1 },
      { id: 'weapon_swap_node_2', weapon_set: 2 },
      { id: 'AscendancyWarrior1Notable4', weapon_set: 0 },
    ]);

    // Skills resolve gemId != gameId (`SupportGemFastForward`), keep bare shorthand for Lv1/0Q support, skip meta gem
    expect(exported.build.skills).toEqual([
      {
        id: 'Metadata/Items/Gems/SkillGemEarthquake',
        additional_text: 'Level 20, 20% Quality',
        support_skills: [
          'Metadata/Items/Gems/SupportGemFastForward',
          { id: 'Metadata/Items/Gems/SupportGemBrutality', additional_text: 'Level 20, 10% Quality' },
        ],
      },
    ]);
    expect(exported.warnings.some((w) => w.includes('Blasphemy') && w.includes('meta gem'))).toBe(true);

    // Inventory slots: Unique uses unique_name; Rare uses GGG markup additional_text
    const weapon = exported.build.inventory_slots?.find((s) => s.inventory_id === 'Weapon1');
    const ring = exported.build.inventory_slots?.find((s) => s.inventory_id === 'Ring1');
    expect(weapon?.unique_name).toBeUndefined();
    expect(weapon?.additional_text).toContain('<yellow>{<b>{Doom Crusher');
    expect(ring).toEqual({
      inventory_id: 'Ring1',
      slot_x: 0,
      slot_y: 0,
      unique_name: "Kalandra's Touch",
    });
  });

  it('exports EVERY stage of a multi-stage PoB build paired with its own SkillSet and ItemSet', () => {
    const doc = makeSampleBuild();
    const stages = resolvePobBuildStages(doc);
    expect(stages).toHaveLength(2);
    expect(stages[0].stageTitle).toBe('Act 1');
    expect(stages[0].skillGroups[0].gems[0].nameSpec).toBe('Rolling Slam');
    expect(stages[0].itemSet?.title).toBe('Act 1');

    const exportedStages = exportPobBuildStagesToInGameJson(doc, ctx);
    expect(exportedStages).toHaveLength(2);
    expect(exportedStages[0].suggestedFilename).toBe('Slam Titan - Act 1.build');
    expect(exportedStages[0].build.name).toBe('Slam Titan - Act 1');
    expect(exportedStages[0].build.skills?.[0]).toMatchObject({
      id: 'Metadata/Items/Gems/SkillGemRollingSlam',
      additional_text: 'Level 4',
    });
    expect(exportedStages[0].build.inventory_slots?.[0]?.additional_text).toContain('Starter Hammer');

    expect(exportedStages[1].suggestedFilename).toBe('Slam Titan - Endgame.build');
    expect(exportedStages[1].build.ascendancy).toBe('Warrior1');
    expect(exportedStages[1].build.skills?.[0]).toMatchObject({
      id: 'Metadata/Items/Gems/SkillGemEarthquake',
    });

    // Duplicate stage titles receive deduplicated filenames so they never overwrite one another
    const dupDoc = {
      ...doc,
      treeSpecs: [
        { ...doc.treeSpecs[0], title: 'Maps' },
        { ...doc.treeSpecs[1], title: 'Maps' },
      ],
    };
    const dupExports = exportPobBuildStagesToInGameJson(dupDoc, ctx);
    expect(dupExports.map((e) => e.suggestedFilename)).toEqual([
      'Slam Titan - Maps.build',
      'Slam Titan - Maps (2).build',
    ]);
  });

  it('round-trips exported .build JSON back into a PobBuildDocument with Uniques, WeaponSets, and gem metadata', () => {
    const exported = exportPobBuildToInGameJson(makeSampleBuild(), ctx, { author: 'Exile' });
    const imported = importInGameBuildJsonToPob(exported.json, ctx, { id: 'imp-1', nowMs: 9999 });

    expect(imported.warnings).toEqual([]);
    expect(imported.doc.id).toBe('imp-1');
    expect(imported.doc.name).toBe('Slam Titan');
    expect(imported.doc.className).toBe('Warrior');
    expect(imported.doc.ascendancyName).toBe('Titan');
    expect(imported.doc.sourceUrl).toBe('https://pobb.in/AbCd1234');
    expect(imported.doc.notes).toContain('Author: Exile');
    expect(imported.doc.notes).toContain('Use Earthquake for bosses.');

    const spec = imported.doc.treeSpecs[0];
    expect(spec.classId).toBe(4);
    expect(spec.ascendClassId).toBe(1);
    expect(spec.nodes).toEqual(expect.arrayContaining([10, 11, 12, 13, 50]));
    expect(spec.weaponSet1Nodes).toEqual([12]);
    expect(spec.weaponSet2Nodes).toEqual([13]);

    expect(imported.doc.skillGroups).toHaveLength(1);
    expect(imported.doc.skillGroups[0].gems[0]).toMatchObject({
      nameSpec: 'Earthquake',
      gemId: 'Metadata/Items/Gems/SkillGemEarthquake',
      level: 20,
      quality: 20,
    });
    expect(imported.doc.skillGroups[0].gems[1]).toMatchObject({
      nameSpec: 'Compressed Duration I',
      gemId: 'Metadata/Items/Gems/SkillGemCompressedDurationSupport',
      level: 1,
      quality: 0,
    });
    expect(imported.doc.skillGroups[0].gems[2]).toMatchObject({
      nameSpec: 'Brutality',
      level: 20,
      quality: 10,
    });

    // Unique item hydrated with full upstream template text!
    const ringId = imported.doc.itemSets[0].slots['Ring 1'];
    const ringItem = imported.doc.items.find((i) => i.id === ringId);
    expect(ringItem?.rarity).toBe('Unique');
    expect(ringItem?.rawText).toContain('Reflects your other Ring');
  });

  it('imports community .build shorthand forms, Flask2 compatibility, progressive level_interval stages, and warns on unknown IDs', () => {
    const communityJson = JSON.stringify({
      name: 'Maxroll Guide',
      ascendancy: 'Warrior1',
      passives: [
        'warrior_start',
        { id: 'strength89', level_interval: [1, 20] },
        { id: 'weapon_damage_notable_1', level_interval: [1, 80] },
        { id: 'nonexistent_passive_999', level_interval: [20, 80] },
      ],
      skills: [
        'Metadata/Items/Gems/SkillGemEarthquake',
        {
          id: 'Metadata/Items/Gems/SkillGemFutureSkill',
          support_skills: ['Metadata/Items/Gems/SupportGemFutureSupport'],
        },
      ],
      inventory_slots: [
        { inventory_id: 'Flask2', additional_text: '<blue>{<b>{Colossal Mana Flask}}' },
        { inventory_id: 'Ring2', unique_name: 'Unknown Future Unique' },
        { inventory_id: 'MysterySlot99', additional_text: 'Ignore me' },
      ],
    });

    const imported = importInGameBuildJsonToPob(communityJson, ctx, { nowMs: 5000 });
    expect(imported.doc.level).toBe(80);
    // Two distinct level_interval upper bounds (20 and 80) create 2 progressive specs, highest active
    expect(imported.doc.treeSpecs).toHaveLength(2);
    expect(imported.doc.treeSpecs[0].title).toBe('Level 20');
    expect(imported.doc.treeSpecs[1].title).toBe('Level 80');
    expect(imported.doc.activeSpecIndex).toBe(1);
    expect(imported.doc.itemSets[0].slots['Flask 2']).toBeDefined();
    expect(imported.doc.skillGroups[1].gems[0].nameSpec).toBe('Future Skill');
    expect(imported.doc.skillGroups[1].gems[1].nameSpec).toBe('Future Support');
    expect(imported.warnings.length).toBeGreaterThanOrEqual(4);
  });

  it('warns cleanly when exporting without treeGraph / on legacy tree without stringIds / unmapped gems', () => {
    const doc = makeSampleBuild();
    const noGraph = exportPobBuildToInGameJson(doc, {});
    expect(noGraph.warnings.some((w) => w.includes('Passive tree data was not loaded'))).toBe(true);
    expect(noGraph.warnings.some((w) => w.includes('Could not map'))).toBe(true);

    const legacyGraph: PobTreeGraph = {
      ...makeSampleTreeGraph(),
      version: '0_3',
      nodes: makeSampleTreeGraph().nodes.map((n) => ({ ...n, stringId: undefined })),
    };
    const legacyRes = exportPobBuildToInGameJson(doc, { treeGraph: legacyGraph, catalog: makeSampleCatalog() });
    expect(legacyRes.warnings.some((w) => w.includes('does not provide GGG PassiveSkills string IDs'))).toBe(true);
  });

  it('enforces strict size caps and rejects malformed or invalid .build JSON inputs', () => {
    expect(() => importInGameBuildJsonToPob('', ctx)).toThrow(/empty/i);
    expect(() => importInGameBuildJsonToPob('{bad json', ctx)).toThrow(/Invalid \.build JSON/);
    expect(() => importInGameBuildJsonToPob('{}', ctx)).toThrow(/Invalid \.build file schema/);
    expect(() => importInGameBuildJsonToPob('{"name":""}', ctx)).toThrow(/Invalid \.build file schema/);
    expect(() =>
      importInGameBuildJsonToPob(' '.repeat(POB_INGAME_BUILD_MAX_BYTES + 16), ctx),
    ).toThrow(/too large/i);
  });

  it('covers export options, gem lookup fallbacks, attribute choices, and cluster/unmapped nodes', () => {
    const base = makeSampleBuild();
    const doc = PobBuildDocumentSchema.parse({
      ...base,
      ascendancyName: 'Titan',
      treeSpecs: [
        {
          ...base.treeSpecs[1],
          title: 'Stage A',
          ascendClassId: 0, // triggers fallback to doc.ascendancyName
          nodes: [10, 11, 12, 13, 50, 9999, 65536], // 9999 unmapped, 65536 cluster skipped
          attributeChoices: { '11': 'dex', '12': 'int' },
        },
      ],
      skillSets: undefined,
      skillGroups: [
        { label: 'Disabled', slot: '', enabled: false, includeInFullDps: false, mainActiveSkill: 1, gems: [] },
        {
          label: 'AllDisabledGems',
          slot: '',
          enabled: true,
          includeInFullDps: true,
          mainActiveSkill: 1,
          gems: [{ nameSpec: 'Earthquake', level: 20, quality: 0, enabled: false, count: 1 }],
        },
        {
          label: 'VariantAndSkillIdLookup',
          slot: 'Weapon 1',
          enabled: true,
          includeInFullDps: true,
          mainActiveSkill: 1,
          gems: [
            { nameSpec: 'UnknownAlias', variantId: 'RollingSlam', level: 18, quality: 0, enabled: true, count: 1 },
            { nameSpec: 'SupportBySkillId', skillId: 'BrutalitySupportPlayer', level: 1, quality: 0, enabled: true, count: 1 },
            { nameSpec: 'MissingSupport', gemId: 'Invalid', level: 1, quality: 0, enabled: true, count: 1 },
            { nameSpec: 'Blasphemy', level: 15, quality: 0, enabled: true, count: 1 },
          ],
        },
      ],
      itemSets: [
        {
          id: 2,
          title: 'Endgame',
          slots: { 'Weapon 1': 1, 'Ring 1': 2, UnknownSlot: 1, 'Ring 2': 999 },
        },
      ],
    });

    const exported = exportPobBuildToInGameJson(doc, ctx, {
      specIndex: 0,
      includeStageInName: true,
      nameOverride: 'Custom Slam',
      linkOverride: 'https://example.com/guide',
      levelInterval: [1, 90],
      includeUniqueAdditionalText: true,
    });

    expect(exported.build.name).toBe('Custom Slam - Stage A');
    expect(exported.build.link).toBe('https://example.com/guide');
    expect(exported.build.ascendancy).toBe('Warrior1');
    expect(exported.build.passives?.some((p) => typeof p === 'object' && p.additional_text === '+5 Dexterity')).toBe(true);
    expect(exported.build.passives?.some((p) => typeof p === 'object' && p.additional_text === '+5 Intelligence')).toBe(true);
    expect(exported.build.passives?.every((p) => typeof p === 'object' && Array.isArray(p.level_interval))).toBe(true);
    expect(exported.warnings.some((w) => w.includes('Skipped 1 passive node'))).toBe(true);
    expect(exported.warnings.some((w) => w.includes('Could not map'))).toBe(true);
    const ringSlot = exported.build.inventory_slots?.find((s) => s.inventory_id === 'Ring1');
    expect(ringSlot?.unique_name).toBe("Kalandra's Touch");
    expect(ringSlot?.additional_text).toBeTruthy();

    // Unknown ascendancy warning when doc has non-existent ascendancy
    const badAsc = exportPobBuildToInGameJson(
      PobBuildDocumentSchema.parse({ ...doc, ascendancyName: 'NonexistentAsc' }),
      ctx,
    );
    expect(badAsc.warnings.some((w) => w.includes('Could not map ascendancy'))).toBe(true);
  });

  it('imports single-number and 1-element level intervals, base-class ascendancy, rarity markup, and empty slots', () => {
    const raw = JSON.stringify({
      name: 'Edge Import',
      ascendancy: 'Warrior',
      passives: [
        { id: 'warrior_start', level_interval: 15 },
        { id: 'strength89', level_interval: [40] },
      ],
      skills: [
        {
          id: 'Metadata/Items/Gems/SkillGemEarthquake',
          level_interval: 45,
          additional_text: 'Level 19, 12% Quality',
          support_skills: [
            { id: 'Metadata/Items/Gems/SupportGemFastForward', additional_text: 'Level 5' },
          ],
        },
      ],
      inventory_slots: [
        { inventory_id: 'Helm1', unique_name: 'Custom Unique', additional_text: 'Custom Unique\nIron Crown\n+30 Life' },
        { inventory_id: 'Boots1', additional_text: '<white>{<b>{Rawhide Boots}}\n+10% Movement Speed' },
        { inventory_id: 'Gloves1', additional_text: '<unique>{<b>{Mystery Gloves}}\n+50 Armour' },
        { inventory_id: 'Belt1', additional_text: '   ' },
        { inventory_id: 'Amulet1' },
      ],
    });

    const res = importInGameBuildJsonToPob(raw, ctx, { nowMs: 1234 });
    expect(res.doc.className).toBe('Warrior');
    expect(res.doc.ascendancyName).toBe('None');
    expect(res.doc.level).toBe(45);
    expect(res.doc.skillGroups[0].gems[0]).toMatchObject({ level: 19, quality: 12 });
    expect(res.doc.skillGroups[0].gems[1]).toMatchObject({ level: 5, quality: 0 });
    expect(res.doc.items.find((i) => i.name === 'Rawhide Boots')?.rarity).toBe('Normal');
    expect(res.doc.items.find((i) => i.name === 'Mystery Gloves')?.rarity).toBe('Unique');

    // Unknown ascendancy warning on import
    const unknownAsc = importInGameBuildJsonToPob(
      JSON.stringify({ name: 'Bad Asc', ascendancy: 'UnknownClass99' }),
      ctx,
    );
    expect(unknownAsc.warnings.some((w) => w.includes('Unknown ascendancy ID'))).toBe(true);
  });
});
