import { type EffectCondition, type ScaleMetric } from '../effect-parser.ts';
import { matchesCardTypeInZone } from '../gundam-keywords.ts';
import { evaluateUnitEffectiveState } from './effective-state';
import { findUnitById, getCardAbilities, isUnitLinked, oppositeSide } from './state-helpers';
import { ChainMatchState, ChainSide, ChainUnitInstance } from './types';

function applyDivisor(value: number, divisor?: number): number {
  return divisor && divisor > 1 ? Math.floor(value / divisor) : value;
}

export function evaluateScaleMetric(
  scale: ScaleMetric | undefined,
  state: ChainMatchState,
  side: ChainSide,
  selfUnit?: ChainUnitInstance
): number {
  if (!scale) return 1;
  const selfP = state.players[side];
  const oppP = state.players[oppositeSide(side)];
  let raw = 1;
  switch (scale.metric) {
    case 'HAND_COUNT':
      raw = scale.owner === 'ENEMY' ? oppP.hand.length : selfP.hand.length;
      break;
    case 'TRASH_COUNT': {
      const pool = scale.owner === 'ENEMY' ? oppP.trash : selfP.trash;
      const wantedTypes = scale.cardTypes?.length
        ? scale.cardTypes
        : scale.cardType
        ? [scale.cardType]
        : [];
      const filtered = pool.filter((c) => {
        if (wantedTypes.length > 0 && !matchesCardTypeInZone(c, wantedTypes, 'TRASH')) {
          return false;
        }
        if (
          scale.traits?.length &&
          !scale.traits.some((tr) => c.traits.some((ct) => ct.toLowerCase() === tr.toLowerCase()))
        ) {
          return false;
        }
        if (scale.nameContains && !c.name.toLowerCase().includes(scale.nameContains.toLowerCase())) return false;
        return true;
      });
      raw = scale.uniqueNames ? new Set(filtered.map((c) => c.name)).size : filtered.length;
      break;
    }
    case 'BOARD_UNIT_COUNT':
    case 'ENEMY_UNIT_COUNT':
    case 'RESTED_ENEMY_UNIT_COUNT': {
      const pool =
        scale.metric === 'ENEMY_UNIT_COUNT' || scale.metric === 'RESTED_ENEMY_UNIT_COUNT' || scale.owner === 'ENEMY'
          ? oppP.battleArea
          : scale.owner === 'ANY'
          ? [...selfP.battleArea, ...oppP.battleArea]
          : selfP.battleArea;
      raw = pool.filter((u) => {
        if ((scale.metric === 'RESTED_ENEMY_UNIT_COUNT' || scale.rested) && !u.rested) return false;
        if (
          scale.traits?.length &&
          !scale.traits.some((tr) => u.card.traits.some((ct) => ct.toLowerCase() === tr.toLowerCase()))
        ) {
          return false;
        }
        return true;
      }).length;
      break;
    }
    case 'ENEMY_PLAYER_COUNT':
      raw = 1;
      break;
    case 'SELF_DAMAGE':
      raw = selfUnit?.damage ?? 0;
      break;
    case 'SELF_AP':
      raw = selfUnit ? evaluateUnitEffectiveState(selfUnit, state, side).ap : 0;
      break;
    default:
      raw = 1;
      break;
  }
  return applyDivisor(raw, scale.divisor);
}

