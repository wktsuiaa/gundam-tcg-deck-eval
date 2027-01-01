import type { GundamCardPrint } from '@/types/gundam';
import { getAbilitySteps, getAbilityTimings } from '@/lib/cfg-parser';
import {
  SYNERGY_CHANNEL_RULES,
  collectNestedConditions,
  flattenEffectSteps,
  type EffectCondition,
  type EffectStep,
  type EffectTiming,
  type SynergyNodeKey,
  type TargetSelector,
} from '@/lib/effect-parser';
import { isCommandPilot } from '@/lib/gundam-keywords';
import { EMPTY_SYNERGY } from './shared';

export { layoutSynergyPods } from './synergy-pod-layout';

export interface CardGraphMeta {
  card: GundamCardPrint;
  qty: number;
  isCmdPilot: boolean;
  steps: EffectStep[];
  timings: Set<EffectTiming>;
  conditions: EffectCondition[];
  keywords: Set<string>;
  requires: Set<SynergyNodeKey>;
  enables: Set<SynergyNodeKey>;
  hasFriendlyBaseCond: boolean;
  isBaseOrShieldProtector: boolean;
  hasDefenseTriggerOrRedirect: boolean;
  isEarlyEnabler: boolean;
  isRampEnabler: boolean;
}

export const SYNERGY_EDGE_LABELS: Record<SynergyNodeKey, string> = Object.fromEntries(
  SYNERGY_CHANNEL_RULES.map((r) => [r.key, r.label])
) as Record<SynergyNodeKey, string>;

function selectorTargetsFriendlyDefense(sel: TargetSelector | undefined): boolean {
  if (!sel || sel.owner !== 'SELF') return false;
  return (
    sel.cardType === 'BASE' ||
    sel.cardType === 'SHIELD' ||
    sel.cardType === 'UNIT' ||
    sel.cardType === 'CARD'
  );
}

export function analyzeCardMeta(card: GundamCardPrint, qty: number): CardGraphMeta {
  const compiled = card.compiledEffect ?? {
    keywords: [],
    abilities: [],
    synergy: EMPTY_SYNERGY,
    prerequisites: [],
  };

  const steps: EffectStep[] = [];
  const timings = new Set<EffectTiming>();
  const conditions: EffectCondition[] = [];
  const keywords = new Set<string>(compiled.keywords.map((k) => k.name));
  let isBaseOrShieldProtector = false;
  let hasDefenseTriggerOrRedirect = false;

  for (const ab of compiled.abilities) {
    for (const t of getAbilityTimings(ab)) timings.add(t);
    if (ab.kind === 'EFFECT_CLAUSE' && ab.triggerEvent) timings.add(ab.triggerEvent.kind);
    if ('condition' in ab && ab.condition) collectNestedConditions(ab.condition, conditions);
    if (ab.kind === 'REPLACEMENT_EFFECT') {
      if (ab.outcome.kind === 'PREVENT_DAMAGE' || ab.outcome.kind === 'PREVENT_DESTROY') {
        isBaseOrShieldProtector = true;
      }
      if (ab.outcome.steps) {
        for (const s of flattenEffectSteps(ab.outcome.steps)) steps.push(s);
      }
    }
    if (ab.kind === 'CONTINUOUS_MODIFIER') {
      if (ab.modifier.type === 'GRANT_KEYWORD') {
        keywords.add(ab.modifier.keyword.name);
      } else if (
        ab.modifier.type === 'PROHIBITION' &&
        ab.modifier.target.owner === 'SELF' &&
        [ab.modifier.rule, ...(ab.modifier.additionalRules ?? [])].some(
          (r) =>
            r === 'CANT_RECEIVE_DAMAGE' ||
            r === 'CANT_RECEIVE_EFFECT_DAMAGE' ||
            r === 'CANT_RECEIVE_BATTLE_DAMAGE' ||
            r === 'CANT_BE_DESTROYED' ||
            r === 'CANT_BE_CHOSEN'
        )
      ) {
        isBaseOrShieldProtector = true;
      } else if (ab.modifier.type === 'REDIRECT_ATTACK_TARGET') {
        hasDefenseTriggerOrRedirect = true;
      }
    }
    for (const s of flattenEffectSteps(getAbilitySteps(ab))) {
      steps.push(s);
      if (s.action === 'IF_CONDITION') collectNestedConditions(s.condition, conditions);
      if (s.action === 'GRANT_CLAUSE') {
        collectNestedConditions(s.clause.condition, conditions);
        for (const ct of s.clause.timings) timings.add(ct);
        if (s.clause.triggerEvent) timings.add(s.clause.triggerEvent.kind);
      }
      if (s.action === 'GRANT_KEYWORD') keywords.add(s.keyword.name);
    }
  }

  for (const s of steps) {
    if (
      (s.action === 'DAMAGE_PROOF' || s.action === 'RECOVER_HP' || s.action === 'ADD_SHIELD_TO_HAND') &&
      (!('target' in s) || !s.target || selectorTargetsFriendlyDefense(s.target))
    ) {
      isBaseOrShieldProtector = true;
    }
    if (
      s.action === 'RESTRICTION' &&
      s.target.owner === 'SELF' &&
      (s.rule === 'CANT_BE_DESTROYED' || s.rule === 'CANT_BE_CHOSEN')
    ) {
      isBaseOrShieldProtector = true;
    }
    if (s.action === 'REDIRECT_ATTACK_TARGET' || s.action === 'CANT_ATTACK') {
      hasDefenseTriggerOrRedirect = true;
    }
  }

  if (timings.has('WHEN_BLOCKED') || timings.has('WHEN_ATTACKED') || timings.has('WHEN_RECOVER_HP')) {
    hasDefenseTriggerOrRedirect = true;
  }

  const hasFriendlyBaseCond =
    conditions.some((c) => c.kind === 'FRIENDLY_BASE_IN_PLAY') ||
    steps.some(
      (s) =>
        'target' in s &&
        s.target &&
        s.target.owner === 'SELF' &&
        (s.target.cardType === 'BASE' || Boolean(s.target.cardTypes?.includes('BASE')))
    );

  const isCmdPilot = isCommandPilot(card);
  const requires = new Set<SynergyNodeKey>(compiled.synergy.requires);
  const enables = new Set<SynergyNodeKey>(compiled.synergy.enables);
  const isRampEnabler = enables.has('RESOURCE_RAMP') || enables.has('PLAYER_LV_UP');
  const isEarlyEnabler = (card.type === 'UNIT' && (card.cost ?? 9) <= 2) || isRampEnabler;

  return {
    card,
    qty,
    isCmdPilot,
    steps,
    timings,
    conditions,
    keywords,
    requires,
    enables,
    hasFriendlyBaseCond,
    isBaseOrShieldProtector,
    hasDefenseTriggerOrRedirect,
    isEarlyEnabler,
    isRampEnabler,
  };
}

export function extractLinkSearchHint(linkText: string): string | undefined {
  const bracket = linkText.match(/\[([^\]]+)\]/);
  if (bracket?.[1]) return bracket[1].trim();
  const paren = linkText.match(/\(([^)]+)\)/);
  if (paren?.[1]) return paren[1].trim();
  return undefined;
}
