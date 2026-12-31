import type { GundamCardPrint, SandboxMatchState, SandboxMoveSuggestion, SandboxPlayerState, SandboxSide, SandboxUnitInstance } from '@/types/gundam';
import { doesPilotLinkUnit } from '@/lib/gundam-keywords';
import type { AbilityAst } from '@/lib/cfg-parser';
import { checkCondition } from './conditions';
import {
  applySandboxDamageReduction,
  canPayActivationCost,
  expireSandboxDurationModifiers,
  payActivationCost,
  resolveAbility,
  resolveClausesForTiming,
  resolveStartOfTurn,
} from './effects';
import { cloneState, destroyUnit } from './match-state';
import { findBattleAreaTargets, matchesCardSelector, matchesUnitSelector } from './targeting';
import { EMPTY_PARSED_EFFECTS, effectiveAp, effectiveRemainingHp, unitHasKeyword, unitHasProhibition, unitKeywordValue } from './unit-stats';

export function effectivePlayCost(card: GundamCardPrint, state?: SandboxMatchState, side?: SandboxSide): number {
  let cost = card.cost ?? 0;
  if (!state || !side) return Math.max(0, cost);
  const parsed = card.compiledEffect ?? EMPTY_PARSED_EFFECTS;
  for (const ab of parsed.abilities) {
    if (ab.kind !== 'CONTINUOUS_MODIFIER' || ab.layer !== 3 || ab.modifier.type !== 'COST_REDUCTION') continue;
    if (ab.activeIn !== 'HAND' && ab.activeIn !== 'ANY') continue;
    if (!checkCondition(ab.condition, state, side)) continue;
    let factor = 1;
    if (ab.modifier.perTarget) {
      const f = ab.modifier.perTarget.metric === 'BOARD_UNIT_COUNT'
        ? state.players[ab.modifier.perTarget.owner === 'ENEMY' ? (side === 'A' ? 'B' : 'A') : side].battleArea.filter((u) => {
            if (ab.modifier.type !== 'COST_REDUCTION' || !ab.modifier.perTarget?.traits?.length) return true;
            return ab.modifier.perTarget.traits.some((tr) => u.card.traits.some((t) => t.toLowerCase() === tr.toLowerCase()));
          }).length
        : 1;
      factor = f;
    }
    cost -= ab.modifier.amount * factor;
  }
  return Math.max(0, cost);
}

export function canPayCard(
  player: SandboxPlayerState,
  card: GundamCardPrint,
  state?: SandboxMatchState,
  side?: SandboxSide
): boolean {
  const lvReq = card.lv ?? 1;
  const costReq = effectivePlayCost(card, state, side);
  return player.resourcesTotal >= lvReq && player.resourcesActive >= costReq;
}

function hasDeployTurnAttack(
  unit: SandboxUnitInstance,
  state?: SandboxMatchState,
  side?: SandboxSide,
  targetUnit?: SandboxUnitInstance
): boolean {
  if (!state || !side) return false;
  const oppSide: SandboxSide = side === 'A' ? 'B' : 'A';
  const cards = unit.pairedPilot ? [unit.card, unit.pairedPilot] : [unit.card];
  for (const c of cards) {
    const parsed = c.compiledEffect ?? EMPTY_PARSED_EFFECTS;
    for (const ab of parsed.abilities) {
      if (ab.kind !== 'CONTINUOUS_MODIFIER' || ab.layer !== 2) continue;
      if (ab.modifier.type !== 'CAN_ATTACK_DEPLOY_TURN' || !ab.modifier.target.self) continue;
      if (ab.requiresPair && !unit.pairedPilot) continue;
      if (ab.requiresLink && !unit.isLinked) continue;
      if (!checkCondition(ab.condition, state, side, unit)) continue;
      const filter = ab.modifier.defenderFilter;
      if (!filter) return true;
      if (targetUnit && matchesUnitSelector(targetUnit, filter, unit, state, oppSide)) return true;
    }
  }
  return false;
}

export function canUnitAttack(
  unit: SandboxUnitInstance,
  currentTurn: number,
  state?: SandboxMatchState,
  side?: SandboxSide,
  targetUnit?: SandboxUnitInstance
): boolean {
  if (unit.rested || effectiveAp(unit, state, side) <= 0) return false;
  if (unit.summonedTurn === currentTurn && !unit.isLinked && !hasDeployTurnAttack(unit, state, side, targetUnit)) {
    return false;
  }
  if (unitHasProhibition(unit, 'CANT_ATTACK', state, side)) return false;
  return true;
}

