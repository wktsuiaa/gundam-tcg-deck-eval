import type {
  AxisBreakdown,
  AxisContributor,
  AxisTeamBonus,
  DeckEffectStyleSummary,
  DeckHealthSummary,
  EffectStyleTag,
  GundamCardPrint,
  HexagonAxes,
  PacingTier,
  StrategyMatchScore,
  TacticalStyleTag,
} from '@/types/gundam';
import {
  evaluateCardPrerequisitesInDeck,
  evaluateDeckSynergies,
  type CardPrerequisiteEvaluation,
  type CardSynergyEdge,
  type RuleHit,
} from '@/lib/effect-parser';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { evaluateCardAxisSignals } from './card-signals';
import {
  HEXAGON_TEAM_BONUS_RULES,
  axisSummaryForScore,
  type TeamBonusContext,
} from './hexagon-rules';
import { clamp } from './shared';
import {
  EFFECT_STYLE_META,
  FORMULA_C2_TARGETS,
  HEXAGON_AXIS_META,
  TACTICAL_STYLE_META,
} from './strategy-meta';
import { evaluatePacingRules, type DeckProfileContext } from './tactical-profile';

export { HEXAGON_TEAM_BONUS_RULES };

const STYLE_FOLDER_BY_TAG = new Map(EFFECT_STYLE_META.map((m) => [m.tag, m.folder]));
const TRASH_SAC_CHANNELS = new Set([
  'SELF_SACRIFICE',
  'TRASH_COUNT_FUEL',
  'DEPLOY_FROM_TRASH',
  'SELF_DAMAGE_ENGINE',
]);

/** Formula C2: exact linear scaling up to 80%, smooth diminishing returns above 80% (ADR-0008). */
export function applyFormulaC2(
  totalPoints: number,
  axisTarget: number
): { linearPct: number; score: number } {
  if (totalPoints <= 0 || axisTarget <= 0) {
    return { linearPct: 0, score: 0 };
  }
  const pct = (totalPoints / axisTarget) * 100;
  const linearPct = Number(pct.toFixed(1));
  const mapped = pct <= 80 ? pct : 80 + 20 * (1 - Math.exp(-(pct - 80) / 35));
  return { linearPct, score: clamp(mapped, 0, 100) };
}

/** Scales locked card effect points by live deck prerequisite reliability (Dead 0% contributes 0). */
export function computeCardEffectReliability(prereqEval: CardPrerequisiteEvaluation): number {
  if (prereqEval.items.length === 0) return 1;
  if (prereqEval.hasDeadPrimary) return 0;
  if (prereqEval.hasShakyPrimary) return prereqEval.primaryReliability;
  const minSecondary = Math.min(...prereqEval.items.map((i) => i.reliabilityFactor));
  return 0.5 + 0.5 * minSecondary;
}

export interface HexagonComputationResult {
  hexagon: HexagonAxes;
  breakdowns: AxisBreakdown[];
  linkCoveragePct: number;
  avgCost: number;
  avgLv: number;
  health: DeckHealthSummary;
  effectStyleSummary: DeckEffectStyleSummary[];
  deckSynergies: {
    tier1: CardSynergyEdge[];
    tier2: CardSynergyEdge[];
    tier3: CardSynergyEdge[];
    all: CardSynergyEdge[];
  };
  styleReliableCopies: Partial<Record<EffectStyleTag, number>>;
  styleRawCopies: Partial<Record<EffectStyleTag, number>>;
  earlyUnitCopies: number;
  highLvUnitCopies: number;
  linkedUnitCopies: number;
  attackTriggerCopies: number;
}

function emptyAxes(): HexagonAxes {
  return { earlySpeed: 0, firepower: 0, defense: 0, flow: 0, synergy: 0, control: 0 };
}

