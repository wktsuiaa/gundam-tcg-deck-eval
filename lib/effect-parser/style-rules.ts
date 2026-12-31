import type { EffectStyleFolder, EffectStyleTag } from '@/types/gundam';
import type { AbilityAst, CfgParseResult } from '../cfg-parser.ts';
import type { DeclarativeRule, EffectCondition, EffectStep, EffectTiming, KeywordName } from './types.ts';

export type EffectStyleRole = 'PAYOFF' | 'SETUP';

export interface EffectStyleContext {
  parsed: Pick<CfgParseResult, 'keywords' | 'abilities'>;
  innateKeywords: Set<KeywordName>;
  allTimings: Set<EffectTiming>;
  allConditions: EffectCondition[];
  allSteps: EffectStep[];
  perAbility: {
    ability: AbilityAst;
    timings: EffectTiming[];
    steps: EffectStep[];
    conditions: EffectCondition[];
  }[];
}

export interface EffectStyleRule extends DeclarativeRule<EffectStyleContext, EffectStyleTag> {
  folder: EffectStyleFolder;
  role: EffectStyleRole;
}

export const ATTACK_KEYWORDS = new Set<KeywordName>(['Breach', 'First Strike', 'High-Maneuver', 'Suppression']);

const PROTECTIVE_RESTRICTION_RULES = new Set([
  'CANT_BE_DESTROYED',
  'CANT_BE_CHOSEN',
  'CANT_BE_RESTED',
  'CANT_REDUCE_AP',
  'CANT_RECEIVE_DAMAGE',
  'CANT_RECEIVE_EFFECT_DAMAGE',
  'CANT_RECEIVE_BATTLE_DAMAGE',
  'INSTEAD_REST_TARGET',
]);

function isFriendlyDeployToken(step: EffectStep): step is Extract<EffectStep, { action: 'DEPLOY_TOKEN' }> {
  return step.action === 'DEPLOY_TOKEN' && (step.owner ?? 'SELF') === 'SELF';
}

function tokenHasKeyword(
  step: Extract<EffectStep, { action: 'DEPLOY_TOKEN' }>,
  pred: (name: KeywordName) => boolean
): boolean {
  if ((step.keywords ?? []).some((k) => pred(k.name))) return true;
  return (step.tokenOptions ?? []).some((opt) => (opt.keywords ?? []).some((k) => pred(k.name)));
}

function isFriendlyUnitUntap(step: EffectStep): step is Extract<EffectStep, { action: 'SET_ACTIVE' }> {
  if (step.action !== 'SET_ACTIVE') return false;
  if (step.target.cardType === 'RESOURCE' || step.target.cardType === 'EX_RESOURCE' || step.target.cardType === 'BASE') {
    return false;
  }
  if (step.target.owner === 'SELF') return true;
  return step.target.owner === 'ANY' && !step.target.other && step.target.keyword === 'Blocker';
}

function isDefensiveUnitUntap(
  step: Extract<EffectStep, { action: 'SET_ACTIVE' }>,
  clauseSteps: EffectStep[],
  innateKeywords: Set<KeywordName>
): boolean {
  if (step.target.keyword === 'Blocker') return true;
  if (step.target.self && innateKeywords.has('Blocker')) return true;
  return clauseSteps.some(
    (s) => s.action === 'CANT_ATTACK' || (s.action === 'RESTRICTION' && s.rule === 'CANT_ATTACK')
  );
}

