import type { DeckEntry, EffectStyleTag, GundamCardPrint } from '@/types/gundam';
import {
  collectNestedConditions,
  evaluatePrerequisiteOdds,
  extractEffectStyles,
  flattenEffectSteps,
  formatPrerequisiteLabel,
  matchesEffectPrerequisite,
  type EffectCondition,
  type EffectPrerequisite,
} from '@/lib/effect-parser';
import { getAbilitySteps, getAbilityTimings, type AbilityAst } from '@/lib/cfg-parser';

export interface UnmetPrereqCheck {
  unmetPrimary: boolean;
  hasDeadPrimary: boolean;
  hasDeadSecondary: boolean;
  hasShakySecondary: boolean;
  reliability: number;
  penalty: number;
  deadPrereqs: EffectPrerequisite[];
  reasons: string[];
}

export function evaluateCardPrerequisites(
  card: GundamCardPrint,
  currentEntries: DeckEntry[],
  currentCardObjs: { card: GundamCardPrint; qty: number }[],
  pool: GundamCardPrint[],
  focusPool: GundamCardPrint[]
): UnmetPrereqCheck {
  const prereqs = card.compiledEffect?.prerequisites ?? [];
  if (prereqs.length === 0) {
    return {
      unmetPrimary: false,
      hasDeadPrimary: false,
      hasDeadSecondary: false,
      hasShakySecondary: false,
      reliability: 1,
      penalty: 0,
      deadPrereqs: [],
      reasons: [],
    };
  }

  let unmetPrimary = false;
  let hasDeadPrimary = false;
  let hasDeadSecondary = false;
  let hasShakySecondary = false;
  let minPrimaryRel = 1;
  let minSecondaryRel = 1;
  let penalty = 0;
  const deadPrereqs: EffectPrerequisite[] = [];
  const reasons: string[] = [];
  const hasDeckContext = currentEntries.length > 0;

  for (const prereq of prereqs) {
    const label = formatPrerequisiteLabel(prereq);
    if (hasDeckContext) {
      const odds = evaluatePrerequisiteOdds(card, prereq, currentCardObjs, 50);
      if (odds.status === 'DEAD') {
        deadPrereqs.push(prereq);
        if (prereq.primaryClause) {
          unmetPrimary = true;
          hasDeadPrimary = true;
          minPrimaryRel = 0;
        } else {
          hasDeadSecondary = true;
          minSecondaryRel = 0;
        }
        penalty += prereq.primaryClause ? 70 : 30;
        reasons.push(`${label} (${odds.displayText})`);
      } else if (odds.status === 'SHAKY') {
        if (prereq.primaryClause) {
          unmetPrimary = true;
          minPrimaryRel = Math.min(minPrimaryRel, odds.reliabilityFactor);
        } else {
          hasShakySecondary = true;
          minSecondaryRel = Math.min(minSecondaryRel, odds.reliabilityFactor);
        }
        penalty += Math.round((prereq.primaryClause ? 70 : 30) * (1 - odds.reliabilityFactor));
        reasons.push(`${label} (${odds.displayText})`);
      }
    } else if (
      focusPool.length > 0 &&
      prereq.kind === 'TEAMMATE_FILTER' &&
      Boolean(prereq.filter?.traits?.length || prereq.anyOf?.some((s) => s.traits?.length))
    ) {
      // shortcut: blank-deck check infers trait availability from focusPool rather than brute-forcing sub-archetype shares; upgrade to full archetype graph if multi-subtrait pools proliferate
      const met = focusPool.some((c) => c.cardNo !== card.cardNo && matchesEffectPrerequisite(c, prereq, card));
      if (!met) {
        deadPrereqs.push(prereq);
        if (prereq.primaryClause) {
          unmetPrimary = true;
          hasDeadPrimary = true;
          minPrimaryRel = 0;
        } else {
          hasDeadSecondary = true;
          minSecondaryRel = 0;
        }
        penalty += prereq.primaryClause ? 70 : 30;
        reasons.push(label);
      }
    } else {
      const poolMatches = pool.filter((c) => c.cardNo !== card.cardNo && matchesEffectPrerequisite(c, prereq, card)).length;
      const met = poolMatches >= (prereq.minHits >= 2 ? 2 : 1);
      if (!met) {
        deadPrereqs.push(prereq);
        if (prereq.primaryClause) {
          unmetPrimary = true;
          hasDeadPrimary = true;
          minPrimaryRel = 0;
        } else {
          hasDeadSecondary = true;
          minSecondaryRel = 0;
        }
        penalty += prereq.primaryClause ? 70 : 30;
        reasons.push(label);
      }
    }
  }

  const reliability = hasDeadPrimary
    ? 0
    : unmetPrimary
    ? minPrimaryRel
    : hasDeadSecondary || hasShakySecondary
    ? 0.5 + 0.5 * minSecondaryRel
    : 1;

  return {
    unmetPrimary,
    hasDeadPrimary,
    hasDeadSecondary,
    hasShakySecondary,
    reliability,
    penalty,
    deadPrereqs,
    reasons,
  };
}

