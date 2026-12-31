import type { GundamCardPrint } from '@/types/gundam';
import {
  type AbilityAst,
  type CfgParseResult,
  getAbilitySteps,
  getAbilityTimings,
  parseCardAbilities,
} from '../cfg-parser.ts';
import { collectNestedConditions, flattenEffectSteps, isNonFunctionalAbility } from './ast-walk.ts';
import {
  DEFAULT_TURN4_DRAW_WINDOW,
  HARD_ENGINE_LABELS,
  type EffectPrerequisite,
  type HardEngineRequirement,
  type PrerequisiteCardType,
  type PrerequisiteZone,
  type TeammateFilterSpec,
  countFilterSpecificityAxes,
  formatPrerequisiteLabel,
  isCompositeMultiAttributePrereq,
  matchesEffectPrerequisite,
  matchesHardEnginePrerequisite,
  matchesTeammateFilter,
  normalizePrereqCardTypes,
  selectorToFilterSpec,
} from './prerequisite-matcher.ts';
import type { DeclarativeRule, EffectCondition, EffectStep, TargetSelector } from './types.ts';

export {
  DEFAULT_TURN4_DRAW_WINDOW,
  HARD_ENGINE_LABELS,
  type EffectPrerequisite,
  type HardEngineRequirement,
  type PrerequisiteCardType,
  type PrerequisiteZone,
  type TeammateFilterSpec,
  countFilterSpecificityAxes,
  formatPrerequisiteLabel,
  isCompositeMultiAttributePrereq,
  matchesEffectPrerequisite,
  matchesHardEnginePrerequisite,
  matchesTeammateFilter,
};

const normalizeCardTypes = normalizePrereqCardTypes;

type DraftPrerequisite =
  | Omit<Extract<EffectPrerequisite, { kind: 'TEAMMATE_FILTER' }>, 'primaryClause'>
  | Omit<Extract<EffectPrerequisite, { kind: 'LINK' }>, 'primaryClause'>
  | Omit<Extract<EffectPrerequisite, { kind: 'ENGINE' }>, 'primaryClause'>;

function pushSelectorPrerequisite(
  t: TargetSelector,
  drawWindow: number,
  minHits: number,
  out: DraftPrerequisite[],
  allowCardTypeOnly = false,
  fallbackZone?: PrerequisiteZone
): void {
  if (t.owner !== 'SELF') return;
  if (t.anyOf?.length) {
    const branches = t.anyOf
      .map((sub) => selectorToFilterSpec(sub, allowCardTypeOnly, fallbackZone))
      .filter((s): s is TeammateFilterSpec => Boolean(s));
    if (branches.length === 1) out.push({ kind: 'TEAMMATE_FILTER', filter: branches[0], drawWindow, minHits });
    else if (branches.length > 1) out.push({ kind: 'TEAMMATE_FILTER', anyOf: branches, drawWindow, minHits });
    return;
  }
  const spec = selectorToFilterSpec(t, allowCardTypeOnly, fallbackZone);
  if (spec) out.push({ kind: 'TEAMMATE_FILTER', filter: spec, drawWindow, minHits });
}

interface AbilityPrereqContext {
  ability: AbilityAst;
  flatSteps: EffectStep[];
  conditions: EffectCondition[];
}

/** Declarative rule table extracting hard mechanical engine prerequisites from an AbilityAst. */
export const HARD_ENGINE_PREREQUISITE_RULES: readonly DeclarativeRule<
  AbilityPrereqContext,
  HardEngineRequirement
