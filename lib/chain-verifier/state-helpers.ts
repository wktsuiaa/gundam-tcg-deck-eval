import type { GundamCardPrint } from '../../types/gundam.ts';
import type { AbilityAst } from '../cfg-parser.ts';
import { compileCardEffect, type KeywordAbility, type TargetSelector } from '../effect-parser.ts';
import { matchesCardTypeInZone, doesPilotLinkUnit } from '../gundam-keywords.ts';
import { evaluateUnitEffectiveState } from './effective-state';
import { ChainMatchState, ChainSide, ChainUnitInstance } from './types';

export function cloneState(state: ChainMatchState): ChainMatchState {
  return structuredClone(state);
}

export function oppositeSide(side: ChainSide): ChainSide {
  return side === 'A' ? 'B' : 'A';
}

export function getCardAbilities(card: GundamCardPrint): { keywords: KeywordAbility[]; abilities: AbilityAst[] } {
  const compiled = card.compiledEffect ?? compileCardEffect(card);
  return {
    keywords: compiled.keywords ?? [],
    abilities: compiled.abilities ?? [],
  };
}

export function isUnitLinked(unit: ChainUnitInstance): boolean {
  if (!unit.pairedPilot) return false;
  return doesPilotLinkUnit(unit.pairedPilot, unit.card);
}

function resolveRefUnits(
  refId: string,
  state: ChainMatchState,
  bindings?: Map<string, string[]>
): { side: ChainSide; unit: ChainUnitInstance }[] {
  const ids = bindings?.get(refId) ?? [];
  const out: { side: ChainSide; unit: ChainUnitInstance }[] = [];
  for (const id of ids) {
    const found = findUnitById(state, id);
    if (found) out.push(found);
  }
  return out;
}

export function matchesCardSelectorChain(
  card: GundamCardPrint,
  selector: TargetSelector,
  zone: 'DECK' | 'HAND' | 'TRASH' | 'SHIELD' | 'RESOURCE',
  sourceUnit?: ChainUnitInstance,
  state?: ChainMatchState,
  bindings?: Map<string, string[]>
): boolean {
  if (selector.anyOf?.length) {
    return selector.anyOf.some((branch) =>
      matchesCardSelectorChain(card, branch, zone, sourceUnit, state, bindings)
    );
  }
  const wantedTypes = selector.cardTypes?.length
    ? selector.cardTypes
    : selector.cardType
    ? [selector.cardType]
    : [];
  if (wantedTypes.length > 0 && !matchesCardTypeInZone(card, wantedTypes, zone)) {
    return false;
  }
  if (selector.excludeToken && card.cardNo === 'TOKEN') return false;
  if (selector.color && card.color !== selector.color) return false;
  if (selector.notColor && card.color === selector.notColor) return false;
  const lv = card.lv ?? 1;
  if (selector.lvMin !== undefined && lv < selector.lvMin) return false;
  if (selector.lvMax !== undefined && lv > selector.lvMax) return false;
  if (selector.lvMaxRef === 'SELF_LV' && sourceUnit && lv > (sourceUnit.card.lv ?? 1)) return false;
  if (typeof selector.lvMaxRef === 'object' && state) {
    const refs = resolveRefUnits(selector.lvMaxRef.targetRef, state, bindings);
    if (refs.length === 0 || lv > Math.max(...refs.map((r) => r.unit.card.lv ?? 1))) return false;
  }
  const wantedTraits = selector.traits ?? (selector.trait ? [selector.trait] : []);
  if (wantedTraits.length > 0) {
    const hasAny = wantedTraits.some((wt) =>
      card.traits.some((t) => t.toLowerCase() === wt.toLowerCase())
    );
    if (!hasAny) return false;
  }
  const nameLower = card.name.toLowerCase();
  if (selector.anyNames?.length && !selector.anyNames.some((n) => nameLower.includes(n.toLowerCase()))) {
    return false;
  }
  if (selector.nameContains && !nameLower.includes(selector.nameContains.toLowerCase())) return false;
  if (selector.excludeName && nameLower.includes(selector.excludeName.toLowerCase())) return false;
  return true;
}