function isAbilityGatedByDeadPrereq(ab: AbilityAst, deadPrereqs: readonly EffectPrerequisite[]): boolean {
  if (ab.kind === 'DIAGNOSTIC' || deadPrereqs.length === 0) return false;
  const timings = getAbilityTimings(ab);
  const steps = flattenEffectSteps(getAbilitySteps(ab));
  const conds: EffectCondition[] = [];
  if ('condition' in ab && ab.condition) collectNestedConditions(ab.condition, conds);
  for (const s of steps) {
    if (s.action === 'IF_CONDITION') collectNestedConditions(s.condition, conds);
  }

  const hasDeadLink = deadPrereqs.some((p) => p.kind === 'LINK');
  const isLinkGated =
    (ab.kind === 'EFFECT_CLAUSE' && Boolean(ab.linkRequirement)) ||
    (ab.kind === 'CONTINUOUS_MODIFIER' && Boolean(ab.requiresLink)) ||
    timings.includes('WHEN_LINKED') ||
    timings.includes('DURING_LINK');
  if (hasDeadLink && isLinkGated) return true;

  for (const dp of deadPrereqs) {
    if (dp.kind === 'ENGINE') {
      if (dp.engine === 'DEPLOY_FROM_TRASH' && conds.some((c) => c.kind === 'DEPLOYED_FROM_ZONE' && c.zone === 'trash')) {
        return true;
      }
      if (
        dp.engine === 'SELF_DAMAGE' &&
        ab.kind === 'EFFECT_CLAUSE' &&
        ab.triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE'
      ) {
        return true;
      }
      if (
        dp.engine === 'SELF_SACRIFICE' &&
        conds.some((c) => c.kind === 'SELF_STATE' || c.kind === 'TURN_HISTORY')
      ) {
        return true;
      }
      if (
        dp.engine === 'PAIRED_COMMAND_MAIN' &&
        steps.some((s) => s.action === 'ACTIVATE_PAIRED_EFFECT' && s.timing === 'MAIN')
      ) {
        return true;
      }
      if (
        dp.engine === 'PAIRED_COMMAND_ACTION' &&
        steps.some((s) => s.action === 'ACTIVATE_PAIRED_EFFECT' && s.timing === 'ACTION')
      ) {
        return true;
      }
    } else if (dp.kind === 'TEAMMATE_FILTER') {
      const pairFilter = 'pairFilter' in ab ? ab.pairFilter : undefined;
      if (pairFilter && dp.filter?.cardType === 'PILOT') return true;
      const filterTraits = dp.filter?.traits?.map((t) => t.toLowerCase()) ?? [];
      if (filterTraits.length > 0) {
        const condUsesTrait = conds.some(
          (c) =>
            ('trait' in c && c.trait && filterTraits.includes(c.trait.toLowerCase())) ||
            ('traits' in c && c.traits?.some((t) => filterTraits.includes(t.toLowerCase())))
        );
        const stepUsesTrait = steps.some(
          (s) =>
            ('trait' in s && typeof s.trait === 'string' && filterTraits.includes(s.trait.toLowerCase())) ||
            ('target' in s &&
              s.target &&
              ((s.target.trait && filterTraits.includes(s.target.trait.toLowerCase())) ||
                (s.target.traits?.some((t) => filterTraits.includes(t.toLowerCase())) ?? false)))
        );
        if (condUsesTrait || stepUsesTrait) return true;
      }
    }
  }
  return false;
}

/** Excludes Effect Styles that come exclusively from abilities gated behind a Dead (0%) prerequisite (ADR-0009). */
export function getActiveEffectStyles(
  card: GundamCardPrint,
  prereqCheck: UnmetPrereqCheck,
  allStyles: readonly EffectStyleTag[]
): EffectStyleTag[] {
  if (prereqCheck.hasDeadPrimary) return [];
  if (prereqCheck.deadPrereqs.length === 0) return [...allStyles];
  const parsed = card.compiledEffect;
  if (!parsed) return [...allStyles];
  const activeAbilities = parsed.abilities.filter((ab) => !isAbilityGatedByDeadPrereq(ab, prereqCheck.deadPrereqs));
  return extractEffectStyles({ keywords: parsed.keywords, abilities: activeAbilities });
}
