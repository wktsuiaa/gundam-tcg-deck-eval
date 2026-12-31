import { type IToken } from 'chevrotain';
import type {
  EffectDuration,
  EffectStep,
  KeywordAbility,
  ScaleMetric,
  TargetSelector,
} from '../effect-parser.ts';
import { lowerFilterSelector, lowerScaleMetric } from './lower-selectors.ts';
import {
  type LoweringState,
  SELF_UNIT_TARGET,
  resolveSubjectTokens,
} from './lowering-state.ts';
import {
  BracketName,
  Comma,
  KeywordTag,
  LvPrefix,
  NumberTok,
  StatModTok,
  VGains,
  VGets,
  VIncrease,
  VRecovers,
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

function findScaleSlice(toks: IToken[]): IToken[] | undefined {
  const eqIdx = findWordSeq(toks, ['equal', 'to']);
  if (eqIdx >= 0) return toks.slice(eqIdx);
  const forEachIdx = findWordSeq(toks, ['for', 'each']);
  if (forEachIdx >= 0) return toks.slice(forEachIdx);
  const sameIdx = findWordSeq(toks, ['same', 'number', 'of']);
  if (sameIdx >= 0) return toks.slice(sameIdx);
  return undefined;
}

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
    return { damageType, sourceFilter: lowerFilterSelector(toks.slice(fromIdx + 1)) };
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
  if (!firstTok) return null;

  // Handle leading "For each <metric>, <subject> gets AP-1 ..." (GD03-071)
  if (firstTok.image.toLowerCase() === 'for' && toks[1]?.image.toLowerCase() === 'each') {
    const commaIdx = toks.findIndex((t) => t.tokenType === Comma);
    if (commaIdx > 2) {
      const leadScale = lowerScaleMetric(toks.slice(0, commaIdx));
      const bodySteps = tryLowerStatOrGrantSteps(toks.slice(commaIdx + 1), state, duration);
      if (bodySteps) {
        if (leadScale) {
          for (const s of bodySteps) {
            if ((s.action === 'MODIFY_AP' || s.action === 'MODIFY_HP' || s.action === 'GRANT_KEYWORD') && !s.scaleBy) {
              s.scaleBy = leadScale;
            }
          }
        }
        return bodySteps;
      }
    }
  }

  // Handle "it gets cost -1" (GD06-086, GD06-100)
  if (hasWordSeq(toks, ['gets', 'cost']) || hasWordSeq(toks, ['get', 'cost'])) {
    const costIdx = findWordSeq(toks, ['cost']);
    const amt = Math.abs(parseIntTok(toks[costIdx + 1]) ?? 1);
    return [
      {
        action: 'COST_REDUCTION',
        amount: amt,
        zone: hasAnyWord(toks, ['trash']) ? 'TRASH' : 'HAND',
        target: { owner: 'SELF', self: true, zone: hasAnyWord(toks, ['trash']) ? 'TRASH' : 'HAND' },
      },
    ];
  }

  // Handle compound "It recovers N HP and gets AP+M" (GD05-103, ST10-013)
  if (toks.some((t) => t.tokenType === VRecovers) && toks.some((t) => t.tokenType === StatModTok)) {
    const recIdx = toks.findIndex((t) => t.tokenType === VRecovers);
    const subjToks = recIdx > 0 ? toks.slice(0, recIdx) : [firstTok];
    const target = resolveSubjectTokens(subjToks, state);
    const recAmt = parseIntTok(toks.slice(recIdx).find((t) => t.tokenType === NumberTok)) ?? 1;
    const steps: EffectStep[] = [{ action: 'RECOVER_HP', amount: recAmt, target }];
    for (const t of toks) {
      const mod = parseStatModToken(t);
      if (!mod) continue;
      steps.push(
        mod.stat === 'AP'
          ? { action: 'MODIFY_AP', delta: mod.delta, ...(duration ? { duration } : {}), target }
          : { action: 'MODIFY_HP', delta: mod.delta, ...(duration ? { duration } : {}), target }
      );
    }
    return steps;
  }

  if (toks.some((t) => t.tokenType === VGets || t.tokenType === StatModTok)) {
    const getsIdx = toks.findIndex((t) => t.tokenType === VGets);
    const isBareStatLead = getsIdx < 0 && firstTok.tokenType === StatModTok;
    const target = isBareStatLead
      ? state.lastBindId
        ? resolveSubjectTokens([{ ...firstTok, image: 'it' }], state)
        : SELF_UNIT_TARGET
      : resolveSubjectTokens(getsIdx > 0 ? toks.slice(0, getsIdx) : [firstTok], state);
    const scaleSlice = findScaleSlice(toks);
    const scaleBy: ScaleMetric | undefined = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;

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
    const scaleSlice = findScaleSlice(afterBy);
    const scaleBy = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;
    const amt = parseIntTok(afterBy.find((t) => t.tokenType === NumberTok)) ?? 1;
    const statIdx = toks.findIndex((t, idx) => idx > 0 && ['ap', 'hp'].includes(t.image.toLowerCase()));
    const ofIdx = statIdx === 2 && toks[1]?.image.toLowerCase() === 'the' ? findWordSeq(toks, ['of']) : -1;
    const subjToks =
      ofIdx > statIdx
        ? toks.slice(ofIdx + 1, byIdx > ofIdx ? byIdx : undefined)
        : toks.slice(1, statIdx > 1 ? statIdx : byIdx >= 0 ? byIdx : undefined);
    const target = resolveSubjectTokens(subjToks, state);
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
      const scaleSlice = findScaleSlice(predToks);
      const scaleBy = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;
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
    const hasLv = toks.some((t) => t.tokenType === LvPrefix);
    return [
      {
        action: 'COST_REDUCTION',
        amount: 0,
        exactCost: num,
        ...(hasLv ? { exactLv: num } : {}),
        zone: 'HAND',
      },
    ];
  }

  if (hasWordSeq(toks, ['reduce', 'the', 'cost']) || hasWordSeq(toks, ['cost', 'is', 'reduced'])) {
    const byIdx = findWordSeq(toks, ['by']);
    const amt = (byIdx >= 0 ? parseIntTok(toks[byIdx + 1]) : undefined) ?? 1;
    const zone = hasAnyWord(toks, ['trash']) ? ('TRASH' as const) : ('HAND' as const);
    return [{ action: 'COST_REDUCTION', amount: amt, zone }];
  }

  // GD05-026: "All enemy Units whose Lv. is equal to or lower than that number are deployed rested."
  if (hasWordSeq(toks, ['are', 'deployed', 'rested'])) {
    const areIdx = findWordSeq(toks, ['are', 'deployed', 'rested']);
    const target = resolveSubjectTokens(toks.slice(0, areIdx), state);
    return [{ action: 'RESTRICTION', rule: 'DEPLOYED_RESTED', target, ...(duration ? { duration } : {}) }];
  }

  for (const t of toks) {
    const mod = parseStatModToken(t);
    if (mod) {
      const target = state.lastBindId ? resolveSubjectTokens([{ ...t, image: 'it' }], state) : SELF_UNIT_TARGET;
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
    const target = state.lastBindId ? resolveSubjectTokens([{ ...toks[0], image: 'it' }], state) : SELF_UNIT_TARGET;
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
            target,
          }
    );
  }

  state.diagnostics.push({
    code: 'NO_LOWERING',
    message: `Unlowered sentence: ${toks.map((t) => t.image).join(' ')}`,
  });
  return [];
}
