import type { GundamCardPrint } from '../../types/gundam.ts';
import type { CustomHookAst, EffectClauseAst } from '../cfg-parser.ts';
import { type EffectStep, type TargetSelector } from '../effect-parser.ts';
import { evaluateCondition, evaluateScaleMetric } from './conditions';
import { evaluateUnitEffectiveState, isSetActiveBlockedByEnemyAura } from './effective-state';
import {
  applyDamageProofOnUnits,
  buildTokenCardPrint,
  createDeployedUnitInstance,
  deploySt01015Token,
  executeBounceHelper,
  executeExileTrashStep,
  executeLookTopHelper,
  findPairableCardIndex,
  type LookTopWindow,
  pickDeployFromTopDeckCard,
  pickUnitTargetIdsHelper,
  placeLookTopRemainder,
  resolveTargetSide,
} from './resolution-helpers';
import { RunnerBase } from './runner-base';
import { ChainFailError, QueuedTrigger } from './runner-support';
import { findUnitById, getCardAbilities, isUnitLinked, matchesCardSelectorChain, oppositeSide } from './state-helpers';
import { executeChooseTargetsHelper, selectModalClauses } from './target-checks';
import { ChainSide, ChainUnitInstance } from './types';

export abstract class ResolutionRunner extends RunnerBase {
  protected abstract dealDamageToUnit( targetSide: ChainSide, target: ChainUnitInstance, rawAmount: number, damageType: 'BATTLE' | 'EFFECT', sourceUnit?: ChainUnitInstance, sourceSide?: ChainSide ): void;
  protected abstract applyBattleDamagePair( sideA: ChainSide, unitA: ChainUnitInstance, apA: number, sideB: ChainSide, unitB: ChainUnitInstance, apB: number ): void;
  protected abstract dealDamageToBase( targetSide: ChainSide, amount: number, damageType: 'BATTLE' | 'EFFECT', sourceUnit?: ChainUnitInstance, sourceSide?: ChainSide ): void;
  protected abstract destroyShieldsSimultaneously( targetSide: ChainSide, count: number, sourceUnit?: ChainUnitInstance, sourceSide?: ChainSide, byBattle?: boolean ): void;

  protected drainResolutionFrame(frame: QueuedTrigger[]): void {
    if (frame.length === 0) return;
    const active = this.state.activeSide;
    for (const side of [active, oppositeSide(active)] as const) {
      const sideTriggers = frame.filter((t) => t.side === side);
      if (sideTriggers.length === 0) continue;
      const order = sideTriggers.length > 1 ? this.witness.nextTriggerOrder(sideTriggers.length) : [0];
      for (const idx of order) {
        const trig = sideTriggers[idx];
        if (!trig) continue;
        const liveUnit = trig.sourceUnitId ? findUnitById(this.state, trig.sourceUnitId)?.unit : undefined;
        this.trace.push({
          kind: 'TRIGGER',
          detail: `Resolve ${trig.side} ${trig.sourceCard.cardNo} (${trig.clause.timings.join(',')})`,
        });
        this.resolveClause(trig.side, trig.clause, trig.sourceCard, liveUnit ?? trig.lastKnownUnit);
      }
    }
  }

  protected pickUnitTargetIds(
    target: TargetSelector,
    candidates: { side: ChainSide; unit: ChainUnitInstance }[],
    targetBindings?: Map<string, string[]>
  ): string[] {
    return pickUnitTargetIdsHelper(this.state, target, candidates, () => this.witness.nextTargets(), targetBindings);
  }

  protected resolveClause(
    side: ChainSide,
    clause: EffectClauseAst,
    sourceCard: GundamCardPrint,
    selfUnit?: ChainUnitInstance
  ): void {
    let prevSucceeded = true;
    const targetBindings = new Map<string, string[]>();
    const lookWindowRef: { current?: LookTopWindow } = {};
    for (const step of clause.steps) {
      prevSucceeded = this.executeStep(side, step, sourceCard, selfUnit, prevSucceeded, targetBindings, lookWindowRef);
    }
    if (lookWindowRef.current) {
      placeLookTopRemainder(this.state.players[side], lookWindowRef.current.cards, lookWindowRef.current.remainderPosition);
    }
  }

