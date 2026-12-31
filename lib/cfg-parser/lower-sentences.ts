import { type CstNode, type IToken } from 'chevrotain';
import type {
  EffectClause,
  EffectCondition,
  EffectStep,
  EffectTiming,
  LinkRequirement,
} from '../effect-parser.ts';
import { lowerConditionTokens } from './lower-conditions.ts';
import { consumeLookTopFollowUps, findTrailingLookTop, type LookTopStep } from './lower-looktop.ts';
import {
  buildInlineGrantClause,
  lowerIfPreviousSucceeded,
  tryLowerThenTurnConditional,
  tryLowerWhenDamageReduce,
} from './lower-sentence-helpers.ts';
import {
  lowerDuration,
  lowerTriggerEventFromTokens,
} from './lower-selectors.ts';
import { type LoweringState, SELF_UNIT_TARGET, cloneChildState, refSelector } from './lowering-state.ts';
import { lowerBasicSentenceTokens, resolveSubjectTokens } from './lower-steps-basic.ts';
import { Comma, Colon, CostSep, KwInstead, TimingTag } from './tokens.ts';
import {
  findWordSeq,
  flattenCstTokens,
  hasAnyWord,
  hasWordSeq,
  parseTimingTagString,
} from './token-utils.ts';

function getGrantTarget(state: LoweringState) {
  return state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
}

function isStandaloneChooseOnly(steps: EffectStep[]): boolean {
  return steps.length === 1 && steps[0].action === 'CHOOSE_TARGETS';
}

function findLastActionStep(steps: EffectStep[]): EffectStep | undefined {
  for (let idx = steps.length - 1; idx >= 0; idx -= 1) {
    const s = steps[idx];
    if (s.action !== 'IF_CONDITION' && s.action !== 'CHOOSE_TARGETS' && s.action !== 'IF_PREVIOUS_SUCCEEDED') {
      return s;
    }
  }
  return undefined;
}

