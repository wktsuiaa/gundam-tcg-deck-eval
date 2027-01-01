import type { GundamCardPrint } from '@/types/gundam';
import { getAbilitySteps, getAbilityTimings, type AbilityAst } from '@/lib/cfg-parser';
import { flattenEffectSteps, type EffectStep } from '@/lib/effect-parser';

export function shortCardName(name: string): string {
  const trimmed = name.trim();
  const words = trimmed.split(/\s+/);
  if (words.length <= 3) return trimmed;
  const noParen = trimmed.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (noParen.split(/\s+/).length <= 3) return noParen;
  return words.slice(0, 2).join(' ');
}

export function getAbilities(card: GundamCardPrint | undefined): AbilityAst[] {
  return card?.compiledEffect?.abilities ?? [];
}

export function getRefireTiming(unit: GundamCardPrint | undefined): 'MAIN' | 'ACTION' | null {
  for (const ab of getAbilities(unit)) {
    for (const step of flattenEffectSteps(getAbilitySteps(ab))) {
      if (step.action === 'ACTIVATE_PAIRED_EFFECT') return step.timing;
    }
  }
  return null;
}

export function summarizeStepsPhrase(steps: EffectStep[]): string | null {
  const flat = flattenEffectSteps(steps);
  const hasDraw = flat.find((s) => s.action === 'DRAW');
  const hasDiscard = flat.some((s) => s.action === 'DISCARD' && s.targetOwner !== 'ENEMY');
  const hasDiscardCast = flat.some((s) => s.action === 'ACTIVATE_MAIN_EFFECT' && s.fromDiscard);
  if (hasDraw && hasDiscard && hasDiscardCast) return 'draws 1 & casts Special Move';

  for (const s of flat) {
    if (s.action === 'MODIFY_AP' && s.delta > 0 && s.target.owner === 'SELF') {
      const hasNeg = flat.some((x) => x.action === 'MODIFY_AP' && x.delta < 0 && x.target.owner === 'ENEMY');
      if (hasNeg) return '-2/+2 AP swing';
      return s.target.self ? `+${s.delta} AP` : `+${s.delta} AP to ${s.target.trait ? `${s.target.trait} ` : ''}Unit`;
    }
    if (s.action === 'MODIFY_AP' && s.delta < 0 && s.target.owner === 'ENEMY') {
      const pos = flat.find((x) => x.action === 'MODIFY_AP' && x.delta > 0 && x.target.owner === 'SELF');
      if (pos && pos.action === 'MODIFY_AP') return `${s.delta}/+${pos.delta} AP swing`;
      return `gives enemy ${s.delta} AP`;
    }
    if (s.action === 'GRANT_KEYWORD' && s.target.owner !== 'ENEMY') {
      const kw = s.keyword.value !== null ? `${s.keyword.name} ${s.keyword.value}` : s.keyword.name;
      return `grants <${kw}>`;
    }
    if (s.action === 'REST' && s.target.owner === 'ENEMY') {
      if (s.target.lvMax !== undefined) return `rests enemy Lv≤${s.target.lvMax}`;
      if (s.target.hpMax !== undefined) return `rests enemy HP≤${s.target.hpMax}`;
      return 'rests an enemy Unit';
    }
    if (s.action === 'FREEZE' && s.target.owner === 'ENEMY') return 'freezes an enemy Unit';
    if (s.action === 'DESTROY' && s.target.owner === 'ENEMY') {
      return s.target.lvMax !== undefined ? `destroys enemy Lv≤${s.target.lvMax}` : 'destroys an enemy Unit';
    }
    if (s.action === 'DEAL_DAMAGE' && s.target.owner === 'ENEMY') return `deals ${s.amount} dmg`;
    if (s.action === 'DEPLOY_FROM_TRASH') return `deploys ${s.target.trait ?? s.target.cardType ?? 'card'} from trash`;
    if (s.action === 'SET_ACTIVE' && s.target.owner === 'SELF') {
      return s.target.cardType === 'RESOURCE' ? 'readies 1 Resource' : 'readies a friendly Unit';
    }
    if (s.action === 'ALLOW_ATTACK_ACTIVE') return 'attacks active enemy Units';
    if (s.action === 'DAMAGE_PROOF') return `cuts dmg by ${s.amount ?? 1}`;
    if (s.action === 'BOUNCE' && s.target.owner === 'ENEMY') return 'returns enemy to hand';
    if (s.action === 'ADD_RESOURCE') return s.ex ? 'adds EX Resource' : 'ramps 1 Resource';
    if (s.action === 'LOOK_TOP') {
      return s.pickedDestination === 'DEPLOY' ? `checks top ${s.count} to deploy` : `checks top ${s.count} cards`;
    }
    if (s.action === 'DRAW' && s.targetOwner !== 'ENEMY') return `draws ${s.count}`;
    if (s.action === 'RECOVER_HP' && s.target.owner === 'SELF') return `heals ${s.amount} HP`;
  }
  return null;
}

