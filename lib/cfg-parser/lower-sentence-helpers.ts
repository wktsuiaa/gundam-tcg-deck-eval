import { type IToken } from 'chevrotain';
import type {
  EffectClause,
  EffectCondition,
  EffectDuration,
  EffectStep,
  EffectTiming,
  LinkRequirement,
  TargetSelector,
} from '../effect-parser.ts';
import { lowerConditionTokens } from './lower-conditions.ts';
import {
  lowerDuration,
  lowerFilterSelector,
  lowerTargetSelector,
  lowerTriggerEventFromTokens,
} from './lower-selectors.ts';
import { type LoweringState, SELF_UNIT_TARGET, refSelector } from './lowering-state.ts';
import { lowerBasicSentenceTokens } from './lower-steps-basic.ts';
import { Comma, NumberTok } from './tokens.ts';
import {
  extractAllTraitsFromTokens,
  findWordSeq,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  parseLvConstraintFromTokens,
} from './token-utils.ts';

export function isIfPreviousCondition(condToks: IToken[]): boolean {
  return (
    hasWordSeq(condToks, ['if', 'you', 'do']) ||
    hasWordSeq(condToks, ['if', 'you', 'draw']) ||
    hasWordSeq(condToks, ['if', 'you', 'drew']) ||
    hasWordSeq(condToks, ['if', 'they', 'draw']) ||
    hasWordSeq(condToks, ['if', 'they', 'drew']) ||
    hasWordSeq(condToks, ['if', 'you', 'discard']) ||
    hasWordSeq(condToks, ['if', 'you', 'discarded']) ||
    hasWordSeq(condToks, ['if', 'you', 'place']) ||
    hasWordSeq(condToks, ['if', 'you', 'placed']) ||
    hasWordSeq(condToks, ['if', 'you', 'increase']) ||
    hasWordSeq(condToks, ['if', 'you', 'exile']) ||
    hasWordSeq(condToks, ['if', 'you', 'destroy']) ||
    hasWordSeq(condToks, ['if', 'you', 'destroyed']) ||
    hasWordSeq(condToks, ['if', 'a', 'unit', 'is', 'destroyed']) ||
    hasWordSeq(condToks, ['if', 'an', 'enemy', 'unit', 'is', 'destroyed']) ||
    hasWordSeq(condToks, ['if', 'this', 'effect', 'rested']) ||
    hasWordSeq(condToks, ['if', 'they', "don't"]) ||
    hasWordSeq(condToks, ['if', 'they', "didn't"])
  );
}

export function lowerIfPreviousSucceeded(
  condToks: IToken[],
  thenToks: IToken[],
  state: LoweringState
): Extract<EffectStep, { action: 'IF_PREVIOUS_SUCCEEDED' }> | null {
  const low = condToks.map((t) => t.image.toLowerCase());
  const negated =
    hasWordSeq(condToks, ['you', "didn't"]) ||
    hasWordSeq(condToks, ['you', "don't"]) ||
    hasWordSeq(condToks, ['they', "didn't"]) ||
    hasWordSeq(condToks, ['they', "don't"]) ||
    hasWordSeq(condToks, ['it', 'is', 'not']);

  if (!isIfPreviousCondition(condToks)) return null;

  const lv = parseLvConstraintFromTokens(condToks);
  const traits = extractAllTraitsFromTokens(condToks);
  const drawAccepted = low.includes('draw') || low.includes('drew');
  const placedFromDeck = low.includes('place') || low.includes('placed');
  const isLinked = hasWordSeq(condToks, ['link', 'unit']) || hasWordSeq(condToks, ['link', "unit's"]);
  const cardType = hasAnyWord(condToks, ['command', 'commands'])
    ? 'COMMAND'
    : hasAnyWord(condToks, ['pilot', 'pilots'])
    ? 'PILOT'
    : hasAnyWord(condToks, ['base', 'bases'])
    ? 'BASE'
    : hasAnyWord(condToks, ['unit', 'units'])
    ? 'UNIT'
    : undefined;
  const count = hasWordSeq(condToks, ['if', 'this', 'effect', 'rested'])
    ? parseIntTok(condToks.find((t) => t.tokenType === NumberTok))
    : undefined;

  const filter = {
    ...(count !== undefined ? { count } : {}),
    ...(lv.lvMin !== undefined ? { lvMin: lv.lvMin } : {}),
    ...(cardType ? { cardType } : {}),
    ...(traits.length > 0 ? { traits } : {}),
    ...(isLinked ? { linked: true } : {}),
    ...(drawAccepted ? { drawAccepted: true } : {}),
    ...(placedFromDeck ? { placedFromDeck: true } : {}),
  };

  const thenSteps = lowerBasicSentenceTokens(thenToks, state);
  return {
    action: 'IF_PREVIOUS_SUCCEEDED',
    ...(negated ? { negated: true } : {}),
    ...(Object.keys(filter).length > 0 ? { filter } : {}),
    thenSteps,
  };
}

