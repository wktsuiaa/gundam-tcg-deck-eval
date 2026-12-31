import { type CstNode, type IToken } from 'chevrotain';
import type {
  ActivationCost,
  EffectCondition,
  EffectStep,
  EffectTiming,
  LinkRequirement,
  TargetSelector,
  TriggerEvent,
} from '../effect-parser.ts';
import type {
  DiagnosticAst,
  EffectClauseAst,
  ReplacementEffectAst,
  ReplacementEventKind,
  ReplacementOutcome,
} from './ast.ts';
import { extractHeaderMeta, liftContinuousModifier, lowerLeadCondition } from './lift-modifiers.ts';
import { combineConditions, lowerConditionTokens } from './lower-conditions.ts';
import {
  lowerDuration,
  lowerFilterSelector,
  lowerTargetSelector,
  lowerTriggerEventFromTokens,
} from './lower-selectors.ts';
import { isIfPreviousCondition } from './lower-sentence-helpers.ts';
import { lowerSentenceNodes } from './lower-sentences.ts';
import { createLoweringState, foldOffBoardChoices, type LoweringState } from './lowering-state.ts';
import { NumberTok, VDestroy, VDiscard, VExile, VRest, VReturn } from './tokens.ts';
import {
  findWordSeq,
  flattenCstTokens,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  parseResCostValue,
} from './token-utils.ts';

export { liftContinuousModifier };

