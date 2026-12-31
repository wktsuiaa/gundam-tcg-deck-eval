import type { GundamCardPrint, SandboxMatchState, SandboxPlayerState, SandboxSide, SandboxUnitInstance } from '@/types/gundam';
import type { ActivationCost, EffectTiming } from '@/lib/effect-parser';
import type { AbilityAst, EffectClauseAst } from '@/lib/cfg-parser';
import { checkCondition } from './conditions';
import { applySandboxDamageReduction } from './effect-special-steps';
import { resolveSteps } from './effect-steps';
import { destroyUnit } from './match-state';
import { findBattleAreaTargets } from './targeting';
import { EMPTY_PARSED_EFFECTS } from './unit-stats';

export { applySandboxDamageReduction };

export function expireSandboxDurationModifiers(state: SandboxMatchState, duration: 'THIS_BATTLE' | 'THIS_TURN') {
  for (const s of ['A', 'B'] as const) {
    const player = state.players[s];
    if (player.shieldDamageReductions) {
      player.shieldDamageReductions = player.shieldDamageReductions.filter((r) => r.duration !== duration);
    }
    if (duration === 'THIS_TURN') {
      player.pairedUnitDestroyedEnemyByBattleThisTurn = false;
    }
    for (const u of player.battleArea) {
      if (u.damageReductions) {
        u.damageReductions = u.damageReductions.filter((r) => r.duration !== duration);
      }
      if (u.grantedClauses) {
        u.grantedClauses = u.grantedClauses.filter((g) => g.duration !== duration);
      }
      if (duration === 'THIS_TURN' && u.temporaryKeywords) {
        u.temporaryKeywords = u.temporaryKeywords.filter((k) => k.expiresTurn !== undefined && k.expiresTurn > state.turn);
      }
    }
  }
}

export function canPayActivationCost(
  player: SandboxPlayerState,
  cost: ActivationCost | undefined,
  selfUnit?: SandboxUnitInstance,
  state?: SandboxMatchState,
  side?: SandboxSide
): boolean {
  if (!cost) return true;
  if (cost.resourceCost && player.resourcesActive < cost.resourceCost) return false;
  if (cost.restSelf && selfUnit?.rested) return false;
  if (cost.discardCount && player.hand.length < cost.discardCount) return false;
  if (cost.exileFromTrashCount && player.trash.length < cost.exileFromTrashCount) return false;
  if (cost.restTarget && state && side) {
    if (findBattleAreaTargets(state, side, cost.restTarget, selfUnit).length === 0) return false;
  }
  if (cost.destroyTarget && state && side) {
    if (findBattleAreaTargets(state, side, cost.destroyTarget, selfUnit).length === 0) return false;
  }
  return true;
}

export function payActivationCost(
  state: SandboxMatchState,
  side: SandboxSide,
  cost: ActivationCost | undefined,
  selfUnit?: SandboxUnitInstance,
  targetInstanceId?: string
) {
  if (!cost) return;
  const player = state.players[side];
  if (cost.resourceCost) player.resourcesActive = Math.max(0, player.resourcesActive - cost.resourceCost);
  if (cost.restSelf && selfUnit) selfUnit.rested = true;
  if (cost.restTarget) {
    const candidates = findBattleAreaTargets(state, side, cost.restTarget, selfUnit);
    const chosen = (targetInstanceId ? candidates.find((c) => c.unit.instanceId === targetInstanceId) : undefined) ?? candidates[0];
    if (chosen) chosen.unit.rested = true;
  }
  if (cost.destroyTarget) {
    const candidates = findBattleAreaTargets(state, side, cost.destroyTarget, selfUnit);
    const chosen = (targetInstanceId ? candidates.find((c) => c.unit.instanceId === targetInstanceId) : undefined) ?? candidates[0];
    if (chosen) destroyUnit(state, chosen.side, chosen.unit.instanceId, false);
  }
  if (cost.discardCount) {
    for (let i = 0; i < cost.discardCount && player.hand.length > 0; i++) {
      const d = player.hand.pop();
      if (d) player.trash.push(d);
    }
  }
  if (cost.exileFromTrashCount && player.trash.length >= cost.exileFromTrashCount) {
    player.trash.splice(0, cost.exileFromTrashCount);
  }
  if (cost.destroySelf && selfUnit) {
    destroyUnit(state, side, selfUnit.instanceId);
  }
  if (cost.returnSelfToDeckBottom && selfUnit) {
    const idx = player.battleArea.findIndex((u) => u.instanceId === selfUnit.instanceId);
    if (idx !== -1) {
      const [removed] = player.battleArea.splice(idx, 1);
      if (removed.pairedPilot) player.trash.push(removed.pairedPilot);
      player.library.push(removed.card);
    }
  }
}