>[] = [
  {
    id: 'prereq:engine:deploy-from-trash',
    output: 'DEPLOY_FROM_TRASH',
    label: HARD_ENGINE_LABELS.DEPLOY_FROM_TRASH,
    summary: 'Ability only triggers when this card is deployed from the Trash.',
    threshold: 1,
    predicate: (ctx) => ctx.conditions.some((c) => c.kind === 'DEPLOYED_FROM_ZONE' && c.zone === 'trash'),
  },
  {
    id: 'prereq:engine:self-damage',
    output: 'SELF_DAMAGE',
    label: HARD_ENGINE_LABELS.SELF_DAMAGE,
    summary: 'Ability triggers when a friendly Unit receives friendly/generic effect damage.',
    threshold: 1,
    predicate: (ctx) =>
      ctx.ability.kind === 'EFFECT_CLAUSE' &&
      ctx.ability.triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE' &&
      ctx.ability.triggerEvent.damageType === 'EFFECT' &&
      ctx.ability.triggerEvent.damageSource !== 'ENEMY',
  },
  {
    id: 'prereq:engine:self-sacrifice',
    output: 'SELF_SACRIFICE',
    label: HARD_ENGINE_LABELS.SELF_SACRIFICE,
    summary: 'Ability requires a friendly card effect to destroy one of your Units.',
    threshold: 1,
    predicate: (ctx) =>
      ctx.conditions.some(
        (c) =>
          (c.kind === 'SELF_STATE' && c.destroyedBy?.owner === 'SELF' && Boolean(c.destroyedBy.cardEffect)) ||
          (c.kind === 'TURN_HISTORY' && c.event === 'UNIT_DESTROYED_BY_EFFECT')
      ),
  },
  {
    id: 'prereq:engine:paired-command-main',
    output: 'PAIRED_COMMAND_MAIN',
    label: HARD_ENGINE_LABELS.PAIRED_COMMAND_MAIN,
    summary: 'Ability re-fires 【Main】 on the card paired with this Unit.',
    threshold: 1,
    predicate: (ctx) => ctx.flatSteps.some((s) => s.action === 'ACTIVATE_PAIRED_EFFECT' && s.timing === 'MAIN'),
  },
  {
    id: 'prereq:engine:paired-command-action',
    output: 'PAIRED_COMMAND_ACTION',
    label: HARD_ENGINE_LABELS.PAIRED_COMMAND_ACTION,
    summary: 'Ability re-fires 【Action】 on the card paired with this Unit.',
    threshold: 1,
    predicate: (ctx) => ctx.flatSteps.some((s) => s.action === 'ACTIVATE_PAIRED_EFFECT' && s.timing === 'ACTION'),
  },
];

function collectConditionPrerequisites(conds: EffectCondition[], out: DraftPrerequisite[]): void {
  for (const cond of conds) {
    if (
      cond.kind === 'TRASH_COUNT_AT_LEAST' &&
      cond.owner !== 'ENEMY' &&
      (cond.trait || cond.traits?.length || cond.color || cond.cardType || cond.nameContains)
    ) {
      const { cardType } = normalizeCardTypes(cond.cardType);
      const traits = cond.traits?.length ? cond.traits : cond.trait ? [cond.trait] : undefined;
      out.push({
        kind: 'TEAMMATE_FILTER',
        filter: {
          ...(cardType ? { cardType } : {}),
          ...(traits ? { traits } : {}),
          ...(cond.color ? { color: cond.color } : {}),
          ...(cond.nameContains ? { names: [cond.nameContains] } : {}),
          zone: 'TRASH',
        },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: cond.count >= 2 ? 2 : 1,
      });
    } else if (cond.kind === 'UNIT_TRAIT_IS') {
      out.push({
        kind: 'TEAMMATE_FILTER',
        filter: { cardType: 'UNIT', traits: cond.traits?.length ? cond.traits : [cond.trait], zone: 'BATTLE_AREA' },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: 1,
      });
    } else if (
      cond.kind === 'BOARD_CARD_COUNT' &&
      cond.owner === 'SELF' &&
      (cond.traits?.length ||
        cond.nameContains ||
        cond.color ||
        cond.notColor ||
        cond.keyword ||
        cond.lvMin !== undefined ||
        cond.lvMax !== undefined)
    ) {
      const { cardType } = normalizeCardTypes(cond.cardType);
      out.push({
        kind: 'TEAMMATE_FILTER',
        filter: {
          ...(cardType ? { cardType } : {}),
          ...(cond.traits?.length ? { traits: cond.traits } : {}),
          ...(cond.color ? { color: cond.color } : {}),
          ...(cond.notColor ? { notColor: cond.notColor } : {}),
          ...(cond.nameContains ? { names: [cond.nameContains] } : {}),
          ...(cond.lvMin !== undefined ? { lvMin: cond.lvMin } : {}),
          ...(cond.lvMax !== undefined ? { lvMax: cond.lvMax } : {}),
          ...(cond.keyword ? { keyword: cond.keyword } : {}),
          zone: 'BATTLE_AREA',
        },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: cond.min !== undefined && cond.min >= 2 ? Math.min(cond.min, 3) : 1,
      });
    } else if (cond.kind === 'SELF_STATE' && cond.traits?.length) {
      out.push({
        kind: 'TEAMMATE_FILTER',
        filter: { cardType: 'UNIT', traits: cond.traits, zone: 'BATTLE_AREA' },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: 1,
      });
    } else if (cond.kind === 'SELF_STATE' && cond.pairedWithUnit) {
      const pu = cond.pairedWithUnit;
      if (pu.traits?.length || pu.nameContains || pu.lvMin !== undefined) {
        out.push({
          kind: 'TEAMMATE_FILTER',
          filter: {
            cardType: 'UNIT',
            ...(pu.traits?.length ? { traits: pu.traits } : {}),
            ...(pu.nameContains ? { names: [pu.nameContains] } : {}),
            ...(pu.lvMin !== undefined ? { lvMin: pu.lvMin } : {}),
            zone: 'BATTLE_AREA',
          },
          drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
          minHits: 1,
        });
      }
    } else if (cond.kind === 'TURN_HISTORY' && cond.traits?.length) {
      out.push({
        kind: 'TEAMMATE_FILTER',
        filter: { ...(cond.event === 'ACTIVATED_COMMAND' ? { cardType: 'COMMAND' as const } : {}), traits: cond.traits },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: 1,
      });
    } else if (cond.kind === 'FRIENDLY_BASE_IN_PLAY' && (cond.trait || cond.color)) {
      out.push({
        kind: 'TEAMMATE_FILTER',
        filter: {
          cardType: 'BASE',
          ...(cond.trait ? { traits: [cond.trait] } : {}),
          ...(cond.color ? { color: cond.color } : {}),
          zone: 'BATTLE_AREA',
        },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: 1,
      });
    }
  }
}