export function computeHexagonAndBreakdowns(
  mainExpanded: { card: GundamCardPrint; qty: number }[]
): HexagonComputationResult {
  // Merge duplicate cardNos so prerequisite odds, health, and topContributors stay deduplicated.
  const mergedMap = new Map<string, { card: GundamCardPrint; qty: number }>();
  for (const entry of mainExpanded) {
    if (entry.qty <= 0) continue;
    const prev = mergedMap.get(entry.card.cardNo);
    if (prev) prev.qty += entry.qty;
    else mergedMap.set(entry.card.cardNo, { card: entry.card, qty: entry.qty });
  }
  const deckItems = [...mergedMap.values()];
  const totalQty = deckItems.reduce((s, x) => s + x.qty, 0);

  if (totalQty === 0) {
    return {
      hexagon: emptyAxes(),
      breakdowns: HEXAGON_AXIS_META.map((meta) => ({
        key: meta.key,
        label: meta.label,
        shortLabel: meta.shortLabel,
        score: 0,
        rawPoints: 0,
        cardPoints: 0,
        teamBonusPoints: 0,
        targetPoints: meta.targetPoints,
        linearPct: 0,
        summary: meta.description,
        drivers: [],
        teamBonuses: [],
        topContributors: [],
        ruleHits: [],
      })),
      linkCoveragePct: 0,
      avgCost: 0,
      avgLv: 0,
      health: { deadCardCount: 0, shakyCardCount: 0, reliableCardCount: 0, byCardNo: {} },
      effectStyleSummary: [],
      deckSynergies: { tier1: [], tier2: [], tier3: [], all: [] },
      styleReliableCopies: {},
      styleRawCopies: {},
      earlyUnitCopies: 0,
      highLvUnitCopies: 0,
      linkedUnitCopies: 0,
      attackTriggerCopies: 0,
    };
  }

  const cardPointsByAxis = emptyAxes();
  const contributorsByAxis: Record<keyof HexagonAxes, AxisContributor[]> = {
    earlySpeed: [],
    firepower: [],
    defense: [],
    flow: [],
    synergy: [],
    control: [],
  };
  const ruleHitsByAxis: Record<keyof HexagonAxes, RuleHit[]> = {
    earlySpeed: [],
    firepower: [],
    defense: [],
    flow: [],
    synergy: [],
    control: [],
  };

  const healthByCardNo: Record<string, CardPrerequisiteEvaluation> = {};
  let deadCardCount = 0;
  let shakyCardCount = 0;
  let reliableCardCount = 0;

  const styleReliableCopies: Partial<Record<EffectStyleTag, number>> = {};
  const styleRawCopies: Partial<Record<EffectStyleTag, number>> = {};
  const styleCardNos = new Map<EffectStyleTag, string[]>();

  let earlyUnitCopies = 0;
  let highLvUnitCopies = 0;
  let attackTriggerCopies = 0;
  let costSum = 0;
  let lvSum = 0;
  let costWeight = 0;

  const units = deckItems.filter((x) => x.card.type === 'UNIT');
  const pilots = deckItems.filter((x) => x.card.type === 'PILOT' || isCommandPilot(x.card));
  const traitCounts = new Map<string, number>();

  for (const { card, qty } of deckItems) {
    const prereqEval = evaluateCardPrerequisitesInDeck(card, deckItems, 50);
    healthByCardNo[card.cardNo] = prereqEval;
    if (prereqEval.worstStatus === 'DEAD') deadCardCount += 1;
    else if (prereqEval.worstStatus === 'SHAKY') shakyCardCount += 1;
    else reliableCardCount += 1;

    const reliability = computeCardEffectReliability(prereqEval);
    const sig = evaluateCardAxisSignals(card, reliability);

    for (const style of sig.effectStyles) {
      styleRawCopies[style] = (styleRawCopies[style] ?? 0) + qty;
      styleReliableCopies[style] = (styleReliableCopies[style] ?? 0) + qty * reliability;
      const list = styleCardNos.get(style) ?? [];
      list.push(card.cardNo);
      styleCardNos.set(style, list);
    }

    if (card.type === 'UNIT' && (card.cost ?? 9) <= 2 && (card.lv ?? 9) <= 3) {
      earlyUnitCopies += qty;
    }
    if (card.type === 'UNIT' && ((card.lv ?? 0) >= 5 || (card.cost ?? 0) >= 4)) {
      highLvUnitCopies += qty;
    }
    if (sig.hasAttackTrigger) {
      attackTriggerCopies += qty * reliability;
    }

    if (card.cost !== null) {
      costSum += card.cost * qty;
      costWeight += qty;
    }
    if (card.lv !== null) {
      lvSum += card.lv * qty;
    }
    for (const tr of card.traits) {
      traitCounts.set(tr, (traitCounts.get(tr) ?? 0) + qty);
    }

    for (const meta of HEXAGON_AXIS_META) {
      const axis = meta.key;
      const contribPoints = sig.points[axis] * qty;
      if (contribPoints > 0) {
        cardPointsByAxis[axis] += contribPoints;
        contributorsByAxis[axis].push({
          cardNo: card.cardNo,
          name: card.name,
          qty,
          points: Number(contribPoints.toFixed(1)),
          reliabilityFactor: Number(reliability.toFixed(2)),
          status: prereqEval.worstStatus,
          hits: sig.axisHits[axis],
        });
        for (const hit of sig.axisHits[axis]) {
          ruleHitsByAxis[axis].push({
            ...hit,
            weight: Number(((hit.weight ?? 0) * qty).toFixed(1)),
            detail: `${card.name} ×${qty}${hit.detail ? ` (${hit.detail})` : ''}`,
          });
        }
      } else if (sig.axisHits[axis].length > 0) {
        // Record Dead-gated cards with 0 effective points so callers can inspect zeroed credit.
        for (const hit of sig.axisHits[axis]) {
          ruleHitsByAxis[axis].push({
            ...hit,
            weight: 0,
            detail: `${card.name} (${card.cardNo}) ×${qty} · Dead prerequisite`,
          });
        }
      }
    }
  }

  let linkUnitsQty = 0;
  let linkedUnitCopies = 0;
  for (const { card: u, qty } of units) {
    if (u.link) {
      linkUnitsQty += qty;
      if (pilots.some(({ card: p }) => doesPilotLinkUnit(p, u))) {
        linkedUnitCopies += qty;
      }
    }
  }
  const linkCoveragePct = linkUnitsQty > 0 ? Math.round((linkedUnitCopies / linkUnitsQty) * 100) : 0;
  const topTraitCount = Math.max(0, ...traitCounts.values());
  const topTraitShare = topTraitCount / Math.max(1, totalQty);
  const avgCost = costWeight > 0 ? Number((costSum / costWeight).toFixed(2)) : 0;
  const avgLv = costWeight > 0 ? Number((lvSum / costWeight).toFixed(2)) : 0;

  const deckSynergies = evaluateDeckSynergies(deckItems.map((x) => x.card));
  const bonusCtx: TeamBonusContext = {
    population: Math.max(50, totalQty),
    earlyUnitCopies,
    linkCoveragePct,
    topTraitShare,
    tier1Count: deckSynergies.tier1.length,
    tier2Count: deckSynergies.tier2.length,
  };

  const teamBonusesByAxis: Record<keyof HexagonAxes, AxisTeamBonus[]> = {
    earlySpeed: [],
    firepower: [],
    defense: [],
    flow: [],
    synergy: [],
    control: [],
  };
  const teamBonusPointsByAxis = emptyAxes();

  for (const rule of HEXAGON_TEAM_BONUS_RULES) {
    const res = rule.compute(bonusCtx);
    const rounded = Number(res.points.toFixed(1));
    teamBonusPointsByAxis[rule.axis] += res.points;
    teamBonusesByAxis[rule.axis].push({
      ruleId: rule.id,
      label: rule.label,
      summary: rule.summary,
      points: rounded,
      detail: res.detail,
    });
    ruleHitsByAxis[rule.axis].push({
      ruleId: rule.id,
      label: rule.label,
      summary: rule.summary,
      weight: rounded,
      detail: res.detail,
    });
  }

  const hexagon = emptyAxes();
  const breakdowns: AxisBreakdown[] = HEXAGON_AXIS_META.map((meta) => {
    const axis = meta.key;
    const cardPoints = Number(cardPointsByAxis[axis].toFixed(1));
    const teamBonusPoints = Number(teamBonusPointsByAxis[axis].toFixed(1));
    const rawPoints = Number((cardPointsByAxis[axis] + teamBonusPointsByAxis[axis]).toFixed(1));
    const targetPoints = FORMULA_C2_TARGETS[axis];
    const { linearPct, score } = applyFormulaC2(rawPoints, targetPoints);
    hexagon[axis] = score;

    const topContributors = [...contributorsByAxis[axis]]
      .sort((a, b) => b.points - a.points || a.cardNo.localeCompare(b.cardNo))
      .slice(0, 5);

    const drivers: string[] = [
      `${rawPoints} / ${targetPoints} pts (${linearPct}% linear)`,
      ...teamBonusesByAxis[axis].map((tb) => `${tb.label}: +${tb.points}`),
    ];
    if (teamBonusesByAxis[axis].length === 0 && topContributors.length > 0) {
      drivers.push(`Top: ${topContributors.slice(0, 2).map((c) => `${c.name} (+${c.points})`).join(', ')}`);
    }

    return {
      key: axis,
      label: meta.label,
      shortLabel: meta.shortLabel,
      score,
      rawPoints,
      cardPoints,
      teamBonusPoints,
      targetPoints,
      linearPct,
      summary: axisSummaryForScore(axis, score),
      drivers,
      teamBonuses: teamBonusesByAxis[axis],
      topContributors,
      ruleHits: ruleHitsByAxis[axis],
    };
  });

  const effectStyleSummary: DeckEffectStyleSummary[] = [...styleCardNos.entries()]
    .map(([tag, cardNos]) => ({
      tag,
      folder: STYLE_FOLDER_BY_TAG.get(tag) ?? 'Setup & Self-Cost',
      copyCount: styleRawCopies[tag] ?? 0,
      cardNos,
    }))
    .sort((a, b) => b.copyCount - a.copyCount || a.tag.localeCompare(b.tag));

  return {
    hexagon,
    breakdowns,
    linkCoveragePct,
    avgCost,
    avgLv,
    health: { deadCardCount, shakyCardCount, reliableCardCount, byCardNo: healthByCardNo },
    effectStyleSummary,
    deckSynergies,
    styleReliableCopies,
    styleRawCopies,
    earlyUnitCopies,
    highLvUnitCopies,
    linkedUnitCopies,
    attackTriggerCopies,
  };
}

