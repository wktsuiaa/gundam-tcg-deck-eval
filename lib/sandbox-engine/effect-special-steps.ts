import type { GundamCardPrint, SandboxMatchState, SandboxPlayerState, SandboxSide, SandboxUnitInstance } from '@/types/gundam';
import type { EffectDuration, EffectStep, EffectTiming, TargetSelector } from '@/lib/effect-parser';
import type { AbilityAst } from '@/lib/cfg-parser';
import { destroyUnit, shuffleCards } from './match-state';
import { matchesCardSelector } from './targeting';
import { effectiveAp, effectiveRemainingHp, unitKeywordValue } from './unit-stats';

export type ResolveTimingFn = (
  state: SandboxMatchState,
  side: SandboxSide,
  card: GundamCardPrint,
  timing: EffectTiming,
  selfUnit?: SandboxUnitInstance,
  targetInstanceId?: string,
  destroyedByBattle?: boolean,
  destroyTargetKind?: 'UNIT' | 'BASE' | 'SHIELD'
) => string[];

export function applySandboxDamageReduction(
  unit: SandboxUnitInstance,
  rawAmount: number,
  damageType: 'BATTLE' | 'EFFECT'
): number {
  if (rawAmount <= 0) return 0;
  let totalReduction = 0;
  for (const r of unit.damageReductions ?? []) {
    if (r.damageType === 'ANY' || r.damageType === damageType) {
      totalReduction += r.amount;
    }
  }
  return Math.max(0, rawAmount - totalReduction);
}

