import type {
  BanListRules,
  DeckEntry,
  GundamCardPrint,
  StrategyBlueprint,
} from '@/types/gundam';
import { evaluateCardPrerequisitesInDeck } from '@/lib/effect-parser';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { findBannedPairConflicts, getEffectiveMaxCopies } from './banlist';
import {
  buildPoolRankingCache,
  rankCandidatesForStrategy,
  type PoolRankingCache,
  type RankedInternal,
} from './candidate-ranking';
import type { CorePackage } from './core-packages';
import { getStrategyMeta, normalizeLockedSeeds } from './strategy-meta';

function desiredCopyCount(
  pick: RankedInternal,
  effectiveMax: number,
  isPackageCore: boolean,
  primaryStrategy: string
): number {
  const { card } = pick;
  if (card.type === 'BASE') {
    return Math.min(effectiveMax, primaryStrategy === 'Control / Attrition' ? 3 : 2);
  }
  if (card.type === 'PILOT') {
    return Math.min(effectiveMax, pick.enablesUnitPrereq || isPackageCore ? 4 : 3);
  }
  if (card.type === 'COMMAND') {
    const isEarlyDrawFilter =
      (card.lv ?? 9) <= 2 &&
      (card.compiledEffect?.effectStyles.includes('Card Draw') ||
        card.compiledEffect?.effectStyles.includes('Deck Search'));
    if (isEarlyDrawFilter || pick.enablesDeadOrShakyPrereq || isPackageCore) {
      return Math.min(effectiveMax, 4);
    }
    return Math.min(effectiveMax, 3);
  }
  if ((card.cost ?? 9) <= 2 && (card.lv ?? 9) <= 3) return Math.min(effectiveMax, 4);
  if (pick.enablesDeadOrShakyPrereq || isPackageCore) return Math.min(effectiveMax, 4);
  if ((card.lv ?? 0) >= 6 || (card.cost ?? 0) >= 5) return Math.min(effectiveMax, 3);
  return Math.min(effectiveMax, pick.coherenceScore >= 40 ? 4 : 3);
}