export function matchesTargetSelectorSimple(
  targetUnit: ChainUnitInstance,
  selector: TargetSelector,
  state: ChainMatchState,
  sourceSide: ChainSide,
  sourceUnit?: ChainUnitInstance,
  bindings?: Map<string, string[]>
): boolean {
  if (selector.anyOf?.length) {
    return selector.anyOf.some((branch) =>
      matchesTargetSelectorSimple(targetUnit, branch, state, sourceSide, sourceUnit, bindings)
    );
  }
  const ownerSide = findUnitSide(state, targetUnit.instanceId);
  if (!ownerSide) return false;
  const effOwner =
    selector.perPlayer === 'EACH_ENEMY_PLAYER'
      ? 'ENEMY'
      : selector.perPlayer === 'EACH_PLAYER'
      ? 'ANY'
      : selector.owner;
  if (effOwner === 'SELF' && ownerSide !== sourceSide) return false;
  if (effOwner === 'ENEMY' && ownerSide === sourceSide) return false;
  if (selector.self && sourceUnit && targetUnit.instanceId !== sourceUnit.instanceId) return false;
  if (selector.other && sourceUnit && targetUnit.instanceId === sourceUnit.instanceId) return false;
  const wantedTypes = selector.cardTypes?.length
    ? selector.cardTypes
    : selector.cardType
    ? [selector.cardType]
    : [];
  if (
    wantedTypes.length > 0 &&
    !wantedTypes.includes('CARD') &&
    !wantedTypes.includes('UNIT') &&
    !(wantedTypes.includes('UNIT_TOKEN') && targetUnit.card.cardNo === 'TOKEN')
  ) {
    return false;
  }
  if ((selector.token || (selector.cardType === 'UNIT_TOKEN' && !selector.cardTypes?.length)) && targetUnit.card.cardNo !== 'TOKEN') {
    return false;
  }
  if (selector.excludeToken && targetUnit.card.cardNo === 'TOKEN') return false;
  if (selector.state === 'RESTED' && !targetUnit.rested) return false;
  if (selector.state === 'ACTIVE' && targetUnit.rested) return false;
  if (selector.state === 'DAMAGED' && targetUnit.damage <= 0) return false;
  if (selector.state === 'UNDAMAGED' && targetUnit.damage > 0) return false;
  if (selector.linked && !isUnitLinked(targetUnit)) return false;
  if (selector.linked === false && isUnitLinked(targetUnit)) return false;
  if (selector.paired === true && !targetUnit.pairedPilot) return false;
  if ((selector.paired === false || selector.paired === 'NONE') && targetUnit.pairedPilot) return false;

  const eff = evaluateUnitEffectiveState(targetUnit, state, ownerSide);
  if (selector.lvMin !== undefined && eff.lv < selector.lvMin) return false;
  if (selector.lvMax !== undefined && eff.lv > selector.lvMax) return false;
  if (selector.lvMaxRef === 'SELF_LV' && sourceUnit && eff.lv > (sourceUnit.card.lv ?? 1)) return false;
  if (typeof selector.lvMaxRef === 'object') {
    const refs = resolveRefUnits(selector.lvMaxRef.targetRef, state, bindings);
    if (refs.length === 0 || eff.lv > Math.max(...refs.map((r) => r.unit.card.lv ?? 1))) return false;
  }
  if (selector.apMin !== undefined && eff.ap < selector.apMin) return false;
  if (selector.apMax !== undefined && eff.ap > selector.apMax) return false;
  if (selector.apMaxRef === 'SELF_AP' && sourceUnit && eff.ap > evaluateUnitEffectiveState(sourceUnit, state, sourceSide).ap) {
    return false;
  }
  if (typeof selector.apMaxRef === 'object') {
    const refs = resolveRefUnits(selector.apMaxRef.targetRef, state, bindings);
    const maxAp = Math.max(
      ...refs.map((r) => evaluateUnitEffectiveState(r.unit, state, r.side).ap)
    );
    if (refs.length === 0 || eff.ap > maxAp) return false;
  }
  if (selector.hpMin !== undefined && eff.remainingHp < selector.hpMin) return false;
  if (selector.hpMax !== undefined && eff.remainingHp > selector.hpMax) return false;
  if (selector.keyword && !eff.keywords.has(selector.keyword)) return false;
  if (selector.excludeKeyword && eff.keywords.has(selector.excludeKeyword)) return false;

  const wantedTraits = selector.traits ?? (selector.trait ? [selector.trait] : []);
  if (wantedTraits.length > 0) {
    const hasAny = wantedTraits.some((wt) =>
      [...eff.traits].some((t) => t.toLowerCase() === wt.toLowerCase())
    );
    if (!hasAny) return false;
  }

  const nameLower = targetUnit.card.name.toLowerCase();
  if (selector.anyNames?.length && !selector.anyNames.some((n) => nameLower.includes(n.toLowerCase()))) {
    return false;
  }
  if (selector.nameContains && !nameLower.includes(selector.nameContains.toLowerCase())) {
    return false;
  }
  if (selector.excludeName && nameLower.includes(selector.excludeName.toLowerCase())) {
    return false;
  }
  if (selector.color && targetUnit.card.color !== selector.color) return false;
  if (selector.notColor && targetUnit.card.color === selector.notColor) return false;
  return true;
}

export function findUnitSide(state: ChainMatchState, instanceId: string): ChainSide | null {
  if (state.players.A.battleArea.some((u) => u.instanceId === instanceId)) return 'A';
  if (state.players.B.battleArea.some((u) => u.instanceId === instanceId)) return 'B';
  return null;
}

export function findUnitById(state: ChainMatchState, instanceId: string): { side: ChainSide; unit: ChainUnitInstance } | null {
  for (const side of ['A', 'B'] as const) {
    const found = state.players[side].battleArea.find((u) => u.instanceId === instanceId);
    if (found) return { side, unit: found };
  }
  return null;
}
