import { describe, expect, it } from 'vitest';
import { createBlankPobBuild } from './codec.js';
import { buildPobMigrationPlan } from './migration.js';
import type { PobCalculationSummary, PobTreeGraph } from './types.js';

const MOCK_GRAPH: PobTreeGraph = {
  version: '1_0',
  runtimeVersion: '0.26.0',
  bounds: { minX: -500, maxX: 500, minY: -500, maxY: 500 },
  nodes: [
    {
      id: 1,
      name: 'Ranger Start',
      kind: 'class-start',
      x: 0,
      y: 0,
      group: 1,
      orbit: 0,
      orbitIndex: 0,
      stats: [],
      neighbors: [2, 10],
      classStartIndex: 2,
    },
    {
      id: 2,
      name: 'Shared Travel',
      kind: 'attribute',
      x: 50,
      y: 0,
      group: 1,
      orbit: 1,
      orbitIndex: 0,
      stats: ['+5 to Dexterity'],
      neighbors: [1, 3, 4],
      isAttributeChoice: true,
    },
    {
      id: 3,
      name: 'Old Branch Mid',
      kind: 'normal',
      x: 100,
      y: -50,
      group: 2,
      orbit: 1,
      orbitIndex: 0,
      stats: ['8% increased Projectile Damage'],
      neighbors: [2, 5],
    },
    {
      id: 5,
      name: 'Old Leaf Notable',
      kind: 'notable',
      x: 150,
      y: -50,
      group: 2,
      orbit: 1,
      orbitIndex: 1,
      stats: ['25% increased Bow Damage'],
      neighbors: [3],
    },
    {
      id: 4,
      name: 'New Attribute Node',
      kind: 'attribute',
      x: 100,
      y: 50,
      group: 3,
      orbit: 1,
      orbitIndex: 0,
      stats: ['+5 to Intelligence'],
      neighbors: [2, 6],
      isAttributeChoice: true,
    },
    {
      id: 6,
      name: 'Endgame Keystone',
      kind: 'keystone',
      x: 150,
      y: 50,
      group: 3,
      orbit: 1,
      orbitIndex: 1,
      stats: ['Keystone Effect'],
      neighbors: [4],
    },
    {
      id: 10,
      name: 'Deadeye Start',
      kind: 'ascendancy-start',
      x: 400,
      y: 400,
      group: 9,
      orbit: 0,
      orbitIndex: 0,
      stats: [],
      neighbors: [1, 11],
      ascendancyName: 'Deadeye',
    },
    {
      id: 11,
      name: 'Gathering Winds',
      kind: 'notable',
      x: 450,
      y: 400,
      group: 9,
      orbit: 1,
      orbitIndex: 0,
      stats: ['Tailwind on Skill Use'],
      neighbors: [10],
      ascendancyName: 'Deadeye',
    },
  ],
  edges: [],
  classes: [
    {
      id: 2,
      name: 'Ranger',
      startNodeId: 1,
      ascendancies: [{ id: 1, name: 'Deadeye', startNodeId: 10 }],
    },
  ],
};

function makeSummary(overrides: Partial<PobCalculationSummary> = {}): PobCalculationSummary {
  return {
    totalDps: 10000,
    combinedDps: 12000,
    fullDps: 12000,
    hitDps: 10000,
    dotDps: 2000,
    averageHit: 2500,
    critChance: 25,
    critMultiplier: 250,
    speed: 4,
    hitChance: 100,
    activeSkillName: 'Lightning Arrow',
    skillBreakdown: [],
    ehp: 15000,
    life: 2000,
    lifeUnreserved: 2000,
    energyShield: 500,
    mana: 400,
    manaUnreserved: 350,
    armour: 500,
    evasion: 6000,
    blockChance: 0,
    fireRes: 75,
    coldRes: 75,
    lightningRes: 75,
    chaosRes: 20,
    fireResOvercap: 10,
    coldResOvercap: 10,
    lightningResOvercap: 10,
    chaosResOvercap: 0,
    spirit: 130,
    spiritReserved: 90,
    spiritUnreserved: 40,
    str: 50,
    dex: 200,
    int: 80,
    reqStr: 40,
    reqDex: 180,
    reqInt: 70,
    unmetRequirements: [],
    runtimeVersion: '0.26.0',
    treeVersion: '1_0',
    calculatedAtMs: 1000,
    durationMs: 12,
    warnings: [],
    ...overrides,
  };
}

