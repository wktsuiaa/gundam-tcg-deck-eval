import type { GundamCardPrint } from '@/types/gundam';
import { type AbilityAst, type CfgParseResult, getAbilitySteps, getAbilityTimings, parseCardAbilities } from '../cfg-parser.ts';
import {
  collectNestedConditions,
  collectStepSelectors,
  flattenEffectSteps,
  getCommandPilotTimings,
} from './ast-walk.ts';
import type {
  EffectCondition,
  EffectStep,
  EffectTiming,
  RuleHit,
  ScaleMetric,
  TargetSelector,
} from './types.ts';

export { collectNestedConditions, flattenEffectSteps, getCommandPilotTimings } from './ast-walk.ts';

export type SynergyTier = 1 | 2 | 3;

export type SynergyNodeKey =
  // Tier 1: Hard mechanical engines & exact-timing paired Command Pilot loops
  | 'DEPLOY_FROM_TRASH'
  | 'SELF_DAMAGE'
  | 'SPECIAL_MOVE_ENGINE'
  | 'PAIRED_COMMAND_MAIN'
  | 'PAIRED_COMMAND_ACTION'
  // Tier 2: Verified Setup -> Payoff channels
  | 'SELF_SACRIFICE_TRIGGER'
  | 'SELF_SACRIFICE_FODDER'
  | 'TRASH_COUNT_FUEL'
  | 'AP_THRESHOLD_5'
  | 'DAMAGED_ENEMY_TARGET'
  | 'RESTED_ENEMY_TARGET'
  | 'AP_REDUCTION'
  | 'RESOURCE_RAMP'
  | 'PLAYER_LV_UP'
  | 'FRIENDLY_BASE_SUPPORT';

export interface CardSynergyProfile {
  requires: SynergyNodeKey[];
  enables: SynergyNodeKey[];
}

export interface SynergyChannelContext {
  card: Pick<GundamCardPrint, 'cardNo' | 'type' | 'ap' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'name' | 'traits' | 'link'>>;
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>;
  allTimings: Set<EffectTiming>;
  allConditions: EffectCondition[];
  allSteps: EffectStep[];
  allSelectors: TargetSelector[];
  allScales: ScaleMetric[];
  commandPilotTimings: Set<'MAIN' | 'ACTION'>;
  abilities: AbilityAst[];
}

export interface SynergyChannelRule {
  id: string;
  key: SynergyNodeKey;
  tier: 1 | 2;
  label: string;
  verb: string;
  summary: string;
  weight: number;
  enablesPredicate: (ctx: SynergyChannelContext) => boolean;
  requiresPredicate: (ctx: SynergyChannelContext) => boolean;
}

export function buildSynergyChannelContext(
  card: Pick<GundamCardPrint, 'cardNo' | 'type' | 'ap' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'name' | 'traits' | 'link'>>,
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>
): SynergyChannelContext {
  const allTimings = new Set<EffectTiming>();
  const allConditions: EffectCondition[] = [];
  const allSteps: EffectStep[] = [];
  const allSelectors: TargetSelector[] = [];
  const allScales: ScaleMetric[] = [];

  for (const ab of parsed.abilities) {
    for (const t of getAbilityTimings(ab)) allTimings.add(t);
    if (ab.kind === 'EFFECT_CLAUSE' && ab.triggerEvent) allTimings.add(ab.triggerEvent.kind);
    if ('condition' in ab && ab.condition) collectNestedConditions(ab.condition, allConditions, false);

    if (ab.kind === 'CONTINUOUS_MODIFIER') {
      if (ab.modifier.type === 'COST_REDUCTION' && ab.modifier.perTarget) allScales.push(ab.modifier.perTarget);
      if ('scaleBy' in ab.modifier && ab.modifier.scaleBy) allScales.push(ab.modifier.scaleBy);
    }

    const flat = flattenEffectSteps(getAbilitySteps(ab));
    for (const step of flat) {
      allSteps.push(step);
      if ('scaleBy' in step && step.scaleBy) allScales.push(step.scaleBy);
      if (step.action === 'COST_REDUCTION' && step.perTarget) allScales.push(step.perTarget);
      if (step.action === 'IF_CONDITION') collectNestedConditions(step.condition, allConditions, false);
      if (step.action === 'GRANT_CLAUSE') {
        for (const t of step.clause.timings) allTimings.add(t);
        if (step.clause.triggerEvent) allTimings.add(step.clause.triggerEvent.kind);
        collectNestedConditions(step.clause.condition, allConditions, false);
      }
      for (const sel of collectStepSelectors(step)) allSelectors.push(sel);
    }
  }

  return {
    card,
    parsed,
    allTimings,
    allConditions,
    allSteps,
    allSelectors,
    allScales,
    commandPilotTimings: getCommandPilotTimings(card, parsed),
    abilities: parsed.abilities,
  };
}

