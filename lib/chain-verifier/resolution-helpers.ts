import type { GundamCardPrint } from '../../types/gundam.ts';
import type { AbilityAst } from '../cfg-parser.ts';
import type { EffectStep, TargetSelector } from '../effect-parser.ts';
import { findUnitById, oppositeSide } from './state-helpers';
import type { ChainMatchState, ChainPlayerState, ChainSide, ChainUnitInstance } from './types';

export function selectorCacheKey(sel: TargetSelector): string {
  return JSON.stringify([
    sel.owner,
    sel.cardType,
    sel.zone,
    sel.lvMin,
    sel.lvMax,
    sel.lvMaxRef,
    sel.apMin,
    sel.apMax,
    sel.apMaxRef,
    sel.hpMin,
    sel.hpMax,
    sel.state,
    sel.trait,
    sel.traits,
    sel.color,
    sel.notColor,
    sel.paired,
    sel.linked,
    sel.other,
    sel.token,
    sel.excludeToken,
    sel.chosenBy,
    sel.count,
    sel.maxCount,
  ]);
}

export function buildTokenCardPrint(
  sourceCard: GundamCardPrint,
  step: Extract<EffectStep, { action: 'DEPLOY_TOKEN' }>,
  index: number
): GundamCardPrint {
  const name = step.name ?? `${sourceCard.traits[0] ?? 'Mobile Suit'} Token`;
  const printId = `TOKEN-${sourceCard.cardNo}-${name}-${index}`;
  const tokenAbilities: AbilityAst[] = step.prohibitions?.length
    ? [
        {
          kind: 'CONTINUOUS_MODIFIER',
          clauseIndex: 0,
          raw: '',
          activeIn: 'BATTLE_AREA',
          layer: 4,
          modifier: {
            type: 'PROHIBITION',
            rule: step.prohibitions[0],
            ...(step.prohibitions.length > 1 ? { additionalRules: step.prohibitions.slice(1) } : {}),
            target: { owner: 'SELF', self: true },
          },
        },
      ]
    : [];
  return {
    ...sourceCard,
    cardNo: 'TOKEN',
    printId,
    name,
    type: 'UNIT TOKEN',
    traits: step.traits ?? sourceCard.traits,
    lv: 1,
    cost: 1,
    ap: step.ap ?? 2,
    hp: step.hp ?? 2,
    apRaw: String(step.ap ?? 2),
    hpRaw: String(step.hp ?? 2),
    effect: '',
    link: '',
    ...(tokenAbilities.length > 0
      ? {
          compiledEffect: {
            cardNo: 'TOKEN',
            sourcePrintId: printId,
            name,
            type: 'UNIT TOKEN',
            color: sourceCard.color,
            keywords: [],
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
}

export function executeExileTrashStep(
  ownerPlayer: ChainPlayerState,
  target: TargetSelector
): boolean {
  const matchingIndices: number[] = [];
  for (let i = 0; i < ownerPlayer.trash.length; i += 1) {
    const c = ownerPlayer.trash[i];
    if (target.cardType && target.cardType !== 'CARD' && c.type !== target.cardType) continue;
    if (target.lvMin !== undefined && (c.lv ?? 1) < target.lvMin) continue;
    if (target.lvMax !== undefined && (c.lv ?? 1) > target.lvMax) continue;
    if (target.color && c.color !== target.color) continue;
    if (
      target.traits?.length &&
      !target.traits.some((tr) => c.traits.some((t) => t.toLowerCase() === tr.toLowerCase()))
    ) {
      continue;
    } else if (
      target.trait &&
      !c.traits.some((t) => t.toLowerCase() === target.trait!.toLowerCase())
    ) {
      continue;
    }
    if (
      target.nameContains &&
      !c.name.toLowerCase().includes(target.nameContains.toLowerCase())
    ) {
      continue;
    }
    matchingIndices.push(i);
  }
  const reqCount =
    target.count === 'ALL'
      ? matchingIndices.length
      : target.count === 'UP_TO'
      ? Math.min(target.maxCount ?? 1, matchingIndices.length)
      : typeof target.count === 'number'
      ? target.count
      : 1;
  if (reqCount <= 0 || matchingIndices.length < reqCount) {
    return false;
  }
  const toExile = matchingIndices.slice(0, reqCount).sort((a, b) => b - a);
  ownerPlayer.exiled = ownerPlayer.exiled ?? [];
  for (const idx of toExile) {
    const [exiled] = ownerPlayer.trash.splice(idx, 1);
    if (exiled) ownerPlayer.exiled.push(exiled);
  }
  return true;
}

export function applyDamageProofOnUnits(
  state: ChainMatchState,
  chosenIds: string[],
  step: Extract<EffectStep, { action: 'DAMAGE_PROOF' }>,
  nextId: () => string
): void {
  if (step.amount === undefined) return;
  for (const id of chosenIds) {
    const found = findUnitById(state, id);
    if (found) {
      found.unit.temporaryModifiers.push({
        id: nextId(),
        layer: 4,
        duration: step.duration ?? 'THIS_TURN',
        damageReduction: {
          amount: step.amount,
          damageType: step.damageType ?? 'ANY',
          ...(step.sourceFilter ? { sourceFilter: step.sourceFilter } : {}),
        },
      });
    }
  }
}

export function deploySt01015Token(
  player: ChainPlayerState,
  unit: ChainUnitInstance,
  side: ChainSide,
  turn: number,
  instanceId: string
): void {
  const n = player.battleArea.length;
  const spec =
    n === 0
      ? { name: 'Gundam', ap: 3, hp: 3 }
      : n === 1
      ? { name: 'Guncannon', ap: 2, hp: 2 }
      : { name: 'Guntank', ap: 1, hp: 1 };
  const tokenCard: GundamCardPrint = {
    ...unit.card,
    cardNo: 'TOKEN',
    printId: `TOKEN-${spec.name}`,
    name: spec.name,
    type: 'UNIT TOKEN',
    traits: ['White Base Team'],
    ap: spec.ap,
    hp: spec.hp,
    effect: '',
  };
  player.battleArea.push({
    instanceId,
    card: tokenCard,
    rested: false,
    damage: 0,
    deployedTurn: turn,
    temporaryModifiers: [],
    triggeredOnceThisTurn: [],
  });
  void side;
}

export function resolveTargetSide(side: ChainSide, owner?: string): ChainSide {
  return owner === 'ENEMY' ? oppositeSide(side) : side;
}
