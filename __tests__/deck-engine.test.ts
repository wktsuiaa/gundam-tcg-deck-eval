import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint, OfficialDecksPayload, PacingTier, StrategyBlueprint } from '@/types/gundam';
import { compileCardEffect, evaluatePrerequisiteOdds, type CompiledCardEffect, type EffectShardFile } from '@/lib/effect-parser';
import { doesPilotLinkUnit } from '@/lib/gundam-keywords';
import {
  analyzeDeck,
  buildOfficialReferenceDeckFromCatalog,
  buildStarterDeckFromCatalog,
  computeTurnWinChances,
  createBlankCustomDeck,
  DEFAULT_BLUEPRINT,
  DEFAULT_CONSTRAINTS,
  detectEffectStyles,
  EFFECT_STYLE_META,
  TACTICAL_STYLE_META,
  normalizeBlueprint,
  evaluateConstraintFeasibility,
  exportDeckToText,
  filterPoolByConstraints,
  generateStrategyDeck,
  getRecommendedCardsForStrategy,
  META_ARCHETYPES,
  normalizeTraitFocus,
  OFFICIAL_REFERENCE_DECKS,
  parseDeckFromText,
  resolveCardMap,
  scoreSingleCardSignals,
  STARTER_PRESETS,
  validateDeck,
  OFFICIAL_BAN_LIST,
  getCardRestrictionStatus,
  getEffectiveMaxCopies,
  findBannedPairConflicts,
  isVanillaLv2Cost1Ap2Hp2,
} from '@/lib/deck-engine';

function makeCard(overrides: Partial<GundamCardPrint>): GundamCardPrint {
  const card: GundamCardPrint = {
    printId: overrides.printId ?? 'GD01-001',
    cardNo: overrides.cardNo ?? 'GD01-001',
    name: overrides.name ?? 'Test Unit',
    rarity: overrides.rarity ?? 'C',
    blockIcon: '1',
    lv: 2,
    cost: 2,
    color: 'Blue',
    type: 'UNIT',
    effect: '',
    zones: ['Space'],
    traits: ['Earth Federation'],
    link: '',
    apRaw: '3',
    hpRaw: '3',
    ap: 3,
    hp: 3,
    sourceTitle: 'Mobile Suit Gundam',
    whereToGet: 'GD01',
    imagePath: 'jp/images/cards/card/GD01-001.webp',
    isParallel: false,
    faqs: [],
    packageIds: ['619001'],
    packageNames: ['Booster Pack 1 [GD01]'],
    packageCodes: ['GD01'],
    ...overrides,
  };
  return {
    ...card,
    compiledEffect: overrides.compiledEffect ?? compileCardEffect(card),
  };
}

function buildSyntheticCatalog(): GundamCardPrint[] {
  const cards: GundamCardPrint[] = [];
  for (let i = 1; i <= 18; i++) {
    const no = `GD01-${String(i).padStart(3, '0')}`;
    cards.push(
      makeCard({
        printId: no,
        cardNo: no,
        name: `Federation Unit ${i}`,
        color: i <= 9 ? 'Blue' : 'White',
        type: 'UNIT',
        lv: i <= 8 ? 1 : i <= 15 ? 3 : 5,
        cost: i <= 8 ? 1 : i <= 15 ? 3 : 5,
        ap: i <= 8 ? 2 : 5,
        hp: i <= 8 ? 3 : 5,
        traits: ['White Base Team'],
        link: i <= 15 ? '[Amuro Ray]' : '',
        rarity: i >= 17 ? 'LR' : 'C',
        effect:
          i % 3 === 0
            ? '<Repair 1> <Blocker>'
            : i % 2 === 0
            ? '【Deploy】Draw 1 card.'
            : '<Breach 1>',
      })
    );
  }
  cards.push(
    makeCard({
      printId: 'GD01-088',
      cardNo: 'GD01-088',
      name: 'Amuro Ray',
      color: 'Blue',
      type: 'PILOT',
      lv: 2,
      cost: 1,
      ap: 2,
      hp: 1,
      traits: ['White Base Team'],
      link: '',
      effect: '【When Linked】Rest 1 enemy Unit.',
    }),
    makeCard({
      printId: 'GD01-089',
      cardNo: 'GD01-089',
      name: 'Sayla Mass',
      color: 'White',
      type: 'PILOT',
      lv: 2,
      cost: 1,
      ap: 1,
      hp: 2,
      traits: ['White Base Team'],
      link: '',
      effect: '【When Paired】Reduce the next damage by 2.',
    }),
    makeCard({
      printId: 'GD01-095',
      cardNo: 'GD01-095',
      name: 'Beam Suppression',
      color: 'Blue',
      type: 'COMMAND',
      lv: 2,
      cost: 2,
      ap: null,
      hp: null,
      apRaw: '-',
      hpRaw: '-',
      traits: [],
      effect: 'Choose 1 enemy Unit. It gets AP-3 until end of turn. Destroy it if AP is 0.',
    }),
    makeCard({
      printId: 'GD01-096',
      cardNo: 'GD01-096',
      name: 'Emergency Evacuation',
      color: 'White',
      type: 'COMMAND',
      lv: 3,
      cost: 2,
      ap: null,
      hp: null,
      apRaw: '-',
      hpRaw: '-',
      traits: [],
      effect: 'Return 1 enemy Unit to its owner hand.',
    }),
    makeCard({
      printId: 'GD01-100',
      cardNo: 'GD01-100',
      name: 'White Base',
      color: 'White',
      type: 'BASE',
      lv: 2,
      cost: 2,
      ap: null,
      hp: 6,
      apRaw: '-',
      hpRaw: '6',
      traits: ['White Base Team'],
      effect: '【Deploy】Deploy 1 Unit token.',
    }),
    makeCard({
      printId: 'R-001',
      cardNo: 'R-001',
      name: 'Resource',
      color: 'Colorless',
      type: 'RESOURCE',
      lv: null,
      cost: null,
      ap: null,
      hp: null,
      apRaw: '-',
      hpRaw: '-',
      traits: [],
      effect: '',
    })
  );
  return cards;
}

