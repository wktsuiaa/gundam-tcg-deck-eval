import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint, SavedDeck } from '@/types/gundam';
import { compileCardEffect, type CompiledCardEffect, type EffectShardFile } from '@/lib/effect-parser';
import {
  buildDeckSelectionRationale,
  buildDeckSynergyGraph,
  buildOfficialReferenceDeckFromCatalog,
  buildStarterDeckFromCatalog,
  OFFICIAL_REFERENCE_DECKS,
  resolveCardMap,
  STARTER_PRESETS,
} from '@/lib/deck-engine';
import { BANNED_SYNERGY_JARGON } from '@/lib/deck-engine/synergy-benefits';

function makeCard(overrides: Partial<GundamCardPrint>): GundamCardPrint {
  const card: GundamCardPrint = {
    printId: overrides.printId ?? overrides.cardNo ?? 'TEST-001',
    cardNo: overrides.cardNo ?? 'TEST-001',
    name: overrides.name ?? 'Test Card',
    rarity: overrides.rarity ?? 'C',
    blockIcon: '1',
    lv: 2,
    cost: 2,
    color: 'Blue',
    type: 'UNIT',
    effect: '',
    zones: ['Space'],
    traits: ['White Base Team'],
    link: '',
    apRaw: '3',
    hpRaw: '3',
    ap: 3,
    hp: 3,
    sourceTitle: 'Test',
    whereToGet: 'TEST',
    imagePath: 'jp/images/cards/card/TEST-001.webp',
    isParallel: false,
    faqs: [],
    packageIds: ['619001'],
    packageNames: ['Test Set'],
    packageCodes: ['TEST'],
    ...overrides,
  };
  return {
    ...card,
    compiledEffect: overrides.compiledEffect ?? compileCardEffect(card),
  };
}

function buildTestDeck(cards: GundamCardPrint[], qtys: Record<string, number> = {}): {
  deck: SavedDeck;
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
} {
  const { byPrintId, byCardNo } = resolveCardMap(cards);
  const deck: SavedDeck = {
    id: 'test-synergy-deck',
    name: 'Synergy Graph Test Deck',
    updatedAt: '2026-01-01T00:00:00.000Z',
    mainDeck: cards
      .filter((c) => c.type !== 'RESOURCE')
      .map((c) => ({
        cardNo: c.cardNo,
        printId: c.printId,
        qty: qtys[c.cardNo] ?? 4,
      })),
    resourceDeck: cards
      .filter((c) => c.type === 'RESOURCE')
      .map((c) => ({
        cardNo: c.cardNo,
        printId: c.printId,
        qty: 10,
      })),
  };
  return { deck, byPrintId, byCardNo };
}