export function summarizeCardClausePhrase(
  card: GundamCardPrint | undefined,
  timingFilter: readonly string[]
): string | null {
  for (const ab of getAbilities(card)) {
    const timings = getAbilityTimings(ab);
    if (!timings.some((t) => timingFilter.includes(t))) continue;
    const phrase = summarizeStepsPhrase(getAbilitySteps(ab));
    if (phrase) return phrase;
  }
  return null;
}

export function summarizeSacrificeBenefit(
  src: GundamCardPrint | undefined,
  tgt: GundamCardPrint | undefined
): string {
  const srcSteps = getAbilities(src).flatMap((ab) => flattenEffectSteps(getAbilitySteps(ab)));
  const tgtAbilities = getAbilities(tgt);
  const tgtSteps = tgtAbilities.flatMap((ab) => flattenEffectSteps(getAbilitySteps(ab)));

  const hasReturnToHand = tgtSteps.some((s) => s.action === 'ADD_FROM_TRASH_TO_HAND');
  const hasDrawOnDestroyed = tgtAbilities.some(
    (ab) =>
      ab.kind === 'EFFECT_CLAUSE' &&
      ab.triggerEvent?.kind === 'WHEN_UNIT_DESTROYED' &&
      flattenEffectSteps(ab.steps).some((s) => s.action === 'DRAW')
  );
  if (hasDrawOnDestroyed) {
    const drawStep = tgtSteps.find((s) => s.action === 'DRAW');
    const n = drawStep && drawStep.action === 'DRAW' ? drawStep.count : 1;
    return `Destroying a friendly Unit draws ${n} card${n === 1 ? '' : 's'}.`;
  }
  if (tgtSteps.some((s) => s.action === 'DEPLOY_FROM_HAND')) {
    return 'Friendly sacrifice unlocks free Base Unit deploys.';
  }
  if (tgtSteps.some((s) => s.action === 'DAMAGE_PROOF')) {
    return 'Destroying it reduces incoming battle damage.';
  }

  const sacAction = srcSteps.some((s) => s.action === 'DESTROY' && s.target.owner === 'ENEMY')
    ? 'Destroys it to pop enemy'
    : srcSteps.some((s) => s.action === 'MILL')
    ? 'Destroys it to mill 3'
    : srcSteps.some((s) => s.action === 'SET_ACTIVE' && s.target.self)
    ? 'Destroys it to ready self'
    : 'Sacrifices it for effect';

  return hasReturnToHand ? `${sacAction}; returns to hand.` : `${sacAction} on friendly Units.`;
}