export function buildInlineGrantClause(
  timings: EffectTiming[],
  triggerToks: IToken[] | undefined,
  bodySentences: IToken[][],
  state: LoweringState,
  buildLinkReqFn?: (timings: EffectTiming[]) => LinkRequirement | undefined
): EffectClause {
  const triggerParsed = triggerToks
    ? lowerTriggerEventFromTokens(triggerToks, undefined, lowerConditionTokens)
    : undefined;
  if (triggerParsed?.diagnostic) {
    state.diagnostics.push(triggerParsed.diagnostic);
  }
  const allTimings = new Set<EffectTiming>(timings);
  if (triggerParsed?.triggerEvent) allTimings.add(triggerParsed.triggerEvent.kind);
  const tList = [...allTimings];
  const resolvedTimings: EffectTiming[] = tList.length > 0 ? tList : ['CONTINUOUS'];
  const linkReq = buildLinkReqFn?.(resolvedTimings);

  const steps: EffectStep[] = [];
  for (const sToks of bodySentences) {
    if (sToks.length === 0) continue;
    const head = sToks[0]?.image.toLowerCase();
    if (head === 'if' || head === 'while') {
      const commaIdx = sToks.findIndex((t) => t.tokenType === Comma);
      if (commaIdx > 1) {
        const cond = lowerConditionTokens(sToks.slice(0, commaIdx), state);
        const bodySteps = lowerBasicSentenceTokens(sToks.slice(commaIdx + 1), state);
        if (cond) {
          steps.push({ action: 'IF_CONDITION', condition: cond, thenSteps: bodySteps });
          continue;
        }
      }
    }
    steps.push(...lowerBasicSentenceTokens(sToks, state));
  }
  const raw = [
    ...(triggerToks
      ? [
          triggerToks[triggerToks.length - 1]?.tokenType === Comma
            ? triggerToks.map((t) => t.image).join(' ')
            : triggerToks.map((t) => t.image).join(' ') + ',',
        ]
      : []),
    ...bodySentences.map((s) => s.map((t) => t.image).join(' ')),
  ].join(' ');

  return {
    raw,
    timings: resolvedTimings,
    oncePerTurn: false,
    ...(triggerParsed?.triggerEvent ? { triggerEvent: triggerParsed.triggerEvent } : {}),
    ...(triggerParsed?.extraCondition ? { condition: triggerParsed.extraCondition } : {}),
    ...(linkReq ? { linkRequirement: linkReq } : {}),
    steps,
  };
}

export function tryLowerWhenDamageReduce(
  whenToks: IToken[],
  bodyToks: IToken[],
  state: LoweringState,
  durationOverride?: EffectDuration
): EffectStep[] | null {
  if (!hasAnyWord(whenToks, ['receive', 'receives']) || !hasAnyWord(whenToks, ['damage']) || !hasWordSeq(bodyToks, ['reduce'])) {
    return null;
  }
  const trg = lowerTriggerEventFromTokens(whenToks, undefined, lowerConditionTokens);
  if (!trg.triggerEvent) return null;
  const dmgSteps = lowerBasicSentenceTokens(bodyToks, state);
  const dur = durationOverride ?? lowerDuration(whenToks);
  const target: TargetSelector =
    trg.triggerEvent.targetKind === 'SHIELD'
      ? { owner: 'SELF', cardType: 'SHIELD', count: 1 }
      : hasWordSeq(whenToks, ['unit', 'token']) ||
        (hasAnyWord(whenToks, ['friendly', 'your']) && !hasWordSeq(whenToks, ['this', 'unit']))
      ? { ...lowerTargetSelector(whenToks), owner: 'SELF' }
      : state.lastBindId
      ? refSelector(state, state.lastBindId)
      : SELF_UNIT_TARGET;
  const fromIdx = findWordSeq(whenToks, ['from']);
  const sourceFilter: TargetSelector | undefined =
    fromIdx >= 0
      ? lowerFilterSelector(whenToks.slice(fromIdx + 1))
      : hasAnyWord(whenToks, ['enemy', 'opponent'])
      ? { owner: 'ENEMY' }
      : undefined;
  for (const ds of dmgSteps) {
    if (ds.action === 'DAMAGE_PROOF') {
      if (dur) ds.duration = dur;
      ds.damageType = trg.triggerEvent.damageType ?? 'ANY';
      ds.target = target;
      if (sourceFilter && !ds.sourceFilter) ds.sourceFilter = sourceFilter;
    }
  }
  return dmgSteps.length > 0 ? dmgSteps : null;
}

export function tryLowerThenTurnConditional(
  sToks: IToken[],
  state: LoweringState
): EffectStep[] | null {
  if (sToks[0]?.image.toLowerCase() !== 'then' || sToks[1]?.tokenType !== Comma) {
    return null;
  }
  let rem = sToks.slice(2);
  let leadTurnCond: EffectCondition | undefined;
  if (hasWordSeq(rem.slice(0, 4), ['during', 'your', 'turn', ','])) {
    leadTurnCond = { kind: 'IS_YOUR_TURN' };
    rem = rem.slice(4);
  } else if (
    hasWordSeq(rem.slice(0, 4), ['during', 'this', 'turn', ',']) ||
    hasWordSeq(rem.slice(0, 4), ['during', 'this', 'battle', ','])
  ) {
    rem = rem.slice(4);
  }
  const remHead = rem[0]?.image.toLowerCase();
  if (remHead !== 'if' && remHead !== 'while') {
    return null;
  }
  const commaIdx = rem.findIndex((t) => t.tokenType === Comma);
  if (commaIdx <= 1) {
    return null;
  }
  const inlineCond = lowerConditionTokens(rem.slice(0, commaIdx), state);
  const finalCond: EffectCondition | undefined =
    leadTurnCond && inlineCond
      ? { kind: 'ALL_OF', conditions: [leadTurnCond, inlineCond] }
      : inlineCond ?? leadTurnCond;
  const bodyToks = rem.slice(commaIdx + 1);
  const thenSteps = lowerBasicSentenceTokens(bodyToks, state);
  return finalCond
    ? [{ action: 'IF_CONDITION', condition: finalCond, thenSteps }]
    : thenSteps;
}