describe('buildDeckSynergyGraph', () => {
  it('builds Pilot-Unit and Command-Pilot Link edges while excluding Resource cards', () => {
    const gundam = makeCard({
      cardNo: 'U-001',
      name: 'Gundam',
      type: 'UNIT',
      lv: 4,
      cost: 3,
      link: '[Amuro Ray]',
      traits: ['White Base Team'],
    });
    const amuro = makeCard({
      cardNo: 'P-001',
      name: 'Amuro Ray',
      type: 'PILOT',
      lv: 2,
      cost: 1,
      ap: 2,
      hp: 1,
      traits: ['White Base Team'],
      effect: '【When Linked】Rest 1 enemy Unit.',
    });
    const cmdPilot = makeCard({
      cardNo: 'C-001',
      name: 'White Base Crew',
      type: 'COMMAND',
      lv: 2,
      cost: 1,
      ap: 1,
      hp: 1,
      traits: ['White Base Team'],
      effect: 'Draw 1 card.\n【Pilot】[Amuro Ray]',
    });
    const res = makeCard({
      cardNo: 'R-001',
      name: 'Resource',
      type: 'RESOURCE',
      lv: null,
      cost: null,
      ap: null,
      hp: null,
      traits: [],
    });

    const { deck, byPrintId, byCardNo } = buildTestDeck([gundam, amuro, cmdPilot, res]);
    const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);

    expect(graph.nodes.map((n) => n.id)).not.toContain('R-001');
    expect(graph.nodes).toHaveLength(3);

    const linkEdges = graph.edges.filter((e) => e.layer === 'LINK_PAIR');
    expect(linkEdges).toHaveLength(2);
    expect(linkEdges.some((e) => e.source === 'P-001' && e.target === 'U-001')).toBe(true);
    expect(linkEdges.some((e) => e.source === 'C-001' && e.target === 'U-001')).toBe(true);
    expect(graph.flaws.filter((f) => f.kind === 'ORPHAN_PILOT')).toHaveLength(0);
  });

  it('flags Orphan Pilot errors for pure Pilots, exempts Command Pilots, and flags Unpaired Link Units', () => {
    const orphanPilot = makeCard({
      cardNo: 'P-999',
      name: 'Char Aznable',
      type: 'PILOT',
      lv: 2,
      cost: 1,
      traits: ['Zeon'],
    });
    const cmdPilot = makeCard({
      cardNo: 'C-999',
      name: 'Zeon Ace Order',
      type: 'COMMAND',
      lv: 2,
      cost: 1,
      traits: ['Zeon'],
      effect: 'Draw 1 card.\n【Pilot】[Char Aznable]',
    });
    const unpairedUnit = makeCard({
      cardNo: 'U-999',
      name: 'Freedom Gundam',
      type: 'UNIT',
      lv: 5,
      cost: 4,
      link: '[Kira Yamato]',
      traits: ['Triple Ship Alliance'],
    });

    const { deck, byPrintId, byCardNo } = buildTestDeck([orphanPilot, cmdPilot, unpairedUnit]);
    const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);

    const orphanFlaws = graph.flaws.filter((f) => f.kind === 'ORPHAN_PILOT');
    expect(orphanFlaws).toHaveLength(1);
    expect(orphanFlaws[0].cardNo).toBe('P-999');
    expect(orphanFlaws[0].severity).toBe('error');
    expect(orphanFlaws[0].suggestedSearchQuery).toContain('Char Aznable');

    const unpairedFlaws = graph.flaws.filter((f) => f.kind === 'UNPAIRED_LINK_UNIT');
    expect(unpairedFlaws).toHaveLength(1);
    expect(unpairedFlaws[0].cardNo).toBe('U-999');
    expect(unpairedFlaws[0].severity).toBe('warning');
    expect(unpairedFlaws[0].suggestedSearchQuery).toContain('Kira Yamato');
  });

  it('keeps passive shared traits out of default edges and creates AST-targeted Trait edges only', () => {
    const searcher = makeCard({
      cardNo: 'C-010',
      name: 'Zeon Mobilization',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      traits: ['Zeon'],
      effect:
        '【Main】Look at the top 3 cards of your deck. You may reveal 1 (Zeon) Unit card among them and add it to your hand. Return the remaining cards randomly to the bottom of your deck.',
    });
    const zaku = makeCard({
      cardNo: 'U-010',
      name: 'Zaku II',
      type: 'UNIT',
      lv: 2,
      cost: 2,
      traits: ['Zeon'],
    });
    const gouf = makeCard({
      cardNo: 'U-011',
      name: 'Gouf',
      type: 'UNIT',
      lv: 2,
      cost: 2,
      traits: ['Zeon'],
    });

    const { deck, byPrintId, byCardNo } = buildTestDeck([searcher, zaku, gouf]);
    const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);

    const traitEdges = graph.edges.filter((e) => e.layer === 'TRAIT_SYNERGY');
    expect(traitEdges.some((e) => e.source === 'C-010' && e.target === 'U-010')).toBe(true);
    expect(traitEdges.some((e) => e.source === 'C-010' && e.target === 'U-011')).toBe(true);
    // Passive U-010 <-> U-011 shared trait is NOT in default edges, only in passiveTraitEdges
    expect(traitEdges.some((e) => e.source === 'U-010' && e.target === 'U-011')).toBe(false);
    expect(graph.passiveTraitEdges.length).toBeGreaterThan(0);
    expect(graph.traitClusters.find((c) => c.trait === 'Zeon')?.cardNos).toEqual(
      expect.arrayContaining(['C-010', 'U-010', 'U-011'])
    );
  });

  it('connects Defense/Base/Repair/Blocker and Removal/Trigger mechanical interactions from compiledEffect AST', () => {
    const base = makeCard({
      cardNo: 'B-001',
      name: 'Archangel',
      type: 'BASE',
      lv: 2,
      cost: 2,
      hp: 6,
      traits: ['OMNI'],
    });
    const healer = makeCard({
      cardNo: 'U-020',
      name: 'Strike Rouge',
      type: 'UNIT',
      lv: 3,
      cost: 2,
      traits: ['Orb'],
      effect: '<Blocker>\n<Repair 1>\n【Deploy】Choose 1 of your Bases. It recovers 2 HP.',
    });
    const destroyer = makeCard({
      cardNo: 'C-020',
      name: 'Heavy Fire',
      type: 'COMMAND',
      lv: 3,
      cost: 2,
      traits: [],
      effect: 'Destroy 1 enemy Unit.',
    });
    const trashPayoff = makeCard({
      cardNo: 'U-021',
      name: 'Banshee Norn',
      type: 'UNIT',
      lv: 5,
      cost: 4,
      traits: ['Unicorn'],
      effect: '【Destroyed】Draw 1 card.',
    });
    const discardFuel = makeCard({
      cardNo: 'C-021',
      name: 'Supply Drop',
      type: 'COMMAND',
      lv: 2,
      cost: 1,
      traits: [],
      effect: '【Main】Draw 2. Then, discard 1.',
    });
    const trashScaler = makeCard({
      cardNo: 'U-022',
      name: 'Psycho Zaku',
      type: 'UNIT',
      lv: 4,
      cost: 3,
      traits: ['Zeon'],
      effect: '【Attack】If there are 5 or more cards in your trash, choose 1 enemy Unit. Deal 2 damage to it.',
    });

    const { deck, byPrintId, byCardNo } = buildTestDeck([
      base,
      healer,
      destroyer,
      trashPayoff,
      discardFuel,
      trashScaler,
    ]);
    const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);

    expect(
      graph.edges.some(
        (e) => e.layer === 'DEFENSE_BASE' && ((e.source === 'U-020' && e.target === 'B-001') || (e.source === 'B-001' && e.target === 'U-020'))
      )
    ).toBe(true);
    expect(
      graph.edges.some((e) => e.layer === 'REMOVAL_TRIGGER' && e.source === 'C-021' && e.target === 'U-022')
    ).toBe(true);
    // ADR-0008 invariant: enemy removal never creates a synergy edge to friendly 【Destroyed】 Units
    expect(
      graph.edges.some((e) => e.source === 'C-020' && e.target === 'U-021')
    ).toBe(false);
  });

  it('flags Isolated Tech Cards and Unsupported High-Level Payoffs lacking early enablers', () => {
    const isolatedTech = makeCard({
      cardNo: 'U-030',
      name: 'Vanilla Tech',
      type: 'UNIT',
      lv: 3,
      cost: 3,
      traits: ['Independent'],
      effect: '',
    });
    const highPayoff = makeCard({
      cardNo: 'U-031',
      name: 'Turn A Gundam',
      type: 'UNIT',
      lv: 7,
      cost: 6,
      traits: ['Moonrace'],
      effect: '【Deploy】While you have 5 or more cards in your trash, destroy all enemy Units.',
    });

    const { deck, byPrintId, byCardNo } = buildTestDeck([isolatedTech, highPayoff], {
      'U-030': 2,
      'U-031': 3,
    });
    const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);

    expect(graph.flaws.some((f) => f.kind === 'ISOLATED_TECH' && f.cardNo === 'U-030')).toBe(true);
    expect(graph.flaws.some((f) => f.kind === 'UNSUPPORTED_PAYOFF' && f.cardNo === 'U-031')).toBe(true);
  });

  it('analyzes official ST01 starter deck cards with precompiled effect shards and zero errors', () => {
    const rawCollection = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'data/collections/ST01.json'), 'utf-8')
    ) as { cards: GundamCardPrint[] };
    const shard = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'data/effects/ST01.json'), 'utf-8')
    ) as EffectShardFile;
    const hydrated = rawCollection.cards.map((c) => ({
      ...c,
      compiledEffect: shard.effects[c.cardNo],
    }));

    const st01 = buildStarterDeckFromCatalog('ST01', hydrated);
    const { byPrintId, byCardNo } = resolveCardMap(hydrated);
    const graph = buildDeckSynergyGraph(st01, byPrintId, byCardNo);

    expect(graph.nodes.length).toBeGreaterThan(10);
    expect(graph.edges.some((e) => e.layer === 'LINK_PAIR')).toBe(true);
    expect(graph.edges.some((e) => e.layer === 'DEFENSE_BASE')).toBe(true);
    expect(graph.summary.podCount).toBeGreaterThan(0);
    expect(graph.summary.errorCount).toBe(0);
  });

  it('arranges connected cards into Synergy Pods left-to-right and isolates unconnected cards below', () => {
    const gundam = makeCard({
      cardNo: 'U-100',
      name: 'Gundam',
      type: 'UNIT',
      lv: 4,
      cost: 3,
      link: '[Amuro Ray]',
      traits: ['White Base Team'],
    });
    const amuro = makeCard({
      cardNo: 'P-100',
      name: 'Amuro Ray',
      type: 'PILOT',
      lv: 2,
      cost: 1,
      traits: ['White Base Team'],
    });
    const solo = makeCard({
      cardNo: 'U-200',
      name: 'Solo Scout',
      type: 'UNIT',
      lv: 2,
      cost: 2,
      traits: ['Independent'],
    });

    const { deck, byPrintId, byCardNo } = buildTestDeck([gundam, amuro, solo]);
    const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);

    const pilotNode = graph.nodes.find((n) => n.id === 'P-100')!;
    const unitNode = graph.nodes.find((n) => n.id === 'U-100')!;
    const soloNode = graph.nodes.find((n) => n.id === 'U-200')!;

    expect(pilotNode.podKind).toBe('LINK_POD');
    expect(unitNode.podKind).toBe('LINK_POD');
    expect(pilotNode.podIndex).toBe(unitNode.podIndex);
    expect(pilotNode.position.x).toBeLessThan(unitNode.position.x);

    expect(soloNode.podKind).toBe('STANDALONE');
    expect(soloNode.position.y).toBeGreaterThan(unitNode.position.y);
    expect(graph.summary.podCount).toBe(1);
    expect(graph.summary.standaloneCount).toBe(1);
  });
});