function hasSelfSacrificeAction(ctx: SynergyChannelContext): boolean {
  return (
    ctx.allSteps.some((s) => s.action === 'DESTROY' && s.target.owner === 'SELF') ||
    ctx.abilities.some(
      (ab) =>
        (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK') &&
        Boolean(ab.cost?.destroySelf || ab.cost?.destroyTarget?.owner === 'SELF')
    )
  );
}

function hasFriendlyDeathTrigger(ctx: SynergyChannelContext): boolean {
  return (
    ctx.allTimings.has('DESTROYED') ||
    ctx.abilities.some(
      (ab) =>
        ab.kind === 'EFFECT_CLAUSE' &&
        ab.triggerEvent?.kind === 'WHEN_UNIT_DESTROYED' &&
        ab.triggerEvent.actor !== 'ENEMY'
    ) ||
    ctx.allConditions.some(
      (c) =>
        (c.kind === 'SELF_STATE' && Boolean(c.destroyedBy)) ||
        (c.kind === 'TURN_HISTORY' && c.event === 'UNIT_DESTROYED_BY_EFFECT')
    )
  );
}

function hasSpecialMoveTrigger(ctx: SynergyChannelContext): boolean {
  const hasTrigger = ctx.abilities.some(
    (ab) =>
      ab.kind === 'EFFECT_CLAUSE' &&
      ab.triggerEvent?.kind === 'WHEN_ACTIVATE_COMMAND' &&
      (ab.triggerEvent.targetFilter?.trait === 'Special Move' ||
        Boolean(ab.triggerEvent.targetFilter?.traits?.includes('Special Move')))
  );
  if (hasTrigger) return true;
  return ctx.allSteps.some(
    (s) =>
      s.action === 'IF_PREVIOUS_SUCCEEDED' &&
      s.filter?.cardType === 'COMMAND' &&
      Boolean(s.filter.traits?.includes('Special Move'))
  );
}

/** Single declarative AST synergy channel registry (Tier 1 hard engines + Tier 2 verified setup-to-payoff chains). */
export const SYNERGY_CHANNEL_RULES: readonly SynergyChannelRule[] = [
  // ── Tier 1 Hard Engines & Exact-Timing Paired Command Pilot Loops ─────────
  {
    id: 'synergy:t1:deploy-from-trash',
    key: 'DEPLOY_FROM_TRASH',
    tier: 1,
    label: 'Trash Deploy',
    verb: 'recurs from Trash to unlock',
    summary: 'Connects Deploy-from-Trash enablers to Units with 【Deploy】 from-trash triggers (e.g. GX-Bit).',
    weight: 30,
    enablesPredicate: (ctx) => ctx.allSteps.some((s) => s.action === 'DEPLOY_FROM_TRASH'),
    requiresPredicate: (ctx) =>
      ctx.allConditions.some((c) => c.kind === 'DEPLOYED_FROM_ZONE' && c.zone === 'trash'),
  },
  {
    id: 'synergy:t1:self-damage',
    key: 'SELF_DAMAGE',
    tier: 1,
    label: 'Self-Damage',
    verb: 'deals self-damage to activate',
    summary: 'Connects explicit friendly-Unit self-damage enablers to damaged-state or friendly effect-damage payoffs.',
    weight: 28,
    enablesPredicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'DEAL_DAMAGE' && s.target.owner === 'SELF'),
    requiresPredicate: (ctx) =>
      ctx.allConditions.some((c) => c.kind === 'SELF_STATE' && Boolean(c.damaged)) ||
      ctx.allScales.some((sc) => sc.metric === 'SELF_DAMAGE') ||
      ctx.abilities.some(
        (ab) =>
          ab.kind === 'EFFECT_CLAUSE' &&
          ab.triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE' &&
          ab.triggerEvent.damageType === 'EFFECT' &&
          ab.triggerEvent.damageSource !== 'ENEMY'
      ) ||
      ctx.allSteps.some(
        (s) =>
          s.action === 'GRANT_CLAUSE' &&
          s.clause.triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE' &&
          s.clause.triggerEvent.damageType === 'EFFECT' &&
          s.clause.triggerEvent.damageSource !== 'ENEMY'
      ),
  },
  {
    id: 'synergy:t1:special-move-engine',
    key: 'SPECIAL_MOVE_ENGINE',
    tier: 1,
    label: '(Special Move) Engine',
    verb: 'triggers (Special Move) payoffs on',
    summary: 'Connects (Special Move) Commands to Units and Pilots that trigger when activating or discarding them.',
    weight: 30,
    enablesPredicate: (ctx) =>
      ctx.card.type === 'COMMAND' &&
      (ctx.card.traits ?? []).some((t) => t.toLowerCase() === 'special move'),
    requiresPredicate: hasSpecialMoveTrigger,
  },
  {
    id: 'synergy:t1:paired-command-main',
    key: 'PAIRED_COMMAND_MAIN',
    tier: 1,
    label: 'Paired 【Main】 Loop',
    verb: 're-fires its 【Main】 ability while paired with',
    summary: 'Connects 【Main】 Command Pilots to Units that re-fire paired 【Main】 effects (e.g. Gundam Rose).',
    weight: 32,
    enablesPredicate: (ctx) => ctx.commandPilotTimings.has('MAIN'),
    requiresPredicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'ACTIVATE_PAIRED_EFFECT' && s.timing === 'MAIN'),
  },
  {
    id: 'synergy:t1:paired-command-action',
    key: 'PAIRED_COMMAND_ACTION',
    tier: 1,
    label: 'Paired 【Action】 Loop',
    verb: 're-fires its 【Action】 ability while paired with',
    summary: 'Connects 【Action】 Command Pilots to Units that re-fire paired 【Action】 effects (e.g. Shadow Gundam).',
    weight: 32,
    enablesPredicate: (ctx) => ctx.commandPilotTimings.has('ACTION'),
    requiresPredicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'ACTIVATE_PAIRED_EFFECT' && s.timing === 'ACTION'),
  },

  // ── Tier 2 Verified Setup -> Payoff Channels ──────────────────────────────
  {
    id: 'synergy:t2:self-sacrifice-trigger',
    key: 'SELF_SACRIFICE_TRIGGER',
    tier: 2,
    label: 'Sacrifice → Death Trigger',
    verb: 'sacrifices friendly Units to trigger',
    summary: 'Connects friendly Self-Sacrifice cards to friendly 【Destroyed】 or sacrifice-triggered payoffs (never enemy removal).',
    weight: 22,
    enablesPredicate: hasSelfSacrificeAction,
    requiresPredicate: hasFriendlyDeathTrigger,
  },
  {
    id: 'synergy:t2:self-sacrifice-fodder',
    key: 'SELF_SACRIFICE_FODDER',
    tier: 2,
    label: 'Sacrifice Fodder',
    verb: 'supplies disposable Tokens or Death Triggers for',
    summary: 'Connects friendly Token deployers and Death Trigger Units to Self-Sacrifice payoffs (e.g. Sazabi).',
    weight: 20,
    enablesPredicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'DEPLOY_TOKEN' && (s.owner ?? 'SELF') === 'SELF') ||
      (ctx.card.type === 'UNIT' && hasFriendlyDeathTrigger(ctx)),
    requiresPredicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'DESTROY' && s.target.owner === 'SELF') ||
      ctx.abilities.some(
        (ab) =>
          (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK') &&
          Boolean(ab.cost?.destroyTarget?.owner === 'SELF')
      ),
  },
  {
    id: 'synergy:t2:trash-fuel',
    key: 'TRASH_COUNT_FUEL',
    tier: 2,
    label: 'Trash Fuel',
    verb: 'fuels Trash count for',
    summary: 'Connects self-discard, mill, and trash-remainder effects to Trash-threshold and Trash-exile payoffs.',
    weight: 20,
    enablesPredicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          (s.action === 'DISCARD' && s.targetOwner !== 'ENEMY' && s.target?.owner !== 'ENEMY') ||
          s.action === 'MILL' ||
          (s.action === 'LOOK_TOP' &&
            (Boolean(s.trashRest) ||
              s.remainderPosition === 'TRASH' ||
              s.remainderPosition === 'TOP_OR_TRASH'))
      ) ||
      ctx.abilities.some(
        (ab) =>
          (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK') && Boolean(ab.cost?.discardCount)
      ) ||
      ctx.allSteps.some((s) => s.action === 'GRANT_CLAUSE' && Boolean(s.clause.cost?.discardCount)),
    requiresPredicate: (ctx) =>
      ctx.allConditions.some(
        (c) => (c.kind === 'TRASH_COUNT_AT_LEAST' && c.owner !== 'ENEMY') || c.kind === 'DEVELOPMENT_EXILE'
      ) ||
      ctx.allScales.some((sc) => sc.metric === 'TRASH_COUNT' && sc.owner !== 'ENEMY') ||
      ctx.abilities.some(
        (ab) =>
          (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK') &&
          Boolean(ab.cost?.exileFromTrashCount)
      ) ||
      ctx.allSteps.some(
        (s) =>
          s.action === 'DEPLOY_FROM_TRASH' ||
          s.action === 'PAIR_SELF_FROM_TRASH' ||
          (s.action === 'PAIR_CARD' && s.fromZone === 'TRASH') ||
          (s.action === 'EXILE' && s.target.zone === 'TRASH' && s.target.owner !== 'ENEMY') ||
          (s.action === 'GRANT_CLAUSE' && Boolean(s.clause.cost?.exileFromTrashCount))
      ),
  },
  {
    id: 'synergy:t2:ap-threshold-5',
    key: 'AP_THRESHOLD_5',
    tier: 2,
    label: '5+ AP Boost',
    verb: 'boosts AP to 5+ for',
    summary: 'Connects teammate AP Boost and <Support> cards to AP 5+ payoffs with printed AP < 5 (excludes cost -N and base AP >= 5).',
    weight: 18,
    enablesPredicate: (ctx) =>
      ctx.parsed.keywords.some((k) => k.name === 'Support') ||
      ctx.allSteps.some(
        (s) =>
          (s.action === 'GRANT_KEYWORD' && s.keyword.name === 'Support' && s.target.owner !== 'ENEMY') ||
          (s.action === 'MODIFY_AP' &&
            s.delta > 0 &&
            s.target.owner === 'SELF' &&
            (!s.target.self || ctx.card.type === 'PILOT'))
      ),
    requiresPredicate: (ctx) => {
      // Zero AP+ edges on cards whose printed base AP already meets 5+.
      if (ctx.card.ap !== null && ctx.card.ap >= 5) return false;
      return ctx.allConditions.some((c) => c.kind === 'SELF_AP_AT_LEAST' && c.minAp >= 5);
    },
  },
  {
    id: 'synergy:t2:damaged-enemy',
    key: 'DAMAGED_ENEMY_TARGET',
    tier: 2,
    label: 'Damage Setup',
    verb: 'marks damaged enemy Units for',
    summary: 'Connects enemy direct-damage pingers to cards that target or punish damaged enemy Units.',
    weight: 20,
    enablesPredicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'DEAL_DAMAGE' && s.target.owner !== 'SELF'),
    requiresPredicate: (ctx) =>
      ctx.allConditions.some((c) => c.kind === 'SELF_STATE' && Boolean(c.battlingEnemy?.damaged)) ||
      ctx.allSelectors.some((sel) => sel.owner === 'ENEMY' && sel.state === 'DAMAGED'),
  },
  {
    id: 'synergy:t2:rested-enemy',
    key: 'RESTED_ENEMY_TARGET',
    tier: 2,
    label: 'Rest Setup',
    verb: 'rests enemy Units for',
    summary: 'Connects enemy Rest/Freeze cards to finishers targeting or scaling off rested enemy Units.',
    weight: 20,
    enablesPredicate: (ctx) =>
      ctx.allSteps.some((s) => (s.action === 'REST' || s.action === 'FREEZE') && s.target.owner === 'ENEMY'),
    requiresPredicate: (ctx) =>
      ctx.allScales.some((sc) => sc.metric === 'RESTED_ENEMY_UNIT_COUNT') ||
      ctx.allConditions.some((c) => c.kind === 'BOARD_CARD_COUNT' && c.owner === 'ENEMY' && Boolean(c.rested)) ||
      ctx.allSelectors.some((sel) => sel.owner === 'ENEMY' && sel.state === 'RESTED'),
  },
  {
    id: 'synergy:t2:ap-reduction',
    key: 'AP_REDUCTION',
    tier: 2,
    label: 'AP Shrink Setup',
    verb: 'shrinks enemy AP into range for',
    summary: 'Connects enemy AP-X shrinkers to AP-capped removal or WHEN_AP_REDUCED payoffs.',
    weight: 20,
    enablesPredicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'MODIFY_AP' && s.delta < 0 && s.target.owner !== 'SELF'),
    requiresPredicate: (ctx) =>
      ctx.allTimings.has('WHEN_AP_REDUCED') ||
      ctx.allConditions.some(
        (c) => c.kind === 'BOARD_CARD_COUNT' && c.owner === 'ENEMY' && c.apMax !== undefined
      ) ||
      ctx.allSelectors.some(
        (sel) => sel.owner !== 'SELF' && (sel.apMax !== undefined || sel.apMaxRef !== undefined)
      ),
  },
  {
    id: 'synergy:t2:resource-ramp',
    key: 'RESOURCE_RAMP',
    tier: 2,
    label: 'EX Ramp',
    verb: 'supplies EX Resources for',
    summary: 'Connects EX Resource generators to EX Resource triggers and payoffs.',
    weight: 18,
    enablesPredicate: (ctx) => ctx.allSteps.some((s) => s.action === 'ADD_RESOURCE' && Boolean(s.ex)),
    requiresPredicate: (ctx) =>
      ctx.allTimings.has('WHEN_PLACE_EX_RESOURCE') ||
      ctx.allTimings.has('WHEN_EXILE_EX_RESOURCE') ||
      ctx.allTimings.has('WHEN_PLAY_CARD_WITH_EX_RESOURCE') ||
      ctx.allConditions.some(
        (c) =>
          c.kind === 'EX_RESOURCE_USED_TO_PLAY' ||
          (c.kind === 'RESOURCE_COUNT' && c.owner !== 'ENEMY' && Boolean(c.ex) && c.max !== 0)
      ),
  },
  {
    id: 'synergy:t2:player-lv-up',
    key: 'PLAYER_LV_UP',
    tier: 2,
    label: 'Lv. Ramp',
    verb: 'adds permanent Resources to unlock',
    summary: 'Connects permanent Resource ramp to Player Lv. threshold payoffs.',
    weight: 18,
    enablesPredicate: (ctx) => ctx.allSteps.some((s) => s.action === 'ADD_RESOURCE' && !s.ex),
    requiresPredicate: (ctx) =>
      ctx.allConditions.some(
        (c) =>
          c.kind === 'PLAYER_LV_AT_LEAST' ||
          (c.kind === 'RESOURCE_COUNT' && c.owner !== 'ENEMY' && !c.ex && c.max !== 0)
      ),
  },
  {
    id: 'synergy:t2:friendly-base',
    key: 'FRIENDLY_BASE_SUPPORT',
    tier: 2,
    label: 'Base Support',
    verb: 'provides a friendly Base for',
    summary: 'Connects friendly Base cards to abilities requiring or targeting a friendly Base.',
    weight: 16,
    enablesPredicate: (ctx) => ctx.card.type === 'BASE',
    requiresPredicate: (ctx) =>
      ctx.card.type !== 'BASE' &&
      (ctx.allConditions.some((c) => c.kind === 'FRIENDLY_BASE_IN_PLAY') ||
        ctx.allSelectors.some(
          (sel) =>
            sel.owner === 'SELF' &&
            !sel.self &&
            (sel.cardType === 'BASE' || Boolean(sel.cardTypes?.includes('BASE')))
        )),
  },
];

