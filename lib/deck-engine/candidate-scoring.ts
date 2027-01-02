import type {
  BanListRules,
  CandidateRankingPillarScore,
  DeckAnalysis,
  DeckEntry,
  DeckSynergyGraph,
  GundamCardPrint,
  HexagonAxes,
  SavedDeck,
  StrategyBlueprint,
} from '@/types/gundam';
import { evaluateDeckSynergies } from '@/lib/effect-parser';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { analyzeDeck } from './analysis';
import { OFFICIAL_BAN_LIST } from './banlist';
import { expandEntries } from './deck-validation';
import { clamp } from './shared';
import { DEFAULT_BLUEPRINT, getStrategyMeta, normalizeLockedSeeds, normalizeTraitFocus } from './strategy-meta';
import { buildDeckSynergyGraph } from './synergy-graph';

export const MIN_CANDIDATE_SLOT_DIFF = 16;

export type CandidateRankingPillarId =
  | 'rank:strategy-radar'
  | 'rank:coherence-health'
  | 'rank:curve-playability'
  | 'rank:trait-seed-support';

export interface CandidateRankingContext {
  analysis: DeckAnalysis;
  graph: DeckSynergyGraph;
  blueprint: StrategyBlueprint;
  mainExpanded: { card: GundamCardPrint; qty: number }[];
  linkUnitsQty: number;
  tier1Count: number;
  tier2Count: number;
  topTraitShare: number;
  hasTraitFocus: boolean;
  hasLockedSeeds: boolean;
}

export interface CandidateRankingRule {
  id: CandidateRankingPillarId;
  label: string;
  baseWeight: number;
  summary: string;
  score: (ctx: CandidateRankingContext) => { ratio: number; detail: string };
}

const AXIS_KEYS: readonly (keyof HexagonAxes)[] = [
  'earlySpeed',
  'firepower',
  'defense',
  'flow',
  'synergy',
  'control',
];

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

/** Counts differing card slots between two Main Decks (16+ differing slots = <=68% overlap on 50-card decks). */
export function countDifferingDeckSlots(
  a: readonly DeckEntry[],
  b: readonly DeckEntry[]
): number {
  const mapA = new Map<string, number>();
  const mapB = new Map<string, number>();
  let totalA = 0;
  let totalB = 0;
  for (const e of a) {
    if (e.qty <= 0) continue;
    mapA.set(e.cardNo, (mapA.get(e.cardNo) ?? 0) + e.qty);
    totalA += e.qty;
  }
  for (const e of b) {
    if (e.qty <= 0) continue;
    mapB.set(e.cardNo, (mapB.get(e.cardNo) ?? 0) + e.qty);
    totalB += e.qty;
  }
  let overlap = 0;
  for (const [cardNo, qtyA] of mapA) {
    overlap += Math.min(qtyA, mapB.get(cardNo) ?? 0);
  }
  return Math.max(totalA, totalB) - overlap;
}