/** Iteratively assembles a 50-card Candidate Deck around Locked Seeds and a Core Package, then repairs invariants. */
export function assembleCandidateDeck(
  allCards: GundamCardPrint[],
  pool: GundamCardPrint[],
  effectiveBlueprint: StrategyBlueprint,
  pkg: CorePackage,
  allByCardNo: Map<string, GundamCardPrint>,
  banList: BanListRules,
  softAvoidCardNos?: ReadonlySet<string>,
  poolCache?: PoolRankingCache
): DeckEntry[] {
  const cache = poolCache ?? buildPoolRankingCache(allCards, pool, allByCardNo);
  const maxCopies = effectiveBlueprint.constraints?.maxCopiesPerCard ?? 4;
  const ignoreBanList = Boolean(effectiveBlueprint.constraints?.ignoreBanList);
  const primaryStrategy = effectiveBlueprint.styles[0] ?? 'Midrange / Value';
  const ratios = getStrategyMeta(primaryStrategy).deckRatioTargets;
  const targetUnits = ratios.units;
  const targetPilots = ratios.pilots;
  const targetBases = ratios.bases;
  const targetCommands = Math.max(4, 50 - targetUnits - targetPilots - targetBases);

  const lockedSeeds = normalizeLockedSeeds(effectiveBlueprint.lockedSeeds);
  const lockedCardNos = new Set(lockedSeeds.map((s) => s.cardNo));
  const packageTraitSet = new Set(pkg.focusTraits.map((t) => t.toLowerCase()));

  const chosen = new Map<string, { card: GundamCardPrint; qty: number }>();
  let total = 0;

  const toEntries = (): DeckEntry[] =>
    [...chosen.values()].map(({ card, qty }) => ({
      cardNo: card.cardNo,
      printId: card.printId,
      qty,
    }));

  const canLegallyAdd = (card: GundamCardPrint): boolean => {
    const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    if (effectiveMax <= 0) return false;
    if (
      !ignoreBanList &&
      !chosen.has(card.cardNo) &&
      findBannedPairConflicts(card, new Set(chosen.keys()), allByCardNo, banList).length > 0
    ) {
      return false;
    }
    return (chosen.get(card.cardNo)?.qty ?? 0) < effectiveMax;
  };

  const addCopies = (card: GundamCardPrint, desiredQty: number, forceLocked = false): number => {
    if (total >= 50 || desiredQty <= 0) return 0;
    if (!forceLocked && lockedCardNos.has(card.cardNo)) return 0;
    const effectiveMax = forceLocked
      ? desiredQty
      : getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    if (effectiveMax <= 0) return 0;
    if (
      !forceLocked &&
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

  const removeCard = (cardNo: string): number => {
    if (lockedCardNos.has(cardNo)) return 0;
    const entry = chosen.get(cardNo);
    if (!entry) return 0;
    chosen.delete(cardNo);
    total -= entry.qty;
    return entry.qty;
  };

  // 1. Place all Locked Seed Cards verbatim first
  for (const seed of lockedSeeds) {
    const card = allByCardNo.get(seed.cardNo);
    if (card) addCopies(card, seed.qty, true);
  }

  // 2. Seed Core Package mini-engine (Units & enablers first, then matching Pilots)
  const sortedSeeds = [...pkg.seedCards].sort((a, b) => {
    const order = (c: GundamCardPrint) => (c.type === 'UNIT' ? 0 : c.type === 'PILOT' ? 2 : 1);
    return order(a.card) - order(b.card);
  });
  for (const pick of sortedSeeds) {
    if (total >= 50) break;
    if (lockedCardNos.has(pick.card.cardNo)) continue;
    if (pick.card.type === 'PILOT') {
      const hasLinkedUnit = [...chosen.values()].some(
        (e) => e.card.type === 'UNIT' && doesPilotLinkUnit(pick.card, e.card)
      );
      if (!hasLinkedUnit) continue;
    }
    addCopies(pick.card, pick.desiredQty);
  }

  // 3. Iterative live-deck assembly: re-score eligible cards against the live partial deck
  let guard = 0;
  while (total < 50 && guard < 80) {
    guard += 1;
    let unitTotal = 0;
    let earlyUnitTotal = 0;
    let pilotTotal = 0;
    let baseTotal = 0;
    let cmdTotal = 0;
    let linkUnitsQty = 0;

    for (const { card, qty } of chosen.values()) {
      if (card.type === 'UNIT') {
        unitTotal += qty;
        if ((card.cost ?? 9) <= 2 && (card.lv ?? 9) <= 3) earlyUnitTotal += qty;
        if (card.link) linkUnitsQty += qty;
      } else if (card.type === 'PILOT') {
        pilotTotal += qty;
      } else if (card.type === 'BASE') {
        baseTotal += qty;
      } else if (card.type === 'COMMAND') {
        cmdTotal += qty;
        if (isCommandPilot(card)) pilotTotal += Math.ceil(qty / 2);
      }
    }

    const ranked = rankCandidatesForStrategy(
      allCards,
      effectiveBlueprint,
      toEntries(),
      pool.length,
      banList,
      {
        preFilteredPool: pool,
        cache,
        packageFocusTraits: pkg.focusTraits,
        lockedCardNos,
        softAvoidCardNos,
      }
    );

    const scoreForPick = (r: RankedInternal): number => {
      const c = r.card;
      let s = r.fitScore + r.coherenceScore * 0.25;
      if (r.enablesDeadOrShakyPrereq) s += 38;
      if (r.isFullyActive) s += 10;

      if (earlyUnitTotal < ratios.minEarlyUnits && c.type === 'UNIT' && (c.cost ?? 9) <= 2 && (c.lv ?? 9) <= 3) {
        s += 34;
      }
      if (c.type === 'UNIT') {
        if (unitTotal < targetUnits) s += 14;
        else if (unitTotal >= targetUnits + 6) s -= 20;
      } else if (c.type === 'PILOT') {
        if (r.linksWithDeckUnit && pilotTotal < targetPilots) s += 26;
        else if (pilotTotal >= targetPilots + 2) s -= 32;
      } else if (c.type === 'BASE') {
        if (baseTotal < targetBases) s += 14;
        else s -= 28;
      } else if (c.type === 'COMMAND') {
        if (isCommandPilot(c) && r.linksWithDeckUnit && pilotTotal < targetPilots) s += 22;
        else if (cmdTotal < targetCommands) s += 10;
        else if (cmdTotal >= targetCommands + 6) s -= 18;
      }

      if (pkg.kind === 'MECHANICAL_ENGINE' && linkUnitsQty === 0 && c.type === 'UNIT' && !c.link) {
        s += 8;
      }
      return s;
    };

    const validClean = ranked
      .filter((r) => !r.isOrphanPilot && !r.hasDeadPrimary && !r.unmetPrimary && canLegallyAdd(r.card))
      .sort((a, b) => scoreForPick(b) - scoreForPick(a) || a.card.cardNo.localeCompare(b.card.cardNo));

    const validNoDead =
      validClean.length > 0
        ? validClean
        : ranked
            .filter((r) => !r.isOrphanPilot && !r.hasDeadPrimary && canLegallyAdd(r.card))
            .sort((a, b) => scoreForPick(b) - scoreForPick(a) || a.card.cardNo.localeCompare(b.card.cardNo));

    const fallback =
      validNoDead.length > 0
        ? validNoDead
        : ranked.filter((r) => !r.isOrphanPilot && canLegallyAdd(r.card));

    const finalPool = fallback.length > 0 ? fallback : ranked.filter((r) => canLegallyAdd(r.card));
    const best = finalPool[0];
    if (!best) break;

    const effectiveMax = getEffectiveMaxCopies(best.card, maxCopies, banList, ignoreBanList);
    const isCore = best.card.traits.some((t) => packageTraitSet.has(t.toLowerCase()));
    const desired = desiredCopyCount(best, effectiveMax, isCore, primaryStrategy);
    const existing = chosen.get(best.card.cardNo)?.qty ?? 0;
    const added = addCopies(best.card, Math.max(1, desired - existing));
    if (added <= 0) break;
  }

  // 4. Post-assembly repair pass: eliminate any non-locked Orphan Pilots or Dead/Shaky primary prerequisites
  for (let pass = 0; pass < 6; pass += 1) {
    const deckItems = [...chosen.values()];
    const units = deckItems.filter((x) => x.card.type === 'UNIT').map((x) => x.card);

    let problemCardNo: string | null = null;
    for (const { card } of deckItems) {
      if (lockedCardNos.has(card.cardNo)) continue;
      if (card.type === 'PILOT' && !units.some((u) => doesPilotLinkUnit(card, u))) {
        problemCardNo = card.cardNo;
        break;
      }
      const ev = evaluateCardPrerequisitesInDeck(card, deckItems, 50);
      if (ev.hasDeadPrimary || ev.hasShakyPrimary) {
        problemCardNo = card.cardNo;
        break;
      }
    }
    if (!problemCardNo) break;

    if (removeCard(problemCardNo) <= 0) break;

    const bannedReplacement = new Set([problemCardNo]);
    while (total < 50) {
      const replCandidates = rankCandidatesForStrategy(
        allCards,
        effectiveBlueprint,
        toEntries(),
        pool.length,
        banList,
        {
          preFilteredPool: pool,
          cache,
          packageFocusTraits: pkg.focusTraits,
          lockedCardNos,
          softAvoidCardNos,
        }
      ).filter((r) => !bannedReplacement.has(r.card.cardNo) && canLegallyAdd(r.card));

      const clean = replCandidates.find((r) => !r.isOrphanPilot && !r.hasDeadPrimary && !r.unmetPrimary);
      const safe = clean ?? replCandidates.find((r) => !r.isOrphanPilot && !r.hasDeadPrimary);
      const any = safe ?? replCandidates[0];
      if (!any) break;
      const effMax = getEffectiveMaxCopies(any.card, maxCopies, banList, ignoreBanList);
      const prev = chosen.get(any.card.cardNo)?.qty ?? 0;
      const added = addCopies(any.card, Math.min(effMax - prev, 50 - total));
      if (added <= 0) break;
    }
  }

  return toEntries();
}
