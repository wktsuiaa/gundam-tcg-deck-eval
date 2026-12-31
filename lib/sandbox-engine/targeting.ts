import type { GundamCardPrint, SandboxMatchState, SandboxSide, SandboxUnitInstance } from '@/types/gundam';
import type { EffectTiming, TargetSelector } from '@/lib/effect-parser';
import { matchesCardTypeInZone } from '@/lib/gundam-keywords';
import { checkCondition } from './conditions';
import { EMPTY_PARSED_EFFECTS, effectiveAp, effectiveRemainingHp, unitHasKeyword } from './unit-stats';

export type SandboxTargetBindings = Map<string, { side: SandboxSide; unit: SandboxUnitInstance }[]>;

export function matchesUnitSelector(
  u: SandboxUnitInstance,
  sel: TargetSelector,
  selfUnit?: SandboxUnitInstance,
  state?: SandboxMatchState,
  unitSide?: SandboxSide,
  bindings?: SandboxTargetBindings
): boolean {
  if (sel.anyOf?.length) {
    return sel.anyOf.some((branch) => matchesUnitSelector(u, branch, selfUnit, state, unitSide, bindings));
  }
  if (sel.self && selfUnit && u.instanceId !== selfUnit.instanceId) return false;
  if (sel.other && selfUnit && u.instanceId === selfUnit.instanceId) return false;
  const wantedTypes = sel.cardTypes?.length ? sel.cardTypes : sel.cardType ? [sel.cardType] : [];
  if (
    wantedTypes.length > 0 &&
    !wantedTypes.includes('UNIT') &&
    !wantedTypes.includes('CARD') &&
    !(wantedTypes.includes('UNIT_TOKEN') && u.card.cardNo === 'TOKEN')
  ) {
    return false;
  }
  if ((sel.token || (sel.cardType === 'UNIT_TOKEN' && !sel.cardTypes?.length)) && u.card.cardNo !== 'TOKEN') {
    return false;
  }
  if (sel.excludeToken && u.card.cardNo === 'TOKEN') return false;
  if (sel.state === 'ACTIVE' && u.rested) return false;
  if (sel.state === 'RESTED' && !u.rested) return false;
  if (sel.state === 'DAMAGED' && u.damage <= 0) return false;
  if (sel.state === 'UNDAMAGED' && u.damage > 0) return false;
  if (sel.linked !== undefined && u.isLinked !== sel.linked) return false;
  if ((sel.paired === 'NONE' || sel.paired === false) && u.pairedPilot !== null) return false;
  if (sel.paired === true && u.pairedPilot === null) return false;
  if (sel.color && u.card.color !== sel.color) return false;
  if (sel.notColor && u.card.color === sel.notColor) return false;
  const lv = u.card.lv ?? 1;
  if (sel.lvMax !== undefined && lv > sel.lvMax) return false;
  if (sel.lvMaxRef === 'SELF_LV' && selfUnit && lv > (selfUnit.card.lv ?? 1)) return false;
  if (typeof sel.lvMaxRef === 'object') {
    const refs = bindings?.get(sel.lvMaxRef.targetRef) ?? [];
    if (refs.length === 0 || lv > Math.max(...refs.map((r) => r.unit.card.lv ?? 1))) return false;
  }
  if (sel.lvMin !== undefined && lv < sel.lvMin) return false;
  const ap = effectiveAp(u, state, unitSide);
  if (sel.apMax !== undefined && ap > sel.apMax) return false;
  if (sel.apMaxRef === 'SELF_AP' && selfUnit) {
    const selfSide: SandboxSide | undefined = state
      ? state.players.A.battleArea.some((x) => x.instanceId === selfUnit.instanceId)
        ? 'A'
        : 'B'
      : unitSide;
    if (ap > effectiveAp(selfUnit, state, selfSide)) return false;
  }
  if (typeof sel.apMaxRef === 'object') {
    const refs = bindings?.get(sel.apMaxRef.targetRef) ?? [];
    if (refs.length === 0 || ap > Math.max(...refs.map((r) => effectiveAp(r.unit, state, r.side)))) return false;
  }
  if (sel.apMin !== undefined && ap < sel.apMin) return false;
  const remHp = effectiveRemainingHp(u);
  if (sel.hpMax !== undefined && remHp > sel.hpMax) return false;
  if (sel.hpMin !== undefined && remHp < sel.hpMin) return false;
  if (sel.traits?.length) {
    if (!sel.traits.some((tr) => u.card.traits.some((t) => t.toLowerCase() === tr.toLowerCase()))) return false;
  } else if (sel.trait && !u.card.traits.some((t) => t.toLowerCase() === sel.trait!.toLowerCase())) {
    return false;
  }
  if (sel.keyword && state && unitSide && !unitHasKeyword(u, sel.keyword, state, unitSide)) return false;
  if (sel.excludeKeyword && state && unitSide && unitHasKeyword(u, sel.excludeKeyword, state, unitSide)) return false;
  const nameLower = u.card.name.toLowerCase();
  if (sel.anyNames?.length && !sel.anyNames.some((n) => nameLower.includes(n.toLowerCase()))) return false;
  if (sel.nameContains && !nameLower.includes(sel.nameContains.toLowerCase())) return false;
  if (sel.excludeName && nameLower.includes(sel.excludeName.toLowerCase())) return false;
  return true;
}

