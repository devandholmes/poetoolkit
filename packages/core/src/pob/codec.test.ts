import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  computePobStatDelta,
  createBlankPobBuild,
  decodeBase64Url,
  decodePobShareCode,
  encodeBase64Url,
  encodePobShareCode,
  escapeXml,
  parsePobbInUrl,
  parsePobXml,
  POB_SHARE_CODE_MAX_CHARS,
  POB_XML_MAX_BYTES,
  serializePobXml,
  unescapeXml,
} from './codec.js';
import { POB_SMOKE_TEST_BUILD_XML, validatePobSmokeResult } from './smoke-build.js';
import type { PobCalculationSummary, PobTreeGraph, PobZlibCodec } from './types.js';

const nodeZlib: PobZlibCodec = {
  deflate: (data) => new Uint8Array(zlib.deflateSync(Buffer.from(data))),
  inflate: (data, maxOutputBytes) =>
    new Uint8Array(
      zlib.inflateSync(
        Buffer.from(data),
        maxOutputBytes ? { maxOutputLength: maxOutputBytes } : undefined,
      ),
    ),
};

function makeSummary(overrides: Partial<PobCalculationSummary> = {}): PobCalculationSummary {
  return {
    totalDps: 1000,
    combinedDps: 1200,
    fullDps: 1200,
    hitDps: 1000,
    dotDps: 200,
    averageHit: 500,
    critChance: 25,
    critMultiplier: 200,
    speed: 2,
    hitChance: 100,
    activeSkillName: 'Lightning Arrow',
    skillBreakdown: [],
    ehp: 5000,
    life: 1800,
    lifeUnreserved: 1800,
    energyShield: 400,
    mana: 600,
    manaUnreserved: 500,
    armour: 1200,
    evasion: 3000,
    blockChance: 0,
    fireRes: 75,
    coldRes: 75,
    lightningRes: 75,
    chaosRes: 10,
    fireResOvercap: 15,
    coldResOvercap: 10,
    lightningResOvercap: 5,
    chaosResOvercap: 0,
    spirit: 100,
    spiritReserved: 60,
    spiritUnreserved: 40,
    str: 60,
    dex: 180,
    int: 70,
    reqStr: 50,
    reqDex: 150,
    reqInt: 50,
    unmetRequirements: [],
    runtimeVersion: '0.26.0',
    treeVersion: '1_0',
    calculatedAtMs: 1000,
    durationMs: 42,
    warnings: [],
    ...overrides,
  };
}

