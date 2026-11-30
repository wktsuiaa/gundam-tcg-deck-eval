import type { GundamCardPrint } from '../../types/gundam.ts';
import type { CustomHookAst, EffectClauseAst } from '../cfg-parser.ts';
import { type EffectStep, type TargetSelector } from '../effect-parser.ts';
import { evaluateCondition } from './conditions';
import { evaluateUnitEffectiveState } from './effective-state';
import {
  applyDamageProofOnUnits,
  buildTokenCardPrint,
  deploySt01015Token,
  executeExileTrashStep,
  resolveTargetSide,
  selectorCacheKey,
} from './resolution-helpers';
import { RunnerBase } from './runner-base';
import { ChainFailError, QueuedTrigger } from './runner-support';
import { findUnitById, isUnitLinked, oppositeSide } from './state-helpers';
import { ChainSide, ChainUnitInstance } from './types';

export abstract class ResolutionRunner extends RunnerBase {
  protected abstract dealDamageToUnit( targetSide: ChainSide, target: ChainUnitInstance, rawAmount: number, damageType: 'BATTLE' | 'EFFECT', sourceUnit?: ChainUnitInstance, sourceSide?: ChainSide ): void;

  protected abstract applyBattleDamagePair( sideA: ChainSide, unitA: ChainUnitInstance, apA: number, sideB: ChainSide, unitB: ChainUnitInstance, apB: number ): void;

  protected abstract dealDamageToBase( targetSide: ChainSide, amount: number, damageType: 'BATTLE' | 'EFFECT', sourceUnit?: ChainUnitInstance, sourceSide?: ChainSide ): void;

  protected abstract destroyShieldsSimultaneously( targetSide: ChainSide, count: number, sourceUnit?: ChainUnitInstance, sourceSide?: ChainSide, byBattle?: boolean ): void;

  protected drainResolutionFrame(frame: QueuedTrigger[]): void {
    if (frame.length === 0) return;
    const active = this.state.activeSide;
    const nonActive = oppositeSide(active);

    for (const side of [active, nonActive] as const) {
      const sideTriggers = frame.filter((t) => t.side === side);
      if (sideTriggers.length === 0) continue;
      const order = sideTriggers.length > 1 ? this.witness.nextTriggerOrder(sideTriggers.length) : [0];
      for (const idx of order) {
        const trig = sideTriggers[idx];
        if (!trig) continue;
        const liveUnit = trig.sourceUnitId ? findUnitById(this.state, trig.sourceUnitId)?.unit : undefined;
        const contextUnit = liveUnit ?? trig.lastKnownUnit;
        this.trace.push({
          kind: 'TRIGGER',
          detail: `Resolve ${trig.side} ${trig.sourceCard.cardNo} (${trig.clause.timings.join(',')})`,
        });
        // Even if trig.sourceUnitId left play, pending trigger still resolves via lastKnownUnit!
        this.resolveClause(trig.side, trig.clause, trig.sourceCard, contextUnit);
      }
    }
  }

  protected pickUnitTargetIds(
    target: TargetSelector,
    candidates: { side: ChainSide; unit: ChainUnitInstance }[],
    chosenByKey?: Map<string, string[]>
  ): string[] {
    if (target.count === 'ALL') return candidates.map((c) => c.unit.instanceId);
    const key = selectorCacheKey(target);
    if (!target.self && chosenByKey) {
      const prev = chosenByKey.get(key)?.filter((id) => findUnitById(this.state, id));
      if (prev && prev.length > 0) return prev;
    }
    const picked = this.witness.nextTargets() ?? [candidates[0].unit.instanceId];
    if (!target.self && chosenByKey) {
      chosenByKey.set(key, picked);
    }
    return picked;
  }

  protected resolveClause(
    side: ChainSide,
    clause: EffectClauseAst,
    sourceCard: GundamCardPrint,
    selfUnit?: ChainUnitInstance
  ): void {
    let prevSucceeded = true;
    const chosenByKey = new Map<string, string[]>();
    for (const step of clause.steps) {
      prevSucceeded = this.executeStep(side, step, sourceCard, selfUnit, prevSucceeded, chosenByKey);
    }
  }

