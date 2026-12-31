import type { GundamCardPrint } from '@/types/gundam';
import { type AbilityAst, type CfgParseResult, getAbilitySteps, getAbilityTimings, parseCardAbilities } from '../cfg-parser.ts';
import type { EffectCondition, EffectStep, EffectTiming, KeywordName, TargetSelector } from './types.ts';

export function collectNestedConditions(
  cond: EffectCondition | undefined,
  out: EffectCondition[],
  includeNegated = true
): void {
  if (!cond) return;
  if (!includeNegated && cond.kind === 'NOT') return;
  out.push(cond);
  if (cond.kind === 'ALL_OF' || cond.kind === 'ANY_OF') {
    for (const c of cond.conditions) collectNestedConditions(c, out, includeNegated);
  } else if (cond.kind === 'NOT') {
    collectNestedConditions(cond.condition, out, includeNegated);
  }
}

export function flattenEffectSteps(steps: EffectStep[]): EffectStep[] {
  const out: EffectStep[] = [];
  for (const step of steps) {
    out.push(step);
    if (step.action === 'IF_CONDITION') {
      out.push(...flattenEffectSteps(step.thenSteps));
      if (step.elseSteps) out.push(...flattenEffectSteps(step.elseSteps));
    } else if (step.action === 'IF_PREVIOUS_SUCCEEDED') {
      out.push(...flattenEffectSteps(step.thenSteps));
    } else if (step.action === 'GRANT_CLAUSE') {
      out.push(...flattenEffectSteps(step.clause.steps));
    }
  }
  return out;
}

function pushSelectorRecursive(sel: TargetSelector, out: TargetSelector[]): void {
  out.push(sel);
  if (sel.anyOf) {
    for (const sub of sel.anyOf) pushSelectorRecursive(sub, out);
  }
}

export function collectStepSelectors(step: EffectStep): TargetSelector[] {
  const selectors: TargetSelector[] = [];
  if (step.action === 'CHOOSE_TARGETS') {
    for (const tgt of step.targets) pushSelectorRecursive(tgt, selectors);
  }
  if ('target' in step && step.target) pushSelectorRecursive(step.target, selectors);
  if ('pilotFilter' in step && step.pilotFilter) pushSelectorRecursive(step.pilotFilter, selectors);
  if ('cloneTarget' in step && step.cloneTarget) pushSelectorRecursive(step.cloneTarget, selectors);
  if ('defenderFilter' in step && step.defenderFilter) pushSelectorRecursive(step.defenderFilter, selectors);
  if ('sourceFilter' in step && step.sourceFilter) pushSelectorRecursive(step.sourceFilter, selectors);
  if ('attackerFilter' in step && step.attackerFilter) pushSelectorRecursive(step.attackerFilter, selectors);
  return selectors;
}

export function isNonFunctionalAbility(ab: AbilityAst): boolean {
  if (ab.kind === 'DIAGNOSTIC') return true;
  if (ab.kind !== 'EFFECT_CLAUSE') return false;
  return ab.steps.length === 0 && !ab.condition && !ab.pairFilter && !ab.linkRequirement;
}

export type MinimalCardLike = Pick<GundamCardPrint, 'cardNo' | 'type' | 'ap' | 'effect'> &
  Partial<Pick<GundamCardPrint, 'name' | 'color' | 'lv' | 'hp' | 'traits' | 'link' | 'compiledEffect'>>;

export function resolveParsedAst(card: MinimalCardLike): Pick<CfgParseResult, 'keywords' | 'abilities'> {
  if (card.compiledEffect) {
    return { keywords: card.compiledEffect.keywords, abilities: card.compiledEffect.abilities };
  }
  const parsed = parseCardAbilities(card);
  return { keywords: parsed.keywords, abilities: parsed.abilities };
}

export function isCommandPilotAst(
  card: Pick<GundamCardPrint, 'type'>,
  parsed: Pick<CfgParseResult, 'abilities'>
): boolean {
  if (card.type !== 'COMMAND') return false;
  return parsed.abilities.some(
    (ab) =>
      (ab.kind === 'CONTINUOUS_MODIFIER' && ab.modifier.type === 'GRANT_PILOT_MODE') ||
      (ab.kind === 'EFFECT_CLAUSE' && ab.steps.some((s) => s.action === 'GRANT_PILOT_MODE'))
  );
}

