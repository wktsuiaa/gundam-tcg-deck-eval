import type { GundamCardPrint, SandboxMatchState, SandboxSide, SandboxUnitInstance } from '@/types/gundam';
import { doesPilotLinkUnit } from '@/lib/gundam-keywords';
import type { EffectStep, TargetSelector } from '@/lib/effect-parser';
import { checkCondition, evaluateScaleMetric } from './conditions';
import {
  type ResolveTimingFn,
  applySandboxDamageReduction,
  deploySandboxTokens,
  executeDamageProofStep,
  executeExileTrashStep,
  executeForceBattleStep,
  executeLookTopStep,
} from './effect-special-steps';
import { destroyUnit } from './match-state';
import { findBattleAreaTargets, matchesCardSelector, matchesUnitSelector, type SandboxTargetBindings } from './targeting';
import { EMPTY_PARSED_EFFECTS, effectiveAp, effectiveRemainingHp } from './unit-stats';

export function resolveSteps(
  state: SandboxMatchState,
  side: SandboxSide,
  steps: EffectStep[],
  raw: string,
  sourceCard: GundamCardPrint,
  resolveTiming: ResolveTimingFn,
  selfUnit?: SandboxUnitInstance,
  targetInstanceId?: string,
  destroyedByBattle = false
): string[] {
  const notes: string[] = [];
  if (steps.length === 0) {
    notes.push(`Manual resolution required: ${raw}`);
    return notes;
  }

  const actor = state.players[side];
  const oppSide: SandboxSide = side === 'A' ? 'B' : 'A';
  const opp = state.players[oppSide];
  const targetBindings: SandboxTargetBindings = new Map();

  const resolveUnitTargets = (target: TargetSelector): { side: SandboxSide; unit: SandboxUnitInstance }[] => {
    if (target.targetRef) {
      return (targetBindings.get(target.targetRef) ?? []).filter((entry) =>
        state.players[entry.side].battleArea.some((u) => u.instanceId === entry.unit.instanceId)
      );
    }
    const legal = findBattleAreaTargets(state, side, target, selfUnit, targetBindings);
    if (legal.length === 0) return [];

    // shortcut: fall back to last unbound matching target until #14 emits bindId/targetRef across all Effect Shards.
    if (!target.bindId && !target.self && target.count !== 'ALL') {
      const legalIds = new Set(legal.map((x) => x.unit.instanceId));
      const lastLive = targetBindings.get('__last')?.filter((entry) =>
        state.players[entry.side].battleArea.some((u) => u.instanceId === entry.unit.instanceId)
      );
      if (lastLive && lastLive.length > 0 && lastLive.every((x) => legalIds.has(x.unit.instanceId))) {
        return lastLive;
      }
    }

    let chosen: { side: SandboxSide; unit: SandboxUnitInstance }[];
    if (target.count === 'ALL') {
      chosen = legal;
    } else if (typeof target.count === 'number' && target.count > 1) {
      chosen = [...legal]
        .sort((a, b) => effectiveAp(b.unit, state, b.side) - effectiveAp(a.unit, state, a.side))
        .slice(0, target.count);
    } else {
      const explicit = targetInstanceId ? legal.find((x) => x.unit.instanceId === targetInstanceId) : undefined;
      chosen = [
        explicit ?? [...legal].sort((a, b) => effectiveAp(b.unit, state, b.side) - effectiveAp(a.unit, state, a.side))[0],
      ];
    }
    if (!target.self) {
      targetBindings.set(target.bindId ?? (target.count !== 'ALL' ? '__last' : '__all'), chosen);
      if (target.count === 'ALL' && !target.bindId) targetBindings.delete('__all');
    }
    return chosen;
  };

  const executeList = (stepList: EffectStep[]) => {
    for (const step of stepList) {
      switch (step.action) {
      case 'DRAW': {
        const factor = evaluateScaleMetric(step.scaleBy, state, side, selfUnit);
        if (factor === null) {
          notes.push(`Manual resolution required: ${raw}`);
          break;
        }
        const total = step.count * factor;
        for (let i = 0; i < total && actor.library.length > 0; i++) {
          const drawn = actor.library.shift();
          if (drawn) {
            actor.hand.push(drawn);
            notes.push(`drew ${drawn.name}`);
          }
        }
        break;
      }
      case 'DISCARD': {
        for (let i = 0; i < step.count && actor.hand.length > 0; i++) {
          const discarded = actor.hand.pop();
          if (discarded) {
            actor.trash.push(discarded);
            notes.push(`discarded ${discarded.name}`);
          }
        }
        break;
      }
      case 'ADD_SHIELD_TO_HAND': {
        if (actor.shields > 0) {
          actor.shields -= 1;
          const cardFromLib = actor.library.shift();
          if (cardFromLib) actor.hand.push(cardFromLib);
          notes.push('added 1 Shield to hand');
        }
        break;
      }
      case 'ADD_RESOURCE': {
        for (let i = 0; i < step.count && actor.resourcesTotal < 10; i++) {
          actor.resourcesTotal += 1;
          if (!step.rested) actor.resourcesActive += 1;
          notes.push(step.ex ? '+1 EX Resource' : '+1 Resource');
        }
        break;
      }
      case 'DEPLOY_TOKEN': {
        const cloneUnit = step.cloneTarget ? resolveUnitTargets(step.cloneTarget)[0]?.unit : undefined;
        deploySandboxTokens(state, actor, sourceCard, step, notes, { cloneUnit });
        break;
      }
      case 'DEPLOY_FROM_TRASH': {
        if (actor.battleArea.length >= 6) break;
        const idx = actor.trash.findIndex((c) => matchesCardSelector(c, step.target, selfUnit, 'TRASH', targetBindings));
        if (idx === -1) break;
        const candidate = actor.trash[idx];
        const payCost = step.free ? 0 : candidate.cost ?? 0;
        if (!step.free && actor.resourcesActive < payCost) break;
        actor.resourcesActive -= payCost;
        actor.trash.splice(idx, 1);
        const deployed: SandboxUnitInstance = {
          instanceId: `unit-${side}-${state.turn}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          card: candidate,
          pairedPilot: null,
          isLinked: false,
          rested: Boolean(step.rested),
          damage: 0,
          apBuff: 0,
          summonedTurn: state.turn,
          deployedFromZone: 'trash',
        };
        actor.battleArea.push(deployed);
        notes.push(`deployed ${candidate.name} from trash`);
        // shortcut: chained DEPLOY targets auto-pick highest-AP enemy instead of opening a second prompt
        notes.push(...resolveTiming(state, side, candidate, 'DEPLOY', deployed, targetInstanceId));
        break;
      }
      case 'ADD_FROM_TRASH_TO_HAND': {
        const idx = actor.trash.findIndex((c) => matchesCardSelector(c, step.target, selfUnit, 'TRASH', targetBindings));
        if (idx !== -1) {
          const [card] = actor.trash.splice(idx, 1);
          actor.hand.push(card);
          notes.push(`recovered ${card.name} from trash`);
        }
        break;
      }
      case 'PAIR_SELF_FROM_TRASH': {
        const trashIdx = actor.trash.findIndex((c) => c.printId === sourceCard.printId);
        if (trashIdx === -1) break;
        const unit = actor.battleArea.find((u) => !u.pairedPilot && matchesUnitSelector(u, step.target, selfUnit, state, side));
        if (!unit) break;
        const [pairedCard] = actor.trash.splice(trashIdx, 1);
        unit.pairedPilot = pairedCard;
        unit.isLinked = doesPilotLinkUnit(pairedCard, unit.card);
        notes.push(`paired ${pairedCard.name} from trash onto ${unit.card.name}`);
        break;
      }
      case 'DESTROY':
      case 'DEAL_DAMAGE':
      case 'MODIFY_AP':
      case 'REST':
      case 'SET_ACTIVE':
      case 'BOUNCE':
      case 'RECOVER_HP': {
        if (step.action === 'SET_ACTIVE' && step.target.cardType === 'RESOURCE') {
          const count = step.target.countRef === 'ENEMY_PLAYERS' ? 1 : typeof step.target.count === 'number' ? step.target.count : 1;
          const resOwner = step.target.owner === 'ENEMY' ? opp : actor;
          const added = Math.min(count, Math.max(0, resOwner.resourcesTotal - resOwner.resourcesActive));
          resOwner.resourcesActive += added;
          if (added > 0) notes.push(`set ${added} Resource active`);
          break;
        }
        if (step.action === 'DEAL_DAMAGE' && step.target.cardType === 'SHIELD') {
          if (opp.base) {
            opp.baseDamage += step.amount;
            if (opp.baseDamage >= (opp.base.hp ?? 5)) {
              opp.trash.push(opp.base);
              opp.base = null;
              opp.baseDamage = 0;
              notes.push('destroyed enemy Base with damage');
            } else {
              notes.push(`dealt ${step.amount} damage to enemy Base`);
            }
          } else if (opp.shields > 0) {
            opp.shields = Math.max(0, opp.shields - 1);
            notes.push('destroyed 1 enemy Shield');
          }
          break;
        }
        const chosen = resolveUnitTargets(step.target);
        if (chosen.length === 0) break;

        for (const entry of chosen) {
          if (step.action === 'DESTROY') {
            destroyUnit(state, entry.side, entry.unit.instanceId);
            notes.push(`destroyed ${entry.unit.card.name}`);
          } else if (step.action === 'DEAL_DAMAGE') {
            const factor = evaluateScaleMetric(step.scaleBy, state, side, selfUnit);
            if (factor === null) {
              notes.push(`Manual resolution required: ${raw}`);
              break;
            }
            const rawDmg = step.amount * factor;
            const dmg = applySandboxDamageReduction(entry.unit, rawDmg, 'EFFECT');
            entry.unit.damage += dmg;
            notes.push(`dealt ${dmg} damage to ${entry.unit.card.name}`);
            if (effectiveRemainingHp(entry.unit, state, entry.side) <= 0) {
              destroyUnit(state, entry.side, entry.unit.instanceId, false);
              notes.push(`${entry.unit.card.name} destroyed`);
              if (entry.side !== side) {
                const atkUnit = state.attackingUnitId
                  ? actor.battleArea.find((u) => u.instanceId === state.attackingUnitId)
                  : undefined;
                if (selfUnit && actor.battleArea.some((u) => u.instanceId === selfUnit.instanceId)) {
                  notes.push(...resolveTiming(state, side, selfUnit.card, 'WHEN_DESTROY_BY_BATTLE', selfUnit, undefined, false, 'UNIT'));
                  if (selfUnit.pairedPilot) {
                    notes.push(...resolveTiming(state, side, selfUnit.pairedPilot, 'WHEN_DESTROY_BY_BATTLE', selfUnit, undefined, false, 'UNIT'));
                  }
                }
                if (atkUnit && atkUnit.instanceId !== selfUnit?.instanceId) {
                  notes.push(...resolveTiming(state, side, atkUnit.card, 'WHEN_DESTROY_BY_BATTLE', atkUnit, undefined, false, 'UNIT'));
                  if (atkUnit.pairedPilot) {
                    notes.push(...resolveTiming(state, side, atkUnit.pairedPilot, 'WHEN_DESTROY_BY_BATTLE', atkUnit, undefined, false, 'UNIT'));
                  }
                }
              }
            }
          } else if (step.action === 'MODIFY_AP') {
            const factor = evaluateScaleMetric(step.scaleBy, state, side, selfUnit);
            if (factor === null) {
              notes.push(`Manual resolution required: ${raw}`);
              break;
            }
            const delta = step.delta * factor;
            entry.unit.apBuff += delta;
            notes.push(`${delta >= 0 ? '+' : ''}${delta} AP to ${entry.unit.card.name}`);
          } else if (step.action === 'REST' && !entry.unit.rested) {
            entry.unit.rested = true;
            notes.push(`rested ${entry.unit.card.name}`);
          } else if (step.action === 'SET_ACTIVE' && entry.unit.rested) {
            entry.unit.rested = false;
            notes.push(`set ${entry.unit.card.name} active`);
          } else if (step.action === 'BOUNCE') {
            const owner = state.players[entry.side];
            const idx = owner.battleArea.findIndex((u) => u.instanceId === entry.unit.instanceId);
            if (idx !== -1) {
              const [bounced] = owner.battleArea.splice(idx, 1);
              owner.hand.push(bounced.card);
              if (bounced.pairedPilot) owner.hand.push(bounced.pairedPilot);
              notes.push(`bounced ${bounced.card.name} to hand`);
            }
          } else if (step.action === 'RECOVER_HP' && entry.unit.damage > 0) {
            entry.unit.damage = Math.max(0, entry.unit.damage - step.amount);
            notes.push(`repaired ${entry.unit.card.name} +${step.amount} HP`);
          }
        }
        break;
      }
      case 'GRANT_KEYWORD': {
        const chosen = resolveUnitTargets(step.target);
        if (chosen.length === 0) break;
        const factor = evaluateScaleMetric(step.scaleBy, state, side, selfUnit) ?? 1;
        const expiresTurn = step.duration === 'NEXT_TURN' ? state.turn + 1 : state.turn;
        for (const entry of chosen) {
          entry.unit.temporaryKeywords = entry.unit.temporaryKeywords ?? [];
          entry.unit.temporaryKeywords.push({
            name: step.keyword.name,
            value: step.keyword.value !== null ? step.keyword.value * factor : null,
            expiresTurn,
          });
          notes.push(`granted <${step.keyword.name}> to ${entry.unit.card.name}`);
        }
        break;
      }
      case 'DAMAGE_PROOF': {
        executeDamageProofStep(side, actor, step, selfUnit, resolveUnitTargets, notes);
        break;
      }
      case 'GRANT_CLAUSE': {
        const chosen = resolveUnitTargets(step.target);
        const duration = step.duration ?? 'THIS_TURN';
        for (const entry of chosen) {
          entry.unit.grantedClauses = entry.unit.grantedClauses ?? [];
          entry.unit.grantedClauses.push({ clause: step.clause, duration });
          notes.push(`granted clause to ${entry.unit.card.name}`);
        }
        break;
      }
      case 'FORCE_BATTLE_DAMAGE_STEP': {
        executeForceBattleStep(state, step, resolveUnitTargets, resolveTiming, notes);
        break;
      }
      case 'EXILE': {
        executeExileTrashStep(step.target.owner === 'ENEMY' ? opp : actor, step.target, selfUnit, notes, targetBindings);
        break;
      }
      case 'CHOOSE_TARGETS': {
        const used = new Set<string>();
        for (const t of step.targets) {
          if (t.zone === 'TRASH' || t.zone === 'HAND') {
            const zone = t.zone;
            const ownerP = t.owner === 'ENEMY' ? opp : actor;
            const pool = zone === 'HAND' ? ownerP.hand : ownerP.trash;
            const count = pool.filter((c) => matchesCardSelector(c, t, selfUnit, zone, targetBindings)).length;
            const req = t.count === 'ALL' ? count : t.count === 'UP_TO' ? 0 : typeof t.count === 'number' ? t.count : 1;
            if (count < req) break;
            continue;
          }
          if (t.targetRef) {
            const live = (targetBindings.get(t.targetRef) ?? []).filter((e) =>
              state.players[e.side].battleArea.some((u) => u.instanceId === e.unit.instanceId)
            );
            if (live.length === 0) break;
            if (t.bindId) targetBindings.set(t.bindId, live);
            continue;
          }
          if (
            t.cardType === 'BASE' ||
            t.cardType === 'RESOURCE' ||
            t.cardType === 'EX_RESOURCE' ||
            t.cardType === 'SHIELD' ||
            (!t.cardType && !t.cardTypes?.length)
          ) {
            continue;
          }
          const legal = findBattleAreaTargets(state, side, t, selfUnit, targetBindings).filter(
            (e) => !used.has(e.unit.instanceId)
          );
          const req = t.count === 'ALL' ? legal.length : t.count === 'UP_TO' ? 0 : typeof t.count === 'number' ? t.count : 1;
          if (legal.length < req) break;
          const explicit = targetInstanceId ? legal.find((x) => x.unit.instanceId === targetInstanceId) : undefined;
          const ordered = [...legal].sort((a, b) => effectiveAp(b.unit, state, b.side) - effectiveAp(a.unit, state, a.side));
          const picked =
            t.count === 'ALL'
              ? legal
              : req === 1 && explicit
              ? [explicit]
              : ordered.slice(0, t.count === 'UP_TO' ? Math.min(t.maxCount ?? 1, ordered.length) : req);
          for (const p of picked) used.add(p.unit.instanceId);
          if (t.bindId) targetBindings.set(t.bindId, picked);
          else if (step.targets.length === 1) targetBindings.set('__last', picked);
        }
        break;
      }
      case 'PAIR_CARD': {
        const pool = step.fromZone === 'HAND' ? actor.hand : step.fromZone === 'TRASH' ? actor.trash : actor.library;
        const pIdx = pool.findIndex((c) =>
          step.pilotFilter
            ? matchesCardSelector(c, step.pilotFilter, selfUnit, step.fromZone, targetBindings)
            : c.type === 'PILOT'
        );
        const unit = resolveUnitTargets(step.target).find((e) => e.side === side && !e.unit.pairedPilot)?.unit;
        if (pIdx === -1 || !unit) break;
        const [pilotCard] = pool.splice(pIdx, 1);
        unit.pairedPilot = pilotCard;
        unit.isLinked = doesPilotLinkUnit(pilotCard, unit.card);
        notes.push(`paired ${pilotCard.name} from ${step.fromZone.toLowerCase()} onto ${unit.card.name}`);
        notes.push(...resolveTiming(state, side, unit.card, 'WHEN_PAIRED', unit));
        if (unit.isLinked) notes.push(...resolveTiming(state, side, unit.card, 'WHEN_LINKED', unit));
        break;
      }
      case 'ACTIVATE_PAIRED_EFFECT': {
        const targets = resolveUnitTargets(step.target);
        for (const entry of targets) {
          const pilot = entry.unit.pairedPilot;
          if (!pilot) continue;
          const parsed = pilot.compiledEffect ?? EMPTY_PARSED_EFFECTS;
          const matching = parsed.abilities.filter(
            (ab) => ab.kind === 'EFFECT_CLAUSE' && ab.timings.includes(step.timing)
          );
          const seenGroups = new Set<string>();
          for (const ab of matching) {
            if (ab.kind !== 'EFFECT_CLAUSE') continue;
            if (ab.modalGroup && seenGroups.has(ab.modalGroup)) continue;
            if (ab.modalGroup) seenGroups.add(ab.modalGroup);
            if (!checkCondition(ab.condition, state, entry.side, entry.unit, destroyedByBattle, undefined, targetBindings)) continue;
            notes.push(...resolveSteps(state, entry.side, ab.steps, ab.raw, pilot, resolveTiming, entry.unit, targetInstanceId, destroyedByBattle));
          }
        }
        break;
      }
      case 'IF_CONDITION': {
        const unsimulatedSub = { hit: false };
        if (checkCondition(step.condition, state, side, selfUnit, destroyedByBattle, unsimulatedSub, targetBindings)) {
          executeList(step.thenSteps);
        } else if (unsimulatedSub.hit) {
          notes.push(`Manual resolution required: ${raw}`);
        } else if (step.elseSteps) {
          executeList(step.elseSteps);
        }
        break;
      }
      case 'LOOK_TOP': {
        executeLookTopStep(actor, step, selfUnit, notes, targetBindings);
        break;
      }
      case 'ADD_SELF_TO_HAND':
      case 'DEPLOY_SELF':
      case 'FREEZE':
      case 'CANT_ATTACK':
      case 'ALLOW_ATTACK_ACTIVE':
      case 'CAN_ATTACK_DEPLOY_TURN':
      case 'COST_REDUCTION':
      case 'RETURN_TO_DECK':
      case 'GRANT_PILOT_MODE':
      case 'NAME_ALIAS':
        break;
      default:
        notes.push(`Manual resolution required: ${raw}`);
      }
    }
  };

  executeList(steps);
  return notes;
}