describe('buildPobMigrationPlan', () => {
  it('computes safe leaves-first refunds, frontier-outward allocates, prioritized gear swaps, and gem steps across builds', () => {
    const current = createBlankPobBuild({
      id: 'cur',
      name: 'Leveling Ranger',
      className: 'Ranger',
      ascendancyName: 'None',
      classId: 2,
      level: 65,
      startNodeId: 1,
    });
    current.treeSpecs[0].nodes = [1, 2, 3, 5];
    current.items = [
      {
        id: 1,
        name: 'Starter Bow',
        baseType: 'Shortbow',
        rarity: 'Rare',
        rawText: 'Rarity: RARE\nStarter Bow\nShortbow\nLevelReq: 20\nImplicits: 0\n50% increased Physical Damage',
      },
    ];
    current.itemSets = [{ id: 1, title: 'Default', slots: { 'Weapon 1': 1 } }];
    current.skillGroups = [
      {
        label: 'Main',
        slot: '',
        enabled: true,
        includeInFullDps: true,
        mainActiveSkill: 1,
        gems: [
          { nameSpec: 'Lightning Arrow', level: 14, quality: 0, enabled: true, count: 1 },
          { nameSpec: 'Old Support', level: 12, quality: 0, enabled: true, count: 1 },
        ],
      },
    ];

    const target = createBlankPobBuild({
      id: 'tgt',
      name: 'Endgame Deadeye',
      className: 'Ranger',
      ascendancyName: 'Deadeye',
      classId: 2,
      level: 85,
      startNodeId: 1,
    });
    target.treeSpecs[0].ascendClassId = 1;
    target.treeSpecs[0].nodes = [1, 2, 4, 6, 10, 11];
    target.items = [
      {
        id: 1,
        name: 'Endgame Bow',
        baseType: 'Dualstring Bow',
        rarity: 'Rare',
        rawText:
          'Rarity: RARE\nEndgame Bow\nDualstring Bow\nLevelReq: 78\nImplicits: 0\n155% increased Physical Damage\n20% increased Attack Speed',
      },
      {
        id: 2,
        name: 'Res Ring',
        baseType: 'Ruby Ring',
        rarity: 'Rare',
        rawText:
          'Rarity: RARE\nRes Ring\nRuby Ring\nLevelReq: 52\nImplicits: 1\n+25% to Fire Resistance\n+70 to maximum Life\n+35% to Cold Resistance',
      },
      {
        id: 3,
        name: 'Ingenuity',
        baseType: 'Utility Belt',
        rarity: 'Unique',
        rawText:
          'Rarity: UNIQUE\nIngenuity\nUtility Belt\nLevelReq: 56\nImplicits: 0\n30% increased bonuses gained from Equipped Rings',
      },
      {
        id: 4,
        name: 'Life Flask',
        baseType: 'Ultimate Life Flask',
        rarity: 'Magic',
        rawText: 'Rarity: MAGIC\nLife Flask\nUltimate Life Flask\nLevelReq: 60\nImplicits: 0\nInstant Recovery',
      },
    ];
    target.itemSets = [
      {
        id: 1,
        title: 'Default',
        slots: {
          'Weapon 1': 1,
          'Ring 1': 2,
          Belt: 3,
          'Flask 1': 4,
        },
      },
    ];
    target.skillGroups = [
      {
        label: 'Main LA',
        slot: '',
        enabled: true,
        includeInFullDps: true,
        mainActiveSkill: 1,
        gems: [
          { nameSpec: 'Lightning Arrow', level: 20, quality: 20, enabled: true, count: 1 },
          { nameSpec: 'Martial Tempo', level: 20, quality: 0, enabled: true, count: 1 },
        ],
      },
    ];

    const plan = buildPobMigrationPlan({
      sourceBuild: current,
      targetBuild: target,
      treeGraph: MOCK_GRAPH,
      sourceSummary: makeSummary({ spirit: 60, spiritReserved: 30, spiritUnreserved: 30 }),
      targetSummary: makeSummary({ spirit: 130, spiritReserved: 90, spiritUnreserved: 40 }),
    });

    expect(plan.mode).toBe('build-to-build');
    expect(plan.readiness.levelGap).toBe(20);
    expect(plan.readiness.classMismatch).toBe(false);
    expect(plan.readiness.ascendancyChange).toBe(true);
    expect(plan.readiness.levelGatedGearCount).toBe(1);
    expect(plan.readiness.warnings.some((w) => w.includes('Spirit'))).toBe(true);

    // Safe refund order: outer leaf (5) BEFORE inner node (3)
    expect(plan.refundNodes.map((n) => n.nodeId)).toEqual([5, 3]);
    // Safe allocate order: main-tree frontier outward (4 then 6), followed by ascendancy (11)
    expect(plan.allocateNodes.map((n) => n.nodeId)).toEqual([4, 6, 11]);
    expect(plan.allocateOrderNodeIds).toEqual([4, 6, 11]);

    // Safe gear priority order: Foundation (Ring 1) -> Build-Enabling Unique (Belt) -> Weapon (Weapon 1, level gated) -> Utility (Flask 1)
    expect(plan.gearSteps.map((g) => g.slot)).toEqual(['Ring 1', 'Belt', 'Weapon 1', 'Flask 1']);
    expect(plan.gearSteps[2].levelGated).toBe(true);
    expect(plan.gearSteps[2].requiredLevel).toBe(78);

    // Gem steps: upgrade Lightning Arrow, add Martial Tempo, drop Old Support
    expect(plan.gemSteps.find((g) => g.gemName === 'Lightning Arrow')?.action).toBe('level-gem');
    expect(plan.gemSteps.find((g) => g.gemName === 'Martial Tempo')?.action).toBe('add-gem');
    expect(plan.gemSteps.find((g) => g.gemName === 'Old Support')?.action).toBe('remove-gem');

    expect(plan.phases.length).toBe(5);
  });

  it('supports zero-setup from-progress mode and flags class mismatches cleanly', () => {
    const target = createBlankPobBuild({
      id: 'tgt-witch',
      name: 'Minion Infernalist',
      className: 'Witch',
      ascendancyName: 'Infernalist',
      classId: 0,
      level: 70,
    });
    target.treeSpecs[0].nodes = [2, 4, 6];

    const fromProgress = buildPobMigrationPlan({
      targetBuild: target,
      currentLevelOverride: 70,
      currentAscendancyOverride: 'Infernalist',
      treeGraph: MOCK_GRAPH,
    });
    expect(fromProgress.mode).toBe('from-progress');
    expect(fromProgress.readiness.levelGap).toBe(0);
    expect(fromProgress.readiness.ascendancyChange).toBe(false);
    expect(fromProgress.phases[0].steps[0].badge).toBe('Ready');

    const mismatchSource = createBlankPobBuild({
      id: 'src-warrior',
      name: 'Slam Titan',
      className: 'Warrior',
      level: 80,
    });
    const mismatch = buildPobMigrationPlan({
      sourceBuild: mismatchSource,
      targetBuild: target,
      targetSummary: makeSummary({ unmetRequirements: ['Needs +20 Int'] }),
    });
    expect(mismatch.readiness.classMismatch).toBe(true);
    expect(mismatch.readiness.warnings.some((w) => /Class mismatch/i.test(w))).toBe(true);
    expect(mismatch.readiness.warnings.some((w) => /Needs \+20 Int/.test(w))).toBe(true);
  });

  it('supports stage-to-stage comparison within the same multi-stage build', () => {
    const build = createBlankPobBuild({
      id: 'multi',
      name: 'Multi Stage Build',
      className: 'Ranger',
      classId: 2,
      level: 80,
      startNodeId: 1,
    });
    build.treeSpecs = [
      { ...build.treeSpecs[0], title: 'Act 3', nodes: [1, 2, 3] },
      { ...build.treeSpecs[0], title: 'Endgame', nodes: [1, 2, 4, 6] },
    ];

    const stagePlan = buildPobMigrationPlan({
      sourceBuild: build,
      sourceSpecIndex: 0,
      targetBuild: build,
      targetSpecIndex: 1,
      treeGraph: MOCK_GRAPH,
    });
    expect(stagePlan.mode).toBe('stage-to-stage');
    expect(stagePlan.sourceLabel).toContain('Act 3');
    expect(stagePlan.targetLabel).toContain('Endgame');
    expect(stagePlan.refundNodes.map((n) => n.nodeId)).toEqual([3]);
    expect(stagePlan.allocateNodes.map((n) => n.nodeId)).toEqual([4, 6]);
  });

  it('covers skillSets, ascendancy respec, unequip slots, unique weapons, and no-graph fallback', () => {
    const src = createBlankPobBuild({
      id: 'src-pf',
      name: 'Pathfinder Starter',
      className: 'Ranger',
      ascendancyName: 'Pathfinder',
      classId: 2,
      level: 85,
      startNodeId: 1,
    });
    src.treeSpecs[0].nodes = [1, 2];
    src.items = [
      {
        id: 1,
        name: 'Extra Ring',
        baseType: 'Iron Ring',
        rarity: 'Normal',
        rawText: 'Rarity: Normal\nIron Ring\nImplicits: 1\nAdds 1 to 4 Physical Damage to Attacks',
      },
    ];
    src.itemSets = [{ id: 1, title: 'Default', slots: { 'Ring 2': 1 } }];
    src.skillSets = [
      {
        id: 1,
        title: 'Default',
        skillGroups: [
          {
            label: 'Main',
            slot: '',
            enabled: true,
            includeInFullDps: true,
            mainActiveSkill: 1,
            gems: [
              { nameSpec: 'Poisonburst Arrow', level: 15, quality: 0, enabled: true, count: 1 },
              { nameSpec: 'Disabled Support', level: 1, quality: 0, enabled: false, count: 1 },
            ],
          },
          {
            label: 'Off',
            slot: '',
            enabled: false,
            includeInFullDps: false,
            mainActiveSkill: 1,
            gems: [{ nameSpec: 'Off Gem', level: 1, quality: 0, enabled: true, count: 1 }],
          },
        ],
      },
    ];

    const tgt = createBlankPobBuild({
      id: 'tgt-de',
      name: 'Deadeye Endgame',
      className: 'Ranger',
      ascendancyName: 'Deadeye',
      classId: 2,
      level: 85,
      startNodeId: 1,
    });
    tgt.treeSpecs[0].ascendClassId = 1;
    tgt.treeSpecs[0].nodes = [1, 2, 6];
    tgt.items = [
      {
        id: 1,
        name: 'Widowhail',
        baseType: 'Crude Bow',
        rarity: 'Unique',
        rawText:
          'Rarity: UNIQUE\nWidowhail\nCrude Bow\nImplicits: 0\n250% increased Bonuses gained from Equipped Quiver',
      },
      {
        id: 2,
        name: 'Implicit Charm',
        baseType: 'Golden Charm',
        rarity: 'Magic',
        rawText: 'Rarity: MAGIC\nGolden Charm\nImplicits: 1\nUsed when you kill a Rare or Unique Enemy',
      },
    ];
    tgt.itemSets = [{ id: 1, title: 'Default', slots: { 'Weapon 1': 1, 'Charm 1': 2 } }];
    tgt.skillSets = [
      {
        id: 1,
        title: 'Default',
        skillGroups: [
          {
            label: '',
            slot: '',
            enabled: true,
            includeInFullDps: true,
            mainActiveSkill: 1,
            gems: [{ nameSpec: 'Lightning Arrow', level: 20, quality: 20, enabled: true, count: 1 }],
          },
        ],
      },
    ];

    const plan = buildPobMigrationPlan({
      sourceBuild: src,
      targetBuild: tgt,
      treeGraph: null,
      targetSummary: makeSummary({ reqStr: 30, reqDex: 170, reqInt: 20, spiritReserved: 0 }),
    });

    expect(plan.allocateNodes[0].name).toBe('Node #6');
    expect(plan.phases[0].steps.some((s) => /Respec Ascendancy: Pathfinder → Deadeye/.test(s.title))).toBe(true);
    expect(plan.phases[0].steps.some((s) => s.id === 'prereq:attributes')).toBe(true);
    expect(plan.gearSteps.find((g) => g.slot === 'Ring 2')?.action).toBe('unequip');
    expect(plan.gearSteps.find((g) => g.slot === 'Weapon 1')?.priorityTier).toBe('build-enabling');
    expect(plan.gearSteps.find((g) => g.slot === 'Charm 1')?.priorityTier).toBe('utility');
    expect(plan.readiness.gemAddCount).toBe(1);
    expect(plan.readiness.gemRemoveCount).toBe(1);

    // Already-aligned builds produce prereq:ready and zero swaps
    const aligned = buildPobMigrationPlan({ sourceBuild: tgt, targetBuild: tgt });
    expect(aligned.gearSteps).toHaveLength(0);
    expect(aligned.gemSteps).toHaveLength(0);
    expect(aligned.phases[0].steps[0].id).toBe('prereq:ready');
  });
});