export function summarizePrereqBenefit(
  actor: GundamCardPrint | undefined,
  matched: GundamCardPrint | undefined,
  isComposite: boolean
): string {
  const steps = getAbilities(actor).flatMap((ab) => flattenEffectSteps(getAbilitySteps(ab)));
  const trait = matched?.traits?.[0];
  const traitBit = trait ? `${trait} ` : '';
  const mName = matched ? shortCardName(matched.name) : 'card';

  const restStep = steps.find((s) => s.action === 'REST' && s.target.owner === 'ENEMY');
  const grantKw = steps.find((s) => s.action === 'GRANT_KEYWORD' && s.target.owner === 'SELF');
  if (restStep && restStep.action === 'REST' && grantKw && grantKw.action === 'GRANT_KEYWORD') {
    const hp = restStep.target.hpMax !== undefined ? ` HP≤${restStep.target.hpMax}` : '';
    return `Rests enemy${hp} & grants <${grantKw.keyword.name}>.`;
  }
  if (steps.some((s) => s.action === 'DEPLOY_FROM_TRASH')) {
    const linked = getAbilities(actor).some((ab) => getAbilityTimings(ab).includes('WHEN_LINKED'));
    return linked ? `Deploys ${mName} from trash when linked.` : `Deploys ${mName} directly from trash.`;
  }
  if (steps.some((s) => s.action === 'DEPLOY_FROM_HAND')) {
    const afterSac = getAbilities(actor).some(
      (ab) =>
        'condition' in ab &&
        ab.condition?.kind === 'TURN_HISTORY' &&
        ab.condition.event === 'UNIT_DESTROYED_BY_EFFECT'
    );
    return afterSac
      ? 'Deploys free from hand after friendly sacrifice.'
      : `Deploys ${mName} directly from hand.`;
  }
  const lookTop = steps.find((s) => s.action === 'LOOK_TOP');
  if (lookTop && lookTop.action === 'LOOK_TOP') {
    const tLabel = lookTop.trait ? `${lookTop.trait} ` : traitBit;
    return lookTop.pickedDestination === 'DEPLOY'
      ? `Checks top ${lookTop.count} to deploy ${tLabel}Unit.`
      : `Checks top ${lookTop.count} to add ${tLabel}card.`;
  }
  const exileTrashStep = steps.find((s) => s.action === 'EXILE' && s.target.zone === 'TRASH');
  const addTrashStep = steps.find((s) => s.action === 'ADD_FROM_TRASH_TO_HAND');
  if (
    exileTrashStep &&
    exileTrashStep.action === 'EXILE' &&
    matched &&
    exileTrashStep.target.cardType === matched.type &&
    (!addTrashStep ||
      (addTrashStep.action === 'ADD_FROM_TRASH_TO_HAND' && addTrashStep.target.cardType !== matched.type))
  ) {
    const recurKind =
      addTrashStep && addTrashStep.action === 'ADD_FROM_TRASH_TO_HAND' && addTrashStep.target.cardType === 'COMMAND'
        ? 'Command'
        : 'card';
    return `Exiles from trash to recur a ${recurKind}.`;
  }
  if (addTrashStep) {
    return `Returns ${mName} from trash to hand.`;
  }
  const setActive = steps.find((s) => s.action === 'SET_ACTIVE' && s.target.owner === 'SELF');
  if (setActive && setActive.action === 'SET_ACTIVE') {
    if (setActive.target.keyword === 'Blocker' || steps.some((s) => s.action === 'CANT_ATTACK')) {
      return 'Readies this rested Blocker to defend again.';
    }
    return `Readies this ${traitBit}Unit for another action.`;
  }
  const modAp = steps.find((s) => s.action === 'MODIFY_AP' && s.delta > 0 && s.target.owner === 'SELF');
  if (modAp && modAp.action === 'MODIFY_AP') {
    return isComposite ? `Boosts ${mName} (+${modAp.delta} AP).` : `Buffs this ${traitBit}Unit (+${modAp.delta} AP).`;
  }
  if (grantKw && grantKw.action === 'GRANT_KEYWORD') {
    const kw = grantKw.keyword.value !== null ? `${grantKw.keyword.name} ${grantKw.keyword.value}` : grantKw.keyword.name;
    return `Grants <${kw}> to this ${traitBit}Unit.`;
  }
  if (steps.some((s) => s.action === 'PAIR_SELF_FROM_TRASH')) {
    return `Pairs from trash onto this ${traitBit}Unit.`;
  }
  return isComposite ? `Matches ${mName} for this card's ability.` : `Supports this ${traitBit}card directly.`;
}