  protected executeStep(
    side: ChainSide,
    step: EffectStep,
    sourceCard: GundamCardPrint,
    selfUnit: ChainUnitInstance | undefined,
    prevSucceeded: boolean,
    targetBindings?: Map<string, string[]>,
    lookWindowRef?: { current?: LookTopWindow }
  ): boolean {
    const player = this.state.players[side];
    const resolveIds = (target: TargetSelector, allowSelf = true): string[] => {
      if (target.targetRef && targetBindings) {
        return (targetBindings.get(target.targetRef) ?? []).filter((id) => Boolean(findUnitById(this.state, id)));
      }
      if (allowSelf && target.self && selfUnit) {
        return findUnitById(this.state, selfUnit.instanceId) ? [selfUnit.instanceId] : [];
      }
      const candidates = this.findLegalUnitTargets(target, side, selfUnit, targetBindings);
      if (candidates.length === 0) return [];
      return this.pickUnitTargetIds(target, candidates, targetBindings);
    };

    switch (step.action) {
      case 'CHOOSE_TARGETS':
        return executeChooseTargetsHelper(
          this.state,
          side,
          step,
          selfUnit,
          targetBindings,
          (sel, s, self, bindings) => this.findLegalUnitTargets(sel, s, self, bindings),
          (def) => this.witness.nextOptionalAccept(def),
          () => this.witness.nextTargets()
        );
      case 'DRAW': {
        const total = step.count * evaluateScaleMetric(step.scaleBy, this.state, side, selfUnit);
        for (let i = 0; i < total; i += 1) {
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
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        let readied = false;
        for (const id of ids) {
          const found = findUnitById(this.state, id);
          if (!found) continue;
          const eff = evaluateUnitEffectiveState(found.unit, this.state, found.side);
          if (eff.prohibitions.has('CANT_SET_ACTIVE') || isSetActiveBlockedByEnemyAura(found.unit, this.state, found.side, side)) continue;
          found.unit.rested = false;
          readied = true;
        }
        return readied;
      }
      case 'FREEZE': {
        const ids = resolveIds(step.target, false);
        if (ids.length === 0) return false;
        for (const id of ids) {
          const found = findUnitById(this.state, id);
          found?.unit.temporaryModifiers.push({ id: this.nextEventId('frz'), layer: 4, rule: 'FREEZE', duration: 'NEXT_TURN' });
        }
        return true;
      }
      case 'CANT_ATTACK': {
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        for (const id of ids) {
          findUnitById(this.state, id)?.unit.temporaryModifiers.push({
            id: this.nextEventId('cant'),
            layer: 4,
            rule: 'CANT_ATTACK',
            duration: step.duration ?? 'THIS_TURN',
          });
        }
        return true;
      }
      case 'RESTRICTION': {
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        for (const id of ids) {
          findUnitById(this.state, id)?.unit.temporaryModifiers.push({
            id: this.nextEventId('cant'),
            layer: 4,
            rule: step.rule,
            ...(step.sourceFilter ? { sourceFilter: step.sourceFilter } : {}),
            duration: step.duration ?? 'THIS_TURN',
          });
        }
        return true;
      }
      case 'ALLOW_ATTACK_ACTIVE':
      case 'CAN_ATTACK_DEPLOY_TURN': {
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        for (const id of ids) {
          findUnitById(this.state, id)?.unit.temporaryModifiers.push({
            id: this.nextEventId('atk'),
            layer: 2,
            rule: step.action,
            ...(step.defenderFilter ? { defenderFilter: step.defenderFilter } : {}),
            duration: step.duration ?? 'THIS_TURN',
          });
        }
        return true;
      }
      case 'DEAL_DAMAGE': {
        const amount = step.amount * evaluateScaleMetric(step.scaleBy, this.state, side, selfUnit);
        if (step.target.cardType === 'SHIELD') {
          const oppSide = oppositeSide(side);
          const opp = this.state.players[oppSide];
          if (opp.base) this.dealDamageToBase(oppSide, amount, 'EFFECT', selfUnit, side);
          else if (opp.shields.length > 0) this.destroyShieldsSimultaneously(oppSide, 1, selfUnit, side, false);
          return true;
        }
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        for (const id of ids) {
          const found = findUnitById(this.state, id);
          if (found) this.dealDamageToUnit(found.side, found.unit, amount, 'EFFECT', selfUnit, side);
        }
        return true;
      }
      case 'MODIFY_HP':
      case 'MODIFY_AP': {
        const delta = step.delta * evaluateScaleMetric(step.scaleBy, this.state, side, selfUnit);
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        const stat = step.action === 'MODIFY_HP' ? 'HP' : 'AP';
        for (const id of ids) {
          findUnitById(this.state, id)?.unit.temporaryModifiers.push({
            id: this.nextEventId(stat.toLowerCase()),
            layer: 3,
            stat,
            delta,
            duration: step.duration ?? 'THIS_TURN',
          });
        }
        if (stat === 'HP') {
          const dead = this.runStateBasedChecks(false);
          const frame: QueuedTrigger[] = [];
          for (const d of dead) this.enqueueDestructionTriggers(d.side, d.unit, 'EFFECT', frame);
          this.drainResolutionFrame(frame);
        }
        return true;
      }
      case 'DESTROY': {
        const ids = resolveIds(step.target, false);
        if (ids.length === 0) return false;
        const frame: QueuedTrigger[] = [];
        for (const id of ids) {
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
      case 'BOUNCE': {
        const ids = resolveIds(step.target, false);
        if (ids.length === 0) return false;
        executeBounceHelper(this.state, ids);
        return true;
      }
      case 'REST': {
        if (step.target.cardType === 'BASE') {
          const targetPlayer = this.state.players[resolveTargetSide(side, step.target.owner)];
          if (!targetPlayer.base) return false;
          if (step.target.state === 'ACTIVE' && targetPlayer.base.rested) return false;
          if (!this.tryRunBaseRestReplacement(resolveTargetSide(side, step.target.owner), selfUnit)) {
            targetPlayer.base.rested = true;
          }
          return true;
        }
        const ids = resolveIds(step.target, false);
        if (ids.length === 0) return false;
        for (const id of ids) {
          const found = findUnitById(this.state, id);
          if (found && !this.tryRunRestReplacement(found.side, found.unit, selfUnit)) found.unit.rested = true;
        }
        return true;
      }
      case 'EXILE':
        return step.target.zone === 'TRASH'
          ? executeExileTrashStep(this.state.players[resolveTargetSide(side, step.target.owner)], step.target, selfUnit, this.state, targetBindings)
          : true;
      case 'LOOK_TOP': {
        const res = executeLookTopHelper(player, step, selfUnit, this.state, targetBindings, (def) =>
          this.witness.nextOptionalAccept(def)
        );
        if (res.pendingWindow && lookWindowRef) lookWindowRef.current = res.pendingWindow;
        return res.succeeded;
      }
      case 'DEPLOY_FROM_TOP_DECK': {
        const win = lookWindowRef?.current;
        if (!win) return false;
        lookWindowRef.current = undefined;
        const chosen = pickDeployFromTopDeckCard(player, win, step.target, selfUnit, this.state, targetBindings, (def) =>
          this.witness.nextOptionalAccept(def)
        );
        if (!chosen) return false;
        this.deployUnitAndTrigger(side, chosen, false, 'hand');
        return true;
      }
      case 'DEPLOY_FROM_TRASH': {
        const chosen = player.trash.find((c) => matchesCardSelectorChain(c, step.target, 'TRASH', selfUnit, this.state, targetBindings));
        if (!chosen) return false;
        if (!step.free && (chosen.cost ?? 0) > 0) this.payActivationCost(side, undefined, { resourceCost: chosen.cost ?? 0 });
        player.trash.splice(player.trash.indexOf(chosen), 1);
        this.deployUnitAndTrigger(side, chosen, step.rested, 'trash');
        return true;
      }
      case 'IF_CONDITION': {
        const branch = evaluateCondition(step.condition, this.state, side, selfUnit, { targetBindings })
          ? step.thenSteps
          : step.elseSteps;
        if (!branch) return false;
        let ok = true;
        for (const sub of branch) ok = this.executeStep(side, sub, sourceCard, selfUnit, ok, targetBindings, lookWindowRef);
        return ok;
      }
      case 'IF_PREVIOUS_SUCCEEDED': {
        if (step.negated ? prevSucceeded : !prevSucceeded) return false;
        let ok = true;
        for (const sub of step.thenSteps) ok = this.executeStep(side, sub, sourceCard, selfUnit, ok, targetBindings, lookWindowRef);
        return ok;
      }
      case 'ADD_RESOURCE': {
        for (let i = 0; i < step.count; i += 1) {
          if (step.ex) player.exResources += 1;
          else if (player.activeResources + player.restedResources < 10) {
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
        const cloneIds = step.cloneTarget ? resolveIds(step.cloneTarget, true) : [];
        const cloneUnit = cloneIds[0] ? findUnitById(this.state, cloneIds[0])?.unit : undefined;
        const tokenChoiceIndex = step.tokenOptions?.length ? this.witness.nextModalChoice() ?? 0 : undefined;
        for (let i = 0; i < count && destPlayer.battleArea.length < 6; i += 1) {
          destPlayer.battleArea.push({
            instanceId: `${targetOwner}-TOK-${this.nextEventId('tok')}`,
            card: buildTokenCardPrint(sourceCard, step, i, { tokenChoiceIndex, cloneUnit }),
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
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        for (const id of ids) {
          findUnitById(this.state, id)?.unit.temporaryModifiers.push({
            id: this.nextEventId('kw'),
            layer: 2,
            keyword: step.keyword,
            duration: step.duration ?? 'THIS_TURN',
          });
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
          const ids = step.target ? resolveIds(step.target) : selfUnit ? [selfUnit.instanceId] : [];
          if (ids.length === 0) return false;
          applyDamageProofOnUnits(this.state, ids, step, () => this.nextEventId('dp'));
        }
        return true;
      }
      case 'GRANT_CLAUSE': {
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        for (const id of ids) {
          const found = findUnitById(this.state, id);
          if (!found) continue;
          found.unit.grantedClauses = found.unit.grantedClauses ?? [];
          found.unit.grantedClauses.push({ id: this.nextEventId('gc'), clause: step.clause, duration: step.duration ?? 'THIS_TURN' });
        }
        return true;
      }
      case 'FORCE_BATTLE_DAMAGE_STEP': {
        const atkIds = resolveIds(step.attacker);
        const defIds = resolveIds(step.defender);
        const atkFound = atkIds[0] ? findUnitById(this.state, atkIds[0]) : null;
        const defFound = defIds[0] ? findUnitById(this.state, defIds[0]) : null;
        if (!atkFound || !defFound) return false;
        const atkEff = evaluateUnitEffectiveState(atkFound.unit, this.state, atkFound.side);
        const defEff = evaluateUnitEffectiveState(defFound.unit, this.state, defFound.side);
        this.applyBattleDamagePair(atkFound.side, atkFound.unit, atkEff.ap, defFound.side, defFound.unit, defEff.ap);
        return true;
      }
      case 'RECOVER_HP': {
        const ids = resolveIds(step.target);
        if (ids.length === 0) return false;
        const frame: QueuedTrigger[] = [];
        for (const id of ids) {
          const found = findUnitById(this.state, id);
          if (!found) continue;
          const before = found.unit.damage;
          found.unit.damage = Math.max(0, found.unit.damage - step.amount);
          if (before - found.unit.damage > 0) {
            this.collectUnitTimingTriggers(found.side, found.unit, 'WHEN_RECOVER_HP', frame, {
              actorUnit: found.unit,
              actorSide: found.side,
            });
          }
        }
        this.drainResolutionFrame(frame);
        return true;
      }
      case 'PAIR_CARD': {
        const candidates = this.findLegalUnitTargets(step.target, side, selfUnit, targetBindings).filter(
          (c) => c.side === side && !c.unit.pairedPilot
        );
        if (candidates.length === 0) return false;
        const foundCard = findPairableCardIndex(player, step.fromZone, step.pilotFilter, selfUnit, this.state, targetBindings);
        if (!foundCard) return false;
        const chosenIds = this.pickUnitTargetIds(step.target, candidates, targetBindings);
        const target = candidates.find((c) => c.unit.instanceId === chosenIds[0])?.unit ?? candidates[0].unit;
        const [pilotCard] = foundCard.pool.splice(foundCard.index, 1);
        this.completePairAndTrigger(side, target, pilotCard, step.fromZone);
        return true;
      }
      case 'ACTIVATE_PAIRED_EFFECT': {
        const ids = resolveIds(step.target);
        let resolvedAny = false;
        for (const id of ids) {
          const found = findUnitById(this.state, id);
          const pilot = found?.unit.pairedPilot;
          if (!found || !pilot) continue;
          const matching = getCardAbilities(pilot).abilities.filter(
            (ab): ab is EffectClauseAst => ab.kind === 'EFFECT_CLAUSE' && ab.timings.includes(step.timing)
          );
          if (matching.length === 0) continue;
          const { selected } = selectModalClauses(matching, () => this.witness.nextModalChoice());
          for (const cl of selected) {
            this.resolveClause(found.side, cl, pilot, found.unit);
            resolvedAny = true;
          }
        }
        return resolvedAny;
      }
      case 'PAIR_SELF_FROM_TRASH': {
        const candidates = this.findLegalUnitTargets(step.target, side, selfUnit, targetBindings).filter(
          (c) => c.side === side && !c.unit.pairedPilot
        );
        if (candidates.length === 0 || !this.witness.nextOptionalAccept(true)) return false;
        const chosenIds = this.witness.nextTargets() ?? [candidates[0].unit.instanceId];
        const target = candidates.find((c) => c.unit.instanceId === chosenIds[0])?.unit ?? candidates[0].unit;
        const trashIdx = player.trash.indexOf(sourceCard);
        if (trashIdx >= 0) player.trash.splice(trashIdx, 1);
        else this.selfPairedCards.add(sourceCard);
        this.completePairAndTrigger(side, target, sourceCard, 'trash');
        return true;
      }
      default:
        return true;
    }
  }

  protected deployUnitAndTrigger(side: ChainSide, card: GundamCardPrint, rested: boolean | undefined, fromZone: 'hand' | 'trash'): void {
    const unit = createDeployedUnitInstance(side, this.nextEventId('unit'), card, this.state.turn, { rested, deployedFromZone: fromZone });
    this.state.players[side].battleArea.push(unit);
    const frame: QueuedTrigger[] = [];
    this.collectUnitTimingTriggers(side, unit, 'DEPLOY', frame);
    this.collectBoardTimingTriggers('WHEN_UNIT_DEPLOYED', frame, side);
    this.drainResolutionFrame(frame);
  }

  protected completePairAndTrigger(side: ChainSide, target: ChainUnitInstance, pilotCard: GundamCardPrint, fromZone: string): void {
    target.pairedPilot = pilotCard;
    const linked = isUnitLinked(target);
    this.trace.push({ kind: 'ACTION', detail: `${side} paired ${pilotCard.cardNo} from ${fromZone} onto ${target.card.cardNo} (linked=${linked})` });
    const frame: QueuedTrigger[] = [];
    this.collectUnitTimingTriggers(side, target, 'WHEN_PAIRED', frame);
    if (linked) this.collectUnitTimingTriggers(side, target, 'WHEN_LINKED', frame);
    this.drainResolutionFrame(frame);
  }

  protected executeCustomHook(side: ChainSide, unit: ChainUnitInstance, hook: CustomHookAst): void {
    if (hook.hookId === 'ST01-015#2') {
      this.payActivationCost(side, unit, { resourceCost: 2 });
      deploySt01015Token(this.state.players[side], unit, side, this.state.turn, `${side}-TOK-${this.nextEventId('tok')}`);
      return;
    }
    throw new ChainFailError('UNIMPLEMENTED_CUSTOM_HOOK', `No execution handler for ${hook.hookId}.`);
  }
}