/** Declarative 4-pillar Candidate Deck ranking rule table locked in ADR-0009 (35 / 35 / 20 / 10). */
export const CANDIDATE_RANKING_RULES: readonly CandidateRankingRule[] = [
  {
    id: 'rank:strategy-radar',
    label: 'Strategy & Target Radar Alignment',
    baseWeight: 35,
    summary:
      'Matches the selected Build Deck Strategy (60%) and closeness to the 6 target Hexagon radar sliders (40%).',
    score: (ctx) => {
      const targetStrategy = ctx.blueprint.styles[0] ?? DEFAULT_BLUEPRINT.styles[0];
      const strategyEntry = ctx.analysis.allStrategyMatches.find((m) => m.tag === targetStrategy);
      const strategyMatchPct = strategyEntry?.matchPct ?? 0;

      let closenessSum = 0;
      for (const axis of AXIS_KEYS) {
        const diff = Math.abs(ctx.analysis.hexagon[axis] - ctx.blueprint.targetHexagon[axis]);
        closenessSum += Math.max(0, 1 - diff / 100);
      }
      const radarCloseness = closenessSum / AXIS_KEYS.length;
      const ratio = clamp01(0.6 * (strategyMatchPct / 100) + 0.4 * radarCloseness);
      return {
        ratio,
        detail: `${targetStrategy} ${strategyMatchPct}% match · ${Math.round(radarCloseness * 100)}% radar closeness`,
      };
    },
  },
  {
    id: 'rank:coherence-health',
    label: 'Deck Coherence & Health',
    baseWeight: 35,
    summary:
      'Grades Link coverage (guarded by linkUnitsQty > 0 so pure non-Link decks are not penalized), Tier 1/2 Card Synergy density, top Trait share, and deductions for Dead/Shaky cards or flaws.',
    score: (ctx) => {
      const tier1Edges = ctx.tier1Count;
      const tier2Edges = ctx.tier2Count;
      const traitCohesion = clamp01(ctx.topTraitShare / 0.5);

      let baseCoherence: number;
      let linkDetail: string;
      if (ctx.linkUnitsQty > 0) {
        const linkRatio = clamp01(ctx.analysis.linkCoveragePct / 100);
        const synergyDensity = clamp01((tier1Edges * 1.5 + tier2Edges * 0.6) / 14);
        baseCoherence = 0.35 * linkRatio + 0.35 * synergyDensity + 0.3 * traitCohesion;
        linkDetail = `${ctx.analysis.linkCoveragePct}% Link coverage`;
      } else {
        // Pure non-Link deck: grade on engine synergy density & Trait cohesion without Link penalty
        const synergyDensity = clamp01((tier1Edges * 1.5 + tier2Edges * 0.7) / 12);
        baseCoherence = 0.5 * synergyDensity + 0.5 * traitCohesion;
        linkDetail = 'Non-Link shell (exempt from Link coverage)';
      }

      const orphanPilots = ctx.graph.flaws.filter((f) => f.kind === 'ORPHAN_PILOT').length;
      const unsupportedPayoffs = ctx.graph.flaws.filter((f) => f.kind === 'UNSUPPORTED_PAYOFF').length;
      const isolatedTech = ctx.graph.flaws.filter((f) => f.kind === 'ISOLATED_TECH').length;

      const deductions =
        ctx.analysis.health.deadCardCount * 0.22 +
        ctx.analysis.health.shakyCardCount * 0.06 +
        orphanPilots * 0.25 +
        unsupportedPayoffs * 0.1 +
        isolatedTech * 0.02;

      const ratio = clamp01(baseCoherence - deductions);
      return {
        ratio,
        detail: `${linkDetail} · ${tier1Edges} T1 / ${tier2Edges} T2 synergies · ${ctx.analysis.health.deadCardCount} Dead / ${ctx.analysis.health.shakyCardCount} Shaky`,
      };
    },
  },
  {
    id: 'rank:curve-playability',
    label: 'Curve & Early Playability',
    baseWeight: 20,
    summary:
      'Rewards Turn 1–2 early play odds, strategy-aligned type ratios, and low top-end brick risk.',
    score: (ctx) => {
      const targetStrategy = ctx.blueprint.styles[0] ?? DEFAULT_BLUEPRINT.styles[0];
      const ratios = getStrategyMeta(targetStrategy).deckRatioTargets;
      const earlyPct = ctx.analysis.playbook.odds.earlyPlayablePct;
      const targetEarlyPct =
        targetStrategy === 'Rush / Aggro'
          ? 88
          : targetStrategy === 'Control / Attrition' || targetStrategy === 'Ramp / Big Unit'
          ? 70
          : 78;
      const earlyScore = clamp01(earlyPct / targetEarlyPct);

      let unitQty = 0;
      let pilotLikeQty = 0;
      let baseQty = 0;
      let topEndQty = 0;
      for (const { card, qty } of ctx.mainExpanded) {
        if (card.type === 'UNIT') unitQty += qty;
        if (card.type === 'PILOT' || isCommandPilot(card)) pilotLikeQty += qty;
        if (card.type === 'BASE') baseQty += qty;
        if ((card.lv ?? 0) >= 6 || (card.cost ?? 0) >= 5) topEndQty += qty;
      }

      const unitDelta = Math.abs(unitQty - ratios.units) / 14;
      const baseDelta = Math.abs(baseQty - ratios.bases) / 6;
      const pilotDelta = ctx.linkUnitsQty > 0 ? Math.abs(pilotLikeQty - ratios.pilots) / 8 : 0;
      const ratioBalance = clamp01(1 - (unitDelta * 0.5 + baseDelta * 0.25 + pilotDelta * 0.25));

      const maxSafeTopEnd = targetStrategy === 'Ramp / Big Unit' ? 16 : 12;
      const brickPenalty = Math.max(0, topEndQty - maxSafeTopEnd) * 0.08;
      const brickScore = clamp01(1 - brickPenalty);

      const ratio = clamp01(0.45 * earlyScore + 0.35 * ratioBalance + 0.2 * brickScore);
      return {
        ratio,
        detail: `${earlyPct}% early-play odds · ${unitQty} Units / ${pilotLikeQty} Pilots+CP / ${baseQty} Bases · ${topEndQty} top-end`,
      };
    },
  },
  {
    id: 'rank:trait-seed-support',
    label: 'Trait Focus & Seed Support',
    baseWeight: 10,
    summary:
      'Scores share of Trait Focus cards and prerequisite/Link support for Locked Seed Cards (redistributed into Deck Coherence when neither is set).',
    score: (ctx) => {
      const focuses = normalizeTraitFocus(ctx.blueprint.traitFocus);
      const seeds = normalizeLockedSeeds(ctx.blueprint.lockedSeeds);

      let traitRatio = 0;
      let traitCopies = 0;
      if (focuses.length > 0) {
        const focusLowers = focuses.map((f) => f.toLowerCase());
        for (const { card, qty } of ctx.mainExpanded) {
          const hit = card.traits.some((t) => {
            const tl = t.toLowerCase();
            return focusLowers.some((fl) => tl === fl || tl.includes(fl));
          });
          if (hit) traitCopies += qty;
        }
        traitRatio = clamp01(traitCopies / 28);
      }

      let seedRatio = 0;
      if (seeds.length > 0) {
        const units = ctx.mainExpanded.filter((x) => x.card.type === 'UNIT').map((x) => x.card);
        const pilots = ctx.mainExpanded
          .filter((x) => x.card.type === 'PILOT' || isCommandPilot(x.card))
          .map((x) => x.card);
        const cardByNo = new Map(ctx.mainExpanded.map((x) => [x.card.cardNo, x.card]));
        let sum = 0;
        for (const seed of seeds) {
          const card = cardByNo.get(seed.cardNo);
          if (!card) continue;
          let support = 1;
          const prereqEval = ctx.analysis.health.byCardNo[card.cardNo];
          if (prereqEval?.hasDeadPrimary) support -= 0.7;
          else if (prereqEval?.worstStatus === 'DEAD') support -= 0.35;
          else if (prereqEval?.worstStatus === 'SHAKY') support -= 0.2;

          if (card.type === 'UNIT' && card.link && !pilots.some((p) => doesPilotLinkUnit(p, card))) {
            support -= 0.3;
          } else if (card.type === 'PILOT' && !units.some((u) => doesPilotLinkUnit(card, u))) {
            support -= 0.5;
          }
          const hasPartner = ctx.graph.mergedPairs.some(
            (p) => p.source === card.cardNo || p.target === card.cardNo
          );
          if (!hasPartner) support -= 0.15;
          sum += clamp01(support);
        }
        seedRatio = sum / seeds.length;
      }

      if (ctx.hasTraitFocus && ctx.hasLockedSeeds) {
        return {
          ratio: clamp01(0.5 * traitRatio + 0.5 * seedRatio),
          detail: `${traitCopies} Trait Focus copies · ${Math.round(seedRatio * 100)}% Locked Seed support`,
        };
      }
      if (ctx.hasTraitFocus) {
        return {
          ratio: traitRatio,
          detail: `${traitCopies} Trait Focus copies in deck`,
        };
      }
      if (ctx.hasLockedSeeds) {
        return {
          ratio: seedRatio,
          detail: `${Math.round(seedRatio * 100)}% Locked Seed support across ${seeds.length} seed(s)`,
        };
      }
      return {
        ratio: 0,
        detail: 'Redistributed into Deck Coherence & Health (no Trait Focus or Locked Seeds set)',
      };
    },
  },
];