describe('Strict Import / Export (<qty> <cardNo>)', () => {
  const catalog = buildSyntheticCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(catalog);

  it('rejects 4x syntax, comments, and trailing names while accepting strict "<qty> <cardNo>"', () => {
    const raw = [
      '// Main Deck',
      '4x GD01-001',
      '4 GD01-002 Federation Unit 2',
      '4 GD01-001',
      '4 GD01-088',
      '10 R-001',
    ].join('\n');

    const parsed = parseDeckFromText(raw, byPrintId, byCardNo);
    expect(parsed.unmatched).toHaveLength(3);
    expect(parsed.mainDeck.map((e) => `${e.qty} ${e.cardNo}`)).toEqual([
      '4 GD01-001',
      '4 GD01-088',
    ]);
    expect(parsed.resourceDeck.map((e) => `${e.qty} ${e.cardNo}`)).toEqual(['10 R-001']);
  });

  it('exports strictly "<qty> <cardNo>" with zero trailing names or headers', () => {
    const deck = createBlankCustomDeck(1);
    deck.mainDeck = [{ cardNo: 'GD01-001', printId: 'GD01-001', qty: 4 }];
    deck.resourceDeck = [{ cardNo: 'R-001', printId: 'R-001', qty: 10 }];

    const txt = exportDeckToText(deck, byPrintId, byCardNo);
    expect(txt).toBe('4 GD01-001\n10 R-001');
  });
});

describe('Effect Styles, Coherence (No Series) & Generation Constraints', () => {
  const catalog = buildSyntheticCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(catalog);

  it('detects Effect Styles cleanly from card text', () => {
    const cmd = byCardNo.get('GD01-095')!;
    const styles = detectEffectStyles(cmd);
    expect(styles).toContain('Enemy Destroy');
    expect(styles).toContain('AP Shrink');

    const pilot = byCardNo.get('GD01-089')!;
    expect(detectEffectStyles(pilot)).toContain('Damage Shield');
    expect(detectEffectStyles(pilot)).toContain('Pair Utility');
  });

  it('excludes Series (sourceTitle) from recommendation coherence & scoring', () => {
    const cardA = makeCard({
      printId: 'GD02-001',
      cardNo: 'GD02-001',
      name: 'Alpha Suit',
      sourceTitle: 'Series Alpha',
      traits: ['Zeon'],
    });
    const cardB = makeCard({
      printId: 'GD02-002',
      cardNo: 'GD02-002',
      name: 'Beta Suit',
      sourceTitle: 'Completely Different Series',
      traits: ['Zeon'],
    });

    const bp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'],
      traitFocus: ['Zeon'],
    };

    const recs = getRecommendedCardsForStrategy([cardA, cardB], bp, [], 10);
    expect(recs).toHaveLength(2);
    expect(recs[0].fitScore).toBe(recs[1].fitScore);
    expect(recs[0].coherenceScore).toBe(recs[1].coherenceScore);
  });

  it('matches multi-select Trait Focus using OR logic and normalizes legacy strings', () => {
    expect(normalizeTraitFocus('Zeon')).toEqual(['Zeon']);
    expect(normalizeTraitFocus('')).toEqual([]);
    expect(normalizeTraitFocus(['Zeon', 'zeon', ' Neo Zeon '])).toEqual(['Zeon', 'Neo Zeon']);

    const zeonCard = makeCard({
      printId: 'GD02-010',
      cardNo: 'GD02-010',
      name: 'Zeon Scout',
      traits: ['Zeon'],
    });
    const fedCard = makeCard({
      printId: 'GD02-011',
      cardNo: 'GD02-011',
      name: 'Fed Guard',
      traits: ['Earth Federation'],
    });
    const otherCard = makeCard({
      printId: 'GD02-012',
      cardNo: 'GD02-012',
      name: 'Civ Shuttle',
      traits: ['Civilian'],
    });

    const bp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'],
      traitFocus: ['Zeon', 'Earth Federation'],
      constraints: {
        ...DEFAULT_CONSTRAINTS,
        strictTraitLinkLock: true,
      },
    };

    const pool = filterPoolByConstraints([zeonCard, fedCard, otherCard], bp);
    expect(pool.map((c) => c.cardNo)).toEqual(['GD02-010', 'GD02-011']);
  });

  it('generates a legal 50+10 deck obeying maxCopiesPerCard, maxCost, and rarityCap constraints', () => {
    const bp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: [], // Test Any (Auto Best 2)
      styles: ['Link / Synergy Combo'],
      effectStyles: ['Enemy Destroy', 'Direct Damage'],
      constraints: {
        ...DEFAULT_CONSTRAINTS,
        maxCopiesPerCard: 3,
        maxCost: 4,
        rarityCap: 'NO_LR',
      },
    };

    const generated = generateStrategyDeck(catalog, bp);
    expect(generated.feasibility.feasible).toBe(true);
    expect(generated.resolvedColors.length).toBeGreaterThan(0);

    const deck = createBlankCustomDeck(1);
    deck.mainDeck = generated.mainDeck;
    deck.resourceDeck = generated.resourceDeck;

    const validation = validateDeck(deck, byPrintId, byCardNo);
    expect(validation.isLegal).toBe(true);
    expect(validation.mainCount).toBe(50);
    expect(validation.resourceCount).toBe(10);

    for (const entry of deck.mainDeck) {
      expect(entry.qty).toBeLessThanOrEqual(3);
      const card = byCardNo.get(entry.cardNo)!;
      expect(card.cost ?? 0).toBeLessThanOrEqual(4);
      expect(card.rarity).not.toBe('LR');
    }
  });

  it('flags infeasible constraints when card pool cannot reach 50 cards', () => {
    const tinyPool = catalog.slice(0, 5);
    const feasibility = evaluateConstraintFeasibility(tinyPool, DEFAULT_BLUEPRINT);
    expect(feasibility.feasible).toBe(false);
  });
});

