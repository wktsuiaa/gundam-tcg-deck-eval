import type { BanListRules, CardColor, DeckEntry, DeckRecommendation, GundamCardPrint, StrategyBlueprint } from '@/types/gundam';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { OFFICIAL_BAN_LIST, findBannedPairConflicts, getEffectiveMaxCopies } from './banlist';
import { rankCandidatesForStrategy } from './candidate-ranking';
import { ConstraintFeasibility, evaluateConstraintFeasibility, filterPoolByConstraints } from './constraints';

export function getRecommendedCardsForStrategy(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  currentEntries: DeckEntry[],
  limit = 24,
  banList: BanListRules = OFFICIAL_BAN_LIST
): DeckRecommendation[] {
  return rankCandidatesForStrategy(allCards, blueprint, currentEntries, limit, banList).map(
    ({ unmetPrimary: _u, enablesUnitPrereq: _e, ...rec }) => rec
  );
}

export function generateStrategyDeck(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  banList: BanListRules = OFFICIAL_BAN_LIST
): {
  mainDeck: DeckEntry[];
  resourceDeck: DeckEntry[];
  resolvedColors: CardColor[];
  feasibility: ConstraintFeasibility;
} {
  const feasibility = evaluateConstraintFeasibility(allCards, blueprint, banList);
  const resourceCards = allCards.filter((c) => c.type === 'RESOURCE');

  if (!feasibility.feasible) {
    return {
      mainDeck: [],
      resourceDeck: [],
      resolvedColors: blueprint.colors,
      feasibility,
    };
  }

  const maxCopies = blueprint.constraints?.maxCopiesPerCard ?? 4;
  const ignoreBanList = Boolean(blueprint.constraints?.ignoreBanList);
  let effectiveBlueprint = blueprint;

  // Resolve "Any (Auto Best 2)" colors if colors array is empty
  if (blueprint.colors.length === 0) {
    const colorPool: CardColor[] = ['Blue', 'Green', 'Red', 'Purple', 'White'];
    let bestPair: CardColor[] = ['Blue', 'White'];
    let bestScore = -Infinity;

    for (let i = 0; i < colorPool.length; i++) {
      for (let j = i + 1; j < colorPool.length; j++) {
        const candidateColors: CardColor[] = [colorPool[i], colorPool[j]];
        const candBlueprint = { ...blueprint, colors: candidateColors };
        const candPool = filterPoolByConstraints(allCards, candBlueprint, banList);
        const candSlots = candPool.reduce(
          (s, card) => s + getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList),
          0
        );
        if (candSlots < 50) continue;
        const rankedTop = getRecommendedCardsForStrategy(allCards, candBlueprint, [], 25, banList);
        const sumScore = rankedTop.reduce((s, r) => s + r.fitScore + r.coherenceScore * 0.4, 0);
        if (sumScore > bestScore) {
          bestScore = sumScore;
          bestPair = candidateColors;
        }
      }
    }
    effectiveBlueprint = { ...blueprint, colors: bestPair };
  }

  const activeStyles = new Set(effectiveBlueprint.styles);

  const targetUnits =
    effectiveBlueprint.pacing === 'Early Rush'
      ? 30
      : effectiveBlueprint.pacing === 'Late-Game Control'
      ? 24
      : 26;
  const targetPilots = activeStyles.has('Link / Synergy Combo') ? 10 : 8;
  const targetBases = activeStyles.has('Control / Attrition') ? 6 : 4;
  const targetCommands = 50 - targetUnits - targetPilots - targetBases;

  const allByCardNo = new Map<string, GundamCardPrint>();
  for (const c of allCards) {
    const prev = allByCardNo.get(c.cardNo);
    if (!prev || (prev.isParallel && !c.isParallel)) allByCardNo.set(c.cardNo, c);
  }

  const chosen = new Map<string, { card: GundamCardPrint; qty: number }>();
  let total = 0;

  const toEntries = (): DeckEntry[] =>
    [...chosen.values()].map(({ card, qty }) => ({ cardNo: card.cardNo, printId: card.printId, qty }));

  const addCopies = (card: GundamCardPrint, desiredQty: number): number => {
    if (total >= 50) return 0;
    const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    if (effectiveMax <= 0) return 0;
    if (
      !ignoreBanList &&
      !chosen.has(card.cardNo) &&
      findBannedPairConflicts(card, new Set(chosen.keys()), allByCardNo, banList).length > 0
    ) {
      return 0;
    }
    const existing = chosen.get(card.cardNo)?.qty ?? 0;
    const room = Math.min(effectiveMax - existing, 50 - total, desiredQty);
    if (room <= 0) return 0;
    chosen.set(card.cardNo, { card, qty: existing + room });
    total += room;
    return room;
  };

  // Pass 1: Units ranked against pool & Trait Focus
  const pass1Units = rankCandidatesForStrategy(allCards, effectiveBlueprint, [], 400, banList);
  let unitTotal = 0;
  let earlyUnitTotal = 0;
  const minEarlyUnits = effectiveBlueprint.pacing === 'Early Rush' ? 16 : 10;

  for (const { card, unmetPrimary } of pass1Units) {
    if (earlyUnitTotal >= minEarlyUnits || unitTotal >= targetUnits) break;
    if (card.type === 'UNIT' && (card.cost ?? 9) <= 2 && !unmetPrimary) {
      const added = addCopies(card, Math.min(maxCopies, minEarlyUnits - earlyUnitTotal, targetUnits - unitTotal));
      earlyUnitTotal += added;
      unitTotal += added;
    }
  }
  for (const { card, unmetPrimary } of pass1Units) {
    if (unitTotal >= targetUnits) break;
    if (card.type === 'UNIT' && !unmetPrimary) {
      const prev = chosen.get(card.cardNo)?.qty ?? 0;
      const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
      if (prev >= effectiveMax) continue;
      const added = addCopies(card, Math.min(Math.min(3, effectiveMax), targetUnits - unitTotal, effectiveMax - prev));
      unitTotal += added;
    }
  }

  // Pass 2: Pilots & Bases re-scored against chosen Units
  const chosenUnits = [...chosen.values()].filter((x) => x.card.type === 'UNIT').map((x) => x.card);
  const pass2Ranked = rankCandidatesForStrategy(allCards, effectiveBlueprint, toEntries(), 400, banList);
  const pilotRanked = pass2Ranked
    .filter((r) => (r.card.type === 'PILOT' || isCommandPilot(r.card)) && !r.unmetPrimary)
    .map((r) => {
      const linkMatches = chosenUnits.filter((u) => doesPilotLinkUnit(r.card, u)).length;
      return { ...r, score: r.fitScore + linkMatches * 35 + (r.enablesUnitPrereq ? 50 : 0) };
    })
    .sort((a, b) => b.score - a.score);

  let pilotTotal = 0;
  for (const { card, enablesUnitPrereq } of pilotRanked) {
    if (pilotTotal >= targetPilots) break;
    const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    const cap = enablesUnitPrereq ? effectiveMax : Math.min(3, effectiveMax);
    pilotTotal += addCopies(card, Math.min(cap, targetPilots - pilotTotal));
  }

  let baseTotal = 0;
  for (const { card, unmetPrimary } of pass2Ranked) {
    if (baseTotal >= targetBases) break;
    if (card.type === 'BASE' && !unmetPrimary) {
      const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
      baseTotal += addCopies(card, Math.min(Math.min(2, effectiveMax), targetBases - baseTotal));
    }
  }

  // Pass 3: Commands & remaining slots re-scored against chosen Units + Pilots + Bases
  const pass3Ranked = rankCandidatesForStrategy(allCards, effectiveBlueprint, toEntries(), 400, banList);
  let cmdTotal = 0;
  for (const { card, unmetPrimary } of pass3Ranked) {
    if (cmdTotal >= targetCommands || total >= 50) break;
    if (card.type === 'COMMAND' && !unmetPrimary) {
      const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
      cmdTotal += addCopies(card, Math.min(Math.min(3, effectiveMax), targetCommands - cmdTotal, 50 - total));
    }
  }

  for (const { card, unmetPrimary } of pass3Ranked) {
    if (total >= 50) break;
    if (unmetPrimary) continue;
    const prev = chosen.get(card.cardNo)?.qty ?? 0;
    const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    if (prev < effectiveMax) {
      addCopies(card, Math.min(effectiveMax - prev, 50 - total));
    }
  }

  // Fallback only if constrained pool cannot reach 50 without relaxing primary prerequisites
  for (const { card } of pass3Ranked) {
    if (total >= 50) break;
    const prev = chosen.get(card.cardNo)?.qty ?? 0;
    const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    if (prev < effectiveMax) {
      addCopies(card, Math.min(effectiveMax - prev, 50 - total));
    }
  }

  const mainDeck: DeckEntry[] = [...chosen.values()].map(({ card, qty }) => ({
    cardNo: card.cardNo,
    printId: card.printId,
    qty,
  }));

  const defaultRes = resourceCards[0];
  const resourceDeck: DeckEntry[] = defaultRes
    ? [{ cardNo: defaultRes.cardNo, printId: defaultRes.printId, qty: 10 }]
    : [];

  return {
    mainDeck,
    resourceDeck,
    resolvedColors: effectiveBlueprint.colors,
    feasibility,
  };
}
