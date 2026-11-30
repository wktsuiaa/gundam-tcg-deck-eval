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
import { lowerBasicSentenceTokens, resolveSubjectTokens, type LoweringState } from './lower-steps-basic.ts';
import { Comma, Colon, CostSep, KwInstead, TimingTag } from './tokens.ts';
import {
  findWordSeq,
  flattenCstTokens,
  hasAnyWord,
  hasWordSeq,
  parseTimingTagString,
} from './token-utils.ts';


export function lowerSentenceNodes(
  sentenceNodes: CstNode[],
  state: LoweringState,
  buildLinkReqFn?: (timings: EffectTiming[]) => LinkRequirement | undefined
): { steps: EffectStep[]; inlineCondition?: EffectCondition; modalGroup?: string } {
  const steps: EffectStep[] = [];

  // Flatten each sentence CST node to check cross-sentence idioms cleanly:
  // e.g. "If you deploy ..., choose 1 enemy Unit." + "Destroy it." (merge Choose + anaphoric follow-up)
  let i = 0;
  while (i < sentenceNodes.length) {
    const node = sentenceNodes[i];
    const ch = node.children;

    // 1. Grant effect sentence: "... gains the following effect [during this turn/battle] (:|<COST_SEP>) <body...>"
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
      const subState: LoweringState = { depth: state.depth + 1 };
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
        // Check if this is "when <target> receives ... damage ..., reduce it by N" (DAMAGE_PROOF)
        const dmgProofSteps = tryLowerWhenDamageReduce(whenToks, bodyToks, state, duration);
        if (dmgProofSteps) {
          steps.push(...dmgProofSteps);
          i += 1;
          continue;
        }

        // Otherwise reactive triggered grant clause ("During this turn, when a friendly ... destroys ..., <body + followups>")
        const subState: LoweringState = { chosenTarget: state.chosenTarget, depth: state.depth + 1 };
        const initSteps = lowerBasicSentenceTokens(bodyToks, subState);
        const lookStep = findTrailingLookTop(initSteps);
        if (lookStep) {
          const { extraSteps, nextIdx, consumedRaw } = consumeLookTopFollowUps(lookStep, sentenceNodes, i + 1);
          const triggerParsed = lowerTriggerEventFromTokens(whenToks, undefined, lowerConditionTokens);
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
          steps.push({
            action: 'GRANT_CLAUSE',
            clause,
            duration,
            target: state.chosenTarget ?? { owner: 'SELF', self: true, cardType: 'UNIT' },
          });
          i = nextIdx;
          continue;
        }

        const followToksList: IToken[][] = [bodyToks];
        while (i + 1 < sentenceNodes.length) {
          const nextToks = flattenCstTokens(sentenceNodes[i + 1]);
          // Attach anaphoric follow-ups ("Set it as active", "It can't attack during this turn")
          const firstN = nextToks[0]?.image.toLowerCase();
          if (
            firstN === 'set' ||
            firstN === 'it' ||
            firstN === 'they' ||
            hasWordSeq(nextToks, ['destroy', 'it']) ||
            hasWordSeq(nextToks, ['deal'])
          ) {
            followToksList.push(nextToks);
            i += 1;
          } else {
            break;
          }
        }
        const clause = buildInlineGrantClause([], whenToks, followToksList, { chosenTarget: state.chosenTarget, depth: state.depth + 1 }, buildLinkReqFn);
        steps.push({
          action: 'GRANT_CLAUSE',
          clause,
          duration,
          target: state.chosenTarget ?? { owner: 'SELF', self: true, cardType: 'UNIT' },
        });
        i += 1;
        continue;
      }

      if (dCh.conditionalSentence) {
        // E.g. GD03-120: "During this turn, if a friendly ... destroys an enemy Unit with battle damage, choose ... Set it as active. It can't attack..."
        const cNode = dCh.conditionalSentence[0] as CstNode;
        const cCondToks = flattenCstTokens(cNode.children.conditionExpr?.[0] as CstNode);
        const allC = flattenCstTokens(cNode);
        const comma2Idx = allC.findIndex((t) => t.tokenType === Comma);
        const bodyToks = comma2Idx >= 0 ? allC.slice(comma2Idx + 1) : allC;
        if (hasAnyWord(cCondToks, ['destroy', 'destroys', 'destroyed']) && hasWordSeq(cCondToks, ['battle', 'damage'])) {
          const trigToks = cCondToks;
          const followToksList: IToken[][] = [bodyToks];
          while (i + 1 < sentenceNodes.length) {
            const nextToks = flattenCstTokens(sentenceNodes[i + 1]);
            followToksList.push(nextToks);
            i += 1;
          }
          const subState: LoweringState = { chosenTarget: state.chosenTarget, depth: state.depth + 1 };
          const clause = buildInlineGrantClause([], trigToks, followToksList, subState, buildLinkReqFn);
          steps.push({
            action: 'GRANT_CLAUSE',
            clause,
            duration,
            target: { owner: 'SELF', self: true, cardType: 'UNIT' },
          });
          i += 1;
          continue;
        }
      }

      // Simple duration lead ("During this turn, this Unit gets AP+2 and ...")
      const bodyToks = commaIdx >= 0 ? allD.slice(commaIdx + 1) : allD;
      const andIdx = findWordSeq(bodyToks, ['and']);
      if (andIdx > 0 && hasAnyWord(bodyToks.slice(andIdx), ['if'])) {
        const part1 = bodyToks.slice(0, andIdx);
        const part2 = bodyToks.slice(andIdx + 1);
        const p1Steps = lowerBasicSentenceTokens([...leadToks, ...part1], state);
        steps.push(...p1Steps);
        const commaP2 = part2.findIndex((t) => t.tokenType === Comma);
        if (commaP2 > 0) {
          const cond = lowerConditionTokens(part2.slice(0, commaP2));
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

    // 3. WhenTrigger sentence (e.g. "When it destroys an enemy Unit with battle damage during this turn, draw 1.")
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
      const subState: LoweringState = { chosenTarget: state.chosenTarget, depth: state.depth + 1 };
      const clause = buildInlineGrantClause([], whenToks, [bodyToks], subState, buildLinkReqFn);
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
      steps.push({
        action: 'GRANT_CLAUSE',
        clause,
        duration,
        target: state.chosenTarget ?? { owner: 'SELF', self: true, cardType: 'UNIT' },
      });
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

      // Check IF_PREVIOUS_SUCCEEDED first
      const ifPrev = lowerIfPreviousSucceeded(condToks, cleanBody, state);
      if (ifPrev) {
        // Merge if body is ONLY "Choose X" and next sentence acts on "it"
        if (ifPrev.thenSteps.length === 0 && i + 1 < sentenceNodes.length && state.chosenTarget) {
          const nextToks = flattenCstTokens(sentenceNodes[i + 1]);
          ifPrev.thenSteps.push(...lowerBasicSentenceTokens(nextToks, state));
          i += 1;
        }
        let nextIdx = i + 1;
        const lookStep = findTrailingLookTop(ifPrev.thenSteps);
        if (lookStep) {
          const res = consumeLookTopFollowUps(lookStep, sentenceNodes, nextIdx);
          ifPrev.thenSteps.push(...res.extraSteps);
          nextIdx = res.nextIdx;
        }
        steps.push(ifPrev);
        i = nextIdx;
        continue;
      }

      // General conditional sentence -> IF_CONDITION
      const cond = lowerConditionTokens(condToks);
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
            target: { owner: 'SELF', cardType: 'CARD', count: 1, zone: 'DECK' },
          },
        ];
      } else {
        // Check "[during this turn/battle,] when ... receives ... damage ..., reduce it by N" (e.g. ST11-006)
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
      // Wait: if cleanBody is only "choose 1 ... instead" (ST02-016 / GD01-122 / etc.) or "AP-6 instead" (GD06-121), thenSteps handles it; if cleanBody ONLY set chosenTarget, merge next sentence!
      if (thenSteps.length === 0 && state.chosenTarget) {
        const lastAction = [...steps].reverse().find((s) => s.action !== 'IF_CONDITION');
        if (lastAction && 'target' in lastAction && lastAction.target) {
          thenSteps = [{ ...lastAction, target: state.chosenTarget } as EffectStep];
        } else if (i + 1 < sentenceNodes.length) {
          const nextToks = flattenCstTokens(sentenceNodes[i + 1]);
          thenSteps = lowerBasicSentenceTokens(nextToks, state);
          i += 1;
        }
      }
      let nextIdx = i + 1;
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
          ...(isInstead && priorHasSteps(steps) ? { replacesPrevious: true } : {}),
        });
      } else {
        steps.push(...thenSteps);
      }
      i = nextIdx;
      continue;
    }

    // 5. Imperative or Subject-Predicate sentence (also handle "Then, during your turn, if <cond>, <body>" e.g. GD04-121)
    const sToks = flattenCstTokens(node);
    const thenTurnSteps = tryLowerThenTurnConditional(sToks, state);
    if (thenTurnSteps) {
      steps.push(...thenTurnSteps);
      i += 1;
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

function priorHasSteps(steps: EffectStep[]): boolean {
  return steps.length > 0;
}