describe('Playbook Turn 1-6+ Best/Worst Actions & Turn Win-Chance Settings', () => {
  const catalog = buildSyntheticCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(catalog);

  it('produces Turn 1-6+ insights and varies win chance across Turn Order & Hand settings', () => {
    const generated = generateStrategyDeck(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'White'],
    });
    const deck = createBlankCustomDeck(1);
    deck.mainDeck = generated.mainDeck;
    deck.resourceDeck = generated.resourceDeck;

    const analysis = analyzeDeck(deck, byPrintId, byCardNo);
    expect(analysis.playbook.turnInsights).toHaveLength(6);
    expect(analysis.playbook.turnInsights[0].turnLabel).toBe('Turn 1');
    expect(analysis.playbook.turnInsights[5].turnLabel).toBe('Turn 6+');
    expect(analysis.playbook.turnInsights[0].bestAction.length).toBeGreaterThan(10);
    expect(analysis.playbook.turnInsights[0].worstAction.length).toBeGreaterThan(10);

    const expandedPool = deck.mainDeck.flatMap((e) =>
      Array.from({ length: e.qty }, () => byCardNo.get(e.cardNo)!)
    );

    const optimalFirst = computeTurnWinChances(
      analysis,
      expandedPool,
      'first',
      META_ARCHETYPES[0],
      'optimal'
    );
    const mulliganedFirst = computeTurnWinChances(
      analysis,
      expandedPool,
      'first',
      META_ARCHETYPES[0],
      'mulliganed'
    );

    expect(optimalFirst).toHaveLength(6);
    expect(optimalFirst[0].winChancePct).toBeGreaterThan(mulliganedFirst[0].winChancePct);
  });
});