export const SYNERGY_CHANNEL_BY_KEY: ReadonlyMap<SynergyNodeKey, SynergyChannelRule> = new Map(
  SYNERGY_CHANNEL_RULES.map((r) => [r.key, r])
);

export interface SynergyProfileEvaluation {
  profile: CardSynergyProfile;
  hits: RuleHit[];
}

/** Evaluates declarative synergy channel rules, returning compact profile + on-demand RuleHit traces. */
export function evaluateSynergyChannelRules(
  card: Pick<GundamCardPrint, 'cardNo' | 'type' | 'ap' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'name' | 'traits' | 'link'>>,
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'> = parseCardAbilities(card)
): SynergyProfileEvaluation {
  const ctx = buildSynergyChannelContext(card, parsed);
  const requires: SynergyNodeKey[] = [];
  const enables: SynergyNodeKey[] = [];
  const hits: RuleHit[] = [];

  for (const rule of SYNERGY_CHANNEL_RULES) {
    if (rule.enablesPredicate(ctx)) {
      enables.push(rule.key);
      hits.push({
        ruleId: `${rule.id}:enables`,
        label: `Enables ${rule.label}`,
        summary: rule.summary,
        weight: rule.weight,
        detail: `Tier ${rule.tier}`,
      });
    }
    if (rule.requiresPredicate(ctx)) {
      requires.push(rule.key);
      hits.push({
        ruleId: `${rule.id}:requires`,
        label: `Requires ${rule.label}`,
        summary: rule.summary,
        weight: rule.weight,
        detail: `Tier ${rule.tier}`,
      });
    }
  }

  return { profile: { requires, enables }, hits };
}

/** Compact synergy channel extraction for pre-compiled Effect Shards (no explanatory prose). */
export function extractSynergyProfile(
  card: Pick<GundamCardPrint, 'cardNo' | 'type' | 'ap' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'name' | 'traits' | 'link'>>,
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'> = parseCardAbilities(card)
): CardSynergyProfile {
  return evaluateSynergyChannelRules(card, parsed).profile;
}