function findActivateMainAbility(card: GundamCardPrint, clauseIndex?: number): AbilityAst | undefined {
  const parsed = card.compiledEffect ?? EMPTY_PARSED_EFFECTS;
  if (clauseIndex !== undefined) {
    return parsed.abilities.find((ab) => ab.clauseIndex === clauseIndex) ?? parsed.abilities[clauseIndex];
  }
  return parsed.abilities.find(
    (ab) => (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK') && ab.timings.includes('ACTIVATE_MAIN')
  );
}

export function canActivateUnitMain(state: SandboxMatchState, side: SandboxSide, unit: SandboxUnitInstance): boolean {
  const player = state.players[side];
  const ab = findActivateMainAbility(unit.card);
  if (!ab || (ab.kind !== 'EFFECT_CLAUSE' && ab.kind !== 'CUSTOM_HOOK')) return false;
  const oncePerTurn = ab.kind === 'EFFECT_CLAUSE' ? ab.oncePerTurn : ab.hookId === 'ST01-015#2';
  if (oncePerTurn && unit.activatedMainTurn === state.turn) return false;
  if (!canPayActivationCost(player, ab.cost, unit, state, side)) return false;
  if (ab.kind === 'EFFECT_CLAUSE' && !checkCondition(ab.condition, state, side, unit)) return false;

  const freesSlot = Boolean(ab.cost?.returnSelfToDeckBottom || ab.cost?.destroySelf);
  for (const step of ab.steps) {
    if (step.action === 'CHOOSE_TARGETS' && !step.optional) {
      for (const t of step.targets) {
        if (t.zone === 'TRASH' || t.zone === 'HAND') {
          const zone = t.zone;
          const pool = zone === 'HAND' ? player.hand : player.trash;
          if (!pool.some((c) => matchesCardSelector(c, t, unit, zone))) return false;
        } else if (t.cardType === 'BASE') {
          // shortcut: sandbox does not track Base rest state, so only presence is checked; upgrade when SandboxPlayerState models it.
          if (!player.base) return false;
        } else if (t.cardType === 'RESOURCE') {
          if (player.resourcesTotal === 0) return false;
        } else if (t.cardType === 'EX_RESOURCE') {
          // shortcut: sandbox does not model EX Resources separately; treat as satisfiable.
          continue;
        } else if (t.cardType === 'SHIELD') {
          if (player.shields === 0) return false;
        } else if (!t.cardType && !t.cardTypes?.length) {
          continue;
        } else if (t.count !== 'ALL' && t.count !== 'UP_TO' && !t.self && !t.targetRef) {
          if (findBattleAreaTargets(state, side, t, unit).length === 0) return false;
        }
      }
    } else if (step.action === 'DEPLOY_FROM_TRASH') {
      if (player.battleArea.length - (freesSlot ? 1 : 0) >= 6) return false;
      const resAfterCost = player.resourcesActive - (ab.cost?.resourceCost ?? 0);
      const hasValid = player.trash.some(
        (c) => matchesCardSelector(c, step.target, unit, 'TRASH') && (step.free || resAfterCost >= (c.cost ?? 0))
      );
      if (!hasValid) return false;
    } else if (step.action === 'ADD_FROM_TRASH_TO_HAND') {
      if (!player.trash.some((c) => matchesCardSelector(c, step.target, unit, 'TRASH'))) return false;
    } else if (
      (step.action === 'DESTROY' || step.action === 'BOUNCE' || step.action === 'REST' || step.action === 'FREEZE' || step.action === 'DEAL_DAMAGE' || step.action === 'MODIFY_AP') &&
      (step.target.cardType === 'UNIT' || step.target.cardTypes?.includes('UNIT')) &&
      step.target.count !== 'ALL' &&
      step.target.count !== 'UP_TO' &&
      !step.target.self &&
      !step.target.targetRef
    ) {
      if (findBattleAreaTargets(state, side, step.target, unit).length === 0) return false;
    }
  }
  return true;
}

export function canActivateBaseMain(state: SandboxMatchState, side: SandboxSide): boolean {
  const player = state.players[side];
  if (!player.base) return false;
  const ab = findActivateMainAbility(player.base);
  if (!ab || (ab.kind !== 'EFFECT_CLAUSE' && ab.kind !== 'CUSTOM_HOOK')) return false;
  const oncePerTurn = ab.kind === 'EFFECT_CLAUSE' ? ab.oncePerTurn : ab.hookId === 'ST01-015#2';
  if (oncePerTurn && player.activatedBaseMainTurn === state.turn) return false;
  if (!canPayActivationCost(player, ab.cost, undefined, state, side)) return false;
  if (ab.kind === 'EFFECT_CLAUSE' && !checkCondition(ab.condition, state, side)) return false;
  return true;
}

export function applySandboxMove(
  state: SandboxMatchState,
  move: SandboxMoveSuggestion
): SandboxMatchState {
  if (state.winner) return state;

  const next = cloneState(state);
  const side = next.activeSide;
  const oppSide: SandboxSide = side === 'A' ? 'B' : 'A';
  const player = next.players[side];
  const opponent = next.players[oppSide];
  let summary = move.title;

  if (move.actionType === 'DEPLOY_UNIT' && move.card) {
    const handIdx = player.hand.findIndex((c) => c.printId === move.card!.printId);
    if (handIdx !== -1 && canPayCard(player, move.card, next, side) && player.battleArea.length < 6) {
      const [card] = player.hand.splice(handIdx, 1);
      player.resourcesActive -= effectivePlayCost(card, next, side);
      const instance: SandboxUnitInstance = {
        instanceId: `unit-${side}-${next.turn}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        card,
        pairedPilot: null,
        isLinked: false,
        rested: false,
        damage: 0,
        apBuff: 0,
        summonedTurn: next.turn,
        deployedFromZone: 'hand',
      };
      player.battleArea.push(instance);
      const effNotes = resolveClausesForTiming(next, side, card, 'DEPLOY', instance, move.targetInstanceId);
      summary = `Deployed ${card.name} (${card.apRaw}/${card.hpRaw}, C${card.cost ?? 0})${
        effNotes.length > 0 ? ` — ${effNotes.join(', ')}` : ''
      }.`;
    }
  } else if (move.actionType === 'PAIR_PILOT' && move.card && move.unitInstanceId) {
    const handIdx = player.hand.findIndex((c) => c.printId === move.card!.printId);
    const unit = player.battleArea.find((u) => u.instanceId === move.unitInstanceId);
    if (
      handIdx !== -1 &&
      unit &&
      !unit.pairedPilot &&
      !unitHasProhibition(unit, 'CANT_BE_PAIRED', next, side) &&
      canPayCard(player, move.card, next, side)
    ) {
      const [pilot] = player.hand.splice(handIdx, 1);
      player.resourcesActive -= effectivePlayCost(pilot, next, side);
      unit.pairedPilot = pilot;
      unit.isLinked = doesPilotLinkUnit(pilot, unit.card);
      const effNotes = [
        ...resolveClausesForTiming(next, side, pilot, 'WHEN_PAIRED', unit, move.targetInstanceId),
        ...resolveClausesForTiming(next, side, unit.card, 'WHEN_PAIRED', unit, move.targetInstanceId),
        ...(unit.isLinked
          ? [
              ...resolveClausesForTiming(next, side, pilot, 'WHEN_LINKED', unit, move.targetInstanceId),
              ...resolveClausesForTiming(next, side, unit.card, 'WHEN_LINKED', unit, move.targetInstanceId),
            ]
          : []),
      ];
      summary = `${unit.isLinked ? 'Linked' : 'Paired'} ${pilot.name} onto ${unit.card.name} (${effectiveAp(
        unit,
        next,
        side
      )}/${effectiveRemainingHp(unit, next, side)})${effNotes.length > 0 ? ` — ${effNotes.join(', ')}` : ''}.`;
    }
  } else if (move.actionType === 'DEPLOY_BASE' && move.card) {
    const handIdx = player.hand.findIndex((c) => c.printId === move.card!.printId);
    if (handIdx !== -1 && canPayCard(player, move.card, next, side)) {
      const [baseCard] = player.hand.splice(handIdx, 1);
      player.resourcesActive -= effectivePlayCost(baseCard, next, side);
      if (player.base) player.trash.push(player.base);
      player.base = baseCard;
      player.baseDamage = 0;
      player.activatedBaseMainTurn = undefined;
      const effNotes = resolveClausesForTiming(next, side, baseCard, 'DEPLOY', undefined, move.targetInstanceId);
      summary = `Deployed Base ${baseCard.name} (HP ${baseCard.hp ?? 5})${
        effNotes.length > 0 ? ` — ${effNotes.join(', ')}` : ''
      }.`;
    }
  } else if (move.actionType === 'PLAY_COMMAND' && move.card) {
    const handIdx = player.hand.findIndex((c) => c.printId === move.card!.printId);
    if (handIdx !== -1 && canPayCard(player, move.card, next, side)) {
      const [cmd] = player.hand.splice(handIdx, 1);
      player.resourcesActive -= effectivePlayCost(cmd, next, side);
      player.trash.push(cmd);
      const effNotes = resolveClausesForTiming(next, side, cmd, 'MAIN', undefined, move.targetInstanceId);
      summary = `Played Command ${cmd.name}${effNotes.length > 0 ? ` — ${effNotes.join(', ')}` : ''}.`;
    }
  } else if (move.actionType === 'ACTIVATE_MAIN') {
    if (move.unitInstanceId === 'BASE' || !move.unitInstanceId) {
      if (player.base && canActivateBaseMain(next, side)) {
        const ab = findActivateMainAbility(player.base);
        if (ab && (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK')) {
          player.activatedBaseMainTurn = next.turn;
          payActivationCost(next, side, ab.cost, undefined, move.targetInstanceId);
          const effNotes = resolveAbility(next, side, ab, player.base, undefined, move.targetInstanceId);
          summary = `Activated Base ${player.base.name}${effNotes.length > 0 ? ` — ${effNotes.join(', ')}` : ''}.`;
        }
      }
    } else {
      const unit = player.battleArea.find((u) => u.instanceId === move.unitInstanceId);
      if (unit && canActivateUnitMain(next, side, unit)) {
        const ab = findActivateMainAbility(unit.card);
        if (ab && (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK')) {
          unit.activatedMainTurn = next.turn;
          payActivationCost(next, side, ab.cost, unit, move.targetInstanceId);
          const effNotes = resolveAbility(next, side, ab, unit.card, unit, move.targetInstanceId);
          summary = `Activated ${unit.card.name}${effNotes.length > 0 ? ` — ${effNotes.join(', ')}` : ''}.`;
        }
      }
    }
  } else if (move.actionType === 'ATTACK_SHIELD' && move.unitInstanceId) {
    const attacker = player.battleArea.find((u) => u.instanceId === move.unitInstanceId);
    if (
      attacker &&
      canUnitAttack(attacker, next.turn, next, side) &&
      !unitHasProhibition(attacker, 'CANT_CHOOSE_ENEMY_PLAYER', next, side)
    ) {
      attacker.rested = true;
      next.attackingUnitId = attacker.instanceId;
      next.attackingTargetKind = 'ENEMY_PLAYER';
      const combatNotes: string[] = [];
      combatNotes.push(...resolveClausesForTiming(next, side, attacker.card, 'ATTACK', attacker, move.targetInstanceId));
      if (attacker.pairedPilot) {
        combatNotes.push(...resolveClausesForTiming(next, side, attacker.pairedPilot, 'ATTACK', attacker, move.targetInstanceId));
      }

      const highManeuver = unitHasKeyword(attacker, 'High-Maneuver', next, side);
      const blocker = !highManeuver
        ? opponent.battleArea.find(
            (u) =>
              !u.rested &&
              unitHasKeyword(u, 'Blocker', next, oppSide) &&
              !unitHasProhibition(u, 'CANT_ACTIVATE_BLOCKER', next, oppSide) &&
              !unitHasProhibition(u, 'CANT_BLOCK', next, oppSide)
          )
        : undefined;

      if (blocker) {
        blocker.rested = true;
        next.attackingTargetKind = blocker.damage > 0 ? 'DAMAGED_ENEMY_UNIT' : 'ENEMY_UNIT';
        combatNotes.push(...resolveClausesForTiming(next, oppSide, blocker.card, 'WHEN_ATTACKED', blocker));
        if (blocker.pairedPilot) {
          combatNotes.push(...resolveClausesForTiming(next, oppSide, blocker.pairedPilot, 'WHEN_ATTACKED', blocker));
        }

        const atkAp = effectiveAp(attacker, next, side);
        const blkAp = effectiveAp(blocker, next, oppSide);
        const firstStrike = unitHasKeyword(attacker, 'First Strike', next, side);

        blocker.damage += applySandboxDamageReduction(blocker, atkAp, 'BATTLE');
        const blkDied = effectiveRemainingHp(blocker, next, oppSide) <= 0;
        if (blkDied) {
          destroyUnit(next, oppSide, blocker.instanceId, true);
          if (attacker.pairedPilot) player.pairedUnitDestroyedEnemyByBattleThisTurn = true;
          combatNotes.push(
            ...resolveClausesForTiming(next, side, attacker.card, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'UNIT')
          );
          if (attacker.pairedPilot) {
            combatNotes.push(
              ...resolveClausesForTiming(next, side, attacker.pairedPilot, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'UNIT')
            );
          }
          if (unitHasKeyword(attacker, 'Breach', next, side) && opponent.shields > 0) {
            opponent.shields = Math.max(0, opponent.shields - 1);
          }
        }
        if (!(firstStrike && blkDied)) {
          attacker.damage += applySandboxDamageReduction(attacker, blkAp, 'BATTLE');
          if (effectiveRemainingHp(attacker, next, side) <= 0) {
            destroyUnit(next, side, attacker.instanceId, true);
            if (blocker.pairedPilot) opponent.pairedUnitDestroyedEnemyByBattleThisTurn = true;
            combatNotes.push(
              ...resolveClausesForTiming(next, oppSide, blocker.card, 'WHEN_DESTROY_BY_BATTLE', blocker, undefined, true, 'UNIT')
            );
          }
        }
        summary = `${attacker.card.name} attacked Shields, intercepted by <Blocker> ${blocker.card.name}${
          combatNotes.length > 0 ? ` — ${combatNotes.join(', ')}` : ''
        }.`;
      } else if (opponent.base) {
        const atkAp = effectiveAp(attacker, next, side);
        const baseMax = opponent.base.hp ?? 5;
        opponent.baseDamage += atkAp;
        if (opponent.baseDamage >= baseMax) {
          const destroyedName = opponent.base.name;
          opponent.trash.push(opponent.base);
          opponent.base = null;
          opponent.baseDamage = 0;
          combatNotes.push(
            ...resolveClausesForTiming(next, side, attacker.card, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'BASE')
          );
          if (attacker.pairedPilot) {
            combatNotes.push(
              ...resolveClausesForTiming(next, side, attacker.pairedPilot, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'BASE')
            );
          }
          summary = `${attacker.card.name} destroyed Base ${destroyedName}!${
            combatNotes.length > 0 ? ` — ${combatNotes.join(', ')}` : ''
          }`;
        } else {
          summary = `${attacker.card.name} dealt ${atkAp} damage to Base ${opponent.base.name}${
            combatNotes.length > 0 ? ` — ${combatNotes.join(', ')}` : ''
          }.`;
        }
      } else if (opponent.shields > 0) {
        const shieldHit = unitHasKeyword(attacker, 'Suppression', next, side) ? 2 : 1;
        opponent.shields = Math.max(0, opponent.shields - shieldHit);
        combatNotes.push(
          ...resolveClausesForTiming(next, side, attacker.card, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'SHIELD')
        );
        if (attacker.pairedPilot) {
          combatNotes.push(
            ...resolveClausesForTiming(next, side, attacker.pairedPilot, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'SHIELD')
          );
        }
        summary = `${attacker.card.name} (${effectiveAp(attacker, next, side)} AP) broke ${shieldHit} Shield(s) (${opponent.shields} left)${
          combatNotes.length > 0 ? ` — ${combatNotes.join(', ')}` : ''
        }.`;
      } else {
        next.winner = side;
        summary = `${attacker.card.name} landed a direct lethal hit with 0 Shields remaining — Side ${side} wins!`;
      }
      next.attackingUnitId = undefined;
      next.attackingTargetKind = undefined;
      expireSandboxDurationModifiers(next, 'THIS_BATTLE');
    }
  } else if (move.actionType === 'ATTACK_UNIT' && move.unitInstanceId && move.targetInstanceId) {
    const attacker = player.battleArea.find((u) => u.instanceId === move.unitInstanceId);
    const defender = opponent.battleArea.find((u) => u.instanceId === move.targetInstanceId);
    if (attacker && defender && canUnitAttack(attacker, next.turn, next, side, defender) && defender.rested) {
      attacker.rested = true;
      next.attackingUnitId = attacker.instanceId;
      next.attackingTargetKind = defender.damage > 0 ? 'DAMAGED_ENEMY_UNIT' : 'ENEMY_UNIT';
      const combatNotes: string[] = [];
      combatNotes.push(...resolveClausesForTiming(next, side, attacker.card, 'ATTACK', attacker, defender.instanceId));
      if (attacker.pairedPilot) {
        combatNotes.push(...resolveClausesForTiming(next, side, attacker.pairedPilot, 'ATTACK', attacker, defender.instanceId));
      }
      combatNotes.push(...resolveClausesForTiming(next, oppSide, defender.card, 'WHEN_ATTACKED', defender));
      if (defender.pairedPilot) {
        combatNotes.push(...resolveClausesForTiming(next, oppSide, defender.pairedPilot, 'WHEN_ATTACKED', defender));
      }

      const atkAp = effectiveAp(attacker, next, side);
      const defAp = effectiveAp(defender, next, oppSide);
      const firstStrike = unitHasKeyword(attacker, 'First Strike', next, side);

      defender.damage += applySandboxDamageReduction(defender, atkAp, 'BATTLE');
      const defDied = effectiveRemainingHp(defender, next, oppSide) <= 0;
      if (defDied) {
        destroyUnit(next, oppSide, defender.instanceId, true);
        if (attacker.pairedPilot) player.pairedUnitDestroyedEnemyByBattleThisTurn = true;
        combatNotes.push(
          ...resolveClausesForTiming(next, side, attacker.card, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'UNIT')
        );
        if (attacker.pairedPilot) {
          combatNotes.push(
            ...resolveClausesForTiming(next, side, attacker.pairedPilot, 'WHEN_DESTROY_BY_BATTLE', attacker, move.targetInstanceId, true, 'UNIT')
          );
        }
        if (unitHasKeyword(attacker, 'Breach', next, side) && opponent.shields > 0) {
          opponent.shields = Math.max(0, opponent.shields - 1);
        }
      }
      if (!(firstStrike && defDied)) {
        attacker.damage += applySandboxDamageReduction(attacker, defAp, 'BATTLE');
        if (effectiveRemainingHp(attacker, next, side) <= 0) {
          destroyUnit(next, side, attacker.instanceId, true);
          if (defender.pairedPilot) opponent.pairedUnitDestroyedEnemyByBattleThisTurn = true;
          combatNotes.push(
            ...resolveClausesForTiming(next, oppSide, defender.card, 'WHEN_DESTROY_BY_BATTLE', defender, undefined, true, 'UNIT')
          );
        }
      }
      next.attackingUnitId = undefined;
      next.attackingTargetKind = undefined;
      expireSandboxDurationModifiers(next, 'THIS_BATTLE');
      summary = `${attacker.card.name} battled ${defender.card.name} (${
        defDied ? 'defender destroyed' : 'damaged'
      })${combatNotes.length > 0 ? ` — ${combatNotes.join(', ')}` : ''}.`;
    }
  } else if (move.actionType === 'PASS_TURN') {
    const repaired: string[] = [];
    for (const u of player.battleArea) {
      const repairAmt = unitKeywordValue(u, 'Repair', next, side);
      if (u.damage > 0 && repairAmt !== null) {
        u.damage = Math.max(0, u.damage - repairAmt);
        repaired.push(`${u.card.name} +${repairAmt} HP`);
      }
    }
    expireSandboxDurationModifiers(next, 'THIS_TURN');
    summary = `Ended Turn ${next.turn}${repaired.length > 0 ? ` (<Repair>: ${repaired.join(', ')})` : ''}.`;
    next.lastOpponentAction = `Side ${side} ${summary}`;
    next.activeSide = oppSide;
    resolveStartOfTurn(next, oppSide);
  }

  if (move.actionType !== 'PASS_TURN') {
    next.lastOpponentAction = `Side ${side}: ${summary}`;
  }

  next.log = [
    {
      id: `log-${next.turn}-${next.log.length}-${Date.now()}`,
      turn: state.turn,
      side,
      summary,
    },
    ...next.log.slice(0, 39),
  ];

  return next;
}
