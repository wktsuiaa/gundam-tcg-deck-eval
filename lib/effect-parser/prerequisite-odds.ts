import { type MinimalCardLike } from './ast-walk.ts';
import {
  type EffectPrerequisite,
  formatPrerequisiteLabel,
  matchesEffectPrerequisite,
} from './prerequisites.ts';
import type { DeclarativeRule, RuleHit } from './types.ts';

export type PrerequisiteStatus = 'DEAD' | 'SHAKY' | 'RELIABLE';

export interface PrerequisiteOddsResult {
  prerequisite: EffectPrerequisite;
  label: string;
  matchCount: number;
  drawWindow: number;
  minHits: number;
  hitPct: number;
  status: PrerequisiteStatus;
  reliabilityFactor: number;
  displayText: string;
  ruleHit: RuleHit;
}

export interface CardPrerequisiteEvaluation {
  cardNo: string;
  items: PrerequisiteOddsResult[];
  worstStatus: PrerequisiteStatus;
  hasDeadPrimary: boolean;
  hasShakyPrimary: boolean;
  /** Minimum reliability multiplier across primaryClause prerequisites (1 when none). */
  primaryReliability: number;
  hits: RuleHit[];
}

interface OddsThresholdContext {
  matchCount: number;
  hitPct: number;
}

/** Declarative traffic-light thresholds locked in ADR-0008 (Dead 0%, Shaky 1-49%, Reliable 50%+). */
export const PREREQUISITE_ODDS_RULES: readonly DeclarativeRule<OddsThresholdContext, PrerequisiteStatus>[] = [
  {
    id: 'prereq:odds:dead',
    output: 'DEAD',
    label: 'Dead',
    summary: 'Zero matching teammates or 0% hit odds in a 50-card deck; contributes 0 locked-effect points.',
    weight: 0,
    threshold: 0,
    predicate: (ctx) => ctx.matchCount === 0 || ctx.hitPct <= 0,
  },
  {
    id: 'prereq:odds:shaky',
    output: 'SHAKY',
    label: 'Shaky',
    summary: '1–49% hit odds in a 50-card deck; contributes partial reliability-scaled credit.',
    threshold: 49,
    predicate: (ctx) => ctx.matchCount > 0 && ctx.hitPct > 0 && ctx.hitPct < 50,
  },
  {
    id: 'prereq:odds:reliable',
    output: 'RELIABLE',
    label: 'Reliable',
    summary: '50%+ hit odds in a 50-card deck; contributes full credit.',
    weight: 1,
    threshold: 50,
    predicate: (ctx) => ctx.matchCount > 0 && ctx.hitPct >= 50,
  },
];

/** Exact hypergeometric probability P(X >= minSuccesses) drawing drawCount from populationSize. */
export function hypergeometricHitProbability(
  populationSize: number,
  successStates: number,
  drawCount: number,
  minSuccesses = 1
): number {
  if (populationSize <= 0 || successStates <= 0 || drawCount <= 0) return 0;
  if (minSuccesses <= 0) return 1;
  if (successStates < minSuccesses || drawCount < minSuccesses) return 0;
  const clampedDraw = Math.min(drawCount, populationSize);
  const clampedSuccess = Math.min(successStates, populationSize);

  const comb = (n: number, k: number): number => {
    if (k < 0 || k > n) return 0;
    if (k === 0 || k === n) return 1;
    const kk = Math.min(k, n - k);
    let res = 1;
    for (let i = 1; i <= kk; i += 1) {
      res = (res * (n - kk + i)) / i;
    }
    return res;
  };

  const totalWays = comb(populationSize, clampedDraw);
  if (totalWays === 0) return 0;

  let probLess = 0;
  for (let k = 0; k < minSuccesses; k += 1) {
    probLess += (comb(clampedSuccess, k) * comb(populationSize - clampedSuccess, clampedDraw - k)) / totalWays;
  }
  return Math.max(0, Math.min(1, 1 - probLess));
}