  protected executeStep(
    side: ChainSide,
    step: EffectStep,
    sourceCard: GundamCardPrint,
    selfUnit: ChainUnitInstance | undefined,
    prevSucceeded: boolean,
    chosenByKey?: Map<string, string[]>
  ): boolean {
    const player = this.state.players[side];
    switch (step.action) {
      case 'DRAW': {
        for (let i = 0; i < step.count; i += 1) {
          const drawn = this.witness.drawFromDeck(player);
          if (drawn) player.hand.push(drawn);
        }
        return true;
      }
      case 'ADD_SHIELD_TO_HAND': {
        for (let i = 0; i < step.count; i += 1) {
          const s = player.shields.shift();
          if (s) player.hand.push(s.card);
        }
        return true;
      }
      case 'SET_ACTIVE': {
        if (step.target.self && selfUnit) {
          const eff = evaluateUnitEffectiveState(selfUnit, this.state, side);
          if (eff.prohibitions.has('CANT_SET_ACTIVE')) return false;
          selfUnit.rested = false;
          return true;
        }
        return false;
      }
      case 'CANT_ATTACK': {
        if (step.target.self && selfUnit) {
          selfUnit.temporaryModifiers.push({
            id: this.nextEventId('cant'),
            layer: 4,
            rule: 'CANT_ATTACK',
            duration: step.duration ?? 'THIS_TURN',
          });
          return true;
        }
        return false;
      }
      case 'RESTRICTION': {
        const candidates = step.target.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        for (const c of candidates) {
          c.unit.temporaryModifiers.push({
            id: this.nextEventId('cant'),
            layer: 4,
            rule: step.rule,
            ...(step.sourceFilter ? { sourceFilter: step.sourceFilter } : {}),
            duration: step.duration ?? 'THIS_TURN',
          });
        }
        return true;
      }
      case 'ALLOW_ATTACK_ACTIVE': {
        const candidates = step.target.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = step.target.self && selfUnit
          ? [selfUnit.instanceId]
          : this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) {
            found.unit.temporaryModifiers.push({
              id: this.nextEventId('atk-act'),
              layer: 2,
              rule: 'ALLOW_ATTACK_ACTIVE',
              ...(step.defenderFilter ? { defenderFilter: step.defenderFilter } : {}),
              duration: step.duration ?? 'THIS_TURN',
            });
          }
        }
        return true;
      }
      case 'DEAL_DAMAGE': {
        if (step.target.cardType === 'SHIELD') {
          const oppSide = oppositeSide(side);
          const opp = this.state.players[oppSide];
          if (opp.base) this.dealDamageToBase(oppSide, step.amount, 'EFFECT', selfUnit, side);
          else if (opp.shields.length > 0) this.destroyShieldsSimultaneously(oppSide, 1, selfUnit, side, false);
          return true;
        }
        const candidates = this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) this.dealDamageToUnit(found.side, found.unit, step.amount, 'EFFECT', selfUnit, side);
        }
        return true;
      }
      case 'MODIFY_HP': {
        const candidates = step.target.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = step.target.self && selfUnit
          ? [selfUnit.instanceId]
          : this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) {
            found.unit.temporaryModifiers.push({
              id: this.nextEventId('hp'),
              layer: 3,
              stat: 'HP',
              delta: step.delta,
              duration: step.duration ?? 'THIS_TURN',
            });
          }
        }
        const dead = this.runStateBasedChecks(false);
        const frame: QueuedTrigger[] = [];
        for (const d of dead) this.enqueueDestructionTriggers(d.side, d.unit, 'EFFECT', frame);
        this.drainResolutionFrame(frame);
        return true;
      }
      case 'MODIFY_AP': {
        const candidates = step.target.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = step.target.self && selfUnit
          ? [selfUnit.instanceId]
          : this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) {
            found.unit.temporaryModifiers.push({
              id: this.nextEventId('ap'),
              layer: 3,
              stat: 'AP',
              delta: step.delta,
              duration: step.duration ?? 'THIS_TURN',
            });
          }
        }
        return true;
      }
      case 'DESTROY': {
        const candidates = this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        const frame: QueuedTrigger[] = [];
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (!found) continue;
          const p = this.state.players[found.side];
          const idx = p.battleArea.findIndex((u) => u.instanceId === id);
          if (idx >= 0) {
            const [dead] = p.battleArea.splice(idx, 1);
            p.trash.push(dead.card);
            if (dead.pairedPilot) p.trash.push(dead.pairedPilot);
            this.enqueueDestructionTriggers(found.side, dead, 'EFFECT', frame);
          }
        }
        this.drainResolutionFrame(frame);
        return true;
      }
      case 'REST': {
        const candidates = this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) {
            // Check if a friendly Base/Unit has a WOULD_REST replacement (e.g. GD05-124)
            const repChoice = this.tryRunRestReplacement(found.side, found.unit);
            if (!repChoice) found.unit.rested = true;
          }
        }
        return true;
      }
      case 'EXILE': {
        if (step.target.zone === 'TRASH') {
          const ownerPlayer = this.state.players[resolveTargetSide(side, step.target.owner)];
          return executeExileTrashStep(ownerPlayer, step.target);
        }
        return true;
      }
      case 'DEPLOY_FROM_TRASH': {
        const trashMatches = player.trash.filter((c) => {
          if (step.target.cardType && c.type !== step.target.cardType) return false;
          if (step.target.lvMin !== undefined && (c.lv ?? 1) < step.target.lvMin) return false;
          if (step.target.lvMax !== undefined && (c.lv ?? 1) > step.target.lvMax) return false;
          if (step.target.nameContains && !c.name.toLowerCase().includes(step.target.nameContains.toLowerCase())) {
            return false;
          }
          return true;
        });
        if (trashMatches.length === 0) return false;
        const chosen = trashMatches[0];
        const tIdx = player.trash.indexOf(chosen);
        player.trash.splice(tIdx, 1);
        const unit: ChainUnitInstance = {
          instanceId: `${side}-U-${this.nextEventId('unit')}`,
          card: chosen,
          rested: Boolean(step.rested),
          damage: 0,
          deployedTurn: this.state.turn,
          deployedFromZone: 'trash',
          temporaryModifiers: [],
          triggeredOnceThisTurn: [],
        };
        player.battleArea.push(unit);
        const frame: QueuedTrigger[] = [];
        this.collectUnitTimingTriggers(side, unit, 'DEPLOY', frame);
        this.collectBoardTimingTriggers('WHEN_UNIT_DEPLOYED', frame, side);
        this.drainResolutionFrame(frame);
        return true;
      }
      case 'IF_CONDITION': {
        if (evaluateCondition(step.condition, this.state, side, selfUnit)) {
          let ok = true;
          for (const sub of step.thenSteps) ok = this.executeStep(side, sub, sourceCard, selfUnit, ok, chosenByKey);
          return ok;
        } else if (step.elseSteps) {
          let ok = true;
          for (const sub of step.elseSteps) ok = this.executeStep(side, sub, sourceCard, selfUnit, ok, chosenByKey);
          return ok;
        }
        return false;
      }
      case 'IF_PREVIOUS_SUCCEEDED': {
        const matches = step.negated ? !prevSucceeded : prevSucceeded;
        if (!matches) return false;
        let ok = true;
        for (const sub of step.thenSteps) ok = this.executeStep(side, sub, sourceCard, selfUnit, ok, chosenByKey);
        return ok;
      }
      case 'ADD_RESOURCE': {
        for (let i = 0; i < step.count; i += 1) {
          if (step.ex) {
            player.exResources += 1;
          } else if (player.activeResources + player.restedResources < 10) {
            if (step.rested) player.restedResources += 1;
            else player.activeResources += 1;
          }
        }
        return true;
      }
      case 'DEPLOY_TOKEN': {
        const count = step.maxCount ?? step.count;
        const targetOwner = resolveTargetSide(side, step.owner);
        const destPlayer = this.state.players[targetOwner];
        for (let i = 0; i < count && destPlayer.battleArea.length < 6; i += 1) {
          const tokenCard = buildTokenCardPrint(sourceCard, step, i);
          destPlayer.battleArea.push({
            instanceId: `${targetOwner}-TOK-${this.nextEventId('tok')}`,
            card: tokenCard,
            rested: Boolean(step.rested),
            damage: 0,
            deployedTurn: this.state.turn,
            temporaryModifiers: [],
            triggeredOnceThisTurn: [],
          });
        }
        return true;
      }
      case 'GRANT_KEYWORD': {
        const candidates = step.target.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = step.target.self && selfUnit
          ? [selfUnit.instanceId]
          : this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) {
            found.unit.temporaryModifiers.push({
              id: this.nextEventId('kw'),
              layer: 2,
              keyword: step.keyword,
              duration: step.duration ?? 'THIS_TURN',
            });
          }
        }
        return true;
      }
      case 'DAMAGE_PROOF': {
        if (step.target?.cardType === 'SHIELD') {
          this.state.shieldDamageProhibitions = this.state.shieldDamageProhibitions ?? [];
          this.state.shieldDamageProhibitions.push({
            side,
            ...(step.sourceFilter?.lvMax !== undefined ? { lvMax: step.sourceFilter.lvMax } : {}),
            ...(step.sourceFilter?.apMax !== undefined ? { apMax: step.sourceFilter.apMax } : {}),
            duration: step.duration ?? 'THIS_BATTLE',
          });
          return true;
        }
        if (step.amount !== undefined) {
          const candidates = step.target?.self && selfUnit
            ? [{ side, unit: selfUnit }]
            : step.target
            ? this.findLegalUnitTargets(step.target, side, selfUnit)
            : selfUnit
            ? [{ side, unit: selfUnit }]
            : [];
          if (candidates.length === 0) return false;
          const chosenIds = step.target?.self && selfUnit
            ? [selfUnit.instanceId]
            : step.target
            ? this.pickUnitTargetIds(step.target, candidates, chosenByKey)
            : candidates.map((c) => c.unit.instanceId);
          applyDamageProofOnUnits(this.state, chosenIds, step, () => this.nextEventId('dp'));
        }
        return true;
      }
      case 'GRANT_CLAUSE': {
        const candidates = step.target.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = step.target.self && selfUnit
          ? [selfUnit.instanceId]
          : this.pickUnitTargetIds(step.target, candidates, chosenByKey);
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) {
            found.unit.grantedClauses = found.unit.grantedClauses ?? [];
            found.unit.grantedClauses.push({
              id: this.nextEventId('gc'),
              clause: step.clause,
              duration: step.duration ?? 'THIS_TURN',
            });
          }
        }
        return true;
      }
      case 'FORCE_BATTLE_DAMAGE_STEP': {
        const atkCandidates = step.attacker.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.attacker, side, selfUnit);
        if (atkCandidates.length === 0) return false;
        const atkIds = step.attacker.self && selfUnit
          ? [selfUnit.instanceId]
          : this.pickUnitTargetIds(step.attacker, atkCandidates, chosenByKey);
        const defCandidates = step.defender.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.defender, side, selfUnit);
        if (defCandidates.length === 0) return false;
        const defIds = step.defender.self && selfUnit
          ? [selfUnit.instanceId]
          : this.pickUnitTargetIds(step.defender, defCandidates, chosenByKey);
        const atkFound = findUnitById(this.state, atkIds[0]);
        const defFound = findUnitById(this.state, defIds[0]);
        if (!atkFound || !defFound) return false;
        const atkEff = evaluateUnitEffectiveState(atkFound.unit, this.state, atkFound.side);
        const defEff = evaluateUnitEffectiveState(defFound.unit, this.state, defFound.side);
        this.applyBattleDamagePair(atkFound.side, atkFound.unit, atkEff.ap, defFound.side, defFound.unit, defEff.ap);
        return true;
      }
      case 'RECOVER_HP': {
        const candidates = step.target.self && selfUnit
          ? [{ side, unit: selfUnit }]
          : this.findLegalUnitTargets(step.target, side, selfUnit);
        if (candidates.length === 0) return false;
        const chosenIds = this.witness.nextTargets() ?? [candidates[0].unit.instanceId];
        for (const id of chosenIds) {
          const found = findUnitById(this.state, id);
          if (found) found.unit.damage = Math.max(0, found.unit.damage - step.amount);
        }
        return true;
      }
      case 'PAIR_SELF_FROM_TRASH': {
        const candidates = this.findLegalUnitTargets(step.target, side, selfUnit).filter(
          (c) => c.side === side && !c.unit.pairedPilot
        );
        if (candidates.length === 0) return false;
        if (!this.witness.nextOptionalAccept(true)) return false;
        const chosenIds = this.witness.nextTargets() ?? [candidates[0].unit.instanceId];
        const target = candidates.find((c) => c.unit.instanceId === chosenIds[0])?.unit ?? candidates[0].unit;
        const trashIdx = player.trash.indexOf(sourceCard);
        if (trashIdx >= 0) {
          player.trash.splice(trashIdx, 1);
        } else {
          this.selfPairedCards.add(sourceCard);
        }
        target.pairedPilot = sourceCard;
        const linked = isUnitLinked(target);
        this.trace.push({
          kind: 'ACTION',
          detail: `${side} paired ${sourceCard.cardNo} from trash onto ${target.card.cardNo} (linked=${linked})`,
        });
        const frame: QueuedTrigger[] = [];
        this.collectUnitTimingTriggers(side, target, 'WHEN_PAIRED', frame);
        if (linked) {
          this.collectUnitTimingTriggers(side, target, 'WHEN_LINKED', frame);
        }
        this.drainResolutionFrame(frame);
        return true;
      }
      default:
        return true;
    }
  }

  protected executeCustomHook(side: ChainSide, unit: ChainUnitInstance, hook: CustomHookAst): void {
    if (hook.hookId === 'ST01-015#2') {
      const player = this.state.players[side];
      this.payActivationCost(side, unit, { resourceCost: 2 });
      deploySt01015Token(player, unit, side, this.state.turn, `${side}-TOK-${this.nextEventId('tok')}`);
      return;
    }
    throw new ChainFailError('UNIMPLEMENTED_CUSTOM_HOOK', `No execution handler for ${hook.hookId}.`);
  }
}
