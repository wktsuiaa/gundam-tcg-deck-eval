import type { ActivationCost, EffectStep, TargetSelector } from '../effect-parser.ts';
import type { EffectClauseAst } from '../cfg-parser.ts';
import { ChainFailError } from './runner-support';
import { findUnitById, matchesCardSelectorChain, oppositeSide } from './state-helpers';
import type { ChainMatchState, ChainSide, ChainUnitInstance } from './types';

function resolveSide(side: ChainSide, owner?: string): ChainSide {
  return owner === 'ENEMY' ? oppositeSide(side) : side;
}

export function requiredTargetCount(sel: TargetSelector, availableCount: number): number {
  if (sel.count === 'ALL') return availableCount;
  if (sel.count === 'UP_TO') return 0;
  return typeof sel.count === 'number' ? sel.count : 1;
}

export function hasAtomicTargetAssignment(candidateLists: { ids: string[]; count: number }[]): boolean {
  const used = new Set<string>();
  const dfs = (idx: number): boolean => {
    if (idx >= candidateLists.length) return true;
    const { ids, count } = candidateLists[idx];
    if (count <= 0) return dfs(idx + 1);
    const avail = ids.filter((id) => !used.has(id));
    if (avail.length < count) return false;
    const pick = (start: number, left: number): boolean => {
      if (left === 0) return dfs(idx + 1);
      for (let i = start; i <= avail.length - left; i += 1) {
        used.add(avail[i]);
        if (pick(i + 1, left - 1)) return true;
        used.delete(avail[i]);
      }
      return false;
    };
    return pick(0, count);
  };
  return dfs(0);
}

function matchesNonUnitOwnerBase(
  state: ChainMatchState,
  side: ChainSide,
  sel: TargetSelector
): boolean {
  const ownerSide = resolveSide(side, sel.owner);
  const base = state.players[ownerSide].base;
  if (!base) return false;
  if (sel.state === 'ACTIVE' && base.rested) return false;
  if (sel.state === 'RESTED' && !base.rested) return false;
  if (sel.color && base.card.color !== sel.color) return false;
  if (sel.trait && !base.card.traits.some((t) => t.toLowerCase() === sel.trait!.toLowerCase())) return false;
  if (
    sel.traits?.length &&
    !sel.traits.some((tr) => base.card.traits.some((ct) => ct.toLowerCase() === tr.toLowerCase()))
  ) {
    return false;
  }
  return true;
}

function countNonUnitTargets(
  state: ChainMatchState,
  side: ChainSide,
  sel: TargetSelector
): number | null {
  const ownerP = state.players[resolveSide(side, sel.owner)];
  if (sel.cardType === 'BASE') {
    return matchesNonUnitOwnerBase(state, side, sel) ? 1 : 0;
  }
  if (sel.cardType === 'RESOURCE') {
    return ownerP.activeResources + ownerP.restedResources;
  }
  if (sel.cardType === 'EX_RESOURCE') {
    return ownerP.exResources;
  }
  if (sel.cardType === 'SHIELD') {
    return ownerP.shields.length;
  }
  if (!sel.cardType && !sel.cardTypes?.length) {
    return 1;
  }
  return null;
}

export function canSatisfyChooseTargets(
  targets: TargetSelector[],
  getUnitIds: (sel: TargetSelector, bindings: Map<string, string[]>) => string[],
  getCardCount: (sel: TargetSelector, bindings: Map<string, string[]>) => number,
  initialBindings?: Map<string, string[]>,
  nonUnitCounter?: (sel: TargetSelector) => number | null
): boolean {
  const used = new Set<string>();
  const bindings = new Map<string, string[]>(initialBindings);
  const dfs = (idx: number): boolean => {
    if (idx >= targets.length) return true;
    const sel = targets[idx];
    if (sel.zone === 'TRASH' || sel.zone === 'HAND') {
      const n = getCardCount(sel, bindings);
      const req = requiredTargetCount(sel, n);
      return n >= req && dfs(idx + 1);
    }
    if (sel.targetRef) {
      const bound = bindings.get(sel.targetRef) ?? [];
      const req = requiredTargetCount(sel, bound.length);
      return bound.length >= req && dfs(idx + 1);
    }
    const allIds = getUnitIds(sel, bindings);
    const avail = allIds.filter((id) => !used.has(id));
    if (avail.length === 0 && nonUnitCounter) {
      const nonUnitCount = nonUnitCounter(sel);
      if (nonUnitCount !== null) {
        const req = requiredTargetCount(sel, nonUnitCount);
        return nonUnitCount >= req && dfs(idx + 1);
      }
    }
    if (sel.count === 'ALL') {
      const prev = sel.bindId ? bindings.get(sel.bindId) : undefined;
      if (sel.bindId) bindings.set(sel.bindId, avail);
      const ok = dfs(idx + 1);
      if (sel.bindId) {
        if (prev) bindings.set(sel.bindId, prev);
        else bindings.delete(sel.bindId);
      }
      return ok;
    }
    const req = requiredTargetCount(sel, avail.length);
    if (req <= 0) return dfs(idx + 1);
    if (avail.length < req) return false;
    const chosen: string[] = [];
    const pick = (start: number, left: number): boolean => {
      if (left === 0) {
        const prev = sel.bindId ? bindings.get(sel.bindId) : undefined;
        if (sel.bindId) bindings.set(sel.bindId, [...chosen]);
        const ok = dfs(idx + 1);
        if (sel.bindId) {
          if (prev) bindings.set(sel.bindId, prev);
          else bindings.delete(sel.bindId);
        }
        return ok;
      }
      for (let i = start; i <= avail.length - left; i += 1) {
        used.add(avail[i]);
        chosen.push(avail[i]);
        if (pick(i + 1, left - 1)) return true;
        chosen.pop();
        used.delete(avail[i]);
      }
      return false;
    };
    return pick(0, req);
  };
  return dfs(0);
}

