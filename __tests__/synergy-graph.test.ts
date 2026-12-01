import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint, SavedDeck } from '@/types/gundam';
import { compileCardEffect, type EffectShardFile } from '@/lib/effect-parser';
import { buildDeckSynergyGraph, buildStarterDeckFromCatalog, resolveCardMap } from '@/lib/deck-engine';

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
      effect: 'Draw 2 cards, then discard 1 card.',
    });
    const trashScaler = makeCard({
      cardNo: 'U-022',
      name: 'Psycho Zaku',
      type: 'UNIT',
      lv: 4,
      cost: 3,
      traits: ['Zeon'],
      effect: '【Attack】While you have 5 or more cards in your trash, deal 2 damage to 1 enemy Unit.',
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
      graph.edges.some(
        (e) =>
          e.layer === 'REMOVAL_TRIGGER' &&
          ((e.source === 'C-021' && e.target === 'U-022') || (e.source === 'C-020' && e.target === 'U-021'))
      )
    ).toBe(true);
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
    expect(graph.summary.errorCount).toBe(0);
  });
});
