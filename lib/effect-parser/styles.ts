import type { EffectStyleFolder, EffectStyleTag } from '@/types/gundam';
import { type CfgParseResult, getAbilitySteps, getAbilityTimings } from '../cfg-parser.ts';
import { collectNestedConditions, flattenEffectSteps, isNonFunctionalAbility } from './ast-walk.ts';
import {
  ATTACK_KEYWORDS,
  EFFECT_STYLE_RULES,
  EFFECT_STYLE_RULE_BY_TAG,
  type EffectStyleContext,
  type EffectStyleRole,
  type EffectStyleRule,
} from './style-rules.ts';
import type { EffectCondition, EffectStep, EffectTiming, KeywordName, RuleHit } from './types.ts';

export {
  ATTACK_KEYWORDS,
  EFFECT_STYLE_RULES,
  EFFECT_STYLE_RULE_BY_TAG,
  type EffectStyleContext,
  type EffectStyleRole,
  type EffectStyleRule,
};

export const PAIR_TIMINGS: EffectTiming[] = ['WHEN_PAIRED', 'WHEN_LINKED', 'DURING_PAIR', 'DURING_LINK'];

export const EFFECT_STYLE_FOLDERS: readonly {
  folder: EffectStyleFolder;
  role: EffectStyleRole;
  styles: readonly EffectStyleTag[];
}[] = [
  { folder: 'Offense & Combat', role: 'PAYOFF', styles: ['Direct Damage', 'AP Boost', 'Combat Keywords', 'Combat Mobility'] },
  { folder: 'Enemy Removal & Control', role: 'PAYOFF', styles: ['Enemy Destroy', 'Bounce & Deck', 'Rest & Disrupt', 'AP Shrink'] },
  { folder: 'Defense & Board', role: 'PAYOFF', styles: ['Blocker & Ready', 'Repair & Heal', 'Damage Shield', 'Token & Deploy'] },
  { folder: 'Cards, Trash & Resources', role: 'PAYOFF', styles: ['Card Draw', 'Deck Search', 'Trash Payoff', 'Ramp & Cost'] },
  { folder: 'Pairing & Links', role: 'PAYOFF', styles: ['Pair Utility', 'Link Payoff'] },
  { folder: 'Setup & Self-Cost', role: 'SETUP', styles: ['Trash Fuel', 'Death Trigger', 'Self-Damage', 'Self-Sacrifice'] },
];

export interface BurstIndicator {
  hasBurst: boolean;
  burstOnly: boolean;
}

export interface EffectStyleEvaluation {
  styles: EffectStyleTag[];
  hits: RuleHit[];
  burst: BurstIndicator;
}

export function buildEffectStyleContext(
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>
): EffectStyleContext {
  const innateKeywords = new Set<KeywordName>(parsed.keywords.map((k) => k.name));
  const allTimings = new Set<EffectTiming>();
  const allConditions: EffectCondition[] = [];
  const allSteps: EffectStep[] = [];
  const perAbility: EffectStyleContext['perAbility'] = [];

  for (const ab of parsed.abilities) {
    const timings = getAbilityTimings(ab);
    for (const t of timings) allTimings.add(t);
    if (ab.kind === 'EFFECT_CLAUSE' && ab.triggerEvent) allTimings.add(ab.triggerEvent.kind);

    const conditions: EffectCondition[] = [];
    if ('condition' in ab && ab.condition) collectNestedConditions(ab.condition, conditions, false);

    const steps = flattenEffectSteps(getAbilitySteps(ab));
    for (const step of steps) {
      allSteps.push(step);
      if (step.action === 'IF_CONDITION') collectNestedConditions(step.condition, conditions, false);
      if (step.action === 'GRANT_CLAUSE') {
        for (const ct of step.clause.timings) allTimings.add(ct);
        if (step.clause.triggerEvent) allTimings.add(step.clause.triggerEvent.kind);
        collectNestedConditions(step.clause.condition, conditions, false);
      }
    }
    for (const cond of conditions) allConditions.push(cond);
    perAbility.push({ ability: ab, timings, steps, conditions });
  }

  return { parsed, innateKeywords, allTimings, allConditions, allSteps, perAbility };
}

export function getBurstIndicator(parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>): BurstIndicator {
  const functional = parsed.abilities.filter((ab) => !isNonFunctionalAbility(ab));
  const hasBurst = functional.some((ab) => getAbilityTimings(ab).includes('BURST'));
  const burstOnly =
    hasBurst &&
    parsed.keywords.length === 0 &&
    functional.length > 0 &&
    functional.every((ab) => {
      const timings = getAbilityTimings(ab);
      return timings.length === 1 && timings[0] === 'BURST';
    });
  return { hasBurst, burstOnly };
}

/** Evaluates all 22 declarative Effect Style rules, returning matched styles, RuleHit traces, and 【Burst】 status. */
export function evaluateEffectStyleRules(
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>
): EffectStyleEvaluation {
  const ctx = buildEffectStyleContext(parsed);
  const styles: EffectStyleTag[] = [];
  const hits: RuleHit[] = [];

  for (const rule of EFFECT_STYLE_RULES) {
    if (rule.predicate(ctx)) {
      styles.push(rule.output);
      hits.push({
        ruleId: rule.id,
        label: rule.label,
        summary: rule.summary,
        detail: `${rule.folder} (${rule.role === 'SETUP' ? 'Setup / Self-Cost' : 'Payoff'})`,
      });
    }
  }

  return { styles, hits, burst: getBurstIndicator(parsed) };
}

/** Compact Effect Style extraction for pre-compiled Effect Shards (no explanatory prose). */
export function extractEffectStyles(
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>
): EffectStyleTag[] {
  return evaluateEffectStyleRules(parsed).styles;
}