export function formatPrerequisiteOdds(status: PrerequisiteStatus, hitPct: number, matchCount: number): string {
  const statusLabel = status === 'DEAD' ? 'Dead' : status === 'SHAKY' ? 'Shaky' : 'Reliable';
  const noun = matchCount === 1 ? 'match' : 'matches';
  return `${statusLabel} · ${hitPct}% (${matchCount} ${noun})`;
}

/** Evaluates a single EffectPrerequisite against a deck using 50-card hypergeometric odds. */
export function evaluatePrerequisiteOdds(
  ownerCard: MinimalCardLike,
  prereq: EffectPrerequisite,
  deckCards: readonly { card: MinimalCardLike; qty: number }[],
  deckSize = 50
): PrerequisiteOddsResult {
  const matchCount = deckCards.reduce((sum, entry) => {
    if (entry.qty <= 0 || entry.card.cardNo === ownerCard.cardNo) return sum;
    return matchesEffectPrerequisite(entry.card, prereq, ownerCard) ? sum + entry.qty : sum;
  }, 0);

  const population = Math.max(deckSize, deckCards.reduce((s, e) => s + Math.max(0, e.qty), 0));
  const rawProb = hypergeometricHitProbability(population, matchCount, prereq.drawWindow, prereq.minHits);
  const hitPct = matchCount === 0 ? 0 : Math.round(rawProb * 100);

  const matchedRule =
    PREREQUISITE_ODDS_RULES.find((r) => r.predicate({ matchCount, hitPct })) ?? PREREQUISITE_ODDS_RULES[0];
  const status = matchedRule.output;
  const reliabilityFactor = status === 'DEAD' ? 0 : status === 'RELIABLE' ? 1 : rawProb;
  const label = formatPrerequisiteLabel(prereq);
  const displayText = formatPrerequisiteOdds(status, hitPct, matchCount);

  return {
    prerequisite: prereq,
    label,
    matchCount,
    drawWindow: prereq.drawWindow,
    minHits: prereq.minHits,
    hitPct,
    status,
    reliabilityFactor,
    displayText,
    ruleHit: {
      ruleId: matchedRule.id,
      label: `${label}: ${displayText}`,
      summary: matchedRule.summary,
      weight: reliabilityFactor,
      threshold: matchedRule.threshold,
      detail: `window=${prereq.drawWindow}, minHits=${prereq.minHits}, matches=${matchCount}`,
    },
  };
}

/** Evaluates all EffectPrerequisites on a card inside a 50-card deck. */
export function evaluateCardPrerequisitesInDeck(
  card: MinimalCardLike,
  deckCards: readonly { card: MinimalCardLike; qty: number }[],
  deckSize = 50
): CardPrerequisiteEvaluation {
  const prereqs = card.compiledEffect?.prerequisites ?? [];
  const items = prereqs.map((prereq) => evaluatePrerequisiteOdds(card, prereq, deckCards, deckSize));

  let worstStatus: PrerequisiteStatus = 'RELIABLE';
  let hasDeadPrimary = false;
  let hasShakyPrimary = false;
  let primaryReliability = 1;

  for (const item of items) {
    if (item.status === 'DEAD') worstStatus = 'DEAD';
    else if (item.status === 'SHAKY' && worstStatus === 'RELIABLE') worstStatus = 'SHAKY';

    if (item.prerequisite.primaryClause) {
      if (item.status === 'DEAD') hasDeadPrimary = true;
      else if (item.status === 'SHAKY') hasShakyPrimary = true;
      primaryReliability = Math.min(primaryReliability, item.reliabilityFactor);
    }
  }

  return {
    cardNo: card.cardNo,
    items,
    worstStatus,
    hasDeadPrimary,
    hasShakyPrimary,
    primaryReliability,
    hits: items.map((i) => i.ruleHit),
  };
}