describe('buildDeckSelectionRationale', () => {
  it('explains why each Main Deck card was selected using blueprint, links, and compiledEffect', () => {
    const gundam = makeCard({
      cardNo: 'U-300',
      name: 'Gundam',
      type: 'UNIT',
      lv: 4,
      cost: 3,
      link: '[Amuro Ray]',
      traits: ['White Base Team'],
    });
    const amuro = makeCard({
      cardNo: 'P-300',
      name: 'Amuro Ray',
      type: 'PILOT',
      lv: 2,
      cost: 1,
      traits: ['White Base Team'],
    });
    const { deck, byPrintId, byCardNo } = buildTestDeck([gundam, amuro]);
    deck.strategyBlueprint = {
      colors: ['Blue'],
      styles: ['Link / Synergy Combo'],
      traitFocus: ['White Base Team'],
      targetHexagon: { earlySpeed: 50, firepower: 50, defense: 50, flow: 50, synergy: 80, control: 50 },
      constraints: {
        allowedPackageCodes: [],
        maxCopiesPerCard: 4,
        maxCost: null,
        maxLv: null,
        rarityCap: 'ALL',
        strictTraitLinkLock: false,
      },
    };

    const rationale = buildDeckSelectionRationale(deck, byPrintId, byCardNo);
    expect(rationale.headline).toContain('Link / Synergy Combo');
    expect(rationale.items).toHaveLength(2);
    const unitItem = rationale.items.find((i) => i.card.cardNo === 'U-300')!;
    const pilotItem = rationale.items.find((i) => i.card.cardNo === 'P-300')!;
    expect(unitItem.role).toBe('Link Core Unit');
    expect(unitItem.tier1Partners.some((p) => p.cardNo === 'P-300')).toBe(true);
    expect(unitItem.reasons.some((r) => r.includes('Amuro Ray'))).toBe(true);
    expect(pilotItem.role).toBe('Link Pilot');
    expect(pilotItem.tier1Partners.some((p) => p.cardNo === 'U-300')).toBe(true);
    expect(pilotItem.reasons.some((r) => r.includes('Gundam'))).toBe(true);
  });
});