function hasMeaningfulFilter(sel: TargetSelector): boolean {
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

function lowerCostNode(costNode: CstNode | undefined): ActivationCost | undefined {
  if (!costNode) return undefined;
  const toks = flattenCstTokens(costNode);
  if (toks.length === 0) return undefined;

  const cost: ActivationCost = {};
  const itemNodes = (costNode.children.costItem ?? []) as CstNode[];
  for (const item of itemNodes) {
    const itoks = flattenCstTokens(item);
    for (const t of itoks) {
      const resVal = parseResCostValue(t);
      if (resVal !== undefined) cost.resourceCost = resVal;
    }
    const head = itoks[0];
    if (!head) continue;
    if (head.tokenType === VRest && (hasWordSeq(itoks, ['this', 'unit']) || hasWordSeq(itoks, ['this', 'base']))) {
      cost.restSelf = true;
    } else if (head.tokenType === VRest) {
      cost.restTarget = lowerTargetSelector(itoks.slice(1));
    } else if (head.tokenType === VDestroy) {
      const andThisIdx = findWordSeq(itoks, ['and', 'this', 'unit']);
      if (andThisIdx > 1) {
        cost.destroySelf = true;
        cost.destroyTarget = lowerTargetSelector(itoks.slice(1, andThisIdx));
      } else if (hasWordSeq(itoks, ['this', 'unit'])) {
        cost.destroySelf = true;
      } else {
        cost.destroyTarget = lowerTargetSelector(itoks.slice(1));
      }
    } else if (head.tokenType === VReturn && hasWordSeq(itoks, ['this', 'unit']) && hasAnyWord(itoks, ['deck', 'bottom'])) {
      cost.returnSelfToDeckBottom = true;
    } else if (head.tokenType === VDiscard) {
      cost.discardCount = parseIntTok(itoks.find((t) => t.tokenType === NumberTok)) ?? 1;
      const filter = lowerFilterSelector(itoks.slice(1));
      if (hasMeaningfulFilter(filter)) {
        filter.owner = 'SELF';
        filter.zone = 'HAND';
        cost.discardFilter = filter;
      }
    } else if (head.tokenType === VExile) {
      cost.exileFromTrashCount = parseIntTok(itoks.find((t) => t.tokenType === NumberTok)) ?? 1;
      const filter = lowerFilterSelector(itoks.slice(1));
      filter.owner = 'SELF';
      filter.zone = 'TRASH';
      cost.exileFilter = filter;
    }
  }
  return cost;
}

export function liftReplacementEffect(
  clauseIndex: number,
  raw: string,
  cst: CstNode
): ReplacementEffectAst | DiagnosticAst {
  const ch = cst.children;
  const { timings, meta } = extractHeaderMeta((ch.timingPrefix ?? []) as CstNode[]);
  const scope: ReplacementEffectAst['scope'] = timings.has('DURING_LINK')
    ? 'LINKED'
    : timings.has('DURING_PAIR')
    ? 'PAIRED'
    : 'ACTIVE_ZONE';

  const turnPhaseNode = ch.turnPhaseLead?.[0] as CstNode | undefined;
  const whenNode = ch.whenTriggerClause?.[0] as CstNode | undefined;
  const diagErrors: string[] = [];
  const condFromTurn = lowerLeadCondition(turnPhaseNode, undefined, timings, (msg) => diagErrors.push(msg));
  if (diagErrors.length > 0) {
    return { kind: 'DIAGNOSTIC', clauseIndex, code: 'NO_LOWERING', message: diagErrors.join('; '), raw };
  }

  const whenToks = whenNode ? flattenCstTokens(whenNode) : [];
  const sentToks = ((ch.sentenceUnit ?? []) as CstNode[]).flatMap((sn) => flattenCstTokens(sn));
  const fullEventToks = [...whenToks, ...sentToks];

  let intercepts: ReplacementEventKind | undefined;
  if (hasAnyWord(fullEventToks, ['receive']) && hasAnyWord(fullEventToks, ['damage'])) {
    intercepts = 'WOULD_TAKE_DAMAGE';
  } else if (hasAnyWord(fullEventToks, ['rest'])) {
    intercepts = 'WOULD_REST';
  } else if (hasWordSeq(fullEventToks, ['would', 'be', 'destroyed'])) {
    intercepts = 'WOULD_BE_DESTROYED';
  }

  if (!intercepts) {
    return {
      kind: 'DIAGNOSTIC',
      clauseIndex,
      code: 'NO_LOWERING',
      message: `Unclassified replacement event: ${raw}`,
      raw,
    };
  }

  const duration = lowerDuration(fullEventToks) ?? 'CONTINUOUS';
  const optional = hasWordSeq(sentToks, ['you', 'may']);

  let subject: TargetSelector = { owner: 'SELF', self: true, cardType: 'UNIT' };
  let interceptedTarget: TargetSelector | undefined;
  let sourceFilter: TargetSelector | undefined;
  let outcome: ReplacementOutcome;

  if (intercepts === 'WOULD_TAKE_DAMAGE') {
    const damageType: 'BATTLE' | 'EFFECT' | 'ANY' = hasWordSeq(whenToks, ['battle', 'damage'])
      ? 'BATTLE'
      : hasWordSeq(whenToks, ['effect', 'damage'])
      ? 'EFFECT'
      : 'ANY';
    interceptedTarget = subject;
    const fromIdx = findWordSeq(whenToks, ['from']);
    if (fromIdx >= 0) {
      sourceFilter = lowerFilterSelector(whenToks.slice(fromIdx + 1));
    }
    outcome = { kind: 'PREVENT_DAMAGE', damageType };
  } else if (intercepts === 'WOULD_REST') {
    // e.g. GD05-124 "you may rest this Base instead", GD03-079 "you may rest this Unit instead"
    const isBase = hasWordSeq(sentToks, ['this', 'base']);
    const target: TargetSelector = isBase
      ? { owner: 'SELF', self: true, cardType: 'BASE' }
      : { owner: 'SELF', self: true, cardType: 'UNIT' };
    subject = target;

    const restIdx = whenToks.findIndex((t) => t.image.toLowerCase() === 'rest');
    const withIdx = findWordSeq(whenToks, ['with'], Math.max(0, restIdx + 1));
    if (restIdx >= 0) {
      const targetSlice = withIdx > restIdx ? whenToks.slice(restIdx + 1, withIdx) : whenToks.slice(restIdx + 1);
      const parsedTgt = lowerTargetSelector(targetSlice);
      if (parsedTgt.owner === 'ANY') parsedTgt.owner = 'SELF';
      interceptedTarget = parsedTgt;
    } else {
      interceptedTarget = { owner: 'SELF', cardType: 'UNIT', count: 1 };
    }
    if (withIdx >= 0) {
      sourceFilter = lowerFilterSelector(whenToks.slice(withIdx + 1));
      if (sourceFilter.owner === 'ANY') sourceFilter.owner = 'SELF';
    }
    outcome = { kind: 'REST_OTHER', target };
  } else {
    interceptedTarget = subject;
    outcome = { kind: 'PREVENT_DESTROY', target: subject };
  }

  return {
    kind: 'REPLACEMENT_EFFECT',
    clauseIndex,
    raw,
    scope,
    intercepts,
    subject,
    ...(interceptedTarget ? { interceptedTarget } : {}),
    ...(sourceFilter ? { sourceFilter } : {}),
    ...(meta.pairFilter ? { pairFilter: meta.pairFilter } : {}),
    ...(meta.oncePerTurn ? { oncePerTurn: true } : {}),
    ...(condFromTurn ? { condition: condFromTurn } : {}),
    optional,
    duration,
    outcome,
    maxPerEventInstance: 1,
  };
}

function propagateReceiveDamageMeta(
  steps: EffectStep[],
  damageType: 'BATTLE' | 'EFFECT' | 'ANY',
  target: TargetSelector,
  sourceFilter: TargetSelector | undefined
): void {
  for (const s of steps) {
    if (s.action === 'DAMAGE_PROOF') {
      s.damageType = damageType;
      s.target = target;
      if (sourceFilter && !s.sourceFilter) s.sourceFilter = sourceFilter;
    } else if (s.action === 'IF_CONDITION') {
      propagateReceiveDamageMeta(s.thenSteps, damageType, target, sourceFilter);
      if (s.elseSteps) propagateReceiveDamageMeta(s.elseSteps, damageType, target, sourceFilter);
    } else if (s.action === 'IF_PREVIOUS_SUCCEEDED') {
      propagateReceiveDamageMeta(s.thenSteps, damageType, target, sourceFilter);
    } else if (s.action === 'GRANT_CLAUSE') {
      propagateReceiveDamageMeta(s.clause.steps, damageType, target, sourceFilter);
    }
  }
}

function findEmptyStepBranch(steps: EffectStep[]): string | null {
  if (steps.length === 0) return 'EFFECT_CLAUSE.steps is empty';
  for (const s of steps) {
    if (s.action === 'IF_CONDITION') {
      if (s.thenSteps.length === 0) return 'IF_CONDITION.thenSteps is empty';
      const inner = findEmptyStepBranch(s.thenSteps);
      if (inner) return inner;
      if (s.elseSteps) {
        const innerElse = findEmptyStepBranch(s.elseSteps);
        if (innerElse) return innerElse;
      }
    } else if (s.action === 'IF_PREVIOUS_SUCCEEDED') {
      if (s.thenSteps.length === 0) return 'IF_PREVIOUS_SUCCEEDED.thenSteps is empty';
      const inner = findEmptyStepBranch(s.thenSteps);
      if (inner) return inner;
    } else if (s.action === 'GRANT_CLAUSE') {
      if (s.clause.steps.length === 0) return 'GRANT_CLAUSE.clause.steps is empty';
      const inner = findEmptyStepBranch(s.clause.steps);
      if (inner) return inner;
    }
  }
  return null;
}

export function liftEffectClause(
  clauseIndex: number,
  raw: string,
  cst: CstNode,
  buildLinkReqFn: (timings: EffectTiming[]) => LinkRequirement | undefined,
  modalGroup?: string,
  isInnateSupport = false
): EffectClauseAst | DiagnosticAst {
  const ch = cst.children;
  const { timings, meta } = extractHeaderMeta((ch.timingPrefix ?? []) as CstNode[]);
  let cost = lowerCostNode(ch.costPrefix?.[0] as CstNode | undefined);
  if (isInnateSupport) {
    cost = { ...(cost ?? {}), restSelf: true };
  }
  const diagErrors: string[] = [];

  let condition: EffectCondition | undefined =
    meta.devCost !== undefined ? { kind: 'DEVELOPMENT_EXILE', count: meta.devCost } : undefined;

  condition = combineConditions(
    condition,
    lowerLeadCondition(ch.turnPhaseLead?.[0] as CstNode | undefined, undefined, timings, (msg) =>
      diagErrors.push(msg)
    )
  );

  let triggerEvent: TriggerEvent | undefined;
  let leadGuard: EffectCondition | undefined;
  let whenToks: IToken[] = [];
  const whenNode = ch.whenTriggerClause?.[0] as CstNode | undefined;
  if (whenNode) {
    whenToks = flattenCstTokens(whenNode);
    const guardToks = ch.guardCondition ? flattenCstTokens(ch.guardCondition[0] as CstNode) : undefined;
    const trig = lowerTriggerEventFromTokens(whenToks, guardToks, lowerConditionTokens);
    if (trig.diagnostic || !trig.triggerEvent) {
      return {
        kind: 'DIAGNOSTIC',
        clauseIndex,
        code: trig.diagnostic?.code ?? 'NO_LOWERING',
        message: trig.diagnostic?.message ?? `Unlowered trigger: ${raw}`,
        raw,
      };
    }
    triggerEvent = trig.triggerEvent;
    timings.add(triggerEvent.kind);
    condition = combineConditions(condition, trig.extraCondition);
  } else if (ch.guardCondition) {
    leadGuard = lowerLeadCondition(undefined, ch.guardCondition[0] as CstNode, timings, (msg) => diagErrors.push(msg));
  }

  if (timings.size === 0) timings.add('CONTINUOUS');
  const tList = [...timings];
  const linkRequirement = buildLinkReqFn(tList);

  const state: LoweringState = createLoweringState({
    devCost: meta.devCost,
    triggerEvent,
  });
  const sentNodes = (ch.sentenceUnit ?? []) as CstNode[];
  // "If A, X. If B, Y." (GD03-117): the lead guard scopes only the first sentence when a sibling
  // conditional follows, so it becomes an IF_CONDITION step instead of a clause-wide condition.
  const hasSiblingGuard =
    leadGuard !== undefined &&
    sentNodes.slice(1).some((n) => {
      const t = flattenCstTokens(n);
      if (t[0]?.image.toLowerCase() !== 'if') return false;
      const commaIdx = t.findIndex((tok) => tok.image === ',');
      const condSlice = commaIdx > 0 ? t.slice(0, commaIdx) : t;
      return !isIfPreviousCondition(condSlice);
    });
  let lowered: { steps: EffectStep[] };
  if (leadGuard && hasSiblingGuard) {
    state.lastCondition = leadGuard;
    const head = lowerSentenceNodes(sentNodes.slice(0, 1), state, buildLinkReqFn);
    const tail = lowerSentenceNodes(sentNodes.slice(1), state, buildLinkReqFn);
    lowered = { steps: [{ action: 'IF_CONDITION', condition: leadGuard, thenSteps: head.steps }, ...tail.steps] };
  } else {
    condition = combineConditions(condition, leadGuard);
    lowered = lowerSentenceNodes(sentNodes, state, buildLinkReqFn);
  }

  if (diagErrors.length > 0 || state.diagnostics.length > 0) {
    const msg = [...diagErrors, ...state.diagnostics.map((d) => d.message)].join('; ');
    return { kind: 'DIAGNOSTIC', clauseIndex, code: state.diagnostics[0]?.code ?? 'NO_LOWERING', message: msg, raw };
  }

  lowered.steps = foldOffBoardChoices(lowered.steps);
  const emptyBranch = findEmptyStepBranch(lowered.steps);
  if (emptyBranch) {
    return {
      kind: 'DIAGNOSTIC',
      clauseIndex,
      code: 'NO_LOWERING',
      message: `${emptyBranch} for: ${raw}`,
      raw,
    };
  }

  if (triggerEvent?.kind === 'WHEN_RECEIVE_DAMAGE' && whenToks.length > 0) {
    const target: TargetSelector =
      triggerEvent.targetKind === 'SHIELD'
        ? { owner: 'SELF', cardType: 'SHIELD', count: 1 }
        : hasWordSeq(whenToks, ['unit', 'token']) ||
          (hasAnyWord(whenToks, ['friendly', 'your']) && !hasWordSeq(whenToks, ['this', 'unit']))
        ? { ...lowerTargetSelector(whenToks), owner: 'SELF' }
        : { owner: 'SELF', self: true, cardType: 'UNIT' };
    const fromIdx = findWordSeq(whenToks, ['from']);
    const sourceFilter: TargetSelector | undefined =
      fromIdx >= 0
        ? lowerFilterSelector(whenToks.slice(fromIdx + 1))
        : hasAnyWord(whenToks, ['enemy', 'opponent'])
        ? { owner: 'ENEMY' }
        : undefined;
    propagateReceiveDamageMeta(lowered.steps, triggerEvent.damageType ?? 'ANY', target, sourceFilter);
  }

  return {
    kind: 'EFFECT_CLAUSE',
    clauseIndex,
    raw,
    timings: tList,
    oncePerTurn: meta.oncePerTurn,
    ...(triggerEvent ? { triggerEvent } : {}),
    ...(meta.pairFilter ? { pairFilter: meta.pairFilter } : {}),
    ...(linkRequirement ? { linkRequirement } : {}),
    ...(cost ? { cost } : {}),
    ...(condition ? { condition } : {}),
    ...(modalGroup ? { modalGroup } : {}),
    steps: lowered.steps,
  };
}