describe('Seam 2: Parsed Effect Styles, False-Positive Fixes & Knowledge Map Synergy', () => {
  const st09006 = makeCard({
    printId: 'ST09-006',
    cardNo: 'ST09-006',
    name: 'Sword Impulse Gundam',
    color: 'Purple',
    type: 'UNIT',
    lv: 4,
    cost: 2,
    ap: 4,
    hp: 2,
    traits: ['ZAFT', 'Minerva Squad'],
    link: '(Coordinator) Trait / (Minerva Squad) Trait',
    effect:
      '【Deploy】If you deploy this Unit from your trash, choose 1 enemy Unit that is Lv.3 or lower. Destroy it.',
  });

  const st09001 = makeCard({
    printId: 'ST09-001',
    cardNo: 'ST09-001',
    name: 'Impulse Gundam',
    color: 'Purple',
    type: 'UNIT',
    lv: 3,
    cost: 2,
    ap: 3,
    hp: 3,
    traits: ['ZAFT', 'Minerva Squad'],
    link: '[Shinn Asuka]',
    effect:
      '【Activate･Main】②, return this Unit to the bottom of its owner\'s deck：Choose 1 Unit card with "Impulse Gundam" in its card name that is Lv.4 or higher from your trash. Deploy it.',
  });

  const kiraBurst = makeCard({
    printId: 'ST04-010',
    cardNo: 'ST04-010',
    name: 'Kira Yamato',
    color: 'White',
    type: 'PILOT',
    lv: 4,
    cost: 1,
    ap: 2,
    hp: 1,
    traits: ['Earth Alliance', 'Coordinator'],
    link: '',
    effect:
      '【Burst】Add this card to your hand.\n【Attack】Choose 1 enemy Unit. It gets AP-2 during this battle.',
  });

  const blastBlocker = makeCard({
    printId: 'ST09-007',
    cardNo: 'ST09-007',
    name: 'Blast Impulse Gundam',
    color: 'Purple',
    type: 'UNIT',
    lv: 5,
    cost: 3,
    ap: 5,
    hp: 3,
    traits: ['ZAFT', 'Minerva Squad'],
    link: '[Shinn Asuka]',
    effect: '<Blocker> (Rest this Unit to change the attack target to it.)',
  });

  it('eliminates Card Draw / Deck Search false positives on ST09-006 and applies conditional discount', () => {
    expect(detectEffectStyles(st09006)).toEqual(['Enemy Destroy', 'Trash Payoff']);
    const sig = scoreSingleCardSignals(st09006);
    expect(sig.hasSearch).toBe(false);
    expect(sig.hasRemoval).toBe(true);
    expect(sig.liquidity).toBe(0);

    // Unconditional destroy Command should outscore conditional ST09-006 on Control axis
    const unconditionalDestroy = makeCard({
      printId: 'TST-DEST',
      cardNo: 'TST-DEST',
      name: 'Direct Destroy',
      color: 'Purple',
      type: 'COMMAND',
      effect: '【Main】Choose 1 enemy Unit that is Lv.3 or lower. Destroy it.',
    });
    expect(scoreSingleCardSignals(unconditionalDestroy).control).toBeGreaterThan(sig.control);
  });

  it('prevents 【Burst】Add to hand and <Blocker> reminder text from inflating Draw/Rest signals', () => {
    expect(detectEffectStyles(kiraBurst)).toEqual(['AP Shrink']);
    const kiraSig = scoreSingleCardSignals(kiraBurst);
    expect(kiraSig.hasDraw).toBe(false);
    expect(kiraSig.hasSearch).toBe(false);
    expect(kiraSig.liquidity).toBe(0);

    expect(detectEffectStyles(blastBlocker)).toEqual(['Blocker & Ready']);
    expect(scoreSingleCardSignals(blastBlocker).hasRest).toBe(false);
  });

  it('surfaces Knowledge Map Enabler-Payoff combo and recommendation boost for Impulse -> Sword Impulse', () => {
    const filler = Array.from({ length: 12 }, (_, i) =>
      makeCard({
        printId: `ST09-F${i}`,
        cardNo: `ST09-F${i}`,
        name: `ZAFT Trooper ${i}`,
        color: 'Purple',
        type: 'UNIT',
        traits: ['ZAFT'],
        effect: '-',
      })
    );
    const pool = [st09001, st09006, ...filler];
    const { byPrintId, byCardNo } = resolveCardMap(pool);

    const deck = createBlankCustomDeck(1);
    deck.mainDeck = [
      { cardNo: 'ST09-001', printId: 'ST09-001', qty: 4 },
      { cardNo: 'ST09-006', printId: 'ST09-006', qty: 4 },
      ...filler.slice(0, 10).map((f) => ({ cardNo: f.cardNo, printId: f.printId, qty: 4 })),
    ];
    const analysis = analyzeDeck(deck, byPrintId, byCardNo);
    expect(
      analysis.playbook.combos.some(
        (c) => c.description.includes('Impulse Gundam') && c.description.includes('Sword Impulse Gundam')
      )
    ).toBe(true);

    const bp: StrategyBlueprint = { ...DEFAULT_BLUEPRINT, colors: ['Purple'] };
    const withEnabler = getRecommendedCardsForStrategy(
      pool,
      bp,
      [{ cardNo: 'ST09-001', printId: 'ST09-001', qty: 4 }],
      15
    );
    const withoutEnabler = getRecommendedCardsForStrategy(
      [st09006, ...filler],
      bp,
      [],
      15
    );
    const recWith = withEnabler.find((r) => r.card.cardNo === 'ST09-006')!;
    const recWithout = withoutEnabler.find((r) => r.card.cardNo === 'ST09-006')!;
    expect(recWith.fitScore).toBeGreaterThan(recWithout.fitScore);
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

  const dir = path.join(process.cwd(), 'data', 'collections');
  const out: GundamCardPrint[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const card of (raw.cards ?? []) as GundamCardPrint[]) {
      const compiledEffect = effectsByCardNo.get(card.cardNo);
      out.push(compiledEffect ? { ...card, compiledEffect } : card);
    }
  }
  return out;
}

describe('Seam 3: Effect Prerequisite Enforcement, Trait Cohesion & Multi-Pass Deck Builder', () => {
  const realCatalog = loadRealCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(realCatalog);

  const zaftMidrangeBp: StrategyBlueprint = {
    ...DEFAULT_BLUEPRINT,
    colors: ['Purple', 'Red'],
    pacing: 'Midrange Tempo',
    styles: ['Midrange / Value'],
    traitFocus: ['ZAFT'],
    effectStyles: ['Enemy Destroy', 'Trash Payoff'],
  };

  it('stops tagging GD05-112 and GD05-113 as Card Draw or Deck Search', () => {
    for (const cardNo of ['GD05-112', 'GD05-113']) {
      const card = byCardNo.get(cardNo)!;
      expect(detectEffectStyles(card)).not.toContain('Card Draw');
      expect(detectEffectStyles(card)).not.toContain('Deck Search');
      expect(scoreSingleCardSignals(card).hasSearch).toBe(false);
    }
  });

  it('penalizes unmet Effect Prerequisites (MF/Zeon/Neo Zeon) while rewarding generic removal and self-mill ZAFT enablers', () => {
    const recsEmpty = getRecommendedCardsForStrategy(realCatalog, zaftMidrangeBp, [], 400);
    const byNoEmpty = new Map(recsEmpty.map((r) => [r.card.cardNo, r]));

    expect(byNoEmpty.get('ST09-009')!.fitScore).toBeGreaterThan(byNoEmpty.get('GD05-112')!.fitScore);
    expect(byNoEmpty.get('ST05-014')!.fitScore).toBeGreaterThan(byNoEmpty.get('GD05-113')!.fitScore);
    expect(byNoEmpty.get('GD05-112')!.reason).toMatch(/Requires \(MF\)/i);

    // With Trash-recursion & Minerva Squad Units in deck, GD04-116 Reliable Big Brother gets full self-mill synergy
    const withMinervaUnits = [
      { cardNo: 'ST09-001', printId: byCardNo.get('ST09-001')!.printId, qty: 4 },
      { cardNo: 'ST09-006', printId: byCardNo.get('ST09-006')!.printId, qty: 4 },
      { cardNo: 'ST09-002', printId: byCardNo.get('ST09-002')!.printId, qty: 4 },
    ];
    const recsWithUnits = getRecommendedCardsForStrategy(realCatalog, zaftMidrangeBp, withMinervaUnits, 400);
    const rec4116 = recsWithUnits.find((r) => r.card.cardNo === 'GD04-116')!;
    expect(rec4116.fitScore).toBeGreaterThan(recsWithUnits.find((r) => r.card.cardNo === 'GD05-112')!.fitScore);
  });

  it('builds a legal 50+10 Purple/Red ZAFT Midrange deck with zero dead-brick (MF)/(Zeon) Commands', () => {
    const generated = generateStrategyDeck(realCatalog, zaftMidrangeBp);
    expect(generated.feasibility.feasible).toBe(true);

    const deck = createBlankCustomDeck(1);
    deck.mainDeck = generated.mainDeck;
    deck.resourceDeck = generated.resourceDeck;
    const validation = validateDeck(deck, byPrintId, byCardNo);
    expect(validation.isLegal).toBe(true);
    expect(validation.mainCount).toBe(50);

    const cardNos = new Set(generated.mainDeck.map((e) => e.cardNo));
    expect(cardNos.has('GD05-112')).toBe(false);
    expect(cardNos.has('GD05-113')).toBe(false);
    expect(cardNos.has('GD06-116')).toBe(false);
    expect(cardNos.has('GD05-115')).toBe(false);

    // Count ZAFT copies and verify every primaryClause Effect Prerequisite has Reliable hypergeometric odds
    let zaftCopies = 0;
    const expanded = generated.mainDeck.map((e) => ({ card: byCardNo.get(e.cardNo)!, qty: e.qty }));
    for (const { card, qty } of expanded) {
      if (card.traits.includes('ZAFT')) zaftCopies += qty;
      for (const prereq of card.compiledEffect?.prerequisites ?? []) {
        if (!prereq.primaryClause) continue;
        const odds = evaluatePrerequisiteOdds(card, prereq, expanded, 50);
        expect(odds.status).toBe('RELIABLE');
      }
    }
    expect(zaftCopies).toBeGreaterThanOrEqual(24);
  });

  it('recognizes Command-Pilots and Name-Aliased Pilots in doesPilotLinkUnit and LINK prerequisites', () => {
    const eb01076 = byCardNo.get('EB01-076')!;
    const gd02098 = byCardNo.get('GD02-098')!;
    const loweUnit = makeCard({
      cardNo: 'TST-LOWE',
      printId: 'TST-LOWE',
      type: 'UNIT',
      name: 'Gundam Astray Red Frame',
      link: '[Lowe Guele]',
    });
    const charUnit = makeCard({
      cardNo: 'TST-CHAR',
      printId: 'TST-CHAR',
      type: 'UNIT',
      name: 'Char Zaku II',
      link: '[Char Aznable]',
    });

    expect(doesPilotLinkUnit(eb01076, loweUnit)).toBe(true);
    expect(doesPilotLinkUnit(gd02098, charUnit)).toBe(true);
    expect(
      eb01076.compiledEffect?.abilities.some(
        (a) => a.kind === 'CONTINUOUS_MODIFIER' && a.modifier.type === 'GRANT_PILOT_MODE' && a.modifier.pilotName === 'Lowe Guele'
      )
    ).toBe(true);

    const deck = createBlankCustomDeck(1);
    deck.mainDeck = [
      { cardNo: loweUnit.cardNo, printId: loweUnit.printId, qty: 4 },
      { cardNo: eb01076.cardNo, printId: eb01076.printId, qty: 4 },
    ];
    const map = resolveCardMap([loweUnit, eb01076]);
    const analysis = analyzeDeck(deck, map.byPrintId, map.byCardNo);
    expect(analysis.linkCoveragePct).toBe(100);
    expect(analysis.playbook.combos.some((c) => c.category === 'Link Pair' && c.cards.some((x) => x.cardNo === eb01076.cardNo))).toBe(true);

    const st09003 = byCardNo.get('ST09-003')!;
    expect(st09003.compiledEffect?.prerequisites.some((p) => p.kind === 'LINK' && p.names?.includes('Athrun Zala'))).toBe(true);
  });
});

describe('Strategy vocabulary & 22 System-Computed Effect Styles', () => {
  it('offers the 22 system-computed Effect Styles across 6 folders', () => {
    expect(TACTICAL_STYLE_META.map((m) => m.tag)).toEqual([
      'Rush / Aggro',
      'Midrange / Value',
      'Control / Attrition',
      'Ramp / Big Unit',
      'Link / Synergy Combo',
      'Burn / Ping',
    ]);
    expect(EFFECT_STYLE_META).toHaveLength(22);
    expect(EFFECT_STYLE_META.map((m) => m.tag)).toEqual([
      'Direct Damage',
      'AP Boost',
      'Combat Keywords',
      'Combat Mobility',
      'Enemy Destroy',
      'Bounce & Deck',
      'Rest & Disrupt',
      'AP Shrink',
      'Blocker & Ready',
      'Repair & Heal',
      'Damage Shield',
      'Token & Deploy',
      'Card Draw',
      'Deck Search',
      'Trash Payoff',
      'Ramp & Cost',
      'Pair Utility',
      'Link Payoff',
      'Trash Fuel',
      'Death Trigger',
      'Self-Damage',
      'Self-Sacrifice',
    ]);
  });

  it('scores Direct Damage from lowered damage steps, not from card cost', () => {
    const pinger = makeCard({
      cardNo: 'T-PING',
      printId: 'T-PING',
      type: 'COMMAND',
      cost: 3,
      ap: null,
      hp: null,
      effect: '【Main】Choose 1 enemy Unit. Deal 2 damage to it.',
    });
    const vanilla = makeCard({ cardNo: 'T-VAN', printId: 'T-VAN', type: 'COMMAND', cost: 3, ap: null, hp: null, effect: '' });
    expect(detectEffectStyles(pinger)).toContain('Direct Damage');
    expect(scoreSingleCardSignals(pinger).attack).toBeGreaterThan(scoreSingleCardSignals(vanilla).attack);
  });

  it('replaces the Tempo axis with attack on analyzed decks', () => {
    const analysis = analyzeDeck(createBlankCustomDeck(1), new Map(), new Map());
    expect(Object.keys(analysis.hexagon)).toContain('attack');
    expect(Object.keys(analysis.hexagon)).not.toContain('tempo');
  });

  it('migrates legacy strategies and drops legacy Effect Style names without auto-mapping per ADR-0008', () => {
    const legacy = {
      ...DEFAULT_BLUEPRINT,
      styles: ['Shield Breach'],
      effectStyles: ['Removal / Disrupt', 'Rest Lock', 'Direct Damage'],
      targetHexagon: { aggro: 60, defense: 50, tempo: 77, liquidity: 40, synergy: 30, control: 20 },
    } as unknown as StrategyBlueprint;
    const next = normalizeBlueprint(legacy);
    expect(next.styles).toEqual(['Rush / Aggro']);
    expect(next.effectStyles).toEqual(['Direct Damage']);
    expect(next.targetHexagon.attack).toBe(DEFAULT_BLUEPRINT.targetHexagon.attack);
    expect(next.targetHexagon.aggro).toBe(60);
    expect('tempo' in next.targetHexagon).toBe(false);
  });

  it('reads pre-compiled effectStyles from compiledEffect and classifies Resource SET_ACTIVE as Ramp & Cost', () => {
    const { byCardNo: catalogByNo } = resolveCardMap(loadRealCatalog());
    const st01011 = catalogByNo.get('ST01-011')!;
    expect(st01011.compiledEffect?.effectStyles).toContain('Ramp & Cost');
    expect(detectEffectStyles(st01011)).toContain('Ramp & Cost');
    expect(scoreSingleCardSignals(st01011).hasRamp).toBe(true);
  });
});

describe('Official Banned, Restricted, and Banned Pair Rules', () => {
  const realCards = loadRealCatalog();
  const { byPrintId: realByPrintId, byCardNo: realByCardNo } = resolveCardMap(realCards);
  const resCard = realCards.find((c) => c.type === 'RESOURCE')!;

  const make50Base = (overrides: { cardNo: string; qty: number }[]) => {
    const entries = overrides.map((o) => {
      const c = realByCardNo.get(o.cardNo)!;
      return { cardNo: c.cardNo, printId: c.printId, qty: o.qty };
    });
    const used = entries.reduce((s, e) => s + e.qty, 0);
    // Fill remaining slots with legal Blue/White units & commands
    const fillers = ['ST01-001', 'ST01-002', 'ST01-003', 'ST01-004', 'ST01-006', 'ST01-007', 'ST01-008', 'ST01-009', 'ST01-011', 'ST01-012', 'ST01-013', 'ST01-014', 'ST01-015'];
    let rem = 50 - used;
    for (const no of fillers) {
      if (rem <= 0) break;
      if (entries.some((e) => e.cardNo === no)) continue;
      const c = realByCardNo.get(no)!;
      const q = Math.min(4, rem);
      entries.push({ cardNo: c.cardNo, printId: c.printId, qty: q });
      rem -= q;
    }
    const deck = createBlankCustomDeck(1);
    deck.mainDeck = entries;
    deck.resourceDeck = [{ cardNo: resCard.cardNo, printId: resCard.printId, qty: 10 }];
    return deck;
  };

  it('rejects Banned GD01-020 Anksha and enforces Restricted <2> on ST02-016 Corsica Base', () => {
    const anksha = realByCardNo.get('GD01-020')!;
    const corsica = realByCardNo.get('ST02-016')!;
    expect(getCardRestrictionStatus(anksha, OFFICIAL_BAN_LIST).status).toBe('BANNED');
    expect(getEffectiveMaxCopies(anksha, 4, OFFICIAL_BAN_LIST, false)).toBe(0);
    expect(getCardRestrictionStatus(corsica, OFFICIAL_BAN_LIST).status).toBe('RESTRICTED');
    expect(getEffectiveMaxCopies(corsica, 4, OFFICIAL_BAN_LIST, false)).toBe(2);

    const bannedDeck = make50Base([{ cardNo: 'GD01-020', qty: 1 }]);
    const bannedRes = validateDeck(bannedDeck, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(bannedRes.isLegal).toBe(false);
    expect(bannedRes.errors.some((e) => e.includes('GD01-020') && e.includes('Banned'))).toBe(true);

    const overRestricted = make50Base([{ cardNo: 'ST02-016', qty: 3 }]);
    const restrErr = validateDeck(overRestricted, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(restrErr.isLegal).toBe(false);
    expect(restrErr.errors.some((e) => e.includes('ST02-016') && e.includes('Restricted'))).toBe(true);

    const legalRestricted = make50Base([{ cardNo: 'ST02-016', qty: 2 }]);
    const legalRes = validateDeck(legalRestricted, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(legalRes.isLegal).toBe(true);
  });

  it('rejects explicit Banned Pairs (ST01-010 + ST05-010 and GD01-008 + GD05-015) and Lv.2 2/2 vanilla combinations including GD06', () => {
    const pilotPairDeck = make50Base([
      { cardNo: 'ST01-010', qty: 2 },
      { cardNo: 'ST05-010', qty: 2 },
    ]);
    const pilotRes = validateDeck(pilotPairDeck, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(pilotRes.isLegal).toBe(false);
    expect(pilotRes.errors.some((e) => e.includes('ST01-010') && e.includes('ST05-010'))).toBe(true);

    const unitPairDeck = make50Base([
      { cardNo: 'GD01-008', qty: 2 },
      { cardNo: 'GD05-015', qty: 2 },
    ]);
    const unitRes = validateDeck(unitPairDeck, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(unitRes.isLegal).toBe(false);
    expect(unitRes.errors.some((e) => e.includes('GD01-008') && e.includes('GD05-015'))).toBe(true);

    // Dynamic Lv.2 Cost 1 2AP/2HP vanilla predicate catches GD06 prints as well
    const gd06Gaza = realByCardNo.get('GD06-028')!;
    const gd06Windam = realByCardNo.get('GD06-047')!;
    expect(isVanillaLv2Cost1Ap2Hp2(gd06Gaza)).toBe(true);
    expect(isVanillaLv2Cost1Ap2Hp2(gd06Windam)).toBe(true);

    const vanillaMixDeck = make50Base([
      { cardNo: 'GD06-028', qty: 2 },
      { cardNo: 'ST01-005', qty: 2 },
    ]);
    const vanillaRes = validateDeck(vanillaMixDeck, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(vanillaRes.isLegal).toBe(false);
    expect(vanillaRes.errors.some((e) => e.includes('GD06-028') && e.includes('ST01-005'))).toBe(true);

    // Single Lv.2 vanilla up to 4 copies is legal
    const singleVanilla = make50Base([{ cardNo: 'ST01-005', qty: 4 }]);
    expect(validateDeck(singleVanilla, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST).isLegal).toBe(true);
  });

  it('allows Casual Mode (ignoreBanList) override with warnings instead of errors', () => {
    const deck = make50Base([{ cardNo: 'GD01-020', qty: 2 }]);
    deck.strategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      constraints: { ...DEFAULT_CONSTRAINTS, ignoreBanList: true },
    };
    const res = validateDeck(deck, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(res.isLegal).toBe(true);
    expect(res.warnings.some((w) => w.startsWith('[Casual Mode]') && w.includes('GD01-020'))).toBe(true);
  });

  it('excludes Banned cards, caps Restricted cards, and blocks Banned Pair partners in Strategy Generator & recommendations', () => {
    const bp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'Purple'],
      pacing: 'Early Rush',
      styles: ['Rush / Aggro'],
    };
    const pool = filterPoolByConstraints(realCards, bp, OFFICIAL_BAN_LIST);
    expect(pool.some((c) => c.cardNo === 'GD01-020')).toBe(false);

    // Recommendations exclude ST05-010 when ST01-010 is already in the deck
    const recs = getRecommendedCardsForStrategy(
      realCards,
      bp,
      [{ cardNo: 'ST01-010', printId: 'ST01-010', qty: 1 }],
      200,
      OFFICIAL_BAN_LIST
    );
    expect(recs.some((r) => r.card.cardNo === 'ST05-010')).toBe(false);

    // Generated deck must pass strict official validateDeck
    const gen = generateStrategyDeck(realCards, bp, OFFICIAL_BAN_LIST);
    expect(gen.mainDeck.length).toBeGreaterThan(0);
    const genDeck = {
      ...createBlankCustomDeck(1),
      mainDeck: gen.mainDeck,
      resourceDeck: gen.resourceDeck,
      strategyBlueprint: bp,
    };
    const val = validateDeck(genDeck, realByPrintId, realByCardNo, OFFICIAL_BAN_LIST);
    expect(val.isLegal).toBe(true);
    expect(val.errors).toEqual([]);

    // Also verify feasibility caps ST02-016 at 2 slots instead of 4
    const corsicaOnlyBp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'],
      constraints: { ...DEFAULT_CONSTRAINTS, allowedPackageCodes: ['ST02'], maxCopiesPerCard: 4 },
    };
    const feasWithBan = evaluateConstraintFeasibility(realCards, corsicaOnlyBp, OFFICIAL_BAN_LIST);
    const feasCasual = evaluateConstraintFeasibility(
      realCards,
      { ...corsicaOnlyBp, constraints: { ...corsicaOnlyBp.constraints, ignoreBanList: true } },
      OFFICIAL_BAN_LIST
    );
    expect(feasWithBan.maxCards).toBe(feasCasual.maxCards - 2);
    expect(findBannedPairConflicts(realByCardNo.get('ST05-010')!, new Set(['ST01-010']), realByCardNo, OFFICIAL_BAN_LIST)).toHaveLength(1);
  });
});

describe('Starter Decks (ST01–ST14+) & Official Reference Decks Regression Suite', () => {
  const realCatalog = loadRealCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(realCatalog);
  const VALID_PACING_TIERS: readonly PacingTier[] = [
    'Early Rush',
    'Midrange Tempo',
    'Late-Game Control',
    'Ramp / Combo',
  ];
  const HEXAGON_KEYS = ['aggro', 'defense', 'attack', 'liquidity', 'synergy', 'control'] as const;
  const EXPECTED_STARTER_CODES = Array.from(
    { length: 14 },
    (_, i) => `ST${String(i + 1).padStart(2, '0')}`
  );
  const sumQty = (entries: { qty: number }[]) => entries.reduce((sum, entry) => sum + entry.qty, 0);

  it('analyzes all available Starter Decks (ST01–ST14+) with valid 50+10 counts, finite Hexagon scores, and non-empty Deck Tactical Profile', () => {
    const presetCodes = STARTER_PRESETS.map((p) => p.code);
    for (const code of EXPECTED_STARTER_CODES) {
      expect(presetCodes, `Missing Starter Deck preset ${code}`).toContain(code);
    }

    for (const preset of STARTER_PRESETS) {
      const deck = buildStarterDeckFromCatalog(preset.code, realCatalog);
      expect(sumQty(deck.mainDeck), `${preset.code} Main Deck count`).toBe(50);
      expect(sumQty(deck.resourceDeck), `${preset.code} Resource Deck count`).toBe(10);

      const analysis = analyzeDeck(deck, byPrintId, byCardNo);
      for (const axis of HEXAGON_KEYS) {
        const value = analysis.hexagon[axis];
        expect(Number.isFinite(value), `${preset.code} hexagon.${axis} must be finite`).toBe(true);
        expect(value, `${preset.code} hexagon.${axis} >= 0`).toBeGreaterThanOrEqual(0);
        expect(value, `${preset.code} hexagon.${axis} <= 100`).toBeLessThanOrEqual(100);
      }

      expect(analysis.styles.length, `${preset.code} Deck Tactical Profile styles`).toBeGreaterThan(0);
      expect(analysis.styles.length).toBeLessThanOrEqual(3);
      expect(VALID_PACING_TIERS).toContain(analysis.pacing);
      expect(analysis.breakdowns).toHaveLength(6);
      expect(analysis.matchups).toHaveLength(META_ARCHETYPES.length);
    }
  });

  it('hydrates and analyzes all ingested Official Reference Decks cleanly while keeping META_ARCHETYPES strictly separate', () => {
    const decksPayload = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'data', 'decks.json'), 'utf8')
    ) as OfficialDecksPayload;
    expect(OFFICIAL_REFERENCE_DECKS.length).toBeGreaterThanOrEqual(58);
    expect(OFFICIAL_REFERENCE_DECKS).toHaveLength(decksPayload.decks.length);

    const metaNames = META_ARCHETYPES.map((a) => a.name);
    const metaNameSet = new Set(metaNames);

    for (const refDeck of OFFICIAL_REFERENCE_DECKS) {
      expect(metaNameSet.has(refDeck.id), `${refDeck.id} must not appear in META_ARCHETYPES`).toBe(false);
      expect(metaNameSet.has(refDeck.title), `${refDeck.title} must not appear in META_ARCHETYPES`).toBe(false);

      const hydrated = buildOfficialReferenceDeckFromCatalog(refDeck.id, realCatalog);
      expect(hydrated, `${refDeck.id} failed to hydrate`).not.toBeNull();
      const expectedMainCount = sumQty(refDeck.mainDeck);
      expect(expectedMainCount, `${refDeck.id} source Main Deck count`).toBeGreaterThan(0);
      expect(sumQty(hydrated!.mainDeck), `${refDeck.id} Main Deck count`).toBe(expectedMainCount);
      if (refDeck.format === 'standard') {
        expect(sumQty(hydrated!.mainDeck), `${refDeck.id} Standard Main Deck count`).toBe(50);
      }
      expect(sumQty(hydrated!.resourceDeck), `${refDeck.id} Resource Deck count`).toBe(10);

      // Guardrail: never assert tournament banlist Deck Legality or golden meta win-rates on Official Reference Decks.
      const analysis = analyzeDeck(hydrated!, byPrintId, byCardNo);
      for (const axis of HEXAGON_KEYS) {
        const value = analysis.hexagon[axis];
        expect(Number.isFinite(value), `${refDeck.id} hexagon.${axis} must be finite`).toBe(true);
        expect(value, `${refDeck.id} hexagon.${axis} >= 0`).toBeGreaterThanOrEqual(0);
        expect(value, `${refDeck.id} hexagon.${axis} <= 100`).toBeLessThanOrEqual(100);
      }

      expect(analysis.styles.length, `${refDeck.id} Deck Tactical Profile styles`).toBeGreaterThan(0);
      expect(VALID_PACING_TIERS).toContain(analysis.pacing);
      expect(analysis.matchups).toHaveLength(META_ARCHETYPES.length);
      expect(analysis.matchups.map((m) => m.opponentName)).toEqual(metaNames);
    }
  });
});
