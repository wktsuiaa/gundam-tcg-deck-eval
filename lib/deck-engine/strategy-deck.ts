import type {
  BanListRules,
  CandidateDeckResult,
  CardColor,
  DeckEntry,
  DeckRecommendation,
  GundamCardPrint,
  SavedDeck,
  StrategyBlueprint,
} from '@/types/gundam';
import { OFFICIAL_BAN_LIST } from './banlist';
import {
  buildPoolRankingCache,
  rankCandidatesForStrategy,
  type PoolRankingCache,
} from './candidate-ranking';
import {
  MIN_CANDIDATE_SLOT_DIFF,
  countDifferingDeckSlots,
  scoreCandidateDeck,
} from './candidate-scoring';
import {
  ConstraintFeasibility,
  evaluateConstraintFeasibility,
  resolveSeedAnchoredColors,
} from './constraints';
import { discoverCandidatePackages, type CorePackage } from './core-packages';
import { assembleCandidateDeck } from './deck-assembler';
import { resolveCardMap } from './deck-validation';
import { normalizeBlueprint, normalizeLockedSeeds } from './strategy-meta';

export interface TopStrategyDecksResult {
  candidates: CandidateDeckResult[];
  feasibility: ConstraintFeasibility;
  resolvedColors: CardColor[];
  diversityNote?: string;
}

export function getRecommendedCardsForStrategy(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  currentEntries: DeckEntry[],
  limit = 24,
  banList: BanListRules = OFFICIAL_BAN_LIST
): DeckRecommendation[] {
  return rankCandidatesForStrategy(allCards, blueprint, currentEntries, limit, banList).map(
    ({
      unmetPrimary: _u,
      hasDeadPrimary: _dp,
      hasDeadSecondary: _ds,
      isFullyActive: _fa,
      isOrphanPilot: _op,
      enablesUnitPrereq: _e,
      enablesDeadOrShakyPrereq: _ed,
      linksWithDeckUnit: _lw,
      ...rec
    }) => rec
  );
}

function buildResourceDeck(allCards: GundamCardPrint[]): DeckEntry[] {
  const defaultRes = allCards.find((c) => c.type === 'RESOURCE');
  return defaultRes ? [{ cardNo: defaultRes.cardNo, printId: defaultRes.printId, qty: 10 }] : [];
}

function buildAssembledCandidate(
  pkg: CorePackage,
  mainDeck: DeckEntry[],
  resourceDeck: DeckEntry[],
  blueprint: StrategyBlueprint,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>,
  banList: BanListRules
): Omit<CandidateDeckResult, 'rank'> | null {
  const totalCards = mainDeck.reduce((s, e) => s + e.qty, 0);
  if (totalCards !== 50) return null;

  const syntheticDeck: SavedDeck = {
    id: `candidate:${pkg.id}`,
    name: pkg.label,
    updatedAt: '',
    mainDeck,
    resourceDeck,
    strategyBlueprint: { ...blueprint, colors: pkg.colors },
  };
  const scored = scoreCandidateDeck(syntheticDeck, blueprint, byPrintId, byCardNo, banList);
  return {
    id: pkg.id,
    packageLabel: pkg.label,
    packageKind: pkg.kind,
    colors: [...pkg.colors],
    mainDeck,
    resourceDeck,
    overallScore: scored.overallScore,
    rankingBreakdown: scored.rankingBreakdown,
    analysis: scored.analysis,
    aceCardNos: scored.aceCardNos,
    orphanPilotCount: scored.orphanPilotCount,
    deadPrimaryCount: scored.deadPrimaryCount,
  };
}

function sortCandidatesDeterministically(
  list: Omit<CandidateDeckResult, 'rank'>[]
): Omit<CandidateDeckResult, 'rank'>[] {
  return [...list].sort((a, b) => {
    const aLegal = a.analysis.validation.isLegal ? 1 : 0;
    const bLegal = b.analysis.validation.isLegal ? 1 : 0;
    if (aLegal !== bLegal) return bLegal - aLegal;
    if ((a.orphanPilotCount === 0) !== (b.orphanPilotCount === 0)) {
      return a.orphanPilotCount - b.orphanPilotCount;
    }
    if ((a.deadPrimaryCount === 0) !== (b.deadPrimaryCount === 0)) {
      return a.deadPrimaryCount - b.deadPrimaryCount;
    }
    if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore;
    return a.id.localeCompare(b.id);
  });
}

function selectDiverseTop3(
  ranked: Omit<CandidateDeckResult, 'rank'>[]
): Omit<CandidateDeckResult, 'rank'>[] {
  const picked: Omit<CandidateDeckResult, 'rank'>[] = [];
  for (const cand of ranked) {
    if (picked.length >= 3) break;
    const diverseEnough = picked.every(
      (prev) => countDifferingDeckSlots(cand.mainDeck, prev.mainDeck) >= MIN_CANDIDATE_SLOT_DIFF
    );
    if (diverseEnough) picked.push(cand);
  }
  return picked;
}