export function evaluateCondition(
  cond: EffectCondition | undefined,
  state: ChainMatchState,
  side: ChainSide,
  selfUnit?: ChainUnitInstance,
  ctx?: { destroyedByBattle?: boolean; targetBindings?: Map<string, string[]> }
): boolean {
  if (!cond) return true;
  const selfP = state.players[side];
  const oppP = state.players[oppositeSide(side)];

  switch (cond.kind) {
    case 'IS_YOUR_TURN':
      return state.activeSide === side;
    case 'IS_OPPONENT_TURN':
      return state.activeSide !== side;
    case 'FRIENDLY_BASE_IN_PLAY':
      if (!selfP.base) return false;
      if (cond.color && selfP.base.card.color !== cond.color) return false;
      if (cond.trait && !selfP.base.card.traits.some((t) => t.toLowerCase() === cond.trait!.toLowerCase())) {
        return false;
      }
      return true;
    case 'HAND_COUNT': {
      const n = cond.owner === 'ENEMY' ? oppP.hand.length : selfP.hand.length;
      if (cond.min !== undefined && n < cond.min) return false;
      if (cond.max !== undefined && n > cond.max) return false;
      return true;
    }
    case 'SHIELD_COUNT': {
      const counts =
        cond.owner === 'ENEMY'
          ? [oppP.shields.length]
          : cond.owner === 'SELF'
          ? [selfP.shields.length]
          : [selfP.shields.length, oppP.shields.length];
      return counts.some(
        (n) => (cond.min === undefined || n >= cond.min) && (cond.max === undefined || n <= cond.max)
      );
    }
    case 'TRASH_COUNT_AT_LEAST': {
      const pool = cond.owner === 'ENEMY' ? oppP.trash : selfP.trash;
      const matched = pool.filter((c) => {
        if (cond.color && c.color !== cond.color) return false;
        if (cond.cardType && !matchesCardTypeInZone(c, cond.cardType, 'TRASH')) return false;
        if (cond.trait && !c.traits.some((t) => t.toLowerCase() === cond.trait!.toLowerCase())) return false;
        if (
          cond.traits?.length &&
          !cond.traits.some((tr) => c.traits.some((ct) => ct.toLowerCase() === tr.toLowerCase()))
        ) {
          return false;
        }
        if (cond.nameContains && !c.name.toLowerCase().includes(cond.nameContains.toLowerCase())) return false;
        return true;
      });
      return matched.length >= cond.count;
    }
    case 'BOARD_CARD_COUNT': {
      const pool =
        cond.owner === 'ENEMY'
          ? oppP.battleArea
          : cond.owner === 'ANY'
          ? [...selfP.battleArea, ...oppP.battleArea]
          : selfP.battleArea;
      if (cond.cardType === 'PILOT') {
        const pilotCount = pool.filter((u) => {
          if (!u.pairedPilot) return false;
          if (cond.color && u.pairedPilot.color !== cond.color) return false;
          if (
            cond.traits?.length &&
            !cond.traits.some((tr) => u.pairedPilot!.traits.some((ct) => ct.toLowerCase() === tr.toLowerCase()))
          ) {
            return false;
          }
          return true;
        }).length;
        if (cond.min !== undefined && pilotCount < cond.min) return false;
        if (cond.max !== undefined && pilotCount > cond.max) return false;
        return true;
      }
      const filtered = pool.filter((u) => {
        if (cond.other && selfUnit && u.instanceId === selfUnit.instanceId) return false;
        if (cond.rested !== undefined && u.rested !== cond.rested) return false;
        if (cond.linked && !isUnitLinked(u)) return false;
        if (cond.paired && !u.pairedPilot) return false;
        if (cond.color && u.card.color !== cond.color) return false;
        if (cond.lvMin !== undefined && (u.card.lv ?? 1) < cond.lvMin) return false;
        if (cond.lvMax !== undefined && (u.card.lv ?? 1) > cond.lvMax) return false;
        if (
          cond.traits?.length &&
          !cond.traits.some((tr) => u.card.traits.some((ct) => ct.toLowerCase() === tr.toLowerCase()))
        ) {
          return false;
        }
        return true;
      });
      if (cond.min !== undefined && filtered.length < cond.min) return false;
      if (cond.max !== undefined && filtered.length > cond.max) return false;
      return true;
    }
    case 'SELF_AP_AT_LEAST':
      return selfUnit ? evaluateUnitEffectiveState(selfUnit, state, side).ap >= cond.minAp : false;
    case 'SELF_RESTED':
      return selfUnit ? selfUnit.rested : false;
    case 'DEPLOYED_FROM_ZONE':
      return selfUnit?.deployedFromZone === cond.zone;
    case 'DESTROYED_BY_BATTLE':
      return Boolean(ctx?.destroyedByBattle);
    case 'PLAYER_LV_AT_LEAST':
      return selfP.activeResources + selfP.restedResources + selfP.exResources >= cond.minLv;
    case 'RESOURCE_COUNT': {
      const p = cond.owner === 'ENEMY' ? oppP : selfP;
      const n = cond.ex ? p.exResources : p.activeResources + p.restedResources;
      if (cond.min !== undefined && n < cond.min) return false;
      if (cond.max !== undefined && n > cond.max) return false;
      return true;
    }
    case 'UNIT_COUNT_AT_LEAST': {
      const pool =
        cond.owner === 'ENEMY'
          ? oppP.battleArea
          : cond.owner === 'ANY'
          ? [...selfP.battleArea, ...oppP.battleArea]
          : selfP.battleArea;
      return pool.length >= cond.count;
    }
    case 'EX_RESOURCE_USED_TO_PLAY':
      return Boolean(state.exResourceSpentOnCurrentPlay);
    case 'ALL_OF':
      return cond.conditions.every((c) => evaluateCondition(c, state, side, selfUnit, ctx));
    case 'ANY_OF':
      return cond.conditions.some((c) => evaluateCondition(c, state, side, selfUnit, ctx));
    case 'NOT':
      return !evaluateCondition(cond.condition, state, side, selfUnit, ctx);
    case 'TARGET_STATE': {
      const refIds = ctx?.targetBindings?.get(cond.targetRef) ?? [];
      const boundUnits = refIds
        .map((id) => findUnitById(state, id))
        .filter((x): x is { side: ChainSide; unit: ChainUnitInstance } => Boolean(x));
      if (boundUnits.length === 0) return false;
      return boundUnits.every(({ side: uSide, unit: u }) => {
        const eff = evaluateUnitEffectiveState(u, state, uSide);
        if (cond.color && u.card.color !== cond.color) return false;
        if (cond.linked !== undefined && eff.isLinked !== cond.linked) return false;
        if (cond.paired !== undefined && Boolean(u.pairedPilot) !== cond.paired) return false;
        if (cond.damaged !== undefined && (u.damage > 0) !== cond.damaged) return false;
        if (cond.rested !== undefined && u.rested !== cond.rested) return false;
        if (cond.hpMin !== undefined && eff.remainingHp < cond.hpMin) return false;
        if (cond.hpMax !== undefined && eff.remainingHp > cond.hpMax) return false;
        if (cond.apMin !== undefined && eff.ap < cond.apMin) return false;
        if (cond.apMax !== undefined && eff.ap > cond.apMax) return false;
        if (cond.lvMin !== undefined && eff.lv < cond.lvMin) return false;
        if (cond.lvMax !== undefined && eff.lv > cond.lvMax) return false;
        if (cond.keyword && !eff.keywords.has(cond.keyword)) return false;
        if (cond.traits?.length && !cond.traits.some((tr) => [...eff.traits].some((t) => t.toLowerCase() === tr.toLowerCase()))) {
          return false;
        }
        const wantedTypes = cond.cardTypes?.length ? cond.cardTypes : cond.cardType ? [cond.cardType] : [];
        if (wantedTypes.length > 0 && !matchesCardTypeInZone(u.card, wantedTypes, 'BATTLE_AREA')) return false;
        const nameLower = u.card.name.toLowerCase();
        if (cond.nameContains && !nameLower.includes(cond.nameContains.toLowerCase())) return false;
        if (cond.anyNames?.length && !cond.anyNames.some((n) => nameLower.includes(n.toLowerCase()))) return false;
        return true;
      });
    }
    case 'SELF_STATE': {
      if (!selfUnit) return false;
      if (cond.attackingTarget) {
        const atk = state.pendingActionStep;
        if (!atk || atk.attackerId !== selfUnit.instanceId) return false;
        if (cond.attackingTarget === 'ENEMY_PLAYER' && atk.targetKind !== 'SHIELD') return false;
        if (cond.attackingTarget === 'ENEMY_UNIT' && atk.targetKind !== 'UNIT') return false;
        if (cond.attackingTarget === 'DAMAGED_ENEMY_UNIT') {
          if (atk.targetKind !== 'UNIT' || !atk.targetId) return false;
          const tgt = state.players[atk.defenderSide].battleArea.find((u) => u.instanceId === atk.targetId);
          if (!tgt || tgt.damage <= 0) return false;
        }
      }
      if (cond.paired !== undefined && Boolean(selfUnit.pairedPilot) !== cond.paired) return false;
      if (cond.damaged && selfUnit.damage <= 0) return false;
      if (cond.keyword) {
        const hasBaseKw = getCardAbilities(selfUnit.card).keywords.some((k) => k.name === cond.keyword);
        const hasPilotKw =
          selfUnit.pairedPilot
            ? getCardAbilities(selfUnit.pairedPilot).keywords.some((k) => k.name === cond.keyword)
            : false;
        const hasTempKw = selfUnit.temporaryModifiers.some(
          (tm) => tm.layer === 2 && tm.keyword?.name === cond.keyword
        );
        if (!hasBaseKw && !hasPilotKw && !hasTempKw) return false;
      }
      if (
        cond.traits?.length &&
        !cond.traits.some((tr) => selfUnit.card.traits.some((ct) => ct.toLowerCase() === tr.toLowerCase()))
      ) {
        return false;
      }
      return true;
    }
    case 'TURN_HISTORY': {
      if (cond.event === 'PAIRED_UNIT_DESTROYED_ENEMY_BY_BATTLE') {
        return Boolean(selfP.pairedUnitDestroyedEnemyByBattle);
      }
      if (cond.event === 'ACTIVATED_COMMAND') {
        const used = selfP.activatedCommandTraitsThisTurn ?? [];
        if (cond.traits?.length) {
          return cond.traits.some((tr) => used.some((u) => u.toLowerCase() === tr.toLowerCase()));
        }
        return used.length > 0;
      }
      return false;
    }
    default:
      return true;
  }
}
