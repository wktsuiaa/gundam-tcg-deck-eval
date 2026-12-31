import { type IToken } from 'chevrotain';
import type { EffectCondition, EffectStep, TargetSelector, TriggerEvent } from '../effect-parser.ts';
import { lowerTargetSelector } from './lower-selectors.ts';
import { findWordSeq, hasAnyWord, hasWordSeq } from './token-utils.ts';

export interface LoweringState {
  nextBindSeq: number;
  lastBindId?: string;
  boundSelectors: Map<string, TargetSelector>;
  lastDualBindIds?: [string, string];
  pendingPlayerCondition?: EffectCondition;
  lastChosenPlayerOwner?: 'ENEMY' | 'SELF';
  devCost?: number;
  triggerEvent?: TriggerEvent;
  /** Most recent Guard Condition, reused by elliptical guards such as "If 5 or more are in play" (GD03-117). */
  lastCondition?: EffectCondition;
  depth: number;
  diagnostics: { code: 'NO_LOWERING' | 'UNPARSED_RESIDUAL'; message: string }[];
}

export function createLoweringState(opts?: {
  depth?: number;
  devCost?: number;
  triggerEvent?: TriggerEvent;
}): LoweringState {
  return {
    nextBindSeq: 1,
    boundSelectors: new Map<string, TargetSelector>(),
    depth: opts?.depth ?? 0,
    devCost: opts?.devCost,
    triggerEvent: opts?.triggerEvent,
    diagnostics: [],
  };
}

export function cloneChildState(parent: LoweringState): LoweringState {
  return {
    nextBindSeq: parent.nextBindSeq,
    lastBindId: parent.lastBindId,
    boundSelectors: new Map(parent.boundSelectors),
    lastDualBindIds: parent.lastDualBindIds,
    devCost: parent.devCost,
    triggerEvent: parent.triggerEvent,
    depth: parent.depth + 1,
    diagnostics: parent.diagnostics,
  };
}

export function allocateBindId(state: LoweringState, sel: TargetSelector): string {
  const bindId = `t${state.nextBindSeq}`;
  state.nextBindSeq += 1;
  state.boundSelectors.set(bindId, sel);
  state.lastBindId = bindId;
  return bindId;
}

export function refSelector(state: LoweringState, bindId: string): TargetSelector {
  const base = state.boundSelectors.get(bindId);
  if (!base) return { owner: 'ANY', targetRef: bindId };
  // "This Unit" is already unambiguous; runtimes never bind self selectors, so keep it a plain self target.
  const copy: TargetSelector = base.self ? { ...base } : { ...base, targetRef: bindId };
  delete copy.bindId;
  return copy;
}

export const SELF_UNIT_TARGET: TargetSelector = { owner: 'SELF', self: true, cardType: 'UNIT' };

const ANAPHORIC_PHRASES = [
  ['it'],
  ['its'],
  ['them'],
  ['they'],
  ['their'],
  ['both'],
  ['that', 'unit'],
  ['those', 'units'],
  ['that', 'enemy', 'unit'],
  ['the', 'chosen', 'unit'],
  ['the', 'revealed', 'card'],
  ['that', 'unit', '/', 'base'],
  ['that', 'card'],
];

export function isPureAnaphoricSlice(toks: IToken[]): boolean {
  if (toks.length === 0) return false;
  const words = toks.map((t) => t.image.toLowerCase());
  return ANAPHORIC_PHRASES.some(
    (seq) => seq.length === words.length && seq.every((w, idx) => words[idx] === w)
  );
}

