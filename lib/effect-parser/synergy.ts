import type { GundamCardPrint } from '@/types/gundam';
import { type CfgParseResult, getAbilitySteps, parseCardAbilities } from '../cfg-parser.ts';
import { type EffectCondition, type EffectStep, type EffectTiming, type ScaleMetric, type TargetSelector } from './types.ts';

export type SynergyNodeKey =
  | 'DEPLOY_FROM_TRASH'
  | 'TRASH_COUNT_FUEL'
  | 'AP_THRESHOLD_5'
  | 'DAMAGED_ENEMY_TARGET'
  | 'RESTED_ENEMY_TARGET'
  | 'PLAYER_LV_UP'
  | 'RESOURCE_RAMP'
  | 'AP_REDUCTION'
  | 'SELF_DAMAGE';

export interface CardSynergyProfile {
  requires: SynergyNodeKey[];
  enables: SynergyNodeKey[];
}

export function collectNestedConditions(
  cond: EffectCondition | undefined,
  out: EffectCondition[],
  includeNegated = true
) {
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

function pushSelectorRecursive(sel: TargetSelector, out: TargetSelector[]) {
  out.push(sel);
  if (sel.anyOf) {
    for (const sub of sel.anyOf) pushSelectorRecursive(sub, out);
  }
}

function collectStepSelectors(step: EffectStep): TargetSelector[] {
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

function applyTimingSynergy(
  timings: EffectTiming[],
  triggerKind: EffectTiming | undefined,
  requires: Set<SynergyNodeKey>
) {
  const all = triggerKind ? [...timings, triggerKind] : timings;
  if (
    all.includes('WHEN_PLACE_EX_RESOURCE') ||
    all.includes('WHEN_EXILE_EX_RESOURCE') ||
    all.includes('WHEN_PLAY_CARD_WITH_EX_RESOURCE')
  ) {
    requires.add('RESOURCE_RAMP');
  }
  if (all.includes('WHEN_AP_REDUCED')) {
    requires.add('AP_REDUCTION');
  }
}

function applyScaleMetricSynergy(scale: ScaleMetric | undefined, requires: Set<SynergyNodeKey>) {
  if (!scale) return;
  if (scale.metric === 'TRASH_COUNT' && scale.owner !== 'ENEMY') {
    requires.add('TRASH_COUNT_FUEL');
  }
  if (scale.metric === 'RESTED_ENEMY_UNIT_COUNT') {
    requires.add('RESTED_ENEMY_TARGET');
  }
}

/** Derives high-signal Enabler <-> Payoff Knowledge Map edges strictly from structured AbilityAst nodes. */
export function extractSynergyProfile(
  card: Pick<GundamCardPrint, 'cardNo' | 'type' | 'ap' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'name' | 'traits' | 'link'>>,
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'> = parseCardAbilities(card)
): CardSynergyProfile {
  const requires = new Set<SynergyNodeKey>();
  const enables = new Set<SynergyNodeKey>();

  for (const ab of parsed.abilities) {
    const conds: EffectCondition[] = [];
    if ('condition' in ab && ab.condition) {
      collectNestedConditions(ab.condition, conds, false);
    }
    if (ab.kind === 'EFFECT_CLAUSE') {
      applyTimingSynergy(ab.timings, ab.triggerEvent?.kind, requires);
      if (
        ab.triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE' &&
        ab.triggerEvent.damageType === 'EFFECT' &&
        ab.triggerEvent.damageSource !== 'ENEMY'
      ) {
        requires.add('SELF_DAMAGE');
      }
      if (ab.cost?.discardCount) enables.add('TRASH_COUNT_FUEL');
      if (ab.cost?.exileFromTrashCount) requires.add('TRASH_COUNT_FUEL');
    }
    if (ab.kind === 'CUSTOM_HOOK') {
      if (ab.cost?.discardCount) enables.add('TRASH_COUNT_FUEL');
      if (ab.cost?.exileFromTrashCount) requires.add('TRASH_COUNT_FUEL');
    }
    if (ab.kind === 'CONTINUOUS_MODIFIER') {
      if (ab.modifier.type === 'COST_REDUCTION' && ab.modifier.perTarget) {
        applyScaleMetricSynergy(ab.modifier.perTarget, requires);
      }
      if ('scaleBy' in ab.modifier && ab.modifier.scaleBy) {
        applyScaleMetricSynergy(ab.modifier.scaleBy, requires);
      }
    }
    const flatSteps = flattenEffectSteps(getAbilitySteps(ab));
    for (const step of flatSteps) {
      if (step.action === 'IF_CONDITION') collectNestedConditions(step.condition, conds, false);
      if (step.action === 'GRANT_CLAUSE') {
        collectNestedConditions(step.clause.condition, conds, false);
        applyTimingSynergy(step.clause.timings, step.clause.triggerEvent?.kind, requires);
        if (
          step.clause.triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE' &&
          step.clause.triggerEvent.damageType === 'EFFECT' &&
          step.clause.triggerEvent.damageSource !== 'ENEMY'
        ) {
          requires.add('SELF_DAMAGE');
        }
        if (step.clause.cost?.discardCount) enables.add('TRASH_COUNT_FUEL');
        if (step.clause.cost?.exileFromTrashCount) requires.add('TRASH_COUNT_FUEL');
      }
    }

    for (const cond of conds) {
      if (cond.kind === 'DEPLOYED_FROM_ZONE' && cond.zone === 'trash') {
        requires.add('DEPLOY_FROM_TRASH');
      }
      if (cond.kind === 'TRASH_COUNT_AT_LEAST' && cond.owner !== 'ENEMY') {
        requires.add('TRASH_COUNT_FUEL');
      }
      if (cond.kind === 'SELF_AP_AT_LEAST' && cond.minAp >= 5) {
        requires.add('AP_THRESHOLD_5');
      }
      if (cond.kind === 'PLAYER_LV_AT_LEAST') {
        requires.add('PLAYER_LV_UP');
      }
      if (cond.kind === 'EX_RESOURCE_USED_TO_PLAY') {
        requires.add('RESOURCE_RAMP');
      }
      if (cond.kind === 'RESOURCE_COUNT' && cond.owner !== 'ENEMY' && cond.max !== 0) {
        requires.add(cond.ex ? 'RESOURCE_RAMP' : 'PLAYER_LV_UP');
      }
      if (cond.kind === 'SELF_STATE' && cond.damaged) {
        requires.add('SELF_DAMAGE');
      }
      if (cond.kind === 'SELF_STATE' && cond.battlingEnemy?.damaged) {
        requires.add('DAMAGED_ENEMY_TARGET');
      }
      if (cond.kind === 'BOARD_CARD_COUNT' && cond.owner === 'ENEMY') {
        if (cond.apMax !== undefined) requires.add('AP_REDUCTION');
        if (cond.rested) requires.add('RESTED_ENEMY_TARGET');
      }
    }

    for (const step of flatSteps) {
      if ('scaleBy' in step) applyScaleMetricSynergy(step.scaleBy, requires);
      if (step.action === 'COST_REDUCTION' && step.perTarget) applyScaleMetricSynergy(step.perTarget, requires);
      if (step.action === 'DEPLOY_FROM_TRASH') {
        enables.add('DEPLOY_FROM_TRASH');
        requires.add('TRASH_COUNT_FUEL');
      }
      if (step.action === 'PAIR_SELF_FROM_TRASH' || (step.action === 'PAIR_CARD' && step.fromZone === 'TRASH')) {
        requires.add('TRASH_COUNT_FUEL');
      }
      if (step.action === 'EXILE' && step.target.zone === 'TRASH' && step.target.owner !== 'ENEMY') {
        requires.add('TRASH_COUNT_FUEL');
      }
      if (
        (step.action === 'DISCARD' && step.targetOwner !== 'ENEMY' && step.target?.owner !== 'ENEMY') ||
        step.action === 'MILL' ||
        (step.action === 'LOOK_TOP' && step.trashRest)
      ) {
        enables.add('TRASH_COUNT_FUEL');
      }
      if (step.action === 'MODIFY_AP' && step.delta > 0 && step.target.owner === 'SELF') {
        enables.add('AP_THRESHOLD_5');
      }
      if (step.action === 'MODIFY_AP' && step.delta < 0 && step.target.owner !== 'SELF') {
        enables.add('AP_REDUCTION');
      }
      if (step.action === 'DEAL_DAMAGE' && step.target.owner === 'ENEMY') {
        enables.add('DAMAGED_ENEMY_TARGET');
      }
      if (step.action === 'DEAL_DAMAGE' && step.target.owner === 'SELF') {
        enables.add('SELF_DAMAGE');
      }
      if (step.action === 'REST' && step.target.owner === 'ENEMY') {
        enables.add('RESTED_ENEMY_TARGET');
      }
      if (step.action === 'ADD_RESOURCE') {
        if (step.ex) enables.add('RESOURCE_RAMP');
        else enables.add('PLAYER_LV_UP');
      }
      for (const sel of collectStepSelectors(step)) {
        if (sel.owner === 'ENEMY') {
          if (sel.state === 'DAMAGED') requires.add('DAMAGED_ENEMY_TARGET');
          if (sel.state === 'RESTED') requires.add('RESTED_ENEMY_TARGET');
        }
        if (sel.owner !== 'SELF' && (sel.apMax !== undefined || sel.apMaxRef !== undefined)) {
          requires.add('AP_REDUCTION');
        }
      }
    }
  }

  if (parsed.keywords.some((k) => k.name === 'Support')) {
    enables.add('AP_THRESHOLD_5');
  }

  return { requires: [...requires], enables: [...enables] };
}
