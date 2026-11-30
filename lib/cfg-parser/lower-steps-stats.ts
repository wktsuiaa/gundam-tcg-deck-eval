import { type IToken } from 'chevrotain';
import type {
  EffectDuration,
  EffectStep,
  KeywordAbility,
  ScaleMetric,
  TargetSelector,
} from '../effect-parser.ts';
import { lowerScaleMetric, lowerTargetSelector } from './lower-selectors.ts';
import {
  type LoweringState,
  SELF_UNIT_TARGET,
  resolveSubjectTokens,
} from './lower-steps-actions.ts';
import {
  BracketName,
  KeywordTag,
  NumberTok,
  StatModTok,
  VGains,
  VGets,
  VIncrease,
  VReduce,
} from './tokens.ts';
import {
  extractAllTraitsFromTokens,
  extractKeywordsFromTokens,
  findWordSeq,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  parseKeywordFromTag,
  parseStatModToken,
} from './token-utils.ts';

export function splitDamageSourceFilter(toks: IToken[]): {
  damageType: 'BATTLE' | 'EFFECT' | 'ANY';
  sourceFilter?: TargetSelector;
} {
  const damageType: 'BATTLE' | 'EFFECT' | 'ANY' = hasWordSeq(toks, ['battle', 'damage'])
    ? 'BATTLE'
    : hasWordSeq(toks, ['effect', 'damage'])
    ? 'EFFECT'
    : 'ANY';

  const fromIdx = findWordSeq(toks, ['from']);
  if (fromIdx >= 0) {
    return { damageType, sourceFilter: lowerTargetSelector(toks.slice(fromIdx + 1)) };
  }
  if (hasAnyWord(toks, ['enemy', 'opponent', "opponent's"])) {
    return { damageType, sourceFilter: { owner: 'ENEMY' } };
  }
  return { damageType };
}

export function tryLowerStatOrGrantSteps(
  toks: IToken[],
  state: LoweringState,
  duration?: EffectDuration
): EffectStep[] | null {
  const firstTok = toks[0];
  if (toks.some((t) => t.tokenType === VGets || t.tokenType === StatModTok)) {
    const getsIdx = toks.findIndex((t) => t.tokenType === VGets);
    const subjToks = getsIdx > 0 ? toks.slice(0, getsIdx) : [firstTok];
    const target = resolveSubjectTokens(subjToks, state);
    const eqIdx = findWordSeq(toks, ['equal', 'to']);
    const scaleBy: ScaleMetric | undefined = eqIdx >= 0 ? lowerScaleMetric(toks.slice(eqIdx)) : undefined;

    const steps: EffectStep[] = [];
    for (const t of toks) {
      const mod = parseStatModToken(t);
      if (!mod) continue;
      steps.push(
        mod.stat === 'AP'
          ? { action: 'MODIFY_AP', delta: mod.delta, ...(scaleBy ? { scaleBy } : {}), ...(duration ? { duration } : {}), target }
          : { action: 'MODIFY_HP', delta: mod.delta, ...(scaleBy ? { scaleBy } : {}), ...(duration ? { duration } : {}), target }
      );
    }

    const kws = extractKeywordsFromTokens(toks);
    if (hasWordSeq(toks, ['gains']) || (steps.length > 0 && kws.length > 0)) {
      for (const kw of kws) {
        steps.push({ action: 'GRANT_KEYWORD', keyword: kw, ...(duration ? { duration } : {}), target });
      }
    }
    if (steps.length > 0) return steps;

    if (hasWordSeq(toks, ['gains']) && kws.length > 0) {
      return kws.map((kw) => ({ action: 'GRANT_KEYWORD', keyword: kw, ...(duration ? { duration } : {}), target }));
    }
  }

  if ((firstTok.tokenType === VIncrease || firstTok.tokenType === VReduce) && hasAnyWord(toks, ['ap', 'hp'])) {
    const isReduce = firstTok.tokenType === VReduce;
    const isHp = hasAnyWord(toks, ['hp']) && !hasAnyWord(toks, ['ap']);
    const byIdx = findWordSeq(toks, ['by']);
    const afterBy = byIdx >= 0 ? toks.slice(byIdx + 1) : toks;
    const eqIdx = findWordSeq(afterBy, ['equal', 'to']);
    const scaleBy = eqIdx >= 0 ? lowerScaleMetric(afterBy.slice(eqIdx)) : undefined;
    const amt = parseIntTok(afterBy.find((t) => t.tokenType === NumberTok)) ?? 1;
    const target = resolveSubjectTokens(toks.slice(1, byIdx >= 0 ? byIdx : undefined), state);
    return [
      isHp
        ? { action: 'MODIFY_HP', delta: isReduce ? -amt : amt, ...(scaleBy ? { scaleBy } : {}), ...(duration ? { duration } : {}), target }
        : { action: 'MODIFY_AP', delta: isReduce ? -amt : amt, ...(scaleBy ? { scaleBy } : {}), ...(duration ? { duration } : {}), target },
    ];
  }

  if (toks.some((t) => t.tokenType === VGains)) {
    const gainIdx = toks.findIndex((t) => t.tokenType === VGains);
    const subjToks = gainIdx > 0 ? toks.slice(0, gainIdx) : [firstTok];
    const target = resolveSubjectTokens(subjToks, state);
    const predToks = toks.slice(gainIdx + 1);
    const kws = extractKeywordsFromTokens(predToks);
    const traits = extractAllTraitsFromTokens(predToks);
    if (kws.length > 0) {
      const eqIdx = findWordSeq(predToks, ['equal', 'to']);
      const scaleBy = eqIdx >= 0 ? lowerScaleMetric(predToks.slice(eqIdx)) : undefined;
      return kws.map((kw) => ({
        action: 'GRANT_KEYWORD',
        keyword: kw,
        ...(scaleBy ? { scaleBy } : {}),
        ...(duration ? { duration } : {}),
        target,
      }));
    }
    if (traits.length > 0) {
      return [{ action: 'GRANT_TRAIT', traits, ...(duration ? { duration } : {}), target }];
    }
  }

  return null;
}

