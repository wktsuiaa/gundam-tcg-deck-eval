import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint, StrategyBlueprint, TacticalStyleTag } from '@/types/gundam';
import {
  compileCardEffect,
  evaluatePrerequisiteOdds,
  formatPrerequisiteWindow,
  type CompiledCardEffect,
  type EffectShardFile,
} from '@/lib/effect-parser';
import {
  CANDIDATE_RANKING_RULES,
  DEFAULT_BLUEPRINT,
  DEFAULT_CONSTRAINTS,
  MIN_CANDIDATE_SLOT_DIFF,
  OFFICIAL_BAN_LIST,
  countDifferingDeckSlots,
  createBlankCustomDeck,
  enumerateCandidateColorSets,
  evaluateCardDeckFit,
  evaluateConstraintFeasibility,
  generateStrategyDeck,
  generateTopStrategyDecks,
  getRecommendedCardsForStrategy,
  getStrategyTargetHexagon,
  normalizeBlueprint,
  resolveCardMap,
  resolveSeedAnchoredColors,
  scoreCandidateDeck,
  validateDeck,
} from '@/lib/deck-engine';
import { evaluateCardPrerequisites, getActiveEffectStyles } from '@/lib/deck-engine/candidate-prerequisites';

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

describe('ADR-0009: Lv.-Scaled Odds, Locked Seed Cards, and Core-Package Top 3 Candidate Deck Generation', () => {
  const catalog = loadRealCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(catalog);
  const resCard = catalog.find((c) => c.type === 'RESOURCE')!;

  const makeDeck = (name: string, entries: readonly (readonly [string, number])[]) => {
    const deck = createBlankCustomDeck(1);
    deck.name = name;
    deck.mainDeck = entries.map(([cardNo, qty]) => {
      const card = byCardNo.get(cardNo);
      if (!card) throw new Error(`Unknown cardNo: ${cardNo}`);
      return { cardNo: card.cardNo, printId: card.printId, qty };
    });
    deck.resourceDeck = [{ cardNo: resCard.cardNo, printId: resCard.printId, qty: 10 }];
    return deck;
  };

  it('evaluates Lv. 3 Pilots/Command Pilots at Turn 3 (8 base) and surfaces transparent window math in card-inspector fixTips', () => {
    // Lv. 3 Pilot with LINK prerequisite keeps a 4-of named Unit Reliable (51% >= 50%) at Turn 3 (8 cards)
    const lv3Pilot = catalog.find(
      (c) =>
        c.type === 'PILOT' &&
        (c.lv ?? 9) <= 3 &&
        (c.compiledEffect?.prerequisites ?? []).some((p) => p.kind === 'LINK')
    )!;
    expect(lv3Pilot).toBeDefined();
    const linkPrereq = lv3Pilot.compiledEffect!.prerequisites.find((p) => p.kind === 'LINK')!;
    const matchingUnit = catalog.find(
      (u) =>
        u.type === 'UNIT' &&
        evaluatePrerequisiteOdds(lv3Pilot, linkPrereq, [{ card: u, qty: 4 }], 50).matchCount === 4
    )!;
    expect(matchingUnit).toBeDefined();

    const pilotOdds = evaluatePrerequisiteOdds(lv3Pilot, linkPrereq, [{ card: matchingUnit, qty: 4 }], 50);
    expect(pilotOdds.playTurn).toBe(3);
    expect(pilotOdds.baseWindow).toBe(8);
    expect(pilotOdds.drawSearchBoost).toBe(0);
    expect(pilotOdds.effectiveWindow).toBe(8);
    expect(pilotOdds.status).toBe('RELIABLE');
    expect(pilotOdds.hitPct).toBeGreaterThanOrEqual(50);
    expect(formatPrerequisiteWindow(pilotOdds)).toBe('Turn 3 (8 cards)');

    // Card Inspector fixTips reports transparent Turn + Draw/Search math
    const strikeRouge = byCardNo.get('GD01-069')!; // Lv.3 -> Turn 3 base 8
    const deckWithDraw = makeDeck('Draw Boost Test', [
      ['GD01-069', 4],
      ['ST01-009', 2], // only 2 White Blockers -> Shaky even with +2 boost (10 cards -> 36%)
      ['GD01-118', 4], // Lv.2 Draw 2, discard 1 -> +2 boost
    ]);
    const fit = evaluateCardDeckFit(strikeRouge, deckWithDraw, byPrintId, byCardNo);
    expect(fit.prerequisiteEval.items[0].baseWindow).toBe(8);
    expect(fit.prerequisiteEval.items[0].drawSearchBoost).toBe(2);
    expect(fit.prerequisiteEval.items[0].effectiveWindow).toBe(10);
    expect(fit.fixTips[0].tip).toContain('Turn 3 (8 base + 2 Draw/Search = 10 cards)');
  });

  it('normalizes lockedSeeds backward-compatibly, auto-anchors colors, and fails evaluateConstraintFeasibility closed on all conflicts', () => {
    // 1. Backward-compatible normalization for saved localStorage blueprints without lockedSeeds
    const legacySaved = normalizeBlueprint({
      colors: ['Blue', 'White'],
      styles: ['Midrange / Value'],
      traitFocus: [],
      targetHexagon: getStrategyTargetHexagon('Midrange / Value'),
      constraints: DEFAULT_CONSTRAINTS,
    });
    expect(legacySaved.lockedSeeds).toEqual([]);

    // Merges duplicate cardNos and strips invalid/zero entries
    const mergedSeeds = normalizeBlueprint({
      ...DEFAULT_BLUEPRINT,
      lockedSeeds: [
        { cardNo: 'GD01-118', printId: 'GD01-118', qty: 2 },
        { cardNo: 'GD01-118', printId: 'GD01-118', qty: 1 },
        { cardNo: 'GD05-111', printId: 'GD05-111', qty: 0 },
      ],
    });
    expect(mergedSeeds.lockedSeeds).toEqual([{ cardNo: 'GD01-118', printId: 'GD01-118', qty: 3 }]);

    // 2. Color auto-anchoring from Auto Best 2 ([]) and 1-color blueprints
    const redCard = byCardNo.get('GD05-111')!; // Red
    const whiteCard = byCardNo.get('GD01-118')!; // White
    const blueCard = byCardNo.get('ST01-001')!; // Blue
    const auto1 = resolveSeedAnchoredColors(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: [],
      lockedSeeds: [{ cardNo: redCard.cardNo, printId: redCard.printId, qty: 2 }],
    });
    expect(auto1.conflict).toBeNull();
    expect(auto1.anchoredColors).toEqual(['Red']);

    const auto2 = resolveSeedAnchoredColors(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: [],
      lockedSeeds: [
        { cardNo: redCard.cardNo, printId: redCard.printId, qty: 2 },
        { cardNo: whiteCard.cardNo, printId: whiteCard.printId, qty: 2 },
      ],
    });
    expect(auto2.conflict).toBeNull();
    expect(auto2.anchoredColors).toEqual(['Red', 'White']);

    const expand1To2 = resolveSeedAnchoredColors(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'],
      lockedSeeds: [{ cardNo: whiteCard.cardNo, printId: whiteCard.printId, qty: 2 }],
    });
    expect(expand1To2.conflict).toBeNull();
    expect(expand1To2.anchoredColors).toEqual(['Blue', 'White']);

    // 3. Fail-closed conflicts: >2 colors
    const threeColorFail = evaluateConstraintFeasibility(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'White'],
      lockedSeeds: [{ cardNo: redCard.cardNo, printId: redCard.printId, qty: 2 }],
    });
    expect(threeColorFail.feasible).toBe(false);
    expect(threeColorFail.reason).toMatch(/at most 2 colors/i);

    // 4. Fail-closed: Banned Card (GD01-020 Anksha)
    const bannedFail = evaluateConstraintFeasibility(
      catalog,
      {
        ...DEFAULT_BLUEPRINT,
        colors: [],
        lockedSeeds: [{ cardNo: 'GD01-020', printId: 'GD01-020', qty: 1 }],
      },
      OFFICIAL_BAN_LIST
    );
    expect(bannedFail.feasible).toBe(false);
    expect(bannedFail.seedConflicts?.some((m) => m.includes('GD01-020') && m.includes('Banned'))).toBe(true);

    // 5. Fail-closed: Restricted Card exceeding cap (ST02-016 Corsica Base > 2)
    const restrictedFail = evaluateConstraintFeasibility(
      catalog,
      {
        ...DEFAULT_BLUEPRINT,
        colors: [],
        lockedSeeds: [{ cardNo: 'ST02-016', printId: 'ST02-016', qty: 3 }],
      },
      OFFICIAL_BAN_LIST
    );
    expect(restrictedFail.feasible).toBe(false);
    expect(restrictedFail.seedConflicts?.some((m) => m.includes('ST02-016') && m.includes('Restricted'))).toBe(true);

    // 6. Fail-closed: Banned Pair (ST01-010 Amuro Ray + ST05-010 Mikazuki Augus)
    const bannedPairFail = evaluateConstraintFeasibility(
      catalog,
      {
        ...DEFAULT_BLUEPRINT,
        colors: [],
        lockedSeeds: [
          { cardNo: 'ST01-010', printId: 'ST01-010', qty: 2 },
          { cardNo: 'ST05-010', printId: 'ST05-010', qty: 2 },
        ],
      },
      OFFICIAL_BAN_LIST
    );
    expect(bannedPairFail.feasible).toBe(false);
    expect(bannedPairFail.seedConflicts?.some((m) => m.includes('Banned Pair'))).toBe(true);

    // 7. Fail-closed: >50 total locked copies
    const over50Seeds = catalog
      .filter((c) => c.color === 'Blue' && c.type === 'UNIT' && c.cardNo !== 'GD01-020')
      .filter((c, i, arr) => arr.findIndex((x) => x.cardNo === c.cardNo) === i)
      .slice(0, 13)
      .map((c) => ({ cardNo: c.cardNo, printId: c.printId, qty: 4 })); // 52 copies
    const over50Fail = evaluateConstraintFeasibility(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'],
      lockedSeeds: over50Seeds,
    });
    expect(over50Fail.feasible).toBe(false);
    expect(over50Fail.reason).toMatch(/52\/50/);

    // 8. Fail-closed: Generation Constraints (set, maxCost, maxLv, rarityCap, strictTraitLinkLock)
    const setFail = evaluateConstraintFeasibility(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: [],
      lockedSeeds: [{ cardNo: whiteCard.cardNo, printId: whiteCard.printId, qty: 2 }],
      constraints: { ...DEFAULT_CONSTRAINTS, allowedPackageCodes: ['ST01'] },
    });
    expect(setFail.feasible).toBe(false);
    expect(setFail.reason).toContain('outside the selected set filter');

    const costFail = evaluateConstraintFeasibility(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: [],
      lockedSeeds: [{ cardNo: blueCard.cardNo, printId: blueCard.printId, qty: 2 }],
      constraints: { ...DEFAULT_CONSTRAINTS, maxCost: 1 },
    });
    expect(costFail.feasible).toBe(false);
    expect(costFail.reason).toContain('exceeding Max Cost');

    const lvFail = evaluateConstraintFeasibility(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: [],
      lockedSeeds: [{ cardNo: blueCard.cardNo, printId: blueCard.printId, qty: 2 }],
      constraints: { ...DEFAULT_CONSTRAINTS, maxLv: 1 },
    });
    expect(lvFail.feasible).toBe(false);
    expect(lvFail.reason).toContain('exceeding Max Lv.');

    const lrCard = catalog.find((c) => c.rarity.replace(/\+/g, '') === 'LR' && c.color === 'Blue')!;
    const rarityFail = evaluateConstraintFeasibility(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'],
      lockedSeeds: [{ cardNo: lrCard.cardNo, printId: lrCard.printId, qty: 2 }],
      constraints: { ...DEFAULT_CONSTRAINTS, rarityCap: 'NO_LR' },
    });
    expect(rarityFail.feasible).toBe(false);
    expect(rarityFail.reason).toContain('No LR/SP rarity cap');

    const strictLockFail = evaluateConstraintFeasibility(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'White'],
      traitFocus: ['ZAFT'],
      lockedSeeds: [{ cardNo: whiteCard.cardNo, printId: whiteCard.printId, qty: 2 }],
      constraints: { ...DEFAULT_CONSTRAINTS, strictTraitLinkLock: true },
    });
    expect(strictLockFail.feasible).toBe(false);
    expect(strictLockFail.reason).toContain('Strict Trait / Link Lock');
  });

  it('preserves Locked Seed Cards at exact copy counts and enforces zero Orphan Pilots & zero Dead primaries', () => {
    const overflowing = byCardNo.get('GD01-118')!; // White
    const bp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'], // 1-color + White seed auto-anchors to Blue/White
      styles: ['Midrange / Value'],
      targetHexagon: getStrategyTargetHexagon('Midrange / Value'),
      lockedSeeds: [{ cardNo: overflowing.cardNo, printId: overflowing.printId, qty: 2 }],
    };

    const res = generateTopStrategyDecks(catalog, bp);
    expect(res.feasibility.feasible).toBe(true);
    expect(res.candidates.length).toBeGreaterThanOrEqual(1);
    for (const cand of res.candidates) {
      expect(cand.colors).toEqual(['Blue', 'White']);
      const seedEntry = cand.mainDeck.find((e) => e.cardNo === overflowing.cardNo);
      expect(seedEntry?.qty).toBe(2); // Exact copy count, never inflated to 4
      expect(cand.orphanPilotCount).toBe(0);
      expect(cand.deadPrimaryCount).toBe(0);
      const deck = createBlankCustomDeck(1);
      deck.mainDeck = cand.mainDeck;
      deck.resourceDeck = cand.resourceDeck;
      expect(validateDeck(deck, byPrintId, byCardNo).isLegal).toBe(true);
    }
  });

  it('evaluates 10 two-color + 5 mono-color pools in Auto Best 2 and returns deterministic diverse Top 3 (>= 16 differing slots)', () => {
    const allAutoColorSets = enumerateCandidateColorSets([], []);
    expect(allAutoColorSets).toHaveLength(15);
    expect(allAutoColorSets.filter((s) => s.length === 2)).toHaveLength(10);
    expect(allAutoColorSets.filter((s) => s.length === 1)).toHaveLength(5);

    const autoBp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: [],
      styles: ['Rush / Aggro'],
      targetHexagon: getStrategyTargetHexagon('Rush / Aggro'),
    };
    const run1 = generateTopStrategyDecks(catalog, autoBp);
    const run2 = generateTopStrategyDecks(catalog, autoBp);

    expect(run1.candidates).toHaveLength(3);
    expect(run1.diversityNote).toBeUndefined();
    // Deterministic ordering & decklists
    expect(run1.candidates.map((c) => c.id)).toEqual(run2.candidates.map((c) => c.id));
    expect(run1.candidates.map((c) => c.overallScore)).toEqual(run2.candidates.map((c) => c.overallScore));

    // >= 16 differing card slots (<= 68% overlap) across all returned pairs
    for (let i = 0; i < run1.candidates.length; i += 1) {
      expect(run1.candidates[i].rank).toBe(i + 1);
      expect(run1.candidates[i].orphanPilotCount).toBe(0);
      expect(run1.candidates[i].deadPrimaryCount).toBe(0);
      for (let j = i + 1; j < run1.candidates.length; j += 1) {
        const diff = countDifferingDeckSlots(run1.candidates[i].mainDeck, run1.candidates[j].mainDeck);
        expect(diff).toBeGreaterThanOrEqual(MIN_CANDIDATE_SLOT_DIFF);
      }
    }

    // Backward-compatible generateStrategyDeck returns Candidate #1
    const single = generateStrategyDeck(catalog, autoBp);
    expect(single.mainDeck).toEqual(run1.candidates[0].mainDeck);
    expect(single.resolvedColors).toEqual(run1.candidates[0].colors);
  });

  it('honestly returns fewer than 3 candidates with diversityNote when heavy Locked Seed Cards prevent 16-slot diversity', () => {
    const blueUnits = catalog
      .filter((c) => c.color === 'Blue' && c.type === 'UNIT' && c.cardNo !== 'GD01-020' && !c.isParallel)
      .filter((c, i, arr) => arr.findIndex((x) => x.cardNo === c.cardNo) === i)
      .filter((c) => (c.compiledEffect?.prerequisites ?? []).every((p) => !p.primaryClause))
      .slice(0, 10);
    const heavySeeds = blueUnits.map((c) => ({ cardNo: c.cardNo, printId: c.printId, qty: 4 })); // 40 locked slots -> max 10 differing slots!

    const res = generateTopStrategyDecks(catalog, {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue'],
      lockedSeeds: heavySeeds,
    });
    expect(res.feasibility.feasible).toBe(true);
    expect(res.candidates).toHaveLength(1);
    expect(res.diversityNote).toBeDefined();
    expect(res.diversityNote).toContain('16');
  });

  it('grades pure non-Link decks without Link-coverage penalty and redistributes Trait/Seed weight when unset', () => {
    expect(CANDIDATE_RANKING_RULES.map((r) => r.baseWeight)).toEqual([35, 35, 20, 10]);

    // Build a pure non-Link (0 Link Units) coherent Blue/White deck
    const nonLinkCards = catalog
      .filter(
        (c) =>
          (c.color === 'Blue' || c.color === 'White') &&
          c.type === 'UNIT' &&
          !c.link &&
          !c.isParallel &&
          c.cardNo !== 'GD01-020' &&
          (c.compiledEffect?.prerequisites ?? []).length === 0
      )
      .filter((c, i, arr) => arr.findIndex((x) => x.cardNo === c.cardNo) === i)
      .slice(0, 13);
    const nonLinkEntries: [string, number][] = nonLinkCards.map((c, idx) => [c.cardNo, idx < 12 ? 4 : 2]);
    const nonLinkDeck = makeDeck('Pure Non-Link Shell', nonLinkEntries);

    const bpNoFocus: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'White'],
      styles: ['Rush / Aggro'],
      traitFocus: [],
      lockedSeeds: [],
      targetHexagon: getStrategyTargetHexagon('Rush / Aggro'),
    };
    const scoredNoFocus = scoreCandidateDeck(nonLinkDeck, bpNoFocus, byPrintId, byCardNo);
    const coherencePillar = scoredNoFocus.rankingBreakdown.find((p) => p.ruleId === 'rank:coherence-health')!;
    const traitSeedPillar = scoredNoFocus.rankingBreakdown.find((p) => p.ruleId === 'rank:trait-seed-support')!;
    expect(coherencePillar.weight).toBe(45); // 35 + 10 redistributed
    expect(traitSeedPillar.weight).toBe(0);
    expect(coherencePillar.detail).toContain('Non-Link shell');
    expect(scoredNoFocus.orphanPilotCount).toBe(0);

    // With Trait Focus set, weights stay 35 / 35 / 20 / 10
    const bpWithFocus: StrategyBlueprint = { ...bpNoFocus, traitFocus: ['Earth Federation'] };
    const scoredWithFocus = scoreCandidateDeck(nonLinkDeck, bpWithFocus, byPrintId, byCardNo);
    expect(scoredWithFocus.rankingBreakdown.map((p) => p.weight)).toEqual([35, 35, 20, 10]);
  });

  it('gives 0 strategy credit for dead secondary Effect Styles (-30 penalty) so full-kit cards outrank partially-active peers', () => {
    const partialCard: GundamCardPrint = {
      ...byCardNo.get('ST01-009')!,
      cardNo: 'TST-PARTIAL',
      printId: 'TST-PARTIAL',
      name: 'Partial Blocker Draw Unit',
      lv: 3,
      cost: 2,
      ap: 3,
      hp: 3,
      traits: ['Earth Federation'],
      link: '[Nonexistent Pilot]',
      effect: '<Blocker>\n【When Linked】Draw 2.',
      compiledEffect: compileCardEffect({
        cardNo: 'TST-PARTIAL',
        printId: 'TST-PARTIAL',
        name: 'Partial Blocker Draw Unit',
        type: 'UNIT',
        color: 'White',
        ap: 3,
        link: '[Nonexistent Pilot]',
        effect: '<Blocker>\n【When Linked】Draw 2.',
      }),
    };
    const fullKitCard: GundamCardPrint = {
      ...partialCard,
      cardNo: 'TST-FULLKIT',
      printId: 'TST-FULLKIT',
      name: 'Full-Kit Blocker Draw Unit',
      link: '',
      effect: '<Blocker>\n【Deploy】Draw 2.',
      compiledEffect: compileCardEffect({
        cardNo: 'TST-FULLKIT',
        printId: 'TST-FULLKIT',
        name: 'Full-Kit Blocker Draw Unit',
        type: 'UNIT',
        color: 'White',
        ap: 3,
        link: '',
        effect: '<Blocker>\n【Deploy】Draw 2.',
      }),
    };

    const neutralAlly = byCardNo.get('ST01-009')!;
    const currentEntries = [{ cardNo: neutralAlly.cardNo, printId: neutralAlly.printId, qty: 4 }];
    const prereqCheck = evaluateCardPrerequisites(
      partialCard,
      currentEntries,
      [{ card: neutralAlly, qty: 4 }],
      [partialCard, fullKitCard, neutralAlly],
      []
    );
    expect(prereqCheck.hasDeadPrimary).toBe(false);
    expect(prereqCheck.hasDeadSecondary).toBe(true);
    expect(prereqCheck.penalty).toBe(30);

    // Dead secondary Card Draw / Link Payoff styles receive 0 strategy credit while unconditional Blocker stays active
    const activeStyles = getActiveEffectStyles(
      partialCard,
      prereqCheck,
      partialCard.compiledEffect!.effectStyles
    );
    expect(activeStyles).toContain('Blocker & Ready');
    expect(activeStyles).not.toContain('Card Draw');
    expect(activeStyles).not.toContain('Link Payoff');

    const bp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['White'],
      styles: ['Midrange / Value'],
      targetHexagon: getStrategyTargetHexagon('Midrange / Value'),
    };
    const recs = getRecommendedCardsForStrategy([partialCard, fullKitCard, neutralAlly], bp, currentEntries, 10);
    const fullRec = recs.find((r) => r.card.cardNo === 'TST-FULLKIT')!;
    const partialRec = recs.find((r) => r.card.cardNo === 'TST-PARTIAL')!;
    expect(partialRec.matchedEffectStyles).not.toContain('Card Draw');
    expect(fullRec.matchedEffectStyles).toContain('Card Draw');
    expect(fullRec.fitScore).toBeGreaterThan(partialRec.fitScore);
  });

  it('produces legal, zero-orphan-pilot, zero-dead-primary candidates across diverse strategies', () => {
    const strategies: TacticalStyleTag[] = [
      'Trash / Sacrifice',
      'Control / Attrition',
      'Burn / Ping',
    ];
    for (const style of strategies) {
      const bp: StrategyBlueprint = {
        ...DEFAULT_BLUEPRINT,
        colors: [],
        styles: [style],
        targetHexagon: getStrategyTargetHexagon(style),
      };
      const res = generateTopStrategyDecks(catalog, bp);
      expect(res.feasibility.feasible).toBe(true);
      expect(res.candidates.length).toBeGreaterThanOrEqual(1);
      for (const cand of res.candidates) {
        expect(cand.mainDeck.reduce((s, e) => s + e.qty, 0)).toBe(50);
        expect(cand.orphanPilotCount).toBe(0);
        expect(cand.deadPrimaryCount).toBe(0);
        expect(cand.analysis.validation.isLegal).toBe(true);
      }
    }
  });
});
