import { getAbilitySteps, getAbilityTimings } from '../cfg-parser.ts';
import { type MinimalCardLike, resolveParsedAst } from './ast-walk.ts';
import {
  type EffectPrerequisite,
  type TeammateFilterSpec,
  formatPrerequisiteLabel,
  matchesEffectPrerequisite,
  matchesTeammateFilter,
  selectorToFilterSpec,
} from './prerequisite-matcher.ts';
import type { DeclarativeRule, EffectStep, RuleHit } from './types.ts';

export type PrerequisiteStatus = 'DEAD' | 'SHAKY' | 'RELIABLE';

export interface PrerequisiteOddsResult {
  prerequisite: EffectPrerequisite;
  label: string;
  matchCount: number;
  /** Effective draw window used in hypergeometric odds (equals effectiveWindow). */
  drawWindow: number;
  baseWindow: number;
  drawSearchBoost: number;
  effectiveWindow: number;
  /** Clamped play turn (3–7) for non-DECK prerequisites, or null for blind top-deck flips. */
  playTurn: number | null;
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

export const MAX_DRAW_SEARCH_WINDOW_BOOST = 4;
export const DRAW_SEARCH_DIG_WEIGHT = 0.25;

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

/** Formats transparent prerequisite window math (e.g. "Turn 6 (11 base + 2 Draw/Search = 13 cards)"). */
export function formatPrerequisiteWindow(
  result: Pick<PrerequisiteOddsResult, 'playTurn' | 'baseWindow' | 'drawSearchBoost' | 'effectiveWindow'>
): string {
  if (result.playTurn === null) {
    return `Top ${result.effectiveWindow} cards`;
  }
  if (result.drawSearchBoost > 0) {
    return `Turn ${result.playTurn} (${result.baseWindow} base + ${result.drawSearchBoost} Draw/Search = ${result.effectiveWindow} cards)`;
  }
  return `Turn ${result.playTurn} (${result.baseWindow} cards)`;
}

function isBlindDeckPrerequisite(prereq: EffectPrerequisite): boolean {
  if (prereq.kind !== 'TEAMMATE_FILTER') return false;
  if (prereq.filter?.zone === 'DECK') return true;
  if (prereq.anyOf?.length && prereq.anyOf.every((s) => s.zone === 'DECK')) return true;
  return false;
}

function hasAnyMatchInDeck(
  ownerCard: MinimalCardLike,
  prereq: EffectPrerequisite,
  deckCards: readonly { card: MinimalCardLike; qty: number }[]
): boolean {
  return deckCards.some(
    (entry) =>
      entry.qty > 0 &&
      entry.card.cardNo !== ownerCard.cardNo &&
      matchesEffectPrerequisite(entry.card, prereq, ownerCard)
  );
}

function isDeckSearchLookTop(step: Extract<EffectStep, { action: 'LOOK_TOP' }>): boolean {
  if (step.pickedDestination === 'HAND' || step.pickedDestination === 'TOP' || !step.pickedDestination) {
    return true;
  }
  if (step.pickedDestination === 'NONE') {
    return (
      step.remainderPosition === 'TOP_OR_BOTTOM' ||
      step.remainderPosition === 'BOTTOM' ||
      step.remainderPosition === 'TRASH' ||
      step.remainderPosition === 'TOP_OR_TRASH'
    );
  }
  return false;
}

function doesLookTopMatchTargets(
  step: Extract<EffectStep, { action: 'LOOK_TOP' }>,
  matchedTeammates: readonly MinimalCardLike[]
): boolean {
  if (matchedTeammates.length === 0) return false;
  if (step.target) {
    const specs: TeammateFilterSpec[] = step.target.anyOf?.length
      ? step.target.anyOf
          .map((sub) => selectorToFilterSpec(sub, true, 'DECK'))
          .filter((s): s is TeammateFilterSpec => Boolean(s))
      : [selectorToFilterSpec(step.target, true, 'DECK')].filter((s): s is TeammateFilterSpec => Boolean(s));
    if (specs.length === 0) return true;
    return matchedTeammates.some((tm) => specs.some((spec) => matchesTeammateFilter(tm, spec)));
  }
  if (step.trait) {
    const want = step.trait.toLowerCase();
    return matchedTeammates.some((tm) => (tm.traits ?? []).some((tr) => tr.toLowerCase() === want));
  }
  return true;
}

function countStepsDigDepth(steps: readonly EffectStep[], matchedTeammates: readonly MinimalCardLike[]): number {
  let total = 0;
  for (const step of steps) {
    if (step.action === 'DRAW') {
      if (step.targetOwner !== 'ENEMY' && step.count > 0) {
        total += step.count;
      }
    } else if (step.action === 'LOOK_TOP') {
      if (step.count > 0 && isDeckSearchLookTop(step) && doesLookTopMatchTargets(step, matchedTeammates)) {
        total += step.count;
      }
    } else if (step.action === 'IF_CONDITION') {
      total += Math.max(
        countStepsDigDepth(step.thenSteps, matchedTeammates),
        countStepsDigDepth(step.elseSteps ?? [], matchedTeammates)
      );
    } else if (step.action === 'IF_PREVIOUS_SUCCEEDED') {
      total += countStepsDigDepth(step.thenSteps, matchedTeammates);
    } else if (step.action === 'GRANT_CLAUSE') {
      total += countStepsDigDepth(step.clause.steps, matchedTeammates);
    }
  }
  return total;
}

function computeCardDigDepth(
  card: MinimalCardLike,
  deckCards: readonly { card: MinimalCardLike; qty: number }[],
  matchedTeammates: readonly MinimalCardLike[]
): number {
  const styles = card.compiledEffect?.effectStyles;
  if (styles && !styles.includes('Card Draw') && !styles.includes('Deck Search')) {
    return 0;
  }
  const prereqs = card.compiledEffect?.prerequisites ?? [];
  if (prereqs.some((p) => p.primaryClause && !hasAnyMatchInDeck(card, p, deckCards))) {
    return 0;
  }
  const hasDeadLink = prereqs.some((p) => p.kind === 'LINK' && !hasAnyMatchInDeck(card, p, deckCards));
  const parsed = resolveParsedAst(card);

  let bestDig = 0;
  for (const ab of parsed.abilities) {
    if (ab.kind === 'DIAGNOSTIC') continue;
    const timings = getAbilityTimings(ab);
    if (timings.length === 1 && timings[0] === 'BURST') continue;
    const isLinkGated =
      (ab.kind === 'EFFECT_CLAUSE' && Boolean(ab.linkRequirement)) ||
      (ab.kind === 'CONTINUOUS_MODIFIER' && Boolean(ab.requiresLink)) ||
      timings.includes('WHEN_LINKED') ||
      timings.includes('DURING_LINK');
    if (hasDeadLink && isLinkGated) continue;

    const abDig = countStepsDigDepth(getAbilitySteps(ab), matchedTeammates);
    if (abDig > bestDig) bestDig = abDig;
  }
  return bestDig;
}

/** Evaluates a single EffectPrerequisite against a deck using Lv.-scaled Turn 3–7 + Draw/Search hypergeometric odds (ADR-0009). */
export function evaluatePrerequisiteOdds(
  ownerCard: MinimalCardLike,
  prereq: EffectPrerequisite,
  deckCards: readonly { card: MinimalCardLike; qty: number }[],
  deckSize = 50
): PrerequisiteOddsResult {
  const matchedTeammates: MinimalCardLike[] = [];
  const matchCount = deckCards.reduce((sum, entry) => {
    if (entry.qty <= 0 || entry.card.cardNo === ownerCard.cardNo) return sum;
    if (matchesEffectPrerequisite(entry.card, prereq, ownerCard)) {
      matchedTeammates.push(entry.card);
      return sum + entry.qty;
    }
    return sum;
  }, 0);

  const blindDeck = isBlindDeckPrerequisite(prereq);
  const playTurn = blindDeck ? null : Math.max(3, Math.min(7, ownerCard.lv ?? 4));
  const baseWindow = playTurn === null ? prereq.drawWindow : 5 + playTurn;

  let drawSearchBoost = 0;
  if (playTurn !== null) {
    let weightedDig = 0;
    for (const entry of deckCards) {
      if (entry.qty <= 0 || entry.card.cardNo === ownerCard.cardNo) continue;
      if ((entry.card.lv ?? 0) > playTurn) continue;
      const dig = computeCardDigDepth(entry.card, deckCards, matchedTeammates);
      if (dig > 0) {
        weightedDig += entry.qty * dig * DRAW_SEARCH_DIG_WEIGHT;
      }
    }
    drawSearchBoost = Math.min(MAX_DRAW_SEARCH_WINDOW_BOOST, Math.round(weightedDig));
  }

  const effectiveWindow = baseWindow + drawSearchBoost;
  const population = Math.max(deckSize, deckCards.reduce((s, e) => s + Math.max(0, e.qty), 0));
  const rawProb =
    matchCount === 0 ? 0 : hypergeometricHitProbability(population, matchCount, effectiveWindow, prereq.minHits);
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
    drawWindow: effectiveWindow,
    baseWindow,
    drawSearchBoost,
    effectiveWindow,
    playTurn,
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
      detail:
        playTurn !== null
          ? `turn=${playTurn}, base=${baseWindow}, boost=${drawSearchBoost}, window=${effectiveWindow}, minHits=${prereq.minHits}, matches=${matchCount}`
          : `window=${effectiveWindow}, minHits=${prereq.minHits}, matches=${matchCount}`,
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