export function deploySandboxTokens(
  state: SandboxMatchState,
  actor: SandboxPlayerState,
  sourceCard: GundamCardPrint,
  step: Extract<EffectStep, { action: 'DEPLOY_TOKEN' }>,
  notes: string[],
  options?: { tokenChoiceIndex?: number; cloneUnit?: SandboxUnitInstance }
): void {
  const deployCount = step.maxCount ?? step.count;
  const cloneCard = step.cloneTarget ? options?.cloneUnit?.card : undefined;
  const spec =
    !cloneCard && step.tokenOptions?.length
      ? step.tokenOptions[options?.tokenChoiceIndex ?? 0] ?? step.tokenOptions[0]
      : undefined;
  const name = cloneCard?.name ?? spec?.name ?? step.name ?? `${sourceCard.traits[0] ?? 'Mobile Suit'} Token`;
  const ap = cloneCard?.ap ?? spec?.ap ?? step.ap ?? 2;
  const hp = cloneCard?.hp ?? spec?.hp ?? step.hp ?? 2;
  const traits = cloneCard?.traits ?? spec?.traits ?? step.traits ?? sourceCard.traits;
  const keywords = spec?.keywords ?? step.keywords ?? [];
  const prohibitions = spec?.prohibitions ?? step.prohibitions ?? [];
  for (let i = 0; i < deployCount && actor.battleArea.length < 6; i++) {
    const printId = `TOKEN-${sourceCard.printId}-${Date.now()}-${i}`;
    const tokenAbilities: AbilityAst[] = prohibitions.length
      ? [
          {
            kind: 'CONTINUOUS_MODIFIER',
            clauseIndex: 0,
            raw: '',
            activeIn: 'BATTLE_AREA',
            layer: 4,
            modifier: {
              type: 'PROHIBITION',
              rule: prohibitions[0],
              ...(prohibitions.length > 1 ? { additionalRules: prohibitions.slice(1) } : {}),
              target: { owner: 'SELF', self: true },
            },
          },
        ]
      : [];
    const tokenCard: GundamCardPrint = {
      ...(cloneCard ?? sourceCard),
      printId,
      cardNo: 'TOKEN',
      name,
      type: 'UNIT',
      traits,
      lv: cloneCard?.lv ?? 1,
      cost: cloneCard?.cost ?? 1,
      ap,
      hp,
      apRaw: String(ap),
      hpRaw: String(hp),
      effect: '',
      link: '',
      ...(keywords.length > 0 || tokenAbilities.length > 0
        ? {
            compiledEffect: {
              cardNo: 'TOKEN',
              sourcePrintId: printId,
              name,
              type: 'UNIT',
              color: (cloneCard ?? sourceCard).color,
              keywords,
              abilities: tokenAbilities,
              synergy: {
                requires: [],
                enables: [],
              },
              prerequisites: [],
              effectStyles: [],
            },
          }
        : {}),
    };
    actor.battleArea.push({
      instanceId: `tok-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      card: tokenCard,
      pairedPilot: null,
      isLinked: false,
      rested: Boolean(step.rested),
      damage: 0,
      apBuff: 0,
      summonedTurn: state.turn,
      deployedFromZone: 'hand',
    });
    notes.push(`deployed ${tokenCard.apRaw}/${tokenCard.hpRaw} Token`);
  }
}

export function executeDamageProofStep(
  side: SandboxSide,
  actor: SandboxPlayerState,
  step: Extract<EffectStep, { action: 'DAMAGE_PROOF' }>,
  selfUnit: SandboxUnitInstance | undefined,
  resolveTargets: (target: TargetSelector) => { side: SandboxSide; unit: SandboxUnitInstance }[],
  notes: string[]
): void {
  if (step.amount === undefined) return;
  const entry = {
    amount: step.amount,
    damageType: step.damageType ?? ('ANY' as const),
    duration: step.duration ?? ('THIS_TURN' as EffectDuration),
  };
  if (step.target?.cardType === 'SHIELD') {
    actor.shieldDamageReductions = actor.shieldDamageReductions ?? [];
    actor.shieldDamageReductions.push(entry);
    return;
  }
  const targets = step.target
    ? resolveTargets(step.target)
    : selfUnit
    ? [{ side, unit: selfUnit }]
    : [];
  for (const t of targets) {
    t.unit.damageReductions = t.unit.damageReductions ?? [];
    t.unit.damageReductions.push(entry);
    notes.push(`reduced ${entry.damageType.toLowerCase()} damage by ${entry.amount} on ${t.unit.card.name}`);
  }
}

export function executeForceBattleStep(
  state: SandboxMatchState,
  step: Extract<EffectStep, { action: 'FORCE_BATTLE_DAMAGE_STEP' }>,
  resolveTargets: (target: TargetSelector) => { side: SandboxSide; unit: SandboxUnitInstance }[],
  resolveTiming: ResolveTimingFn,
  notes: string[]
): void {
  const atkEntry = resolveTargets(step.attacker)[0];
  const defEntry = resolveTargets(step.defender)[0];
  if (!atkEntry || !defEntry) return;
  const atkUnit = atkEntry.unit;
  const defUnit = defEntry.unit;
  const atkAp = effectiveAp(atkUnit, state, atkEntry.side);
  const defAp = effectiveAp(defUnit, state, defEntry.side);
  defUnit.damage += applySandboxDamageReduction(defUnit, atkAp, 'BATTLE');
  atkUnit.damage += applySandboxDamageReduction(atkUnit, defAp, 'BATTLE');
  const defDied = effectiveRemainingHp(defUnit, state, defEntry.side) <= 0;
  const atkDied = effectiveRemainingHp(atkUnit, state, atkEntry.side) <= 0;
  if (defDied) {
    destroyUnit(state, defEntry.side, defUnit.instanceId, true);
    if (atkUnit.pairedPilot) state.players[atkEntry.side].pairedUnitDestroyedEnemyByBattleThisTurn = true;
  }
  if (atkDied) {
    destroyUnit(state, atkEntry.side, atkUnit.instanceId, true);
    if (defUnit.pairedPilot) state.players[defEntry.side].pairedUnitDestroyedEnemyByBattleThisTurn = true;
  }
  if (defDied && !atkDied) {
    notes.push(...resolveTiming(state, atkEntry.side, atkUnit.card, 'WHEN_DESTROY_BY_BATTLE', atkUnit, undefined, true, 'UNIT'));
    if (atkUnit.pairedPilot) {
      notes.push(...resolveTiming(state, atkEntry.side, atkUnit.pairedPilot, 'WHEN_DESTROY_BY_BATTLE', atkUnit, undefined, true, 'UNIT'));
    }
  }
  if (defDied) {
    const breachVal = unitKeywordValue(atkUnit, 'Breach', state, atkEntry.side);
    if (breachVal !== null) {
      const defOpp = state.players[defEntry.side];
      if (defOpp.base) {
        defOpp.baseDamage += breachVal;
        if (defOpp.baseDamage >= (defOpp.base.hp ?? 5)) {
          defOpp.trash.push(defOpp.base);
          defOpp.base = null;
          defOpp.baseDamage = 0;
        }
      } else if (defOpp.shields > 0) {
        defOpp.shields = Math.max(0, defOpp.shields - 1);
      }
    }
  }
  notes.push(`${atkUnit.card.name} battled ${defUnit.card.name}`);
}

export function executeExileTrashStep(
  ownerPlayer: SandboxPlayerState,
  target: TargetSelector,
  selfUnit: SandboxUnitInstance | undefined,
  notes: string[],
  bindings?: Map<string, { side: SandboxSide; unit: SandboxUnitInstance }[]>
): void {
  if (target.zone !== 'TRASH') return;
  const matchingIndices: number[] = [];
  for (let i = 0; i < ownerPlayer.trash.length; i += 1) {
    if (matchesCardSelector(ownerPlayer.trash[i], target, selfUnit, 'TRASH', bindings)) {
      matchingIndices.push(i);
    }
  }
  const reqCount =
    target.count === 'ALL'
      ? matchingIndices.length
      : target.count === 'UP_TO'
      ? Math.min(target.maxCount ?? 1, matchingIndices.length)
      : typeof target.count === 'number'
      ? target.count
      : 1;
  if (reqCount <= 0 || matchingIndices.length < reqCount) return;
  const toExile = matchingIndices.slice(0, reqCount).sort((a, b) => b - a);
  for (const idx of toExile) {
    const [exiled] = ownerPlayer.trash.splice(idx, 1);
    if (exiled) notes.push(`exiled ${exiled.name} from trash`);
  }
}

export function executeLookTopStep(
  actor: SandboxPlayerState,
  step: Extract<EffectStep, { action: 'LOOK_TOP' }>,
  selfUnit: SandboxUnitInstance | undefined,
  notes: string[],
  bindings?: Map<string, { side: SandboxSide; unit: SandboxUnitInstance }[]>
): void {
  const lookCount = Math.min(step.count, actor.library.length);
  if (lookCount <= 0) return;
  const looked = actor.library.splice(0, lookCount);
  const picksToHand = step.pickedDestination === 'HAND' || (!step.pickedDestination && Boolean(step.revealSearch));
  if (picksToHand) {
    const matchSel: TargetSelector =
      step.target ?? (step.trait ? { owner: 'SELF', trait: step.trait } : { owner: 'SELF', cardType: 'CARD' });
    const idx = looked.findIndex((c) => matchesCardSelector(c, matchSel, selfUnit, 'DECK', bindings));
    if (idx >= 0) {
      const [picked] = looked.splice(idx, 1);
      actor.hand.push(picked);
      notes.push(`added ${picked.name} from top`);
    }
  }
  const remaining = step.randomRemainder ? shuffleCards(looked) : looked;
  if (step.remainderPosition === 'TOP' || step.remainderPosition === 'TOP_OR_TRASH') {
    actor.library.unshift(...remaining);
  } else if (step.remainderPosition === 'TRASH' || step.trashRest) {
    actor.trash.push(...remaining);
  } else {
    actor.library.push(...remaining);
  }
}
