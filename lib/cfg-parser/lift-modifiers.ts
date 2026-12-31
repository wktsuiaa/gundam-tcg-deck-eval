import { type CstNode } from 'chevrotain';
import type { EffectCondition, EffectDuration, EffectTiming, PairFilter } from '../effect-parser.ts';
import type { ContinuousModifierAst, DiagnosticAst } from './ast.ts';
import {
  buildAttackTargetContinuous,
  buildCostReductionContinuous,
  buildProhibitionContinuous,
  buildStatAndGrantContinuous,
  resolveContinuousTarget,
} from './lift-modifier-builders.ts';
import { combineConditions, lowerConditionTokens } from './lower-conditions.ts';
import { lowerDuration, lowerFilterSelector } from './lower-selectors.ts';
import { SELF_UNIT_TARGET } from './lowering-state.ts';
import { TimingTag } from './tokens.ts';
import {
  extractAllTraitsFromTokens,
  extractBrackets,
  findWordSeq,
  flattenCstTokens,
  hasWordSeq,
  parseTimingTagString,
} from './token-utils.ts';

export function extractHeaderMeta(timingNodes: CstNode[]) {
  const timings = new Set<EffectTiming>();
  const meta: {
    oncePerTurn: boolean;
    pairFilter?: PairFilter;
    devCost?: number;
    isPilotTag?: boolean;
  } = { oncePerTurn: false };

  for (const n of timingNodes) {
    for (const t of flattenCstTokens(n)) {
      if (t.tokenType === TimingTag) parseTimingTagString(t.image, timings, meta);
    }
  }
  return { timings, meta };
}

export function lowerLeadCondition(
  turnPhaseNode: CstNode | undefined,
  guardNode: CstNode | undefined,
  timings: Set<EffectTiming>,
  onUnlowered?: (message: string) => void
): EffectCondition | undefined {
  let cond: EffectCondition | undefined;
  if (turnPhaseNode) {
    const tpToks = flattenCstTokens(turnPhaseNode);
    if (hasWordSeq(tpToks, ['at', 'the', 'end'])) {
      timings.add('END_OF_TURN');
      const condStart = tpToks.findIndex((t) => ['when', 'where'].includes(t.image.toLowerCase()));
      if (condStart >= 0) {
        const sub = lowerConditionTokens(tpToks.slice(condStart + 1));
        if (!sub) onUnlowered?.(`Unlowered turn-phase condition: ${tpToks.map((t) => t.image).join(' ')}`);
        cond = combineConditions(cond, sub);
      }
    } else if (hasWordSeq(tpToks, ['at', 'the', 'start', 'of', 'your', "opponent's"])) {
      timings.add('START_OF_OPPONENT_TURN');
    } else if (hasWordSeq(tpToks, ['during', 'your', 'turn'])) {
      cond = combineConditions(cond, { kind: 'IS_YOUR_TURN' });
    } else if (hasWordSeq(tpToks, ['during', 'your', "opponent's", 'turn'])) {
      cond = combineConditions(cond, { kind: 'IS_OPPONENT_TURN' });
    } else if (hasWordSeq(tpToks, ['during', 'a', 'turn', 'where'])) {
      const sub = lowerConditionTokens(tpToks.slice(4));
      if (!sub) onUnlowered?.(`Unlowered turn-where condition: ${tpToks.map((t) => t.image).join(' ')}`);
      cond = combineConditions(cond, sub);
    }
  }
  if (guardNode) {
    const gToks = flattenCstTokens(guardNode);
    if (hasWordSeq(gToks, ['at', 'the', 'start', 'of', 'your', "opponent's", 'turn'])) {
      timings.delete('CONTINUOUS');
      timings.add('START_OF_OPPONENT_TURN');
    }
    const condExprNode = guardNode.children.conditionExpr?.[0] as CstNode | undefined;
    const cToks = condExprNode ? flattenCstTokens(condExprNode) : gToks;
    const parsed = lowerConditionTokens(cToks);
    if (!parsed) {
      onUnlowered?.(`Unlowered guard condition: ${cToks.map((t) => t.image).join(' ')}`);
    }
    cond = combineConditions(cond, parsed);
  }
  return cond;
}