/**
 * Resolves modalGroup selections across candidate clauses.
 * Groups sharing a modalGroup yield exactly one clause; if no modalGroup is set
 * and multiple clauses exist, treats the list as a single mutually-exclusive choice.
 */
export function selectModalClauses(
  clauses: EffectClauseAst[],
  pickModal: () => number | null
): { selected: EffectClauseAst[]; invalidIndex?: number } {
  if (clauses.length <= 1) return { selected: clauses };
  const hasModalGroup = clauses.some((c) => c.modalGroup !== undefined);
  if (!hasModalGroup) {
    const idx = pickModal() ?? 0;
    const chosen = clauses[idx];
    return chosen ? { selected: [chosen] } : { selected: [], invalidIndex: idx };
  }
  const seenGroups = new Set<string>();
  const selected: EffectClauseAst[] = [];
  for (const c of clauses) {
    if (!c.modalGroup) {
      selected.push(c);
      continue;
    }
    if (seenGroups.has(c.modalGroup)) continue;
    seenGroups.add(c.modalGroup);
    const group = clauses.filter((x) => x.modalGroup === c.modalGroup);
    const idx = group.length > 1 ? pickModal() ?? 0 : 0;
    const chosen = group[idx];
    if (!chosen) return { selected: [], invalidIndex: idx };
    selected.push(chosen);
  }
  return { selected };
}

export function assertMandatoryTargetsHelper(
  state: ChainMatchState,
  steps: EffectStep[],
  side: ChainSide,
  selfUnit: ChainUnitInstance | undefined,
  cost: ActivationCost | undefined,
  findLegal: (sel: TargetSelector, s: ChainSide, self?: ChainUnitInstance, bindings?: Map<string, string[]>) => { side: ChainSide; unit: ChainUnitInstance }[]
): void {
  if (cost?.restTarget) {
    const restCandidates = findLegal(cost.restTarget, side, selfUnit);
    if (restCandidates.length < requiredTargetCount(cost.restTarget, restCandidates.length)) {
      throw new ChainFailError('NO_LEGAL_TARGET', 'No legal target for restTarget activation cost.');
    }
  }
  if (cost?.destroyTarget && findLegal(cost.destroyTarget, side, selfUnit).length === 0) {
    throw new ChainFailError('NO_LEGAL_TARGET', 'No legal target for destroyTarget activation cost.');
  }
  const boundIds = new Set<string>();
  const hasDeferredRef = (sel: TargetSelector): boolean =>
    Boolean(sel.targetRef) ||
    (typeof sel.lvMaxRef === 'object' && boundIds.has(sel.lvMaxRef.targetRef)) ||
    (typeof sel.apMaxRef === 'object' && boundIds.has(sel.apMaxRef.targetRef));
  for (const s of steps) {
    if (s.action === 'CHOOSE_TARGETS') {
      if (!s.optional) {
        const ok = canSatisfyChooseTargets(
          s.targets,
          (sel, bindings) => findLegal(sel, side, selfUnit, bindings).map((c) => c.unit.instanceId),
          (sel, bindings) => {
            const zone = sel.zone === 'HAND' ? 'HAND' : 'TRASH';
            const ownerP = state.players[resolveSide(side, sel.owner)];
            const pool = zone === 'HAND' ? ownerP.hand : ownerP.trash;
            return pool.filter((c) => matchesCardSelectorChain(c, sel, zone, selfUnit, state, bindings)).length;
          },
          undefined,
          (sel) => countNonUnitTargets(state, side, sel)
        );
        if (!ok) {
          throw new ChainFailError('NO_LEGAL_TARGET', 'Cannot atomically assign mandatory CHOOSE_TARGETS.');
        }
      }
      for (const sel of s.targets) {
        if (sel.bindId) boundIds.add(sel.bindId);
      }
    } else if (
      s.action === 'DESTROY' ||
      s.action === 'BOUNCE' ||
      s.action === 'REST' ||
      s.action === 'FREEZE' ||
      s.action === 'DEAL_DAMAGE'
    ) {
      if (s.target.bindId) boundIds.add(s.target.bindId);
      const targetsUnit =
        (s.target.cardType === 'UNIT' || s.target.cardTypes?.includes('UNIT')) &&
        (!s.target.zone || s.target.zone === 'BATTLE_AREA');
      if (
        targetsUnit &&
        !hasDeferredRef(s.target) &&
        s.target.count !== 'ALL' &&
        s.target.count !== 'UP_TO' &&
        !s.target.self
      ) {
        if (findLegal(s.target, side, selfUnit).length === 0) {
          throw new ChainFailError('NO_LEGAL_TARGET', `No legal target for ${s.action}.`);
        }
      }
    } else if (s.action === 'FORCE_BATTLE_DAMAGE_STEP') {
      if (!s.attacker.self && !hasDeferredRef(s.attacker) && findLegal(s.attacker, side, selfUnit).length === 0) {
        throw new ChainFailError('NO_LEGAL_TARGET', 'No legal attacker for FORCE_BATTLE_DAMAGE_STEP.');
      }
      if (!s.defender.self && !hasDeferredRef(s.defender) && findLegal(s.defender, side, selfUnit).length === 0) {
        throw new ChainFailError('NO_LEGAL_TARGET', 'No legal defender for FORCE_BATTLE_DAMAGE_STEP.');
      }
    }
  }
}

