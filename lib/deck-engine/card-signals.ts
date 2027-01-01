import type { EffectStyleTag, GundamCardPrint, HexagonAxes } from '@/types/gundam';
import { isCommandPilot } from '@/lib/gundam-keywords';
import {
  ATTACK_KEYWORDS,
  extractEffectStyles,
  flattenEffectSteps,
  PAIR_TIMINGS,
  type EffectCondition,
  type EffectStep,
  type RuleHit,
} from '@/lib/effect-parser';
import { getAbilitySteps, getAbilityTimings } from '@/lib/cfg-parser';
import { CARD_AXIS_RULES, type CardAxisContext, type CardAxisRule } from './card-axis-rules';
import { clamp } from './shared';

export { CARD_AXIS_RULES };
export type { CardAxisContext, CardAxisRule };

export function hasDensityGateCondition(cond: EffectCondition | undefined): boolean {
  if (!cond) return false;
  if (
    cond.kind === 'DEPLOYED_FROM_ZONE' ||
    cond.kind === 'TRASH_COUNT_AT_LEAST' ||
    cond.kind === 'DEVELOPMENT_EXILE'
  ) {
    return true;
  }
  if (cond.kind === 'ALL_OF' || cond.kind === 'ANY_OF') {
    return cond.conditions.some((c) => hasDensityGateCondition(c));
  }
  if (cond.kind === 'NOT') {
    return hasDensityGateCondition(cond.condition);
  }
  return false;
}

/** Flattens a card's lowered ability AST into steps, flagging steps that sit behind a density gate. */
export function collectLoweredSteps(card: GundamCardPrint) {
  const parsed = card.compiledEffect ?? { keywords: [], abilities: [] };
  const steps: { step: EffectStep; gated: boolean }[] = [];

  for (const ab of parsed.abilities) {
    const gated = hasDensityGateCondition('condition' in ab ? ab.condition : undefined);
    for (const step of flattenEffectSteps(getAbilitySteps(ab))) steps.push({ step, gated });
  }
  return { parsed, steps };
}

export { ATTACK_KEYWORDS, PAIR_TIMINGS };

export function detectEffectStyles(card: GundamCardPrint): EffectStyleTag[] {
  if (card.compiledEffect?.effectStyles) {
    return [...card.compiledEffect.effectStyles];
  }
  const { parsed } = collectLoweredSteps(card);
  return extractEffectStyles(parsed);
}

function emptyAxes(): HexagonAxes {
  return { earlySpeed: 0, firepower: 0, defense: 0, flow: 0, synergy: 0, control: 0 };
}

function emptyAxisHits(): Record<keyof HexagonAxes, RuleHit[]> {
  return { earlySpeed: [], firepower: [], defense: [], flow: [], synergy: [], control: [] };
}

export interface CardAxisSignalEvaluation {
  points: HexagonAxes;
  unconditionalPoints: HexagonAxes;
  lockedPoints: HexagonAxes;
  axisHits: Record<keyof HexagonAxes, RuleHit[]>;
  effectStyles: EffectStyleTag[];
  hasAttackTrigger: boolean;
  hasConditionalGate: boolean;
}