export function liftContinuousModifier(
  clauseIndex: number,
  raw: string,
  cst: CstNode
): ContinuousModifierAst[] | DiagnosticAst {
  const ch = cst.children;
  const { timings, meta } = extractHeaderMeta((ch.timingPrefix ?? []) as CstNode[]);
  const requiresPair = timings.has('DURING_PAIR');
  const diagErrors: string[] = [];

  const turnPhaseNode = ch.turnPhaseLead?.[0] as CstNode | undefined;
  const guardNode = ch.guardCondition?.[0] as CstNode | undefined;
  const tpToks = turnPhaseNode ? flattenCstTokens(turnPhaseNode) : [];
  let condition = lowerLeadCondition(turnPhaseNode, guardNode, timings, (msg) => diagErrors.push(msg));

  const sentNodes = (ch.continuousSentence ?? []) as CstNode[];
  const allSentToks = sentNodes.flatMap((sn) => flattenCstTokens(sn));

  const trailingWhileIdx = allSentToks.findIndex((t) => t.image.toLowerCase() === 'while');
  const mainToks = trailingWhileIdx >= 0 ? allSentToks.slice(0, trailingWhileIdx) : allSentToks;
  if (trailingWhileIdx >= 0) {
    const parsed = lowerConditionTokens(allSentToks.slice(trailingWhileIdx));
    if (!parsed) {
      diagErrors.push(`Unlowered trailing while condition: ${allSentToks.slice(trailingWhileIdx).map((t) => t.image).join(' ')}`);
    }
    condition = combineConditions(condition, parsed);
  }

  if (diagErrors.length > 0) {
    return { kind: 'DIAGNOSTIC', clauseIndex, code: 'NO_LOWERING', message: diagErrors.join('; '), raw };
  }

  const duration: EffectDuration = lowerDuration(mainToks) ?? 'CONTINUOUS';
  const sharedMeta = {
    ...(requiresPair ? { requiresPair: true } : {}),
    ...(meta.pairFilter ? { pairFilter: meta.pairFilter } : {}),
    ...(meta.oncePerTurn ? { oncePerTurn: true } : {}),
    ...(condition ? { condition } : {}),
    duration,
  };

  if (meta.isPilotTag && mainToks.length > 0 && mainToks[0].image.startsWith('[')) {
    const names = extractBrackets(mainToks);
    if (names.length > 0) {
      return [
        {
          kind: 'CONTINUOUS_MODIFIER',
          clauseIndex,
          raw,
          layer: 2,
          activeIn: 'HAND',
          modifier: { type: 'GRANT_PILOT_MODE', pilotName: names[0] },
        },
      ];
    }
  }

  if (hasWordSeq(mainToks, ['name', 'is', 'also', 'treated', 'as'])) {
    const names = extractBrackets(mainToks);
    if (names.length > 0) {
      return [
        {
          kind: 'CONTINUOUS_MODIFIER',
          clauseIndex,
          raw,
          layer: 2,
          activeIn: 'ANY',
          modifier: { type: 'NAME_ALIAS', alias: names[0] },
        },
      ];
    }
  }

  // "On the turn this Unit is deployed, it may choose a rested enemy Unit as its attack target and attack it."
  if (
    hasWordSeq(tpToks, ['on', 'the', 'turn', 'this', 'unit', 'is', 'deployed']) ||
    hasWordSeq(mainToks, ['turn', 'it', 'is', 'deployed'])
  ) {
    const chooseIdx = findWordSeq(mainToks, ['choose']);
    const asIdx = findWordSeq(mainToks, ['as', 'its', 'attack', 'target']);
    const defToks = chooseIdx >= 0 && asIdx > chooseIdx ? mainToks.slice(chooseIdx + 1, asIdx) : [];
    const mayIdx = findWordSeq(mainToks, ['may']);
    const subjToks = mayIdx > 0 ? mainToks.slice(0, mayIdx) : [];
    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 2,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'CAN_ATTACK_DEPLOY_TURN',
          target: resolveContinuousTarget(subjToks, mainToks),
          ...(defToks.length > 0 ? { defenderFilter: lowerFilterSelector(defToks) } : {}),
        },
      },
    ];
  }

  // "This Unit can only attack during a turn when one of your (Superpower Bloc)/(UN) Units is deployed."
  if (hasWordSeq(mainToks, ['only', 'attack', 'during', 'a', 'turn', 'when'])) {
    const onlyIdx = findWordSeq(mainToks, ['can', 'only']);
    const subjToks = onlyIdx > 0 ? mainToks.slice(0, onlyIdx) : [];
    const whenIdx = findWordSeq(mainToks, ['when']);
    const condToks = whenIdx >= 0 ? mainToks.slice(whenIdx + 1) : [];
    const traits = extractAllTraitsFromTokens(condToks);
    const turnCond: EffectCondition = {
      kind: 'TURN_HISTORY',
      event: 'FRIENDLY_UNIT_DEPLOYED',
      ...(traits.length > 0 ? { traits } : {}),
    };
    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 4,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        condition: combineConditions(condition, turnCond),
        modifier: {
          type: 'RESTRICTION',
          rule: 'ONLY_ATTACK_WHEN_DEPLOYED',
          target: subjToks.length > 0 ? resolveContinuousTarget(subjToks, mainToks) : SELF_UNIT_TARGET,
        },
      },
    ];
  }

  const attackRes = buildAttackTargetContinuous(clauseIndex, raw, mainToks, sharedMeta);
  if (attackRes) return attackRes;

  const prohRes = buildProhibitionContinuous(clauseIndex, raw, mainToks, sharedMeta);
  if (prohRes) return prohRes;

  const costRes = buildCostReductionContinuous(clauseIndex, raw, mainToks, condition, meta.pairFilter);
  if (costRes) return costRes;

  const statOrGrant = buildStatAndGrantContinuous(clauseIndex, raw, mainToks, sharedMeta);
  if (statOrGrant) return statOrGrant;

  if (hasWordSeq(mainToks, ['deployed', 'rested'])) {
    const restIdx = findWordSeq(mainToks, ['are', 'deployed']);
    const subjToks = restIdx > 0 ? mainToks.slice(0, restIdx) : mainToks;
    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 4,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'RESTRICTION',
          rule: 'DEPLOYED_RESTED',
          target: resolveContinuousTarget(subjToks, mainToks),
        },
      },
    ];
  }

  return {
    kind: 'DIAGNOSTIC',
    clauseIndex,
    code: 'NO_LOWERING',
    message: `No continuous modifier lowering matched: ${raw}`,
    raw,
  };
}