describe('PoB codec & XML serialization', () => {
  it('parses valid pobb.in links and rejects unrelated hosts or malformed paths', () => {
    expect(parsePobbInUrl('https://pobb.in/AbCd1234')).toEqual({
      id: 'AbCd1234',
      username: undefined,
      canonicalUrl: 'https://pobb.in/AbCd1234',
      rawUrl: 'https://pobb.in/AbCd1234/raw',
    });
    expect(parsePobbInUrl('pobb.in/u/exile.one/XyZ_9988/raw')).toEqual({
      id: 'XyZ_9988',
      username: 'exile.one',
      canonicalUrl: 'https://pobb.in/u/exile.one/XyZ_9988',
      rawUrl: 'https://pobb.in/u/exile.one/XyZ_9988/raw',
    });
    expect(parsePobbInUrl('https://example.com/AbCd1234')).toBeNull();
    expect(parsePobbInUrl('https://pobb.in/')).toBeNull();
    expect(parsePobbInUrl('https://pobb.in/a/b')).toBeNull();
    expect(parsePobbInUrl('https://pobb.in/ab')).toBeNull();
    expect(parsePobbInUrl('https://pobb.in/u/bad user/AbCd1234')).toBeNull();
    expect(parsePobbInUrl('')).toBeNull();
  });

  it('round-trips Base64URL and zlib PoB share codes cleanly', () => {
    const raw = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const b64 = encodeBase64Url(raw);
    expect(b64).not.toContain('+');
    expect(b64).not.toContain('/');
    expect(decodeBase64Url(b64)).toEqual(raw);
    expect(decodeBase64Url('')).toEqual(new Uint8Array(0));

    const code = encodePobShareCode(POB_SMOKE_TEST_BUILD_XML, nodeZlib);
    const decoded = decodePobShareCode(`  ${code}\n`, nodeZlib);
    expect(decoded).toContain('<PathOfBuilding2>');
    expect(decoded).toContain('Lightning Arrow');

    expect(() => decodeBase64Url('a')).toThrow(/Base64 length/);
    expect(() => decodeBase64Url('!!!!')).toThrow(/non-Base64/);
    expect(() => decodePobShareCode('', nodeZlib)).toThrow(/empty/);
    expect(() =>
      decodePobShareCode(encodePobShareCode('<NotPob/>', nodeZlib), nodeZlib),
    ).toThrow(/Path of Building XML/);
  });

  it('rejects oversized share codes and decompression bombs before they exhaust memory', () => {
    expect(() => decodePobShareCode('A'.repeat(POB_SHARE_CODE_MAX_CHARS + 4), nodeZlib)).toThrow(
      /longer than/,
    );
    // ~17 MB of zeros deflates to a few KB: a classic bomb.
    const bomb = encodeBase64Url(
      new Uint8Array(zlib.deflateSync(Buffer.alloc(POB_XML_MAX_BYTES + 1024 * 1024))),
    );
    expect(bomb.length).toBeLessThan(100_000);
    expect(() => decodePobShareCode(bomb, nodeZlib)).toThrow(/could not decompress within/);
    // A codec that ignores the limit is still caught by the post-inflate size check.
    const naiveZlib: PobZlibCodec = {
      deflate: nodeZlib.deflate,
      inflate: (data) => new Uint8Array(zlib.inflateSync(Buffer.from(data))),
    };
    expect(() => decodePobShareCode(bomb, naiveZlib)).toThrow(/exceeds/);
  });

  it('escapes and unescapes XML entities including numeric character references', () => {
    const input = `<Skill name="A & B" note='it\'s > 0'/>`;
    const escaped = escapeXml(input);
    expect(unescapeXml(escaped)).toBe(input);
    expect(unescapeXml('&#65;&#x42;')).toBe('AB');
    // Out-of-range and surrogate code points become U+FFFD instead of throwing RangeError.
    expect(unescapeXml('&#99999999;&#xD800;&#x1F600;')).toBe('��😀');
  });

  it('round-trips full <PathOfBuilding2> XML preserving items, skills, passives, config, and passthrough blocks', () => {
    const richXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="84" targetVersion="0_1" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec title="Endgame" treeVersion="1_0" classId="2" ascendClassId="1" nodes="50459,100,101" poetoolkitPlannedNodes="102,103" poetoolkitAttributeChoices="100:dex,101:int">
      <URL>https://example.com/tree</URL>
      <Sockets>
        <Socket nodeId="200" itemId="2"/>
      </Sockets>
      <WeaponSet id="1" nodes="301,302"/>
      <WeaponSet id="2" nodes="401"/>
    </Spec>
  </Tree>
  <Items activeItemSet="1">
    <Item id="1" variant="1">
Rarity: Rare
Storm Song
Dualstring Bow
Item Level: 81
+25 to Dexterity
    </Item>
    <Item id="2">
Rarity: Unique
Emerald Jewel
Crimson Jewel
+10% to Fire Resistance
    </Item>
    <ItemSet id="1" title="Main Gear">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill label="Clear" slot="Weapon 1" enabled="true" includeInFullDPS="true" mainActiveSkill="1">
        <Gem nameSpec="Lightning Arrow" skillId="LightningArrow" gemId="GemLA" variantId="LA1" level="20" quality="20" enabled="true" count="1"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Config activeConfigSet="1">
    <ConfigSet id="1" title="Boss">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="enemyLevel" number="82"/>
      <Input name="usePowerCharges" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes>Swap ring for Pinnacle bosses.</Notes>
  <Calcs><Input name="custom" boolean="true"/></Calcs>
</PathOfBuilding2>`;

    const doc = parsePobXml(richXml, { id: 'b1', nowMs: 5000, sourceUrl: 'https://pobb.in/AbCd1234' });
    expect(doc.name).toBe('Deadeye Lv.84');
    expect(doc.level).toBe(84);
    expect(doc.treeSpecs[0].nodes).toEqual([50459, 100, 101]);
    expect(doc.treeSpecs[0].plannedNodes).toEqual([102, 103]);
    expect(doc.treeSpecs[0].weaponSet1Nodes).toEqual([301, 302]);
    expect(doc.treeSpecs[0].weaponSet2Nodes).toEqual([401]);
    expect(doc.treeSpecs[0].sockets).toEqual({ '200': 2 });
    expect(doc.treeSpecs[0].attributeChoices).toEqual({ '100': 'dex', '101': 'int' });
    expect(doc.items).toHaveLength(2);
    expect(doc.items[0].name).toBe('Storm Song');
    expect(doc.items[0].baseType).toBe('Dualstring Bow');
    expect(doc.skillGroups[0].gems[0].nameSpec).toBe('Lightning Arrow');
    expect(doc.config.enemyIsBoss).toBe('Pinnacle');
    expect(doc.config.enemyLevel).toBe(82);
    expect(doc.config.entries.usePowerCharges).toBe(true);
    expect(doc.notes).toBe('Swap ring for Pinnacle bosses.');
    expect(doc.passthroughXml).toHaveLength(1);
    expect(doc.passthroughXml[0]).toContain('<Calcs>');

    const reserialized = serializePobXml(doc);
    expect(reserialized).toContain('<WeaponSet1 nodes="301,302"/>');
    expect(reserialized).toContain('<WeaponSet2 nodes="401"/>');
    const reparsed = parsePobXml(reserialized, { id: 'b1', nowMs: 5000 });
    expect(reparsed.treeSpecs[0].plannedNodes).toEqual([102, 103]);
    expect(reparsed.treeSpecs[0].weaponSet1Nodes).toEqual([301, 302]);
    expect(reparsed.treeSpecs[0].weaponSet2Nodes).toEqual([401]);
    expect(reparsed.treeSpecs[0].attributeChoices).toEqual({ '100': 'dex', '101': 'int' });
    expect(reparsed.passthroughXml[0]).toContain('<Calcs>');
    expect(reparsed.notes).toBe('Swap ring for Pinnacle bosses.');
  });

  it('preserves multi-SkillSet stages, active Flask slots, Skill source, WeaponSet1/2, and runs parseXmlTree in linear time', () => {
    const multiStageXml = `<PathOfBuilding2>
      <Build level="75" className="Warrior" ascendClassName="Titan" mainSocketGroup="1"/>
      <Tree activeSpec="2">
        <Spec title="Act 1" treeVersion="1_0" classId="4" ascendClassId="0" nodes="1,2"/>
        <Spec title="Endgame" treeVersion="1_0" classId="4" ascendClassId="1" secondaryAscendClassId="0" masteryEffects="{10,20}" nodes="1,2,3">
          <WeaponSet1 nodes="11,12"/>
          <WeaponSet2 nodes="21"/>
        </Spec>
      </Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: Magic\nUltimate Life Flask</Item>
        <ItemSet id="1" title="Endgame">
          <Slot name="Flask 1" itemId="1" active="true"/>
        </ItemSet>
      </Items>
      <Skills activeSkillSet="2">
        <SkillSet id="1" title="Act 1">
          <Skill enabled="true" mainActiveSkill="1">
            <Gem nameSpec="Rolling Slam" level="4" quality="0" enabled="true" count="1"/>
          </Skill>
        </SkillSet>
        <SkillSet id="2" title="Endgame">
          <Skill label="Boss" slot="Weapon 1" source="Item:1:Earthquake" enabled="true" mainActiveSkill="1">
            <Gem nameSpec="Earthquake" level="20" quality="20" enabled="true" count="1"/>
          </Skill>
        </SkillSet>
      </Skills>
      <Config activeConfigSet="1">
        <ConfigSet id="1"><Input name="enemyLevel" number="80"/></ConfigSet>
      </Config>
    </PathOfBuilding2>`;

    const doc = parsePobXml(multiStageXml, { id: 'ms-1', nowMs: 100 });
    expect(doc.activeSpecIndex).toBe(1);
    expect(doc.treeSpecs[1].weaponSet1Nodes).toEqual([11, 12]);
    expect(doc.treeSpecs[1].weaponSet2Nodes).toEqual([21]);
    expect(doc.treeSpecs[1].masteryEffects).toBe('{10,20}');
    expect(doc.treeSpecs[1].secondaryAscendClassId).toBe(0);
    expect(doc.itemSets[0].activeSlots).toEqual({ 'Flask 1': true });
    expect(doc.activeSkillSetId).toBe(2);
    expect(doc.skillSets).toHaveLength(2);
    expect(doc.skillSets?.[0].title).toBe('Act 1');
    expect(doc.skillSets?.[0].skillGroups[0].gems[0].nameSpec).toBe('Rolling Slam');
    expect(doc.skillGroups[0].source).toBe('Item:1:Earthquake');

    // Clearing enemyLevel removes it from serialized XML even if still present in entries
    doc.config.enemyLevel = undefined;
    const xml = serializePobXml(doc);
    expect(xml).toContain('active="true"');
    expect(xml).toContain('source="Item:1:Earthquake"');
    expect(xml).toContain('<SkillSet id="1" title="Act 1">');
    expect(xml).toContain('<SkillSet id="2" title="Endgame">');
    expect(xml).not.toContain('name="enemyLevel"');

    // Adversarial unclosed tag with huge whitespace must fail fast (linear time, no ReDoS)
    const start = Date.now();
    expect(() => parsePobXml(`<PathOfBuilding2><Build ${' '.repeat(50_000)}`)).not.toThrow();
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('handles minimal XML, legacy <PathOfBuilding>, fallback top-level slots, and invalid roots', () => {
    const legacy = `<PathOfBuilding>
      <Build class="Witch" ascendancy="None" level="12"/>
      <Items>
        <Item id="1">Rarity: Magic\nSapphire Ring</Item>
        <Slot name="Ring 1" itemId="1"/>
      </Items>
      <Config><Input name="enemyIsBoss" string="Boss"/><Input name="flag" boolean="0"/></Config>
    </PathOfBuilding>`;
    const parsed = parsePobXml(legacy, { name: 'Starter Witch' });
    expect(parsed.name).toBe('Starter Witch');
    expect(parsed.itemSets[0].slots).toEqual({ 'Ring 1': 1 });
    expect(parsed.config.enemyIsBoss).toBe('Boss');
    expect(parsed.config.entries.flag).toBe(false);

    expect(() => parsePobXml('<Html/>')).toThrow(/root element/);
  });

  it('creates blank builds and computes signed stat deltas accurately', () => {
    const blank = createBlankPobBuild({
      id: 'blank-1',
      className: 'Monk',
      level: 10,
      startNodeId: 44683,
      nowMs: 123,
    });
    expect(blank.treeSpecs[0].nodes).toEqual([44683]);
    expect(serializePobXml(blank)).toContain('className="Monk"');

    const before = makeSummary();
    const after = makeSummary({
      combinedDps: 1500,
      ehp: 5500,
      life: 1920,
      spirit: 130,
      spiritUnreserved: 70,
      dex: 205,
      fireRes: 80,
      unmetRequirements: ['Needs 12 more Int'],
    });
    const delta = computePobStatDelta(before, after);
    expect(delta.dpsDelta).toBe(300);
    expect(delta.dpsDeltaPct).toBe(25);
    expect(delta.ehpDelta).toBe(500);
    expect(delta.ehpDeltaPct).toBe(10);
    expect(delta.spiritDelta).toBe(30);
    expect(delta.dexDelta).toBe(25);
    expect(delta.unmetRequirements).toEqual(['Needs 12 more Int']);

    const zeroBefore = makeSummary({ combinedDps: 0, totalDps: 0, ehp: 0 });
    expect(computePobStatDelta(zeroBefore, after).dpsDeltaPct).toBe(0);
  });

  it('validates smoke build outputs and flags missing or invalid stats', () => {
    const validTree: PobTreeGraph = {
      version: '1_0',
      runtimeVersion: '0.26.0',
      bounds: { minX: -100, maxX: 100, minY: -100, maxY: 100 },
      nodes: Array.from({ length: 600 }, (_, i) => ({
        id: i + 1,
        name: `Node ${i}`,
        kind: 'normal',
        x: i,
        y: i,
        group: 1,
        orbit: 1,
        orbitIndex: 0,
        stats: [],
        neighbors: [],
      })),
      edges: [],
      classes: [],
    };
    expect(validatePobSmokeResult(makeSummary(), validTree).ok).toBe(true);
    expect(validatePobSmokeResult(null, validTree).ok).toBe(false);
    expect(
      validatePobSmokeResult(
        makeSummary({ life: 0, ehp: -1, combinedDps: NaN, spirit: -5, dex: 0 }),
        { ...validTree, nodes: [{ ...validTree.nodes[0], x: NaN }] },
      ).reasons.length,
    ).toBeGreaterThanOrEqual(5);
  });
});