/** Evaluates a card against CARD_AXIS_RULES, scaling effect-locked rules by deck reliability (0–1). */
export function evaluateCardAxisSignals(
  card: GundamCardPrint,
  reliabilityFactor = 1
): CardAxisSignalEvaluation {
  const { parsed, steps } = collectLoweredSteps(card);
  const effectStyles = detectEffectStyles(card);
  const styleSet = new Set(effectStyles);
  const hasAttackTrigger = parsed.abilities.some((ab) => getAbilityTimings(ab).includes('ATTACK'));
  const hasConditionalGate = steps.length > 0 && steps.every((x) => x.gated);
  const clampedRel = Math.max(0, Math.min(1, reliabilityFactor));

  const ctx: CardAxisContext = {
    card,
    cost: card.cost ?? 0,
    lv: card.lv ?? 0,
    ap: card.ap ?? 0,
    hp: card.hp ?? 0,
    isPilotLike: card.type === 'PILOT' || isCommandPilot(card),
    styleSet,
    hasAttackTrigger,
  };

  const points = emptyAxes();
  const unconditionalPoints = emptyAxes();
  const lockedPoints = emptyAxes();
  const axisHits = emptyAxisHits();

  for (const rule of CARD_AXIS_RULES) {
    if (!rule.predicate(ctx)) continue;
    const weighted = rule.isEffectLocked ? rule.weight * clampedRel : rule.weight;
    if (rule.isEffectLocked) {
      lockedPoints[rule.axis] += weighted;
    } else {
      unconditionalPoints[rule.axis] += weighted;
    }
    points[rule.axis] += weighted;
    axisHits[rule.axis].push({
      ruleId: rule.id,
      label: rule.label,
      summary: rule.summary,
      weight: Number(weighted.toFixed(2)),
      detail: rule.isEffectLocked && clampedRel < 1 ? `reliability=${Math.round(clampedRel * 100)}%` : undefined,
    });
  }

  return {
    points,
    unconditionalPoints,
    lockedPoints,
    axisHits,
    effectStyles,
    hasAttackTrigger,
    hasConditionalGate,
  };
}

export interface CardSignalScores {
  earlySpeed: number;
  firepower: number;
  defense: number;
  flow: number;
  synergy: number;
  control: number;
  hasDraw: boolean;
  hasSearch: boolean;
  hasRamp: boolean;
  hasRest: boolean;
  hasRemoval: boolean;
  hasRepair: boolean;
  hasBlocker: boolean;
  hasBreach: boolean;
  hasFirstStrike: boolean;
  hasSupport: boolean;
  hasPing: boolean;
  hasPairTrigger: boolean;
  hasAttackTrigger: boolean;
  hasConditionalGate: boolean;
  effectStyles: EffectStyleTag[];
}

export function scoreSingleCardSignals(card: GundamCardPrint): CardSignalScores {
  const { parsed, steps } = collectLoweredSteps(card);
  const effectStyles = detectEffectStyles(card);
  const styleSet = new Set(effectStyles);
  const hasConditionalGate = steps.length > 0 && steps.every((x) => x.gated);
  const evalResult = evaluateCardAxisSignals(card, hasConditionalGate ? 0.5 : 1);

  const hasKeywordNamed = (name: string) =>
    parsed.keywords.some((k) => k.name === name) ||
    steps.some((x) => x.step.action === 'GRANT_KEYWORD' && x.step.keyword.name === name);

  return {
    earlySpeed: clamp(evalResult.points.earlySpeed * 18),
    firepower: clamp(evalResult.points.firepower * 18),
    defense: clamp(evalResult.points.defense * 18),
    flow: clamp(evalResult.points.flow * 18),
    synergy: clamp(evalResult.points.synergy * 18),
    control: clamp(evalResult.points.control * 18),
    hasDraw: styleSet.has('Card Draw'),
    hasSearch: styleSet.has('Deck Search'),
    hasRamp: styleSet.has('Ramp & Cost'),
    hasRest: styleSet.has('Rest & Disrupt'),
    hasRemoval:
      styleSet.has('Enemy Destroy') || styleSet.has('Bounce & Deck') || styleSet.has('AP Shrink'),
    hasRepair: hasKeywordNamed('Repair'),
    hasBlocker: hasKeywordNamed('Blocker'),
    hasBreach: hasKeywordNamed('Breach'),
    hasFirstStrike: hasKeywordNamed('First Strike'),
    hasSupport: hasKeywordNamed('Support'),
    hasPing: styleSet.has('Direct Damage'),
    hasPairTrigger: parsed.abilities.some((ab) =>
      getAbilityTimings(ab).some((t) => PAIR_TIMINGS.includes(t))
    ),
    hasAttackTrigger: evalResult.hasAttackTrigger,
    hasConditionalGate: evalResult.hasConditionalGate,
    effectStyles,
  };
}
