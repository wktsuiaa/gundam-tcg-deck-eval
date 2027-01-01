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

