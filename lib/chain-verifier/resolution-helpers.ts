import type { GundamCardPrint } from '../../types/gundam.ts';
import type { AbilityAst } from '../cfg-parser.ts';
import type { EffectStep, TargetSelector } from '../effect-parser.ts';
import { findUnitById, matchesCardSelectorChain, oppositeSide } from './state-helpers';
import type { ChainMatchState, ChainPlayerState, ChainSide, ChainUnitInstance } from './types';

export function buildTokenCardPrint(
  sourceCard: GundamCardPrint,
  step: Extract<EffectStep, { action: 'DEPLOY_TOKEN' }>,
  index: number,
  options?: { tokenChoiceIndex?: number; cloneUnit?: ChainUnitInstance }
): GundamCardPrint {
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
  const printId = `TOKEN-${sourceCard.cardNo}-${name}-${index}`;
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
  return {
    ...(cloneCard ?? sourceCard),
    cardNo: 'TOKEN',
    printId,
    name,
    type: 'UNIT TOKEN',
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
            type: 'UNIT TOKEN',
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
}

export function executeExileTrashStep(
  ownerPlayer: ChainPlayerState,
  target: TargetSelector,
  sourceUnit?: ChainUnitInstance,
  state?: ChainMatchState,
  bindings?: Map<string, string[]>
): boolean {
  const matchingIndices: number[] = [];
  for (let i = 0; i < ownerPlayer.trash.length; i += 1) {
    if (matchesCardSelectorChain(ownerPlayer.trash[i], target, 'TRASH', sourceUnit, state, bindings)) {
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

export function pickUnitTargetIdsHelper(
  state: ChainMatchState,
  target: TargetSelector,
  candidates: { side: ChainSide; unit: ChainUnitInstance }[],
  nextTargets: () => string[] | null,
  targetBindings?: Map<string, string[]>
): string[] {
  if (target.targetRef && targetBindings) {
    const bound = targetBindings.get(target.targetRef) ?? [];
    return bound.filter((id) => Boolean(findUnitById(state, id)));
  }
  if (target.count === 'ALL') {
    const ids = candidates.map((c) => c.unit.instanceId);
    if (target.bindId && targetBindings) targetBindings.set(target.bindId, ids);
    return ids;
  }
  const candSet = new Set(candidates.map((c) => c.unit.instanceId));
  // shortcut: fall back to last unbound matching target until #14 emits bindId/targetRef across all Effect Shards.
  if (!target.bindId && !target.targetRef && !target.self && targetBindings) {
    const lastLive = targetBindings.get('__last')?.filter((id) => Boolean(findUnitById(state, id)));
    if (lastLive && lastLive.length > 0 && lastLive.every((id) => candSet.has(id))) {
      return lastLive;
    }
  }
  const reqCount =
    target.count === 'UP_TO'
      ? Math.min(target.maxCount ?? 1, candidates.length)
      : typeof target.count === 'number'
      ? target.count
      : 1;
  const picked = nextTargets() ?? candidates.slice(0, reqCount).map((c) => c.unit.instanceId);
  if (!target.self && targetBindings) {
    targetBindings.set(target.bindId ?? '__last', picked);
  }
  return picked;
}

export function executeBounceHelper(state: ChainMatchState, chosenIds: string[]): void {
  for (const id of chosenIds) {
    const found = findUnitById(state, id);
    if (!found) continue;
    const p = state.players[found.side];
    const idx = p.battleArea.findIndex((u) => u.instanceId === id);
    if (idx >= 0) {
      const [bounced] = p.battleArea.splice(idx, 1);
      p.hand.push(bounced.card);
      if (bounced.pairedPilot) p.hand.push(bounced.pairedPilot);
    }
  }
}

export function findPairableCardIndex(
  player: ChainPlayerState,
  fromZone: 'HAND' | 'TRASH' | 'DECK',
  pilotFilter: TargetSelector | undefined,
  sourceUnit: ChainUnitInstance | undefined,
  state: ChainMatchState,
  targetBindings?: Map<string, string[]>
): { pool: GundamCardPrint[]; index: number } | null {
  const pool = fromZone === 'HAND' ? player.hand : fromZone === 'TRASH' ? player.trash : player.deck;
  const idx = pool.findIndex((c) => {
    if (pilotFilter) {
      return matchesCardSelectorChain(c, pilotFilter, fromZone, sourceUnit, state, targetBindings);
    }
    return c.type === 'PILOT';
  });
  return idx >= 0 ? { pool, index: idx } : null;
}