export function lowerSentenceNodes(
  sentenceNodes: CstNode[],
  state: LoweringState,
  buildLinkReqFn?: (timings: EffectTiming[]) => LinkRequirement | undefined
): { steps: EffectStep[]; inlineCondition?: EffectCondition; modalGroup?: string } {
  const steps: EffectStep[] = [];

  let i = 0;
  while (i < sentenceNodes.length) {
    const node = sentenceNodes[i];
    const ch = node.children;

    // 1. Grant effect sentence
    if (ch.grantEffectSentence) {
      const gNode = ch.grantEffectSentence[0] as CstNode;
      const gCh = gNode.children;
      const allG = flattenCstTokens(gNode);
      const sepIdx = allG.findIndex((t) => t.tokenType === CostSep || t.tokenType === Colon);
      const headToks = sepIdx >= 0 ? allG.slice(0, sepIdx) : allG;
      const gainsIdx = findWordSeq(headToks, ['gains']);
      const subjToks = gainsIdx > 0 ? headToks.slice(0, gainsIdx) : headToks;
      const target = resolveSubjectTokens(subjToks, state);
      const duration = lowerDuration(headToks) ?? 'THIS_TURN';

      const subTimings = new Set<EffectTiming>();
      const meta = { oncePerTurn: false };
      for (const tp of (gCh.timingPrefix ?? []) as CstNode[]) {
        for (const t of flattenCstTokens(tp)) {
          if (t.tokenType === TimingTag) parseTimingTagString(t.image, subTimings, meta);
        }
      }
      if (gCh.turnPhaseLead) {
        const tpToks = flattenCstTokens(gCh.turnPhaseLead[0] as CstNode);
        if (hasWordSeq(tpToks, ['at', 'the', 'end'])) subTimings.add('END_OF_TURN');
        else if (hasWordSeq(tpToks, ['at', 'the', 'start'])) subTimings.add('START_OF_OPPONENT_TURN');
      }
      const triggerToks = gCh.whenTriggerClause
        ? flattenCstTokens(gCh.whenTriggerClause[0] as CstNode)
        : undefined;
      const bodyNodes = (gCh.simpleSentenceUnit ?? []) as CstNode[];
      const bodySentences = bodyNodes.map((bn) => flattenCstTokens(bn));
      const subState = cloneChildState(state);
      subState.lastBindId = undefined;
      subState.boundSelectors.clear();
      const clause = buildInlineGrantClause([...subTimings], triggerToks, bodySentences, subState, buildLinkReqFn);
      steps.push({ action: 'GRANT_CLAUSE', clause, duration, target });
      i += 1;
      continue;
    }

    // 2. Duration lead sentence ("During this turn/battle, when/if ...")
    if (ch.durationLeadSentence) {
      const dNode = ch.durationLeadSentence[0] as CstNode;
      const dCh = dNode.children;
      const allD = flattenCstTokens(dNode);
      const commaIdx = allD.findIndex((t) => t.tokenType === Comma);
      const leadToks = commaIdx >= 0 ? allD.slice(0, commaIdx) : allD;
      const duration = lowerDuration(leadToks) ?? 'THIS_TURN';

      if (dCh.whenTriggerSentence) {
        const wNode = dCh.whenTriggerSentence[0] as CstNode;
        const whenToks = flattenCstTokens(wNode.children.whenTriggerClause[0] as CstNode);
        const bodyToks = flattenCstTokens(wNode).slice(whenToks.length);
        const dmgProofSteps = tryLowerWhenDamageReduce(whenToks, bodyToks, state, duration);
        if (dmgProofSteps) {
          steps.push(...dmgProofSteps);
          i += 1;
          continue;
        }

        const subState = cloneChildState(state);
        const initSteps = lowerBasicSentenceTokens(bodyToks, subState);
        const lookStep = findTrailingLookTop(initSteps);
        if (lookStep) {
          const { extraSteps, nextIdx, consumedRaw } = consumeLookTopFollowUps(lookStep, sentenceNodes, i + 1);
          const triggerParsed = lowerTriggerEventFromTokens(whenToks, undefined, lowerConditionTokens);
          if (triggerParsed.diagnostic || !triggerParsed.triggerEvent) {
            state.diagnostics.push(triggerParsed.diagnostic ?? { code: 'NO_LOWERING', message: 'Unlowered granted trigger' });
            i = nextIdx;
            continue;
          }
          const resolvedTimings: EffectTiming[] = [triggerParsed.triggerEvent.kind];
          const linkReq = buildLinkReqFn?.(resolvedTimings);
          const clause: EffectClause = {
            raw: [whenToks.map((t) => t.image).join(' ') + ',', bodyToks.map((t) => t.image).join(' '), ...consumedRaw].join(' '),
            timings: resolvedTimings,
            oncePerTurn: false,
            triggerEvent: triggerParsed.triggerEvent,
            ...(triggerParsed.extraCondition ? { condition: triggerParsed.extraCondition } : {}),
            ...(linkReq ? { linkRequirement: linkReq } : {}),
            steps: [...initSteps, ...extraSteps],
          };
          steps.push({ action: 'GRANT_CLAUSE', clause, duration, target: getGrantTarget(state) });
          i = nextIdx;
          continue;
        }

        const followToksList: IToken[][] = [bodyToks];
        while (i + 1 < sentenceNodes.length) {
          const nextToks = flattenCstTokens(sentenceNodes[i + 1]);
          const firstN = nextToks[0]?.image.toLowerCase();
          if (
            firstN === 'set' ||
            firstN === 'it' ||
            firstN === 'they' ||
            firstN === 'rest' ||
            firstN === 'destroy' ||
            firstN === 'return' ||
            firstN === 'exile' ||
            firstN === 'draw' ||
            firstN === 'discard' ||
            hasWordSeq(nextToks, ['deal'])
          ) {
            followToksList.push(nextToks);
            i += 1;
          } else {
            break;
          }
        }
        const clause = buildInlineGrantClause([], whenToks, followToksList, cloneChildState(state), buildLinkReqFn);
        steps.push({ action: 'GRANT_CLAUSE', clause, duration, target: getGrantTarget(state) });
        i += 1;
        continue;
      }

      if (dCh.conditionalSentence) {
        const cNode = dCh.conditionalSentence[0] as CstNode;
        const cCondToks = flattenCstTokens(cNode.children.conditionExpr?.[0] as CstNode);
        const allC = flattenCstTokens(cNode);
        const comma2Idx = allC.findIndex((t) => t.tokenType === Comma);
        const bodyToks = comma2Idx >= 0 ? allC.slice(comma2Idx + 1) : allC;
        if (hasAnyWord(cCondToks, ['destroy', 'destroys', 'destroyed']) && hasWordSeq(cCondToks, ['battle', 'damage'])) {
          const followToksList: IToken[][] = [bodyToks];
          while (i + 1 < sentenceNodes.length) {
            followToksList.push(flattenCstTokens(sentenceNodes[i + 1]));
            i += 1;
          }
          const clause = buildInlineGrantClause([], cCondToks, followToksList, cloneChildState(state), buildLinkReqFn);
          steps.push({ action: 'GRANT_CLAUSE', clause, duration, target: SELF_UNIT_TARGET });
          i += 1;
          continue;
        }
      }

      const bodyToks = commaIdx >= 0 ? allD.slice(commaIdx + 1) : allD;
      const andIdx = findWordSeq(bodyToks, ['and']);
      if (andIdx > 0 && hasAnyWord(bodyToks.slice(andIdx), ['if'])) {
        const part1 = bodyToks.slice(0, andIdx);
        const part2 = bodyToks.slice(andIdx + 1);
        steps.push(...lowerBasicSentenceTokens([...leadToks, ...part1], state));
        const commaP2 = part2.findIndex((t) => t.tokenType === Comma);
        if (commaP2 > 0) {
          const cond = lowerConditionTokens(part2.slice(0, commaP2), state);
          const thenSteps = lowerBasicSentenceTokens(part2.slice(commaP2 + 1), state);
          if (cond) {
            steps.push({ action: 'IF_CONDITION', condition: cond, thenSteps });
            i += 1;
            continue;
          }
        }
      }
      steps.push(...lowerBasicSentenceTokens(allD, state));
      i += 1;
      continue;
    }

    // 3. WhenTrigger sentence ("When it destroys an enemy Unit ... during this turn, if ..., draw 1.")
    if (ch.whenTriggerSentence) {
      const wNode = ch.whenTriggerSentence[0] as CstNode;
      const whenToks = flattenCstTokens(wNode.children.whenTriggerClause[0] as CstNode);
      const bodyToks = flattenCstTokens(wNode).slice(whenToks.length);
      const dmgProofSteps = tryLowerWhenDamageReduce(whenToks, bodyToks, state);
      if (dmgProofSteps) {
        steps.push(...dmgProofSteps);
        i += 1;
        continue;
      }
      const duration = lowerDuration(whenToks) ?? 'THIS_TURN';
      const clause = buildInlineGrantClause([], whenToks, [bodyToks], cloneChildState(state), buildLinkReqFn);
      const lookStep = findTrailingLookTop(clause.steps);
      let nextIdx = i + 1;
      if (lookStep) {
        const res = consumeLookTopFollowUps(lookStep, sentenceNodes, i + 1);
        clause.steps.push(...res.extraSteps);
        if (res.consumedRaw.length > 0) {
          clause.raw = [clause.raw, ...res.consumedRaw].join(' ');
        }
        nextIdx = res.nextIdx;
      }
      steps.push({ action: 'GRANT_CLAUSE', clause, duration, target: getGrantTarget(state) });
      i = nextIdx;
      continue;
    }

    // 4. Conditional sentence ("If X, action." or "If X, action instead.")
    if (ch.conditionalSentence) {
      const cNode = ch.conditionalSentence[0] as CstNode;
      const leadCondTok = (cNode.children.KwIf?.[0] ?? cNode.children.KwWhile?.[0]) as IToken | undefined;
      const exprToks = flattenCstTokens(cNode.children.conditionExpr?.[0] as CstNode);
      const condToks = leadCondTok ? [leadCondTok, ...exprToks] : exprToks;
      const allC = flattenCstTokens(cNode);
      const condEndOffset = exprToks.length > 0 ? exprToks[exprToks.length - 1].endOffset ?? 0 : 0;
      const commaTok = (cNode.children.Comma ?? []).find(
        (t) => (t as IToken).startOffset > condEndOffset
      ) as IToken | undefined;
      const splitOffset = commaTok?.endOffset ?? condEndOffset;
      const cleanBody = allC.filter((t) => t.startOffset > splitOffset);
      const isInstead = cleanBody.some((t) => t.tokenType === KwInstead);

      // Check IF_PREVIOUS_SUCCEEDED first — scopes across ALL remaining sentences in this clause
      const ifPrev = lowerIfPreviousSucceeded(condToks, cleanBody, state);
      if (ifPrev) {
        let nextIdx = i + 1;
        const lookStep = findTrailingLookTop(ifPrev.thenSteps);
        if (lookStep) {
          const res = consumeLookTopFollowUps(lookStep, sentenceNodes, nextIdx);
          ifPrev.thenSteps.push(...res.extraSteps);
          nextIdx = res.nextIdx;
        }
        if (nextIdx < sentenceNodes.length) {
          const tail = lowerSentenceNodes(sentenceNodes.slice(nextIdx), state, buildLinkReqFn);
          ifPrev.thenSteps.push(...tail.steps);
          nextIdx = sentenceNodes.length;
        }
        steps.push(ifPrev);
        i = nextIdx;
        continue;
      }

      // General conditional sentence -> IF_CONDITION
      const cond = lowerConditionTokens(condToks, state) ?? lowerEllipticalBoardCount(condToks, state);
      if (cond) state.lastCondition = cond;
      let thenSteps: EffectStep[] = [];
      const prevLookTop = [...steps].reverse().find((s): s is LookTopStep => s.action === 'LOOK_TOP');
      if (
        isInstead &&
        prevLookTop &&
        hasWordSeq(cleanBody, ['add']) &&
        hasWordSeq(cleanBody, ['to', 'your', 'hand'])
      ) {
        thenSteps = [
          {
            ...prevLookTop,
            revealSearch: true,
            pickedDestination: 'HAND',
            target: { owner: 'SELF', cardType: 'CARD', count: 1, zone: 'DECK' },
          },
        ];
      } else {
        let bodyScan = cleanBody;
        const bodyLeadDur = lowerDuration(bodyScan);
        if (
          hasWordSeq(bodyScan.slice(0, 4), ['during', 'this', 'turn', ',']) ||
          hasWordSeq(bodyScan.slice(0, 4), ['during', 'this', 'battle', ','])
        ) {
          bodyScan = bodyScan.slice(4);
        }
        const reduceIdx = findWordSeq(bodyScan, ['reduce']);
        const splitCommaIdx =
          bodyScan[0]?.image.toLowerCase() === 'when' && reduceIdx > 0
            ? bodyScan.slice(0, reduceIdx).findLastIndex((t) => t.tokenType === Comma)
            : -1;
        const directDmgProof =
          splitCommaIdx > 0
            ? tryLowerWhenDamageReduce(
                bodyScan.slice(0, splitCommaIdx + 1),
                bodyScan.slice(splitCommaIdx + 1),
                state,
                bodyLeadDur
              )
            : null;
        thenSteps = directDmgProof ?? lowerBasicSentenceTokens(cleanBody, state);
      }

      // Inherit prior stat duration on "... AP-6 instead" (GD06-121)
      if (isInstead) {
        const lastStat = [...steps].reverse().find((s) => s.action === 'MODIFY_AP' || s.action === 'MODIFY_HP');
        if (lastStat && (lastStat.action === 'MODIFY_AP' || lastStat.action === 'MODIFY_HP') && lastStat.duration) {
          for (const ts of thenSteps) {
            if ((ts.action === 'MODIFY_AP' || ts.action === 'MODIFY_HP') && !ts.duration) {
              ts.duration = lastStat.duration;
            }
          }
        }
      }

      let nextIdx = i + 1;
      // Handle "If ..., choose X instead." (clone prior action onto newly bound targetRef)
      // vs "If ..., you may choose X. It gains <Blocker>." (consume follow-up sentence; GD03-118)
      if (isStandaloneChooseOnly(thenSteps) && state.lastBindId) {
        const boundId = state.lastBindId;
        if (isInstead) {
          const lastAction = findLastActionStep(steps);
          if (lastAction && 'target' in lastAction && lastAction.target) {
            thenSteps.push({ ...lastAction, target: refSelector(state, boundId) } as EffectStep);
          }
        } else if (nextIdx < sentenceNodes.length) {
          const nextToks = flattenCstTokens(sentenceNodes[nextIdx]);
          thenSteps.push(...lowerBasicSentenceTokens(nextToks, state));
          nextIdx += 1;
        }
      }

      const lookStep = findTrailingLookTop(thenSteps);
      if (lookStep) {
        const res = consumeLookTopFollowUps(lookStep, sentenceNodes, nextIdx);
        thenSteps.push(...res.extraSteps);
        nextIdx = res.nextIdx;
      }

      if (cond) {
        steps.push({
          action: 'IF_CONDITION',
          condition: cond,
          thenSteps,
          ...(isInstead && steps.length > 0 ? { replacesPrevious: true } : {}),
        });
      } else {
        state.diagnostics.push({
          code: 'NO_LOWERING',
          message: `Unlowered conditional guard: ${condToks.map((t) => t.image).join(' ')}`,
        });
      }
      i = nextIdx;
      continue;
    }

    // 5. Imperative or Subject-Predicate sentence
    const sToks = flattenCstTokens(node);
    const thenTurnSteps = tryLowerThenTurnConditional(sToks, state);
    if (thenTurnSteps) {
      let nextIdx = i + 1;
      const lastStep = thenTurnSteps[thenTurnSteps.length - 1];
      if (lastStep?.action === 'IF_CONDITION' && isStandaloneChooseOnly(lastStep.thenSteps) && nextIdx < sentenceNodes.length) {
        const nextToks = flattenCstTokens(sentenceNodes[nextIdx]);
        lastStep.thenSteps.push(...lowerBasicSentenceTokens(nextToks, state));
        nextIdx += 1;
      }
      steps.push(...thenTurnSteps);
      i = nextIdx;
      continue;
    }
    const sSteps = lowerBasicSentenceTokens(sToks, state);
    let nextIdx = i + 1;
    const lookStep = findTrailingLookTop(sSteps);
    if (lookStep) {
      const res = consumeLookTopFollowUps(lookStep, sentenceNodes, nextIdx);
      sSteps.push(...res.extraSteps);
      nextIdx = res.nextIdx;
    }
    steps.push(...sSteps);
    i = nextIdx;
  }

  return { steps };
}

/** "If 5 or more are in play" reuses the subject of the previous board-count guard (GD03-117). */
function lowerEllipticalBoardCount(condToks: IToken[], state: LoweringState): EffectCondition | undefined {
  const words = condToks.map((t) => t.image.toLowerCase());
  if (words[0] === 'if') words.shift();
  const prev = state.lastCondition;
  if (prev?.kind !== 'BOARD_CARD_COUNT' || words.length !== 6) return undefined;
  const n = Number(words[0]);
  if (!Number.isInteger(n) || words.slice(1).join(' ') !== 'or more are in play') return undefined;
  const next: EffectCondition = { ...prev, min: n };
  delete (next as { max?: number }).max;
  return next;
}