export function resolveSubjectTokens(toks: IToken[], state: LoweringState): TargetSelector {
  const head = toks[0]?.image.toLowerCase();
  const isPure = isPureAnaphoricSlice(toks);

  if (isPure && state.lastBindId) {
    const bound = state.boundSelectors.get(state.lastBindId);
    const wantsEnemy = hasAnyWord(toks, ['enemy']);
    if (wantsEnemy && bound?.owner === 'SELF') {
      return lowerTargetSelector(toks, state);
    }
    return refSelector(state, state.lastBindId);
  }

  // Fallback for "that Unit" inside reactive triggers with an actorFilter (e.g. GD04-126)
  if (isPure && hasWordSeq(toks, ['that', 'unit']) && state.triggerEvent?.actorFilter) {
    return {
      owner: state.triggerEvent.actorFilter.owner === 'ANY' ? 'ENEMY' : state.triggerEvent.actorFilter.owner,
      cardType: 'UNIT',
      count: 1,
    };
  }
  if (isPure && hasWordSeq(toks, ['that', 'enemy', 'unit'])) {
    return { owner: 'ENEMY', cardType: 'UNIT', count: 1 };
  }
  if (isPure && (head === 'it' || head === 'they')) {
    return state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
  }
  if (head === 'that' && toks.length === 2 && (toks[1]?.image.toLowerCase() === 'unit/base' || toks[1]?.image.toLowerCase() === 'card')) {
    if (state.lastBindId) return refSelector(state, state.lastBindId);
  }
  return lowerTargetSelector(toks, state);
}

export function findScaleSlice(toks: IToken[]): IToken[] | undefined {
  const eqIdx = findWordSeq(toks, ['equal', 'to']);
  if (eqIdx >= 0) return toks.slice(eqIdx);
  const forEachIdx = findWordSeq(toks, ['for', 'each']);
  if (forEachIdx >= 0) return toks.slice(forEachIdx);
  const sameIdx = findWordSeq(toks, ['same', 'number', 'of']);
  if (sameIdx >= 0) return toks.slice(sameIdx);
  return undefined;
}

export function mapDualOrSingle(
  targetToks: IToken[],
  state: LoweringState,
  build: (target: TargetSelector) => EffectStep
): EffectStep[] {
  if (
    state.lastDualBindIds &&
    (hasAnyWord(targetToks, ['them', 'both']) || hasWordSeq(targetToks, ['those', 'units']))
  ) {
    const [a, b] = state.lastDualBindIds;
    return [build(refSelector(state, a)), build(refSelector(state, b))];
  }
  return [build(resolveSubjectTokens(targetToks, state))];
}

export function hasMeaningfulFilter(sel: TargetSelector): boolean {
  return Boolean(
    sel.trait ||
      sel.traits?.length ||
      sel.color ||
      sel.notColor ||
      sel.nameContains ||
      sel.anyNames?.length ||
      sel.lvMin !== undefined ||
      sel.lvMax !== undefined ||
      sel.keyword ||
      sel.token ||
      sel.excludeToken ||
      (sel.cardType && sel.cardType !== 'CARD') ||
      sel.cardTypes?.length
  );
}

/**
 * Runtimes bind only Battle Area units, so a choice from the trash or hand folds into the action
 * that consumes it ("That player chooses 2 Unit cards from their trash. Exile them." on ST14-003).
 * Unconsumed choices stay as CHOOSE_TARGETS steps.
 */
export function foldOffBoardChoices(steps: EffectStep[]): EffectStep[] {
  const offBoard = new Map<string, TargetSelector>();
  const collect = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(collect);
    if (!v || typeof v !== 'object') return;
    const step = v as EffectStep;
    if (step.action === 'CHOOSE_TARGETS' && step.targets.length === 1) {
      const t = step.targets[0];
      if (t.bindId && (t.zone === 'TRASH' || t.zone === 'HAND')) {
        const { bindId, ...rest } = t;
        offBoard.set(bindId, rest);
      }
    }
    Object.values(v).forEach(collect);
  };
  collect(steps);
  if (offBoard.size === 0) return steps;
  const consumed = new Set<string>();
  const json = JSON.stringify(steps, (_k, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && 'owner' in v && 'targetRef' in v) {
      const ref = (v as TargetSelector).targetRef!;
      const sel = offBoard.get(ref);
      if (sel) {
        consumed.add(ref);
        return sel;
      }
    }
    return v;
  });
  const rewritten = JSON.parse(json) as EffectStep[];
  const drop = (list: EffectStep[]): EffectStep[] =>
    list
      .filter((s) => !(s.action === 'CHOOSE_TARGETS' && s.targets.length === 1 && consumed.has(s.targets[0].bindId ?? '')))
      .map((s) => ('thenSteps' in s && Array.isArray(s.thenSteps) ? { ...s, thenSteps: drop(s.thenSteps) } : s));
  return drop(rewritten);
}