export function matchesCardSelector(
  card: GundamCardPrint,
  sel: TargetSelector,
  selfUnit?: SandboxUnitInstance,
  zone: 'DECK' | 'HAND' | 'TRASH' | 'SHIELD' | 'RESOURCE' = 'DECK',
  bindings?: SandboxTargetBindings
): boolean {
  if (sel.anyOf?.length) {
    return sel.anyOf.some((branch) => matchesCardSelector(card, branch, selfUnit, zone, bindings));
  }
  const wantedTypes = sel.cardTypes?.length ? sel.cardTypes : sel.cardType ? [sel.cardType] : [];
  if (wantedTypes.length > 0 && !matchesCardTypeInZone(card, wantedTypes, zone)) return false;
  if (sel.excludeToken && card.cardNo === 'TOKEN') return false;
  if (sel.color && card.color !== sel.color) return false;
  if (sel.notColor && card.color === sel.notColor) return false;
  const lv = card.lv ?? 1;
  if (sel.lvMax !== undefined && lv > sel.lvMax) return false;
  if (sel.lvMaxRef === 'SELF_LV' && selfUnit && lv > (selfUnit.card.lv ?? 1)) return false;
  if (typeof sel.lvMaxRef === 'object') {
    const refs = bindings?.get(sel.lvMaxRef.targetRef) ?? [];
    if (refs.length === 0 || lv > Math.max(...refs.map((r) => r.unit.card.lv ?? 1))) return false;
  }
  if (sel.lvMin !== undefined && lv < sel.lvMin) return false;
  if (sel.traits?.length) {
    if (!sel.traits.some((tr) => card.traits.some((t) => t.toLowerCase() === tr.toLowerCase()))) return false;
  } else if (sel.trait && !card.traits.some((t) => t.toLowerCase() === sel.trait!.toLowerCase())) {
    return false;
  }
  const nameLower = card.name.toLowerCase();
  if (sel.anyNames?.length && !sel.anyNames.some((n) => nameLower.includes(n.toLowerCase()))) return false;
  if (sel.nameContains && !nameLower.includes(sel.nameContains.toLowerCase())) return false;
  if (sel.excludeName && nameLower.includes(sel.excludeName.toLowerCase())) return false;
  return true;
}

export function findBattleAreaTargets(
  state: SandboxMatchState,
  side: SandboxSide,
  sel: TargetSelector,
  selfUnit?: SandboxUnitInstance,
  bindings?: SandboxTargetBindings
): { side: SandboxSide; unit: SandboxUnitInstance }[] {
  const oppSide: SandboxSide = side === 'A' ? 'B' : 'A';
  const effOwner =
    sel.perPlayer === 'EACH_ENEMY_PLAYER'
      ? 'ENEMY'
      : sel.perPlayer === 'EACH_PLAYER'
      ? 'ANY'
      : sel.owner;
  const pools: SandboxSide[] =
    effOwner === 'SELF' ? [side] : effOwner === 'ENEMY' ? [oppSide] : [oppSide, side];
  let out: { side: SandboxSide; unit: SandboxUnitInstance }[] = [];
  for (const s of pools) {
    for (const u of state.players[s].battleArea) {
      if (matchesUnitSelector(u, sel, selfUnit, state, s, bindings)) out.push({ side: s, unit: u });
    }
  }
  if (out.length > 0 && sel.hpRank) {
    const ext = sel.hpRank === 'LOWEST'
      ? Math.min(...out.map((x) => effectiveRemainingHp(x.unit)))
      : Math.max(...out.map((x) => effectiveRemainingHp(x.unit)));
    out = out.filter((x) => effectiveRemainingHp(x.unit) === ext);
  }
  if (out.length > 0 && sel.lvRank) {
    const ext = sel.lvRank === 'LOWEST'
      ? Math.min(...out.map((x) => x.unit.card.lv ?? 1))
      : Math.max(...out.map((x) => x.unit.card.lv ?? 1));
    out = out.filter((x) => (x.unit.card.lv ?? 1) === ext);
  }
  return out;
}

/** Exposes legal enemy Battle Area target options for UI prompts when human plays a targeted effect. */
export function getLegalTargetOptions(
  state: SandboxMatchState,
  side: SandboxSide,
  card: GundamCardPrint,
  timing: EffectTiming,
  selfUnit?: SandboxUnitInstance
): SandboxUnitInstance[] {
  const parsed = card.compiledEffect ?? EMPTY_PARSED_EFFECTS;
  for (const ab of parsed.abilities) {
    if (ab.kind !== 'EFFECT_CLAUSE') continue;
    if (!ab.timings.includes(timing)) continue;
    if (!checkCondition(ab.condition, state, side, selfUnit)) continue;
    for (const step of ab.steps) {
      if (step.action === 'CHOOSE_TARGETS') {
        for (const t of step.targets) {
          if (t.owner === 'ENEMY' && t.count === 1 && (!t.zone || t.zone === 'BATTLE_AREA')) {
            return findBattleAreaTargets(state, side, t, selfUnit).map((x) => x.unit);
          }
        }
      } else if ('target' in step && step.target && step.target.owner === 'ENEMY' && step.target.count === 1) {
        return findBattleAreaTargets(state, side, step.target, selfUnit).map((x) => x.unit);
      }
    }
  }
  return [];
}
