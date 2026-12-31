import type { EffectStyleTag } from '@/types/gundam';
import { type CfgParseResult, getAbilitySteps, getAbilityTimings } from '../cfg-parser.ts';
import { flattenEffectSteps } from './synergy.ts';
import type { EffectStep, EffectTiming } from './types.ts';

export const PAIR_TIMINGS: EffectTiming[] = ['WHEN_PAIRED', 'WHEN_LINKED', 'DURING_PAIR', 'DURING_LINK'];

export const ATTACK_KEYWORDS = new Set(['Breach', 'First Strike', 'High-Maneuver', 'Suppression']);

export function effectStyleOfKeyword(name: string): EffectStyleTag {
  if (ATTACK_KEYWORDS.has(name)) return 'Attack / Ping';
  if (name === 'Support') return 'Link / Synergy';
  return 'Board / Deploy';
}

/** Maps each lowered step to at most one Effect Style tag. */
export function effectStyleOfStep(step: EffectStep): EffectStyleTag | undefined {
  switch (step.action) {
    case 'DEAL_DAMAGE':
      return 'Attack / Ping';
    case 'MODIFY_AP':
      return step.delta < 0 ? 'Removal / Disrupt' : undefined;
    case 'DESTROY':
    case 'BOUNCE':
    case 'REST':
    case 'FREEZE':
      return 'Removal / Disrupt';
    case 'DAMAGE_PROOF':
    case 'RECOVER_HP':
    case 'DEPLOY_TOKEN':
      return 'Board / Deploy';
    case 'DRAW':
    case 'LOOK_TOP':
    case 'ADD_FROM_TRASH_TO_HAND':
    case 'DEPLOY_FROM_TRASH':
      return 'Draw / Recursion';
    case 'ADD_RESOURCE':
    case 'COST_REDUCTION':
      return 'Resource / Ramp';
    case 'SET_ACTIVE':
      return step.target.cardType === 'RESOURCE' || step.target.cardType === 'EX_RESOURCE'
        ? 'Resource / Ramp'
        : undefined;
    case 'PAIR_SELF_FROM_TRASH':
    case 'PAIR_CARD':
    case 'ACTIVATE_PAIRED_EFFECT':
      return 'Link / Synergy';
    case 'GRANT_KEYWORD':
      return effectStyleOfKeyword(step.keyword.name);
    case 'RESTRICTION':
      if (step.target.owner === 'ENEMY') return 'Removal / Disrupt';
      if (step.rule === 'CANT_CHOOSE_ENEMY_PLAYER' || step.rule === 'CANT_ATTACK') return undefined;
      return 'Board / Deploy';
    case 'REDIRECT_ATTACK_TARGET':
      return step.rule === 'MUST_ATTACK_TARGET' ? 'Removal / Disrupt' : 'Board / Deploy';
    default:
      return undefined;
  }
}

export function extractEffectStyles(
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>
): EffectStyleTag[] {
  const tags = new Set<EffectStyleTag>();

  for (const kw of parsed.keywords) tags.add(effectStyleOfKeyword(kw.name));
  for (const ab of parsed.abilities) {
    if (getAbilityTimings(ab).some((t) => PAIR_TIMINGS.includes(t))) {
      tags.add('Link / Synergy');
    }
    for (const step of flattenEffectSteps(getAbilitySteps(ab))) {
      const tag = effectStyleOfStep(step);
      if (tag) tags.add(tag);
    }
  }

  return [...tags];
}