function collectStepPrerequisites(
  flatSteps: EffectStep[],
  stepHasGate: boolean,
  lookTopWindow: number | undefined,
  hasLookTopFollowupTarget: boolean,
  out: DraftPrerequisite[]
): boolean {
  let hasUnrestrictedStep = false;
  for (const step of flatSteps) {
    if (step.action === 'LOOK_TOP' && step.pickedDestination !== 'NONE') {
      if (step.target) {
        pushSelectorPrerequisite(step.target, step.count, 1, out, true, 'DECK');
      } else if (step.trait && !hasLookTopFollowupTarget) {
        out.push({
          kind: 'TEAMMATE_FILTER',
          filter: { traits: [step.trait], zone: 'DECK' },
          drawWindow: step.count,
          minHits: 1,
        });
      }
    } else if (step.action === 'DEPLOY_FROM_TOP_DECK') {
      pushSelectorPrerequisite(step.target, lookTopWindow ?? DEFAULT_TURN4_DRAW_WINDOW, 1, out, true, 'DECK');
    } else if (step.action === 'DISCARD' && step.targetOwner !== 'ENEMY' && step.target) {
      pushSelectorPrerequisite(step.target, DEFAULT_TURN4_DRAW_WINDOW, 1, out, false, 'HAND');
    } else if (
      'target' in step &&
      step.target &&
      step.target.owner === 'SELF' &&
      !step.target.self &&
      step.action !== 'COST_REDUCTION'
    ) {
      const isTrash = step.action === 'DEPLOY_FROM_TRASH' || step.action === 'ADD_FROM_TRASH_TO_HAND';
      const fallbackZone: PrerequisiteZone = isTrash ? 'TRASH' : step.action === 'DEPLOY_FROM_HAND' ? 'HAND' : 'BATTLE_AREA';
      const minHits = isTrash && (step.target.trait || step.target.traits?.length) ? 2 : 1;
      const before = out.length;
      pushSelectorPrerequisite(step.target, DEFAULT_TURN4_DRAW_WINDOW, minHits, out, false, fallbackZone);
      if (out.length === before && !stepHasGate && step.action !== 'ACTIVATE_MAIN_EFFECT') {
        hasUnrestrictedStep = true;
      }
    } else if (
      !stepHasGate &&
      step.action !== 'ACTIVATE_MAIN_EFFECT' &&
      step.action !== 'GRANT_PILOT_MODE' &&
      step.action !== 'NAME_ALIAS' &&
      step.action !== 'CHOOSE_TARGETS' &&
      step.action !== 'IF_PREVIOUS_SUCCEEDED' &&
      step.action !== 'IF_CONDITION' &&
      step.action !== 'ACTIVATE_PAIRED_EFFECT'
    ) {
      hasUnrestrictedStep = true;
    }

    if (step.action === 'CHOOSE_TARGETS') {
      for (const tgt of step.targets) pushSelectorPrerequisite(tgt, DEFAULT_TURN4_DRAW_WINDOW, 1, out, false, 'BATTLE_AREA');
    }
    if (step.action === 'PAIR_CARD' && step.pilotFilter) {
      const win = step.fromZone === 'DECK' && lookTopWindow ? lookTopWindow : DEFAULT_TURN4_DRAW_WINDOW;
      pushSelectorPrerequisite(step.pilotFilter, win, 1, out, false, step.fromZone);
    }
    if ('sourceFilter' in step && step.sourceFilter) {
      pushSelectorPrerequisite(step.sourceFilter, DEFAULT_TURN4_DRAW_WINDOW, 1, out, false, 'BATTLE_AREA');
    }
    if (step.action === 'IF_PREVIOUS_SUCCEEDED' && step.filter && (step.filter.traits?.length || step.filter.lvMin !== undefined)) {
      const { cardType } = normalizeCardTypes(step.filter.cardType);
      out.push({
        kind: 'TEAMMATE_FILTER',
        filter: {
          ...(cardType ? { cardType } : {}),
          ...(step.filter.traits?.length ? { traits: step.filter.traits } : {}),
          ...(step.filter.lvMin !== undefined ? { lvMin: step.filter.lvMin } : {}),
          zone: step.filter.placedFromDeck ? 'DECK' : 'HAND',
        },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: 1,
      });
    }
    if ('scaleBy' in step && step.scaleBy?.traits?.length) {
      if (step.scaleBy.metric === 'TRASH_COUNT' || step.scaleBy.metric === 'AFFECTED_COUNT' || step.scaleBy.metric === 'BOARD_UNIT_COUNT') {
        const { cardType, cardTypes } = normalizeCardTypes(step.scaleBy.cardType, step.scaleBy.cardTypes);
        out.push({
          kind: 'TEAMMATE_FILTER',
          filter: {
            ...(cardType ? { cardType } : {}),
            ...(cardTypes ? { cardTypes } : {}),
            traits: step.scaleBy.traits,
            zone: step.scaleBy.metric === 'TRASH_COUNT' ? 'TRASH' : 'BATTLE_AREA',
          },
          drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
          minHits: 2,
        });
      }
    }
  }
  return hasUnrestrictedStep;
}