export interface ScoredCandidateEvaluation {
  overallScore: number;
  rankingBreakdown: CandidateRankingPillarScore[];
  analysis: DeckAnalysis;
  graph: DeckSynergyGraph;
  aceCardNos: string[];
  orphanPilotCount: number;
  deadPrimaryCount: number;
}

/** Evaluates an assembled Candidate Deck deterministically via CANDIDATE_RANKING_RULES. */
export function scoreCandidateDeck(
  deck: SavedDeck,
  blueprint: StrategyBlueprint,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>,
  banList: BanListRules = OFFICIAL_BAN_LIST
): ScoredCandidateEvaluation {
  const analysis = analyzeDeck(deck, byPrintId, byCardNo, banList);
  const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);
  const mainExpanded = expandEntries(deck.mainDeck, byPrintId, byCardNo);
  const totalQty = mainExpanded.reduce((s, x) => s + x.qty, 0);

  let linkUnitsQty = 0;
  const traitCounts = new Map<string, number>();
  for (const { card, qty } of mainExpanded) {
    if (card.type === 'UNIT' && card.link) linkUnitsQty += qty;
    for (const tr of card.traits) {
      traitCounts.set(tr, (traitCounts.get(tr) ?? 0) + qty);
    }
  }
  const topTraitCount = Math.max(0, ...traitCounts.values());
  const topTraitShare = topTraitCount / Math.max(1, totalQty);

  const hasTraitFocus = normalizeTraitFocus(blueprint.traitFocus).length > 0;
  const lockedSeeds = normalizeLockedSeeds(blueprint.lockedSeeds);
  const hasLockedSeeds = lockedSeeds.length > 0;
  const deckSynergies = evaluateDeckSynergies(mainExpanded.map((x) => x.card));

  const ctx: CandidateRankingContext = {
    analysis,
    graph,
    blueprint,
    mainExpanded,
    linkUnitsQty,
    tier1Count: deckSynergies.tier1.length,
    tier2Count: deckSynergies.tier2.length,
    topTraitShare,
    hasTraitFocus,
    hasLockedSeeds,
  };

  const redistributeTraitSeed = !hasTraitFocus && !hasLockedSeeds;
  const rankingBreakdown: CandidateRankingPillarScore[] = [];
  let rawScore = 0;

  for (const rule of CANDIDATE_RANKING_RULES) {
    const effectiveWeight =
      rule.id === 'rank:trait-seed-support' && redistributeTraitSeed
        ? 0
        : rule.id === 'rank:coherence-health' && redistributeTraitSeed
        ? rule.baseWeight + 10
        : rule.baseWeight;
    const { ratio, detail } = rule.score(ctx);
    const contrib = Number((ratio * effectiveWeight).toFixed(1));
    rawScore += ratio * effectiveWeight;
    rankingBreakdown.push({
      ruleId: rule.id,
      label: rule.label,
      summary: rule.summary,
      weight: effectiveWeight,
      score: contrib,
      ratio: Number(ratio.toFixed(3)),
      detail,
    });
  }

  const orphanPilotCount = graph.flaws.filter((f) => f.kind === 'ORPHAN_PILOT').length;
  const deadPrimaryCount = Object.values(analysis.health.byCardNo).filter((ev) => ev.hasDeadPrimary).length;

  // Pick 3–4 ace cards deterministically: Locked Seeds first, then highest-impact core Units & Pilots
  const lockedSet = new Set(lockedSeeds.map((s) => s.cardNo));
  const degreeByNo = new Map<string, number>();
  for (const pair of graph.mergedPairs) {
    const w = pair.bestLink || pair.primaryOnFocus ? 2 : 1;
    degreeByNo.set(pair.source, (degreeByNo.get(pair.source) ?? 0) + w);
    degreeByNo.set(pair.target, (degreeByNo.get(pair.target) ?? 0) + w);
  }
  const aceCardNos = [...mainExpanded]
    .sort((a, b) => {
      const aLock = lockedSet.has(a.card.cardNo) ? 1 : 0;
      const bLock = lockedSet.has(b.card.cardNo) ? 1 : 0;
      if (aLock !== bLock) return bLock - aLock;
      const aTypeBonus = a.card.type === 'UNIT' ? 3 : a.card.type === 'PILOT' ? 2 : 1;
      const bTypeBonus = b.card.type === 'UNIT' ? 3 : b.card.type === 'PILOT' ? 2 : 1;
      const aScore = aTypeBonus * 10 + (degreeByNo.get(a.card.cardNo) ?? 0) * 4 + (a.card.lv ?? 0) * 2 + a.qty * 2;
      const bScore = bTypeBonus * 10 + (degreeByNo.get(b.card.cardNo) ?? 0) * 4 + (b.card.lv ?? 0) * 2 + b.qty * 2;
      return bScore - aScore || a.card.cardNo.localeCompare(b.card.cardNo);
    })
    .slice(0, 4)
    .map((x) => x.card.cardNo);

  return {
    overallScore: clamp(rawScore, 0, 100),
    rankingBreakdown,
    analysis,
    graph,
    aceCardNos,
    orphanPilotCount,
    deadPrimaryCount,
  };
}