export function classifyPacingAndStyle(
  result: HexagonComputationResult,
  mainExpanded: { card: GundamCardPrint; qty: number }[]
): {
  pacing: PacingTier;
  pacingHits: RuleHit[];
  styles: TacticalStyleTag[];
  tacticalProfile: StrategyMatchScore[];
  allStrategyMatches: StrategyMatchScore[];
} {
  const totalQty = mainExpanded.reduce((s, x) => s + Math.max(0, x.qty), 0);
  const trashSacSynergyEdges = [...result.deckSynergies.tier1, ...result.deckSynergies.tier2].filter(
    (e) => e.channel && TRASH_SAC_CHANNELS.has(e.channel)
  ).length;

  const ctx: DeckProfileContext = {
    hexagon: result.hexagon,
    totalQty,
    avgCost: result.avgCost,
    avgLv: result.avgLv,
    earlyUnitCopies: result.earlyUnitCopies,
    highLvUnitCopies: result.highLvUnitCopies,
    linkCoveragePct: result.linkCoveragePct,
    linkedUnitCopies: result.linkedUnitCopies,
    attackTriggerCopies: result.attackTriggerCopies,
    tier1SynergyEdges: result.deckSynergies.tier1.length,
    trashSacSynergyEdges,
    styleReliableCopies: result.styleReliableCopies,
    styleRawCopies: result.styleRawCopies,
  };

  const { pacing, pacingHits } = evaluatePacingRules(ctx);

  const allStrategyMatches: StrategyMatchScore[] = TACTICAL_STYLE_META.map((meta, orderIdx) => {
    let weightedSum = 0;
    const ruleHits: RuleHit[] = [];
    for (const rule of meta.deckProfileRules) {
      const ratio = rule.score(ctx);
      const contrib = ratio * rule.weight;
      weightedSum += contrib;
      ruleHits.push({
        ruleId: rule.id,
        label: rule.label,
        summary: rule.summary,
        weight: Number(contrib.toFixed(1)),
        threshold: rule.weight,
        detail: rule.detail ? rule.detail(ctx) : `${Math.round(ratio * 100)}%`,
      });
    }
    return {
      orderIdx,
      tag: meta.tag,
      matchPct: clamp(weightedSum, 0, 100),
      summary: meta.description,
      ruleHits,
    };
  })
    .sort((a, b) => b.matchPct - a.matchPct || a.orderIdx - b.orderIdx)
    .map(({ orderIdx: _idx, ...rest }) => rest);

  const topScore = allStrategyMatches[0]?.matchPct ?? 0;
  const tacticalProfile = allStrategyMatches
    .filter((m, idx) => idx === 0 || (m.matchPct >= 50 && (m.matchPct >= topScore - 22 || m.matchPct >= 60)))
    .slice(0, 3);

  return {
    pacing,
    pacingHits,
    styles: tacticalProfile.map((m) => m.tag),
    tacticalProfile,
    allStrategyMatches,
  };
}