function prerequisiteKey(p: DraftPrerequisite): string {
  if (p.kind === 'LINK') return `LINK|${p.cardType}|${(p.names ?? []).join(',')}|${(p.traits ?? []).join(',')}`;
  if (p.kind === 'ENGINE') return `ENGINE|${p.engine}`;
  return `TEAMMATE_FILTER|${JSON.stringify(p.anyOf ?? p.filter ?? {})}|${p.drawWindow}`;
}

/** Extracts composite deck-composition and hard-engine Effect Prerequisites strictly from structured AbilityAst nodes. */
export function extractEffectPrerequisites(
  card: Pick<GundamCardPrint, 'cardNo' | 'type' | 'ap' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'name' | 'traits' | 'link'>>,
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'> = parseCardAbilities(card)
): EffectPrerequisite[] {
  const functionalAbilities = parsed.abilities.filter((ab) => !isNonFunctionalAbility(ab));
  const hasInnateKeyword = parsed.keywords.length > 0;
  const collected = new Map<string, EffectPrerequisite>();

  const perAbility = functionalAbilities.map((ab) => {
    const timings = getAbilityTimings(ab);
    const steps = getAbilitySteps(ab);
    const flatSteps = flattenEffectSteps(steps);
    const isBurstOnly = timings.length === 1 && timings[0] === 'BURST';
    const clausePrereqs: DraftPrerequisite[] = [];

    const lookTopStep = flatSteps.find(
      (s): s is Extract<EffectStep, { action: 'LOOK_TOP' }> => s.action === 'LOOK_TOP' && s.pickedDestination !== 'NONE'
    );
    const hasLookTopFollowupTarget = flatSteps.some(
      (s) => s.action === 'DEPLOY_FROM_TOP_DECK' || (s.action === 'PAIR_CARD' && s.fromZone === 'DECK')
    );

    if (ab.kind === 'CUSTOM_HOOK') {
      for (const p of ab.prerequisites) {
        if (p.kind === 'TEAMMATE_FILTER') {
          clausePrereqs.push({ kind: 'TEAMMATE_FILTER', ...(p.filter ? { filter: p.filter } : {}), ...(p.anyOf ? { anyOf: p.anyOf } : {}), drawWindow: p.drawWindow, minHits: p.minHits });
        } else if (p.kind === 'LINK') {
          clausePrereqs.push({ kind: 'LINK', cardType: p.cardType, ...(p.names ? { names: p.names } : {}), ...(p.traits ? { traits: p.traits } : {}), drawWindow: p.drawWindow, minHits: p.minHits });
        } else {
          clausePrereqs.push({ kind: 'ENGINE', engine: p.engine, drawWindow: p.drawWindow, minHits: p.minHits });
        }
      }
    }

    if ((ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK') && ab.cost) {
      if (ab.cost.restTarget) pushSelectorPrerequisite(ab.cost.restTarget, DEFAULT_TURN4_DRAW_WINDOW, 1, clausePrereqs, false, 'BATTLE_AREA');
      if (ab.cost.destroyTarget) pushSelectorPrerequisite(ab.cost.destroyTarget, DEFAULT_TURN4_DRAW_WINDOW, 1, clausePrereqs, false, 'BATTLE_AREA');
      if (ab.cost.discardFilter) pushSelectorPrerequisite(ab.cost.discardFilter, DEFAULT_TURN4_DRAW_WINDOW, 1, clausePrereqs, false, 'HAND');
      if (ab.cost.exileFilter) pushSelectorPrerequisite(ab.cost.exileFilter, DEFAULT_TURN4_DRAW_WINDOW, 2, clausePrereqs, false, 'TRASH');
    }

    const pairFilter = 'pairFilter' in ab ? ab.pairFilter : undefined;
    if (pairFilter && (pairFilter.trait || pairFilter.color || pairFilter.lvMin !== undefined || pairFilter.lvMax !== undefined)) {
      clausePrereqs.push({
        kind: 'TEAMMATE_FILTER',
        filter: {
          cardType: 'PILOT',
          ...(pairFilter.trait ? { traits: [pairFilter.trait] } : {}),
          ...(pairFilter.color ? { color: pairFilter.color } : {}),
          ...(pairFilter.lvMin !== undefined ? { lvMin: pairFilter.lvMin } : {}),
          ...(pairFilter.lvMax !== undefined ? { lvMax: pairFilter.lvMax } : {}),
          zone: 'BATTLE_AREA',
        },
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: 1,
      });
    }

    const linkReq = ab.kind === 'EFFECT_CLAUSE' ? ab.linkRequirement : ab.kind === 'CONTINUOUS_MODIFIER' ? ab.requiresLink : undefined;
    const isLinkGated = Boolean(linkReq || timings.includes('WHEN_LINKED') || timings.includes('DURING_LINK'));
    const isPassiveDiscountOnly = ab.kind === 'CONTINUOUS_MODIFIER' && ab.modifier.type === 'COST_REDUCTION';

    if (linkReq && (linkReq.names.length > 0 || linkReq.traits.length > 0)) {
      clausePrereqs.push({
        kind: 'LINK',
        cardType: linkReq.role === 'UNIT_REQUIRES_PILOT' ? 'PILOT' : 'UNIT',
        ...(linkReq.names.length > 0 ? { names: linkReq.names } : {}),
        ...(linkReq.traits.length > 0 ? { traits: linkReq.traits } : {}),
        drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
        minHits: 1,
      });
    }

    const conds: EffectCondition[] = [];
    if ('condition' in ab && ab.condition) collectNestedConditions(ab.condition, conds);
    for (const step of flatSteps) {
      if (step.action === 'IF_CONDITION') collectNestedConditions(step.condition, conds);
      if (step.action === 'GRANT_CLAUSE') collectNestedConditions(step.clause.condition, conds);
    }
    collectConditionPrerequisites(conds, clausePrereqs);

    for (const rule of HARD_ENGINE_PREREQUISITE_RULES) {
      if (rule.predicate({ ability: ab, flatSteps, conditions: conds })) {
        clausePrereqs.push({ kind: 'ENGINE', engine: rule.output, drawWindow: DEFAULT_TURN4_DRAW_WINDOW, minHits: rule.threshold ?? 1 });
      }
    }

    if (ab.kind === 'EFFECT_CLAUSE' && ab.triggerEvent) {
      if (ab.triggerEvent.actorFilter) pushSelectorPrerequisite(ab.triggerEvent.actorFilter, DEFAULT_TURN4_DRAW_WINDOW, 1, clausePrereqs, false, 'BATTLE_AREA');
      if (ab.triggerEvent.targetFilter) {
        const triggerZone: PrerequisiteZone = ab.triggerEvent.targetKind === 'COMMAND' ? 'HAND' : 'BATTLE_AREA';
        pushSelectorPrerequisite(ab.triggerEvent.targetFilter, DEFAULT_TURN4_DRAW_WINDOW, 1, clausePrereqs, false, triggerZone);
      }
    }

    const abCondition = 'condition' in ab ? ab.condition : undefined;
    const stepHasGate = Boolean(pairFilter || (abCondition && clausePrereqs.some((p) => p.kind !== 'LINK')));
    const hasUnrestrictedStep = collectStepPrerequisites(flatSteps, stepHasGate, lookTopStep?.count, hasLookTopFollowupTarget, clausePrereqs);

    if (ab.kind === 'CONTINUOUS_MODIFIER') {
      if (ab.modifier.type === 'COST_REDUCTION' && ab.modifier.perTarget?.traits?.length) {
        const { cardType, cardTypes } = normalizeCardTypes(ab.modifier.perTarget.cardType, ab.modifier.perTarget.cardTypes);
        clausePrereqs.push({
          kind: 'TEAMMATE_FILTER',
          filter: {
            ...(cardType ? { cardType } : {}),
            ...(cardTypes ? { cardTypes } : {}),
            traits: ab.modifier.perTarget.traits,
            zone: ab.modifier.perTarget.metric === 'TRASH_COUNT' ? 'TRASH' : 'BATTLE_AREA',
          },
          drawWindow: DEFAULT_TURN4_DRAW_WINDOW,
          minHits: 2,
        });
      }
      if ('target' in ab.modifier && ab.modifier.target.owner === 'SELF' && !ab.modifier.target.self) {
        pushSelectorPrerequisite(ab.modifier.target, DEFAULT_TURN4_DRAW_WINDOW, 1, clausePrereqs, false, 'BATTLE_AREA');
      }
    }

    const isIdentityTagOnly = steps.length > 0 && steps.every((s) => s.action === 'GRANT_PILOT_MODE' || s.action === 'NAME_ALIAS');
    return { isBurstOnly, isIdentityTagOnly, isLinkGated, isPassiveDiscountOnly, clausePrereqs, hasUnrestrictedStep };
  });

  const nonBurstAbilities = perAbility.filter((c) => !c.isBurstOnly && !c.isIdentityTagOnly);
  const hasUnrestrictedActiveAbility = nonBurstAbilities.some((c) => c.hasUnrestrictedStep || c.clausePrereqs.length === 0);

  for (const c of perAbility) {
    const isPrimaryBase =
      card.type !== 'PILOT' &&
      !hasInnateKeyword &&
      !c.isBurstOnly &&
      !c.isIdentityTagOnly &&
      !c.isLinkGated &&
      !c.isPassiveDiscountOnly &&
      !c.hasUnrestrictedStep &&
      !hasUnrestrictedActiveAbility;

    for (const p of c.clausePrereqs) {
      const key = prerequisiteKey(p);
      const prev = collected.get(key);
      if (p.kind === 'LINK') {
        if (!prev) collected.set(key, { ...p, primaryClause: false });
        continue;
      }
      const next: EffectPrerequisite = { ...p, primaryClause: isPrimaryBase };
      if (!prev) collected.set(key, next);
      else if (next.primaryClause && !prev.primaryClause) collected.set(key, next);
      else if (next.primaryClause === prev.primaryClause) prev.minHits = Math.max(prev.minHits, next.minHits);
    }
  }

  return [...collected.values()];
}