export function executeChooseTargetsHelper(
  state: ChainMatchState,
  side: ChainSide,
  step: Extract<EffectStep, { action: 'CHOOSE_TARGETS' }>,
  selfUnit: ChainUnitInstance | undefined,
  targetBindings: Map<string, string[]> | undefined,
  findLegal: (sel: TargetSelector, s: ChainSide, self?: ChainUnitInstance, bindings?: Map<string, string[]>) => { side: ChainSide; unit: ChainUnitInstance }[],
  nextOptionalAccept: (defaultAccept: boolean) => boolean,
  nextTargets: () => string[] | null,
  strictMandatory = false
): boolean {
  if (step.optional && !nextOptionalAccept(true)) return false;
  const used = new Set<string>();
  for (const sel of step.targets) {
    if (sel.zone === 'TRASH' || sel.zone === 'HAND') {
      const zone = sel.zone;
      const ownerP = state.players[resolveSide(side, sel.owner)];
      const pool = zone === 'HAND' ? ownerP.hand : ownerP.trash;
      const matches = pool.filter((c) => matchesCardSelectorChain(c, sel, zone, selfUnit, state, targetBindings));
      const req = requiredTargetCount(sel, matches.length);
      if (matches.length < req) {
        if (step.optional || !strictMandatory) return false;
        throw new ChainFailError('NO_LEGAL_TARGET', `No legal card target in ${zone}.`);
      }
      continue;
    }
    if (sel.targetRef && targetBindings) {
      const live = (targetBindings.get(sel.targetRef) ?? []).filter((id) => Boolean(findUnitById(state, id)));
      if (live.length < requiredTargetCount(sel, live.length)) return false;
      if (sel.bindId) targetBindings.set(sel.bindId, live);
      continue;
    }
    const nonUnitCount = countNonUnitTargets(state, side, sel);
    if (nonUnitCount !== null) {
      const req = requiredTargetCount(sel, nonUnitCount);
      if (nonUnitCount < req) {
        if (step.optional || !strictMandatory) return false;
        throw new ChainFailError('NO_LEGAL_TARGET', 'Not enough legal non-unit targets for CHOOSE_TARGETS.');
      }
      continue;
    }
    const cands = findLegal(sel, side, selfUnit, targetBindings).filter(
      (c) => !used.has(c.unit.instanceId)
    );
    const req = requiredTargetCount(sel, cands.length);
    if (sel.count !== 'UP_TO' && cands.length < req) {
      if (step.optional || !strictMandatory) return false;
      throw new ChainFailError('NO_LEGAL_TARGET', 'Not enough distinct legal targets for CHOOSE_TARGETS.');
    }
    const candSet = new Set(cands.map((c) => c.unit.instanceId));
    const witnessIds = sel.count === 'ALL' ? cands.map((c) => c.unit.instanceId) : nextTargets();
    const defaultCount = sel.count === 'UP_TO' ? Math.min(sel.maxCount ?? 1, cands.length) : req;
    const picked = witnessIds ?? cands.slice(0, defaultCount).map((c) => c.unit.instanceId);
    if (sel.count === 'UP_TO' && sel.maxCount !== undefined && picked.length > sel.maxCount) {
      throw new ChainFailError('INVALID_TARGET', `CHOOSE_TARGETS UP_TO exceeded maxCount ${sel.maxCount}.`);
    }
    for (const id of picked) {
      if (!candSet.has(id) || used.has(id)) {
        throw new ChainFailError('INVALID_TARGET', `Illegal CHOOSE_TARGETS choice ${id}.`);
      }
      used.add(id);
    }
    if (picked.length < req) {
      if (step.optional || !strictMandatory) return false;
      throw new ChainFailError('NO_LEGAL_TARGET', 'Insufficient targets selected for CHOOSE_TARGETS.');
    }
    if (targetBindings) {
      if (sel.bindId) targetBindings.set(sel.bindId, picked);
      else if (step.targets.length === 1) targetBindings.set('__last', picked);
    }
  }
  return true;
}