export function resolveClause(
  state: SandboxMatchState,
  side: SandboxSide,
  clause: EffectClauseAst,
  sourceCard: GundamCardPrint,
  selfUnit?: SandboxUnitInstance,
  targetInstanceId?: string,
  destroyedByBattle = false
): string[] {
  const notes: string[] = [];
  if (clause.oncePerTurn && selfUnit && !clause.timings.includes('ACTIVATE_MAIN')) {
    if (selfUnit.triggeredClauseTurns?.[clause.raw] === state.turn) {
      return notes;
    }
  }
  const unsimulatedCond = { hit: false };
  if (!checkCondition(clause.condition, state, side, selfUnit, destroyedByBattle, unsimulatedCond)) {
    if (unsimulatedCond.hit) {
      notes.push(`Manual resolution required: ${clause.raw}`);
    }
    return notes;
  }

  if (clause.oncePerTurn && selfUnit && !clause.timings.includes('ACTIVATE_MAIN')) {
    selfUnit.triggeredClauseTurns = {
      ...(selfUnit.triggeredClauseTurns ?? {}),
      [clause.raw]: state.turn,
    };
  }

  return resolveSteps(
    state,
    side,
    clause.steps,
    clause.raw,
    sourceCard,
    resolveClausesForTiming,
    selfUnit,
    targetInstanceId,
    destroyedByBattle
  );
}

export function resolveAbility(
  state: SandboxMatchState,
  side: SandboxSide,
  ability: AbilityAst,
  sourceCard: GundamCardPrint,
  selfUnit?: SandboxUnitInstance,
  targetInstanceId?: string,
  destroyedByBattle = false
): string[] {
  if (ability.kind === 'EFFECT_CLAUSE') {
    return resolveClause(state, side, ability, sourceCard, selfUnit, targetInstanceId, destroyedByBattle);
  }
  if (ability.kind === 'CUSTOM_HOOK') {
    return resolveSteps(
      state,
      side,
      ability.steps,
      ability.raw,
      sourceCard,
      resolveClausesForTiming,
      selfUnit,
      targetInstanceId,
      destroyedByBattle
    );
  }
  if (ability.kind === 'DIAGNOSTIC') {
    return [`Manual resolution required: ${ability.raw}`];
  }
  return [];
}

export function resolveClausesForTiming(
  state: SandboxMatchState,
  side: SandboxSide,
  card: GundamCardPrint,
  timing: EffectTiming,
  selfUnit?: SandboxUnitInstance,
  targetInstanceId?: string,
  destroyedByBattle = false,
  destroyTargetKind?: 'UNIT' | 'BASE' | 'SHIELD'
): string[] {
  const parsed = card.compiledEffect ?? EMPTY_PARSED_EFFECTS;
  const granted: EffectClauseAst[] =
    selfUnit && card.printId === selfUnit.card.printId
      ? (selfUnit.grantedClauses ?? []).map((g, idx) => ({
          kind: 'EFFECT_CLAUSE' as const,
          clauseIndex: 900 + idx,
          ...g.clause,
        }))
      : [];
  const notes: string[] = [];
  const resolvedModalGroups = new Set<string>();
  for (const ab of [...parsed.abilities, ...granted]) {
    if (ab.kind === 'DIAGNOSTIC') {
      notes.push(`Manual resolution required: ${ab.raw}`);
      continue;
    }
    if (ab.kind !== 'EFFECT_CLAUSE') continue;
    if (!ab.timings.includes(timing)) continue;
    if (ab.modalGroup && resolvedModalGroups.has(ab.modalGroup)) continue;
    if (ab.pairFilter) {
      if (!selfUnit?.pairedPilot) continue;
      if (ab.pairFilter.lvMin !== undefined && (selfUnit.pairedPilot.lv ?? 1) < ab.pairFilter.lvMin) continue;
      if (ab.pairFilter.lvMax !== undefined && (selfUnit.pairedPilot.lv ?? 1) > ab.pairFilter.lvMax) continue;
      if (ab.pairFilter.color && selfUnit.pairedPilot.color !== ab.pairFilter.color) continue;
      if (
        ab.pairFilter.trait &&
        !selfUnit.pairedPilot.traits.some((t) => t.toLowerCase() === ab.pairFilter!.trait!.toLowerCase())
      ) {
        continue;
      }
    }
    if (timing === 'WHEN_DESTROY_BY_BATTLE' && ab.triggerEvent) {
      if (ab.triggerEvent.damageType === 'BATTLE' && !destroyedByBattle) continue;
      if (ab.triggerEvent.damageType === 'EFFECT' && destroyedByBattle) continue;
      if (ab.triggerEvent.whileAttacking && (!selfUnit || state.attackingUnitId !== selfUnit.instanceId)) continue;
      if (
        destroyTargetKind &&
        ab.triggerEvent.targetKind &&
        ab.triggerEvent.targetKind !== 'ANY_ENEMY_CARD' &&
        ab.triggerEvent.targetKind !== destroyTargetKind
      ) {
        continue;
      }
    }
    if (ab.modalGroup) resolvedModalGroups.add(ab.modalGroup);
    notes.push(...resolveClause(state, side, ab, card, selfUnit, targetInstanceId, destroyedByBattle));
  }
  return notes;
}

export function resolveStartOfTurn(next: SandboxMatchState, side: SandboxSide) {
  const player = next.players[side];
  if (side === next.firstSide) {
    next.turn += 1;
  }
  if (player.resourcesTotal < 10) {
    player.resourcesTotal += 1;
  }
  player.resourcesActive = player.resourcesTotal;
  for (const u of player.battleArea) {
    u.rested = false;
    u.apBuff = 0;
  }
  if (player.library.length > 0) {
    const drawn = player.library.shift();
    if (drawn) player.hand.push(drawn);
  } else {
    next.winner = side === 'A' ? 'B' : 'A';
  }
}