function loadRealCatalog(): GundamCardPrint[] {
  const effectsDir = path.join(process.cwd(), 'data', 'effects');
  const effectsByCardNo = new Map<string, CompiledCardEffect>();
  for (const file of fs.readdirSync(effectsDir).filter((f) => f.endsWith('.json')).sort()) {
    const shard = JSON.parse(fs.readFileSync(path.join(effectsDir, file), 'utf8')) as EffectShardFile;
    for (const [cardNo, eff] of Object.entries(shard.effects ?? {})) {
      effectsByCardNo.set(cardNo, eff);
    }
  }

  const colDir = path.join(process.cwd(), 'data', 'collections');
  const cards: GundamCardPrint[] = [];
  for (const file of fs.readdirSync(colDir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(colDir, file), 'utf8')) as {
      cards?: GundamCardPrint[];
    };
    for (const card of raw.cards ?? []) {
      const compiledEffect = effectsByCardNo.get(card.cardNo);
      cards.push(compiledEffect ? { ...card, compiledEffect } : card);
    }
  }
  return cards;
}

describe('Synergy Graph Regression across ST01–ST14+ Starter Decks and Official Reference Decks', () => {
  const realCatalog = loadRealCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(realCatalog);
  const EXPECTED_STARTER_CODES = Array.from(
    { length: 14 },
    (_, i) => `ST${String(i + 1).padStart(2, '0')}`
  );

  function assertValidSynergyGraph(label: string, deck: SavedDeck) {
    const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);
    const uniqueMainCards = new Set(deck.mainDeck.filter((e) => e.qty > 0).map((e) => e.cardNo));

    expect(graph.nodes.length, `${label} node count > 0`).toBeGreaterThan(0);
    expect(graph.nodes.length, `${label} matches unique Main Deck cards`).toBe(uniqueMainCards.size);

    const nodeIds = new Set<string>();
    for (const node of graph.nodes) {
      expect(uniqueMainCards.has(node.id), `${label} node ${node.id} in Main Deck`).toBe(true);
      expect(Number.isFinite(node.position.x), `${label} node ${node.id} x finite`).toBe(true);
      expect(Number.isFinite(node.position.y), `${label} node ${node.id} y finite`).toBe(true);
      nodeIds.add(node.id);
    }
    expect(nodeIds.size).toBe(graph.nodes.length);

    for (const edge of graph.edges) {
      expect(nodeIds.has(edge.source), `${label} edge source ${edge.source} exists`).toBe(true);
      expect(nodeIds.has(edge.target), `${label} edge target ${edge.target} exists`).toBe(true);
      expect(edge.source, `${label} no self-loop`).not.toBe(edge.target);
    }

    const standaloneNodes = graph.nodes.filter((n) => n.podKind === 'STANDALONE');
    const podIndices = new Set(
      graph.nodes.filter((n) => n.podKind !== 'STANDALONE').map((n) => n.podIndex)
    );

    expect(graph.summary.nodeCount).toBe(graph.nodes.length);
    expect(graph.summary.edgeCount).toBe(graph.edges.length);
    expect(graph.summary.standaloneCount).toBe(standaloneNodes.length);
    expect(graph.summary.podCount).toBe(podIndices.size);
    expect(graph.summary.errorCount).toBe(graph.flaws.filter((f) => f.severity === 'error').length);
    expect(graph.summary.warningCount).toBe(graph.flaws.filter((f) => f.severity === 'warning').length);
    expect(graph.summary.infoCount).toBe(graph.flaws.filter((f) => f.severity === 'info').length);

    // O2 invariants: unique unordered pairs, <= 12 words, zero jargon, exact pod/standalone partition
    const pairKeys = new Set<string>();
    for (const mp of graph.mergedPairs) {
      const unordered = mp.source < mp.target ? `${mp.source}__${mp.target}` : `${mp.target}__${mp.source}`;
      expect(pairKeys.has(unordered), `${label} duplicate mergedPair ${unordered}`).toBe(false);
      pairKeys.add(unordered);
      const words = mp.benefit.trim().split(/\s+/).filter(Boolean);
      expect(words.length, `${label} benefit empty for ${mp.id}`).toBeGreaterThan(0);
      expect(words.length, `${label} benefit > 12 words: "${mp.benefit}"`).toBeLessThanOrEqual(12);
      const low = mp.benefit.toLowerCase();
      for (const banned of BANNED_SYNERGY_JARGON) {
        expect(low.includes(banned), `${label} banned jargon "${banned}" in "${mp.benefit}"`).toBe(false);
      }
    }
    const assignedIds = [
      ...graph.pods.flatMap((p) => [...p.leftIds, ...p.rightIds]),
      ...graph.standaloneIds,
    ];
    expect(new Set(assignedIds).size, `${label} pod/standalone disjointness`).toBe(assignedIds.length);
    expect(assignedIds.length, `${label} pod/standalone completeness`).toBe(graph.nodes.length);
  }

  it('builds valid Synergy Graphs across all available Starter Decks (ST01–ST14+)', () => {
    const presetCodes = STARTER_PRESETS.map((p) => p.code);
    for (const code of EXPECTED_STARTER_CODES) {
      expect(presetCodes, `Missing Starter Deck preset ${code}`).toContain(code);
    }

    for (const preset of STARTER_PRESETS) {
      const deck = buildStarterDeckFromCatalog(preset.code, realCatalog);
      assertValidSynergyGraph(preset.code, deck);
    }
  });

  it('builds valid Synergy Graphs across all ingested Official Reference Decks', () => {
    expect(OFFICIAL_REFERENCE_DECKS.length).toBeGreaterThanOrEqual(58);

    for (const refDeck of OFFICIAL_REFERENCE_DECKS) {
      const deck = buildOfficialReferenceDeckFromCatalog(refDeck.id, realCatalog);
      expect(deck, `${refDeck.id} failed to hydrate`).not.toBeNull();
      assertValidSynergyGraph(refDeck.id, deck!);
    }
  });
});