export function lowerTailFallbackSteps(
  toks: IToken[],
  state: LoweringState,
  duration?: EffectDuration
): EffectStep[] {
  if (hasWordSeq(toks, ['play', 'it', 'as', 'if']) || hasWordSeq(toks, ['play', 'this', 'card', 'as', 'if'])) {
    const num = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 0;
    return [{ action: 'COST_REDUCTION', amount: 0, exactCost: num, exactLv: num, zone: 'HAND' }];
  }

  if (hasWordSeq(toks, ['reduce', 'the', 'cost']) || hasWordSeq(toks, ['cost', 'is', 'reduced'])) {
    const byIdx = findWordSeq(toks, ['by']);
    const amt = (byIdx >= 0 ? parseIntTok(toks[byIdx + 1]) : undefined) ?? 1;
    const zone = hasAnyWord(toks, ['trash']) ? ('TRASH' as const) : ('HAND' as const);
    return [{ action: 'COST_REDUCTION', amount: amt, zone }];
  }

  for (const t of toks) {
    const mod = parseStatModToken(t);
    if (mod) {
      const target = state.chosenTarget ?? SELF_UNIT_TARGET;
      return [
        mod.stat === 'AP'
          ? { action: 'MODIFY_AP', delta: mod.delta, ...(duration ? { duration } : {}), target }
          : { action: 'MODIFY_HP', delta: mod.delta, ...(duration ? { duration } : {}), target },
      ];
    }
  }

  const fallbackKws: KeywordAbility[] = [];
  for (const t of toks) {
    if (t.tokenType === KeywordTag || t.tokenType === BracketName) {
      const kw = parseKeywordFromTag(t.image);
      if (kw) fallbackKws.push(kw);
    }
  }
  if (fallbackKws.length > 0) {
    return fallbackKws.map((kw) =>
      kw.name === 'Support'
        ? {
            action: 'MODIFY_AP' as const,
            delta: kw.value ?? 1,
            duration: 'THIS_TURN' as const,
            target: { owner: 'SELF' as const, cardType: 'UNIT' as const, count: 1, other: true },
          }
        : {
            action: 'GRANT_KEYWORD' as const,
            keyword: kw,
            ...(duration ? { duration } : {}),
            target: state.chosenTarget ?? SELF_UNIT_TARGET,
          }
    );
  }

  return [];
}