export function extractPilotNamesAst(
  card: Pick<GundamCardPrint, 'type'> & Partial<Pick<GundamCardPrint, 'name'>>,
  parsed: Pick<CfgParseResult, 'abilities'>
): string[] {
  const names: string[] = [];
  if (card.type === 'PILOT' && card.name) names.push(card.name);
  for (const ab of parsed.abilities) {
    if (ab.kind === 'CONTINUOUS_MODIFIER') {
      if (ab.modifier.type === 'GRANT_PILOT_MODE') names.push(ab.modifier.pilotName);
      else if (ab.modifier.type === 'NAME_ALIAS') names.push(ab.modifier.alias);
    } else if (ab.kind === 'EFFECT_CLAUSE') {
      for (const step of ab.steps) {
        if (step.action === 'GRANT_PILOT_MODE') names.push(step.pilotName);
        else if (step.action === 'NAME_ALIAS') names.push(step.alias);
      }
    }
  }
  return [...new Set(names)];
}

export function getCommandPilotTimings(
  card: Pick<GundamCardPrint, 'type'>,
  parsed: Pick<CfgParseResult, 'abilities'>
): Set<'MAIN' | 'ACTION'> {
  const out = new Set<'MAIN' | 'ACTION'>();
  if (!isCommandPilotAst(card, parsed)) return out;
  for (const ab of parsed.abilities) {
    if (ab.kind !== 'EFFECT_CLAUSE') continue;
    const timings = getAbilityTimings(ab);
    if (timings.includes('MAIN')) out.add('MAIN');
    if (timings.includes('ACTION')) out.add('ACTION');
  }
  return out;
}

export function doesPilotLinkUnitAst(pilot: MinimalCardLike, unit: MinimalCardLike): boolean {
  if (unit.type !== 'UNIT' || !unit.link) return false;
  const pilotParsed = resolveParsedAst(pilot);
  const pilotNames = extractPilotNamesAst(pilot, pilotParsed);
  if (pilot.type !== 'PILOT' && pilotNames.length === 0) return false;

  const linkStr = unit.link;
  const nameTokens = [...linkStr.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim().toLowerCase());
  for (const pn of pilotNames) {
    const pilotNameLower = pn.toLowerCase();
    for (const token of nameTokens) {
      if (pilotNameLower === token || pilotNameLower.includes(token) || token.includes(pilotNameLower)) {
        return true;
      }
    }
  }

  const traitTokens = [...linkStr.matchAll(/\(([^)]+)\)/g)].map((m) => m[1].trim().toLowerCase());
  const pilotTraitsLower = (pilot.traits ?? []).map((t) => t.toLowerCase());
  for (const tt of traitTokens) {
    if (pilotTraitsLower.some((pt) => pt === tt || pt.includes(tt))) {
      return true;
    }
  }

  return false;
}

export function cardHasKeywordAst(
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>,
  keyword: KeywordName
): boolean {
  if (parsed.keywords.some((k) => k.name === keyword)) return true;
  for (const ab of parsed.abilities) {
    for (const step of flattenEffectSteps(getAbilitySteps(ab))) {
      if (step.action === 'GRANT_KEYWORD' && step.keyword.name === keyword && step.target.self) {
        return true;
      }
    }
  }
  return false;
}

export function collectAllTimings(parsed: Pick<CfgParseResult, 'abilities'>): Set<EffectTiming> {
  const out = new Set<EffectTiming>();
  for (const ab of parsed.abilities) {
    for (const t of getAbilityTimings(ab)) out.add(t);
    if (ab.kind === 'EFFECT_CLAUSE' && ab.triggerEvent) out.add(ab.triggerEvent.kind);
    for (const step of flattenEffectSteps(getAbilitySteps(ab))) {
      if (step.action === 'GRANT_CLAUSE') {
        for (const t of step.clause.timings) out.add(t);
        if (step.clause.triggerEvent) out.add(step.clause.triggerEvent.kind);
      }
    }
  }
  return out;
}