describe('O2 Onion-Shell Synergy Graph across 5 real reference decks', () => {
  const realCatalog = loadRealCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(realCatalog);

  function makeRealDeck(name: string, specs: readonly (readonly [string, number])[]): SavedDeck {
    return {
      id: `o2-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name,
      updatedAt: '2026-01-01T00:00:00.000Z',
      mainDeck: specs.map(([cardNo, qty]) => {
        const card = byCardNo.get(cardNo);
        if (!card) throw new Error(`Missing catalog card ${cardNo}`);
        return { cardNo: card.cardNo, printId: card.printId, qty };
      }),
      resourceDeck: [],
    };
  }

  function findPair(
    mergedPairs: ReturnType<typeof buildDeckSynergyGraph>['mergedPairs'],
    a: string,
    b: string
  ) {
    return mergedPairs.find(
      (p) => (p.source === a && p.target === b) || (p.source === b && p.target === a)
    );
  }

  it('Red/White MF: deduplicates pairs, distinguishes Best link timing match vs mismatch, and verifies GD05-068 / GD06-071 / GD06-066', () => {
    const mfDeck = makeRealDeck('Red/White MF', [
      ['GD05-097', 4],
      ['GD05-068', 3],
      ['GD06-071', 3],
      ['GD05-066', 4],
      ['GD05-113', 3],
      ['GD05-122', 3],
      ['GD06-119', 3],
      ['GD05-112', 3],
      ['GD05-044', 3],
      ['GD05-076', 3],
      ['GD06-066', 3],
      ['GD05-072', 3],
      ['GD05-120', 3],
      ['GD05-075', 3],
      ['GD05-042', 3],
      ['GD05-128', 3],
    ]);
    const graph = buildDeckSynergyGraph(mfDeck, byPrintId, byCardNo);

    // Zero Orphan Pilots / Unpaired Link Units / Isolated Tech Cards; GD06-066 accurately flags Shaky 46% (3/50 Action Command Pilots)
    expect(graph.flaws.filter((f) => f.kind === 'ORPHAN_PILOT')).toHaveLength(0);
    expect(graph.flaws.filter((f) => f.kind === 'UNPAIRED_LINK_UNIT')).toHaveLength(0);
    expect(graph.flaws.filter((f) => f.kind === 'ISOLATED_TECH')).toHaveLength(0);
    expect(graph.pods.length).toBeGreaterThanOrEqual(2);

    // Pair deduplication: GD05-113 + GD05-044 emits multiple signals but merges to exactly 1 pair
    const rosePairs = graph.mergedPairs.filter(
      (p) =>
        (p.source === 'GD05-113' && p.target === 'GD05-044') ||
        (p.source === 'GD05-044' && p.target === 'GD05-113')
    );
    expect(rosePairs).toHaveLength(1);

    // Best link exact timing matches
    const roseBest = findPair(graph.mergedPairs, 'GD05-113', 'GD05-044');
    const boltBest = findPair(graph.mergedPairs, 'GD05-122', 'GD05-076');
    const shadowBest = findPair(graph.mergedPairs, 'GD06-119', 'GD06-066');
    expect(roseBest?.bestLink).toBe(true);
    expect(roseBest?.badge).toBe('Best link');
    expect(roseBest?.benefit.toLowerCase()).toContain('re-casts');
    expect(boltBest?.bestLink).toBe(true);
    expect(boltBest?.badge).toBe('Best link');
    expect(shadowBest?.bestLink).toBe(true);
    expect(shadowBest?.badge).toBe('Best link');
    expect(shadowBest?.benefit.toLowerCase()).toContain('re-casts');

    // Timing mismatch note on Main Command Pilots linking Action Shadow Gundam (GD06-066)
    for (const mainCmd of ['GD05-113', 'GD05-122', 'GD05-112']) {
      const mismatch = findPair(graph.mergedPairs, mainCmd, 'GD06-066');
      expect(mismatch, `${mainCmd} <-> GD06-066 missing`).toBeDefined();
      expect(mismatch?.bestLink).toBe(false);
      expect(mismatch?.badge).toBe('Links');
      expect(mismatch?.benefit).toContain("Main won't re-cast");
    }

    // EXILE fodder vs ADD_FROM_TRASH_TO_HAND target distinction on GD05-066 (Shining Gundam)
    const recurCmd = findPair(graph.mergedPairs, 'GD05-066', 'GD05-120');
    const exileUnit = findPair(graph.mergedPairs, 'GD05-066', 'GD06-066');
    expect(recurCmd?.benefit).toContain('Returns Shining Finger from trash');
    expect(exileUnit?.benefit.toLowerCase()).toContain('exiles');
    expect(exileUnit?.benefit.toLowerCase()).not.toContain('returns');

    // Lowering mismatch verification for GD05-068 and GD06-071 (Special Move) Command triggers
    const superModeTrigger = findPair(graph.mergedPairs, 'GD05-120', 'GD05-068');
    const meikyoTrigger = findPair(graph.mergedPairs, 'GD05-120', 'GD06-071');
    expect(superModeTrigger?.benefit).toContain('<Suppression>');
    expect(meikyoTrigger?.benefit).toContain('-2/+2 AP swing');

    for (const mp of graph.mergedPairs) {
      const wc = mp.benefit.trim().split(/\s+/).filter(Boolean).length;
      expect(wc).toBeGreaterThan(0);
      expect(wc).toBeLessThanOrEqual(12);
      for (const banned of BANNED_SYNERGY_JARGON) {
        expect(mp.benefit.toLowerCase()).not.toContain(banned);
      }
    }
  });

  it('Purple Sazabi: promotes Self-Sacrifice chains on focus and emits zero false enemy-removal edges to friendly 【Destroyed】 triggers', () => {
    const sazabiDeck = makeRealDeck('Purple Sazabi', [
      ['GD05-093', 4],
      ['GD05-115', 2],
      ['GD05-049', 3],
      ['GD05-052', 4],
      ['GD05-094', 4],
      ['GD05-053', 4],
      ['GD05-054', 3],
      ['GD05-095', 3],
      ['GD05-116', 3],
      ['GD05-057', 3],
      ['GD05-056', 3],
      ['GD05-063', 3],
      ['GD05-061', 4],
      ['GD05-062', 4],
      ['GD05-129', 3],
    ]);
    const graph = buildDeckSynergyGraph(sazabiDeck, byPrintId, byCardNo);

    // Self-Sacrifice chains stay hidden at rest (primaryAtRest: false) but promote to primary on focus
    const sacQuess = findPair(graph.mergedPairs, 'GD05-049', 'GD05-053');
    const sacAlpha = findPair(graph.mergedPairs, 'GD05-052', 'GD05-054');
    const sacAxis = findPair(graph.mergedPairs, 'GD05-049', 'GD05-129');
    expect(sacQuess?.primaryAtRest).toBe(false);
    expect(sacQuess?.primaryOnFocus).toBe(true);
    expect(sacQuess?.badge).toBe('Combo');
    expect(sacAlpha?.primaryAtRest).toBe(false);
    expect(sacAlpha?.primaryOnFocus).toBe(true);
    expect(sacAxis?.primaryAtRest).toBe(false);
    expect(sacAxis?.primaryOnFocus).toBe(true);

    // Zero false enemy-removal edges from GD05-116 Veteran's Pride to friendly 【Destroyed】 triggers
    // (GD05-129 may legitimately hold a TRAIT_SYNERGY edge because GD05-116 has trait (Neo Zeon), never REMOVAL_TRIGGER.)
    for (const friendlyDeath of ['GD05-053', 'GD05-054', 'GD05-094', 'GD05-129']) {
      const removalEdges = graph.edges.filter(
        (e) =>
          e.layer === 'REMOVAL_TRIGGER' &&
          ((e.source === 'GD05-116' && e.target === friendlyDeath) ||
            (e.target === 'GD05-116' && e.source === friendlyDeath))
      );
      expect(removalEdges, `false REMOVAL_TRIGGER edge GD05-116 <-> ${friendlyDeath}`).toHaveLength(0);
    }
    for (const unitDeath of ['GD05-053', 'GD05-054', 'GD05-094']) {
      expect(findPair(graph.mergedPairs, 'GD05-116', unitDeath)).toBeUndefined();
    }
  });

  it('ST06 and ST01: places isolated cards in Standalone and orders Link pod Pilots left of Units', () => {
    const st06 = buildStarterDeckFromCatalog('ST06', realCatalog);
    const g06 = buildDeckSynergyGraph(st06, byPrintId, byCardNo);
    expect(g06.standaloneIds).toContain('ST06-004');
    expect(g06.flaws.some((f) => f.kind === 'ISOLATED_TECH' && f.cardNo === 'ST06-004')).toBe(true);
    expect(g06.nodes.find((n) => n.id === 'ST06-004')?.issueCue?.shortCue).toBe('No deck synergy');

    const st01 = buildStarterDeckFromCatalog('ST01', realCatalog);
    const g01 = buildDeckSynergyGraph(st01, byPrintId, byCardNo);
    expect(g01.standaloneIds).toContain('ST01-014');
    expect(g01.flaws.some((f) => f.kind === 'ISOLATED_TECH' && f.cardNo === 'ST01-014')).toBe(true);
    for (const pod of g01.pods) {
      if (pod.kind !== 'LINK_POD') continue;
      for (const lid of pod.leftIds) {
        const node = g01.nodes.find((n) => n.id === lid)!;
        expect(['PILOT', 'COMMAND']).toContain(node.card.type);
      }
      for (const rid of pod.rightIds) {
        const node = g01.nodes.find((n) => n.id === rid)!;
        expect(['UNIT', 'BASE']).toContain(node.card.type);
      }
    }
  });

  it('Flawed ZAFT/Orb: detects all 4 glossary structural flaw categories, GX-Bit 0% cue, and exempts Command Pilots', () => {
    const flawed = makeRealDeck('Flawed ZAFT/Orb', [
      ['ST04-011', 4],
      ['GD01-045', 4],
      ['ST04-006', 3],
      ['ST04-007', 3],
      ['ST04-008', 2],
      ['ST04-016', 4],
      ['ST04-014', 4],
      ['GD01-069', 4],
      ['ST01-009', 3],
      ['ST01-016', 3],
      ['ST04-010', 4],
      ['GD03-062', 4],
      ['ST01-014', 4],
      ['GD02-018', 4],
    ]);
    const graph = buildDeckSynergyGraph(flawed, byPrintId, byCardNo);

    expect(graph.flaws.some((f) => f.kind === 'ORPHAN_PILOT' && f.severity === 'error' && f.cardNo === 'ST04-010')).toBe(true);
    expect(graph.flaws.some((f) => f.kind === 'UNPAIRED_LINK_UNIT' && f.severity === 'warning' && f.cardNo === 'GD01-045')).toBe(true);
    expect(graph.flaws.some((f) => f.kind === 'UNPAIRED_LINK_UNIT' && f.severity === 'warning' && f.cardNo === 'GD01-069')).toBe(true);
    expect(graph.flaws.some((f) => f.kind === 'UNSUPPORTED_PAYOFF' && f.severity === 'warning' && f.cardNo === 'GD01-045')).toBe(true);
    expect(graph.flaws.some((f) => f.kind === 'ISOLATED_TECH' && f.severity === 'info' && f.cardNo === 'ST01-014')).toBe(true);
    expect(graph.flaws.some((f) => f.kind === 'ISOLATED_TECH' && f.severity === 'info' && f.cardNo === 'GD03-062')).toBe(true);
    // GD02-018 (Lv.2 UNIT) legitimately satisfies ST04-014 The Magic Bullet of Dusk's Lv.<=2 UNIT filter.
    expect(findPair(graph.mergedPairs, 'ST04-014', 'GD02-018')).toBeDefined();

    // Command Pilot exemption
    expect(graph.flaws.some((f) => f.kind === 'ORPHAN_PILOT' && f.cardNo === 'ST04-014')).toBe(false);

    // GX-Bit has Dead 0% primary prerequisite cue
    const gxBit = graph.nodes.find((n) => n.id === 'GD03-062');
    expect(gxBit?.issueCue?.prereqStatus).toBe('DEAD');
    expect(gxBit?.issueCue?.shortCue).toBe('0% trigger odds');
  });
});