/** Generates up to 3 deterministic, package-coherent, diverse Candidate Decks (ADR-0009). */
export function generateTopStrategyDecks(
  allCards: GundamCardPrint[],
  rawBlueprint: StrategyBlueprint,
  banList: BanListRules = OFFICIAL_BAN_LIST
): TopStrategyDecksResult {
  const blueprint = normalizeBlueprint(rawBlueprint);
  const feasibility = evaluateConstraintFeasibility(allCards, blueprint, banList);
  const { anchoredColors } = resolveSeedAnchoredColors(allCards, blueprint);

  if (!feasibility.feasible) {
    return {
      candidates: [],
      feasibility,
      resolvedColors: anchoredColors.length > 0 ? anchoredColors : blueprint.colors,
    };
  }

  const { byPrintId, byCardNo } = resolveCardMap(allCards);
  const resourceDeck = buildResourceDeck(allCards);
  const { packages, poolByColorKey } = discoverCandidatePackages(allCards, blueprint, banList);
  const lockedCardNos = new Set(normalizeLockedSeeds(blueprint.lockedSeeds).map((s) => s.cardNo));
  const sharedStaticMetrics = new Map<string, import('./candidate-ranking').StaticCardMetrics>();
  const cacheByColorKey = new Map<string, PoolRankingCache>();
  const getPoolCache = (colorKey: string, pool: GundamCardPrint[]): PoolRankingCache => {
    let cache = cacheByColorKey.get(colorKey);
    if (!cache) {
      cache = buildPoolRankingCache(allCards, pool, byCardNo, sharedStaticMetrics);
      cacheByColorKey.set(colorKey, cache);
    }
    return cache;
  };

  const assembled: Omit<CandidateDeckResult, 'rank'>[] = [];
  for (const pkg of packages) {
    const colorKey = pkg.colors.join('/');
    const pool = poolByColorKey.get(colorKey);
    if (!pool) continue;
    const effectiveBp: StrategyBlueprint = { ...blueprint, colors: pkg.colors };
    const mainDeck = assembleCandidateDeck(
      allCards,
      pool,
      effectiveBp,
      pkg,
      byCardNo,
      banList,
      undefined,
      getPoolCache(colorKey, pool)
    );
    const built = buildAssembledCandidate(
      pkg,
      mainDeck,
      resourceDeck,
      blueprint,
      byPrintId,
      byCardNo,
      banList
    );
    if (built) assembled.push(built);
  }

  let sorted = sortCandidatesDeterministically(assembled);
  let selected = selectDiverseTop3(sorted);

  if (selected.length > 0 && selected.length < 3 && feasibility.maxCards >= 66) {
    const usedPkgIds = new Set(selected.map((s) => s.id));
    const alternatePkgs = packages.filter((p) => !usedPkgIds.has(p.id)).slice(0, 4);
    for (const pkg of alternatePkgs) {
      if (selected.length >= 3) break;
      const colorKey = pkg.colors.join('/');
      const pool = poolByColorKey.get(colorKey);
      if (!pool) continue;
      const pkgSeedNos = new Set(pkg.seedCards.map((s) => s.card.cardNo));
      const softAvoid = new Set<string>();
      for (const prev of selected) {
        for (const e of prev.mainDeck) {
          if (!lockedCardNos.has(e.cardNo) && !pkgSeedNos.has(e.cardNo)) {
            softAvoid.add(e.cardNo);
          }
        }
      }
      const effectiveBp: StrategyBlueprint = { ...blueprint, colors: pkg.colors };
      const mainDeck = assembleCandidateDeck(
        allCards,
        pool,
        effectiveBp,
        pkg,
        byCardNo,
        banList,
        softAvoid,
        getPoolCache(colorKey, pool)
      );
      const built = buildAssembledCandidate(
        { ...pkg, id: `${pkg.id}:alt` },
        mainDeck,
        resourceDeck,
        blueprint,
        byPrintId,
        byCardNo,
        banList
      );
      if (built) {
        assembled.push(built);
        sorted = sortCandidatesDeterministically(assembled);
        selected = selectDiverseTop3(sorted);
      }
    }
  }

  const candidates: CandidateDeckResult[] = selected.map((cand, idx) => ({
    ...cand,
    rank: (idx + 1) as 1 | 2 | 3,
  }));

  let diversityNote: string | undefined;
  if (candidates.length < 3) {
    const noun = candidates.length === 1 ? '1 distinct Candidate Deck' : `${candidates.length} distinct Candidate Decks`;
    diversityNote = `Current constraints and Locked Seed Cards support ${noun} (candidates must differ by at least ${MIN_CANDIDATE_SLOT_DIFF} of 50 slots). Relax a constraint or unlock seeds for more distinct builds.`;
  }

  return {
    candidates,
    feasibility,
    resolvedColors: candidates[0]?.colors ?? (anchoredColors.length > 0 ? anchoredColors : blueprint.colors),
    ...(diversityNote ? { diversityNote } : {}),
  };
}

/** Backward-compatible single-deck entry point returning the #1 ranked Candidate Deck. */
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
  const result = generateTopStrategyDecks(allCards, blueprint, banList);
  const top = result.candidates[0];
  return {
    mainDeck: top?.mainDeck ?? [],
    resourceDeck: top?.resourceDeck ?? [],
    resolvedColors: top?.colors ?? result.resolvedColors,
    feasibility: result.feasibility,
  };
}