/** Single declarative source of truth for the 22 system-computed Effect Styles (ADR-0008). */
export const EFFECT_STYLE_RULES: readonly EffectStyleRule[] = [
  // ── 1. Offense & Combat ───────────────────────────────────────────────────
  {
    id: 'style:direct-damage',
    output: 'Direct Damage',
    folder: 'Offense & Combat',
    role: 'PAYOFF',
    label: 'Direct Damage',
    summary: 'Deals non-friendly effect damage (including mass Unit sweepers) or boosts damage dealt.',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          (s.action === 'DEAL_DAMAGE' && s.target.owner !== 'SELF') ||
          (s.action === 'MODIFY_DAMAGE_DEALT' && s.delta > 0) ||
          s.action === 'FORCE_BATTLE_DAMAGE_STEP'
      ),
  },
  {
    id: 'style:ap-boost',
    output: 'AP Boost',
    folder: 'Offense & Combat',
    role: 'PAYOFF',
    label: 'AP Boost',
    summary: 'Increases friendly or self AP via effects or <Support>.',
    predicate: (ctx) =>
      ctx.innateKeywords.has('Support') ||
      ctx.allSteps.some(
        (s) =>
          (s.action === 'MODIFY_AP' && s.delta > 0 && s.target.owner !== 'ENEMY') ||
          (s.action === 'GRANT_KEYWORD' && s.keyword.name === 'Support' && s.target.owner !== 'ENEMY') ||
          (isFriendlyDeployToken(s) && tokenHasKeyword(s, (n) => n === 'Support'))
      ),
  },
  {
    id: 'style:combat-keywords',
    output: 'Combat Keywords',
    folder: 'Offense & Combat',
    role: 'PAYOFF',
    label: 'Combat Keywords',
    summary: 'Carries or grants <Breach>, <First Strike>, <High-Maneuver>, or <Suppression> to friendly Units.',
    predicate: (ctx) =>
      [...ctx.innateKeywords].some((k) => ATTACK_KEYWORDS.has(k)) ||
      ctx.allSteps.some(
        (s) =>
          (s.action === 'GRANT_KEYWORD' && ATTACK_KEYWORDS.has(s.keyword.name) && s.target.owner !== 'ENEMY') ||
          (isFriendlyDeployToken(s) && tokenHasKeyword(s, (n) => ATTACK_KEYWORDS.has(n)))
      ),
  },
  {
    id: 'style:combat-mobility',
    output: 'Combat Mobility',
    folder: 'Offense & Combat',
    role: 'PAYOFF',
    label: 'Combat Mobility',
    summary: 'Enables attacking active Units, attacking on deploy turn, or offensive friendly Unit untaps.',
    predicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'ALLOW_ATTACK_ACTIVE' || s.action === 'CAN_ATTACK_DEPLOY_TURN') ||
      ctx.perAbility.some(({ steps }) =>
        steps.some((s) => isFriendlyUnitUntap(s) && !isDefensiveUnitUntap(s, steps, ctx.innateKeywords))
      ),
  },

  // ── 2. Enemy Removal & Control (enemy targets only) ──────────────────────
  {
    id: 'style:enemy-destroy',
    output: 'Enemy Destroy',
    folder: 'Enemy Removal & Control',
    role: 'PAYOFF',
    label: 'Enemy Destroy',
    summary: 'Destroys enemy Units or Bases (excludes friendly self-sacrifice).',
    predicate: (ctx) => ctx.allSteps.some((s) => s.action === 'DESTROY' && s.target.owner !== 'SELF'),
  },
  {
    id: 'style:bounce-deck',
    output: 'Bounce & Deck',
    folder: 'Enemy Removal & Control',
    role: 'PAYOFF',
    label: 'Bounce & Deck',
    summary: 'Returns enemy cards to hand or deck (excludes bouncing own Pilots or Units).',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) => (s.action === 'BOUNCE' || s.action === 'RETURN_TO_DECK') && s.target.owner !== 'SELF'
      ),
  },
  {
    id: 'style:rest-disrupt',
    output: 'Rest & Disrupt',
    folder: 'Enemy Removal & Control',
    role: 'PAYOFF',
    label: 'Rest & Disrupt',
    summary: 'Rests, freezes, restricts, forces attacks on, or discards/exiles opponent resources.',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          ((s.action === 'REST' || s.action === 'FREEZE' || s.action === 'CANT_ATTACK') &&
            s.target.owner !== 'SELF') ||
          (s.action === 'RESTRICTION' && s.target.owner === 'ENEMY') ||
          (s.action === 'REDIRECT_ATTACK_TARGET' && s.rule === 'MUST_ATTACK_TARGET') ||
          (s.action === 'DISCARD' && s.targetOwner === 'ENEMY') ||
          (s.action === 'EXILE' && s.target.owner === 'ENEMY')
      ),
  },
  {
    id: 'style:ap-shrink',
    output: 'AP Shrink',
    folder: 'Enemy Removal & Control',
    role: 'PAYOFF',
    label: 'AP Shrink',
    summary: 'Reduces enemy Unit AP (AP-X).',
    predicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'MODIFY_AP' && s.delta < 0 && s.target.owner !== 'SELF'),
  },

  // ── 3. Defense & Board ────────────────────────────────────────────────────
  {
    id: 'style:blocker-ready',
    output: 'Blocker & Ready',
    folder: 'Defense & Board',
    role: 'PAYOFF',
    label: 'Blocker & Ready',
    summary: 'Provides <Blocker> or defensive friendly Unit/Base untaps (Blocker or cannot-attack readies).',
    predicate: (ctx) =>
      ctx.innateKeywords.has('Blocker') ||
      ctx.allSteps.some(
        (s) =>
          (s.action === 'GRANT_KEYWORD' && s.keyword.name === 'Blocker' && s.target.owner !== 'ENEMY') ||
          (isFriendlyDeployToken(s) && tokenHasKeyword(s, (n) => n === 'Blocker')) ||
          (s.action === 'SET_ACTIVE' && s.target.owner === 'SELF' && s.target.cardType === 'BASE')
      ) ||
      ctx.perAbility.some(({ steps }) =>
        steps.some((s) => isFriendlyUnitUntap(s) && isDefensiveUnitUntap(s, steps, ctx.innateKeywords))
      ),
  },
  {
    id: 'style:repair-heal',
    output: 'Repair & Heal',
    folder: 'Defense & Board',
    role: 'PAYOFF',
    label: 'Repair & Heal',
    summary: 'Recovers HP via <Repair> or healing effects, or boosts friendly Unit HP.',
    predicate: (ctx) =>
      ctx.innateKeywords.has('Repair') ||
      ctx.allSteps.some(
        (s) =>
          (s.action === 'GRANT_KEYWORD' && s.keyword.name === 'Repair' && s.target.owner !== 'ENEMY') ||
          (isFriendlyDeployToken(s) && tokenHasKeyword(s, (n) => n === 'Repair')) ||
          (s.action === 'RECOVER_HP' && s.target.owner !== 'ENEMY') ||
          (s.action === 'MODIFY_HP' && s.delta > 0 && s.target.owner !== 'ENEMY')
      ),
  },
  {
    id: 'style:damage-shield',
    output: 'Damage Shield',
    folder: 'Defense & Board',
    role: 'PAYOFF',
    label: 'Damage Shield',
    summary: 'Prevents or reduces incoming damage, redirects attacks defensively, or grants protective immunities.',
    predicate: (ctx) =>
      ctx.perAbility.some(({ ability }) => {
        if (ability.kind === 'REPLACEMENT_EFFECT') {
          return (
            ability.outcome.kind === 'PREVENT_DAMAGE' ||
            ability.outcome.kind === 'PREVENT_DESTROY' ||
            ability.outcome.kind === 'PREVENT_MOVE' ||
            ability.outcome.kind === 'REST_OTHER'
          );
        }
        if (ability.kind === 'CONTINUOUS_MODIFIER' && ability.modifier.type === 'PROHIBITION') {
          if (ability.modifier.target.owner !== 'SELF') return false;
          const rules = [ability.modifier.rule, ...(ability.modifier.additionalRules ?? [])];
          return rules.some((r) => PROTECTIVE_RESTRICTION_RULES.has(r));
        }
        return false;
      }) ||
      ctx.allSteps.some(
        (s) =>
          (s.action === 'DAMAGE_PROOF' && (!s.target || s.target.owner !== 'ENEMY')) ||
          (s.action === 'MODIFY_DAMAGE_DEALT' && s.delta < 0) ||
          s.action === 'REDIRECT_BATTLE_DAMAGE' ||
          (s.action === 'REDIRECT_ATTACK_TARGET' &&
            (s.rule === 'CANT_CHOOSE_TARGET' || s.rule === 'CANT_CHOOSE_SAME_PLAYER')) ||
          (s.action === 'RESTRICTION' &&
            s.target.owner === 'SELF' &&
            PROTECTIVE_RESTRICTION_RULES.has(s.rule))
      ),
  },
  {
    id: 'style:token-deploy',
    output: 'Token & Deploy',
    folder: 'Defense & Board',
    role: 'PAYOFF',
    label: 'Token & Deploy',
    summary: 'Deploys friendly Unit tokens (owner === SELF), extra Units from hand/deck, or LOOK_TOP deploys.',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          isFriendlyDeployToken(s) ||
          s.action === 'DEPLOY_FROM_HAND' ||
          s.action === 'DEPLOY_FROM_TOP_DECK' ||
          (s.action === 'LOOK_TOP' && s.pickedDestination === 'DEPLOY')
      ),
  },

  // ── 4. Cards, Trash & Resources ──────────────────────────────────────────
  {
    id: 'style:card-draw',
    output: 'Card Draw',
    folder: 'Cards, Trash & Resources',
    role: 'PAYOFF',
    label: 'Card Draw',
    summary: 'Draws cards into hand (excludes standard Base Shield pickup and Pilot Burst self-return).',
    predicate: (ctx) => ctx.allSteps.some((s) => s.action === 'DRAW' && s.targetOwner !== 'ENEMY'),
  },
  {
    id: 'style:deck-search',
    output: 'Deck Search',
    folder: 'Cards, Trash & Resources',
    role: 'PAYOFF',
    label: 'Deck Search',
    summary: 'Looks at top cards of the deck to tutor to hand or arrange deck order.',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          s.action === 'LOOK_TOP' &&
          (s.pickedDestination === 'HAND' ||
            s.pickedDestination === 'TOP' ||
            s.pickedDestination === 'NONE' ||
            !s.pickedDestination)
      ),
  },
  {
    id: 'style:trash-payoff',
    output: 'Trash Payoff',
    folder: 'Cards, Trash & Resources',
    role: 'PAYOFF',
    label: 'Trash Payoff',
    summary: 'Recurs or deploys from Trash, pairs from Trash, or scales/triggers off friendly Trash count.',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          s.action === 'ADD_FROM_TRASH_TO_HAND' ||
          s.action === 'DEPLOY_FROM_TRASH' ||
          s.action === 'PAIR_SELF_FROM_TRASH' ||
          (s.action === 'PAIR_CARD' && s.fromZone === 'TRASH') ||
          (s.action === 'EXILE' && s.target.zone === 'TRASH' && s.target.owner !== 'ENEMY') ||
          ('scaleBy' in s && s.scaleBy?.metric === 'TRASH_COUNT' && s.scaleBy.owner !== 'ENEMY')
      ) ||
      ctx.allConditions.some(
        (c) =>
          (c.kind === 'TRASH_COUNT_AT_LEAST' && c.owner !== 'ENEMY') ||
          (c.kind === 'DEPLOYED_FROM_ZONE' && c.zone === 'trash') ||
          c.kind === 'DEVELOPMENT_EXILE'
      ) ||
      ctx.perAbility.some(
        ({ ability }) =>
          ((ability.kind === 'EFFECT_CLAUSE' || ability.kind === 'CUSTOM_HOOK') &&
            Boolean(ability.cost?.exileFromTrashCount)) ||
          (ability.kind === 'CONTINUOUS_MODIFIER' &&
            ability.modifier.type === 'COST_REDUCTION' &&
            ability.modifier.perTarget?.metric === 'TRASH_COUNT' &&
            ability.modifier.perTarget.owner !== 'ENEMY')
      ),
  },
  {
    id: 'style:ramp-cost',
    output: 'Ramp & Cost',
    folder: 'Cards, Trash & Resources',
    role: 'PAYOFF',
    label: 'Ramp & Cost',
    summary: 'Adds or readies Resources/EX Resources, reduces play costs, or pays off Lv./EX Resources.',
    predicate: (ctx) =>
      ctx.allTimings.has('WHEN_PLACE_EX_RESOURCE') ||
      ctx.allTimings.has('WHEN_EXILE_EX_RESOURCE') ||
      ctx.allTimings.has('WHEN_PLAY_CARD_WITH_EX_RESOURCE') ||
      ctx.allConditions.some(
        (c) =>
          c.kind === 'EX_RESOURCE_USED_TO_PLAY' ||
          c.kind === 'PLAYER_LV_AT_LEAST' ||
          (c.kind === 'RESOURCE_COUNT' && c.owner !== 'ENEMY' && c.max !== 0)
      ) ||
      ctx.allSteps.some(
        (s) =>
          s.action === 'ADD_RESOURCE' ||
          s.action === 'COST_REDUCTION' ||
          (s.action === 'SET_ACTIVE' &&
            (s.target.cardType === 'RESOURCE' || s.target.cardType === 'EX_RESOURCE'))
      ),
  },

  // ── 5. Pairing & Links ────────────────────────────────────────────────────
  {
    id: 'style:pair-utility',
    output: 'Pair Utility',
    folder: 'Pairing & Links',
    role: 'PAYOFF',
    label: 'Pair Utility',
    summary: 'Triggers on pairing, pairs Pilots from Hand/Trash/Deck, bounces own Pilot, or re-fires paired Commands.',
    predicate: (ctx) =>
      ctx.allTimings.has('WHEN_PAIRED') ||
      ctx.allTimings.has('DURING_PAIR') ||
      ctx.allTimings.has('WHEN_UNIT_PAIRED') ||
      ctx.allSteps.some(
        (s) =>
          s.action === 'PAIR_SELF_FROM_TRASH' ||
          s.action === 'PAIR_CARD' ||
          s.action === 'ACTIVATE_PAIRED_EFFECT' ||
          (s.action === 'LOOK_TOP' && s.pickedDestination === 'PAIR') ||
          (s.action === 'BOUNCE' && s.target.owner === 'SELF' && s.target.cardType === 'PILOT')
      ),
  },
  {
    id: 'style:link-payoff',
    output: 'Link Payoff',
    folder: 'Pairing & Links',
    role: 'PAYOFF',
    label: 'Link Payoff',
    summary: 'Rewards fulfilling a Link Requirement with 【When Linked】/【During Link】 clauses or friendly Link checks.',
    predicate: (ctx) =>
      ctx.allTimings.has('WHEN_LINKED') ||
      ctx.allTimings.has('DURING_LINK') ||
      ctx.allTimings.has('WHEN_UNIT_LINKED') ||
      ctx.perAbility.some(
        ({ ability }) =>
          (ability.kind === 'EFFECT_CLAUSE' && Boolean(ability.linkRequirement)) ||
          (ability.kind === 'CONTINUOUS_MODIFIER' && Boolean(ability.requiresLink))
      ) ||
      ctx.allConditions.some(
        (c) =>
          (c.kind === 'BOARD_CARD_COUNT' && c.owner === 'SELF' && Boolean(c.linked)) ||
          (c.kind === 'SELF_STATE' && Boolean(c.linked))
      ),
  },

  // ── 6. Setup & Self-Cost ──────────────────────────────────────────────────
  {
    id: 'style:trash-fuel',
    output: 'Trash Fuel',
    folder: 'Setup & Self-Cost',
    role: 'SETUP',
    label: 'Trash Fuel',
    summary: 'Feeds your Trash via self-discard, mill, or LOOK_TOP remainder trashing.',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          (s.action === 'DISCARD' && s.targetOwner !== 'ENEMY' && s.target?.owner !== 'ENEMY') ||
          s.action === 'MILL' ||
          (s.action === 'LOOK_TOP' &&
            (Boolean(s.trashRest) ||
              s.remainderPosition === 'TRASH' ||
              s.remainderPosition === 'TOP_OR_TRASH'))
      ) ||
      ctx.perAbility.some(
        ({ ability }) =>
          (ability.kind === 'EFFECT_CLAUSE' || ability.kind === 'CUSTOM_HOOK') &&
          Boolean(ability.cost?.discardCount)
      ),
  },
  {
    id: 'style:death-trigger',
    output: 'Death Trigger',
    folder: 'Setup & Self-Cost',
    role: 'SETUP',
    label: 'Death Trigger',
    summary: 'Triggers when this or a friendly Unit is destroyed.',
    predicate: (ctx) =>
      ctx.allTimings.has('DESTROYED') ||
      ctx.perAbility.some(
        ({ ability }) =>
          ability.kind === 'EFFECT_CLAUSE' &&
          ability.triggerEvent?.kind === 'WHEN_UNIT_DESTROYED' &&
          ability.triggerEvent.actor !== 'ENEMY'
      ) ||
      ctx.allConditions.some(
        (c) =>
          c.kind === 'DESTROYED_BY_BATTLE' ||
          (c.kind === 'SELF_STATE' && Boolean(c.destroyedBy)) ||
          (c.kind === 'TURN_HISTORY' && c.event === 'UNIT_DESTROYED_BY_EFFECT')
      ),
  },
  {
    id: 'style:self-damage',
    output: 'Self-Damage',
    folder: 'Setup & Self-Cost',
    role: 'SETUP',
    label: 'Self-Damage',
    summary: 'Deals damage explicitly to friendly Units or rewards friendly Units being damaged (excludes mass sweepers).',
    predicate: (ctx) =>
      ctx.allSteps.some(
        (s) =>
          (s.action === 'DEAL_DAMAGE' && s.target.owner === 'SELF') ||
          ('scaleBy' in s && s.scaleBy?.metric === 'SELF_DAMAGE')
      ) ||
      ctx.allConditions.some((c) => c.kind === 'SELF_STATE' && Boolean(c.damaged)) ||
      ctx.perAbility.some(
        ({ ability }) =>
          ability.kind === 'EFFECT_CLAUSE' &&
          ability.triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE' &&
          ability.triggerEvent.damageType === 'EFFECT' &&
          ability.triggerEvent.damageSource !== 'ENEMY'
      ),
  },
  {
    id: 'style:self-sacrifice',
    output: 'Self-Sacrifice',
    folder: 'Setup & Self-Cost',
    role: 'SETUP',
    label: 'Self-Sacrifice',
    summary: 'Destroys your own Unit as an effect or activation cost.',
    predicate: (ctx) =>
      ctx.allSteps.some((s) => s.action === 'DESTROY' && s.target.owner === 'SELF') ||
      ctx.perAbility.some(
        ({ ability }) =>
          (ability.kind === 'EFFECT_CLAUSE' || ability.kind === 'CUSTOM_HOOK') &&
          Boolean(ability.cost?.destroySelf || ability.cost?.destroyTarget?.owner === 'SELF')
      ),
  },
];

export const EFFECT_STYLE_RULE_BY_TAG: ReadonlyMap<EffectStyleTag, EffectStyleRule> = new Map(
  EFFECT_STYLE_RULES.map((rule) => [rule.output, rule])
);
