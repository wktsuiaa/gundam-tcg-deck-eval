import { type IToken } from 'chevrotain';
import type { EffectCondition, EffectDuration, PairFilter, TargetSelector } from '../effect-parser.ts';
import type { ContinuousModifierAst, DiagnosticAst, ProhibitionRule } from './ast.ts';
import { lowerFilterSelector, lowerScaleMetric, lowerTargetSelector } from './lower-selectors.ts';
import { SELF_UNIT_TARGET } from './lowering-state.ts';
import { LvPrefix, NumberTok, StatModTok, VGains, VGets, VIncrease, VReduce } from './tokens.ts';
import {
  extractAllTraitsFromTokens,
  extractKeywordsFromTokens,
  findWordSeq,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  parseStatModToken,
} from './token-utils.ts';

export interface ContinuousSharedMeta {
  requiresPair?: boolean;
  pairFilter?: PairFilter;
  oncePerTurn?: boolean;
  condition?: EffectCondition;
  duration: EffectDuration;
}

export function resolveContinuousTarget(subjToks: IToken[], fallbackToks: IToken[]): TargetSelector {
  if (subjToks.length === 0) return SELF_UNIT_TARGET;
  if (subjToks.length === 1) {
    const w = subjToks[0].image.toLowerCase();
    if (w === 'it' || w === 'this') return SELF_UNIT_TARGET;
  }
  const hasThisCard = hasWordSeq(subjToks, ['this', 'card']);
  if (hasThisCard) {
    const zone = hasAnyWord(subjToks, ['trash']) ? ('TRASH' as const) : ('HAND' as const);
    return { owner: 'SELF', self: true, zone };
  }
  return lowerTargetSelector(subjToks.length > 0 ? subjToks : fallbackToks);
}

function detectAllProhibitionRules(toks: IToken[], subjToks: IToken[] = []): ProhibitionRule[] {
  const rules: ProhibitionRule[] = [];
  if (
    hasWordSeq(toks, ['receive', 'battle', 'damage']) ||
    (hasAnyWord(toks, ['receive']) && hasWordSeq(toks, ['battle', 'damage']))
  ) {
    rules.push('CANT_RECEIVE_BATTLE_DAMAGE');
  } else if (hasAnyWord(toks, ['receive']) && hasWordSeq(toks, ['effect', 'damage'])) {
    rules.push('CANT_RECEIVE_EFFECT_DAMAGE');
  } else if (hasAnyWord(toks, ['receive']) && hasAnyWord(toks, ['damage'])) {
    rules.push('CANT_RECEIVE_DAMAGE');
  }
  if ((hasWordSeq(toks, ['ap']) || hasWordSeq(subjToks, ['ap'])) && hasAnyWord(toks, ['reduced', 'reduce'])) {
    rules.push('CANT_REDUCE_AP');
  }
  if (hasWordSeq(toks, ['choose', 'the', 'enemy', 'player'])) rules.push('CANT_CHOOSE_ENEMY_PLAYER');
  if (hasWordSeq(toks, ['be', 'chosen'])) rules.push('CANT_BE_CHOSEN');
  if (hasWordSeq(toks, ['activate']) && toks.some((t) => t.image === '<Blocker>')) {
    rules.push('CANT_ACTIVATE_BLOCKER');
  }
  if (hasWordSeq(toks, ['be', 'blocked'])) rules.push('CANT_BLOCK');
  if (hasWordSeq(toks, ['set', 'as', 'active']) || hasWordSeq(toks, ['be', 'set', 'as', 'active'])) {
    rules.push('CANT_SET_ACTIVE');
  }
  if (hasWordSeq(toks, ['be', 'rested'])) rules.push('CANT_BE_RESTED');
  if (hasWordSeq(toks, ['be', 'paired']) || hasWordSeq(toks, ['paired', 'with'])) {
    rules.push('CANT_BE_PAIRED');
  }
  if (hasWordSeq(toks, ['be', 'destroyed'])) rules.push('CANT_BE_DESTROYED');

  if (hasAnyWord(toks, ['attack']) && !hasWordSeq(toks, ['attack', 'target'])) {
    rules.push('CANT_ATTACK');
  }
  if (rules.length === 0) rules.push('CANT_DEPLOY');
  return rules;
}

function sortRulesByTokenOrder(toks: IToken[], rules: ProhibitionRule[]): ProhibitionRule[] {
  const ruleAnchor = (r: ProhibitionRule): number => {
    switch (r) {
      case 'CANT_SET_ACTIVE':
        return findWordSeq(toks, ['set', 'as', 'active']);
      case 'CANT_BE_PAIRED':
        return toks.findIndex((t) => t.image.toLowerCase() === 'paired');
      case 'CANT_ATTACK':
        return toks.findIndex((t) => t.image.toLowerCase() === 'attack');
      case 'CANT_BE_CHOSEN':
        return findWordSeq(toks, ['be', 'chosen']);
      case 'CANT_BE_RESTED':
        return findWordSeq(toks, ['be', 'rested']);
      case 'CANT_BLOCK':
        return findWordSeq(toks, ['be', 'blocked']);
      case 'CANT_BE_DESTROYED':
        return findWordSeq(toks, ['be', 'destroyed']);
      default:
        return 0;
    }
  };
  return [...rules].sort((a, b) => ruleAnchor(a) - ruleAnchor(b));
}

function findScaleSlice(toks: IToken[]): IToken[] | undefined {
  const eqIdx = findWordSeq(toks, ['equal', 'to']);
  if (eqIdx >= 0) return toks.slice(eqIdx);
  const forEachIdx = findWordSeq(toks, ['for', 'each']);
  if (forEachIdx >= 0) return toks.slice(forEachIdx);
  const sameIdx = findWordSeq(toks, ['same', 'number', 'of']);
  if (sameIdx >= 0) return toks.slice(sameIdx);
  return undefined;
}

export function buildAttackTargetContinuous(
  clauseIndex: number,
  raw: string,
  mainToks: IToken[],
  sharedMeta: ContinuousSharedMeta
): ContinuousModifierAst[] | null {
  if (!hasWordSeq(mainToks, ['attack', 'target']) || hasWordSeq(mainToks, ['choose', 'the', 'enemy', 'player'])) {
    return null;
  }
  const chooseIdx = findWordSeq(mainToks, ['choose']);
  const asIdx = findWordSeq(mainToks, ['as', 'their', 'attack', 'target']);
  const asIdx2 = findWordSeq(mainToks, ['as', 'its', 'attack', 'target']);
  const splitAs = asIdx >= 0 ? asIdx : asIdx2;
  const isCant = hasAnyWord(mainToks, ["can't", 'cannot']);
  if (isCant && chooseIdx >= 0) {
    const attackerToks = mainToks.slice(0, chooseIdx);
    const tgtToks = splitAs > chooseIdx ? mainToks.slice(chooseIdx + 1, splitAs) : mainToks.slice(chooseIdx + 1);
    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 4,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'REDIRECT_ATTACK_TARGET',
          rule: 'CANT_CHOOSE_TARGET',
          target: resolveContinuousTarget(tgtToks, mainToks),
          attackerFilter: lowerFilterSelector(attackerToks),
        },
      },
    ];
  }
  if (hasWordSeq(mainToks, ['if', 'possible']) || hasAnyWord(mainToks, ['must'])) {
    const attackerToks = chooseIdx > 0 ? mainToks.slice(0, chooseIdx) : [];
    const tgtToks = chooseIdx >= 0 && splitAs > chooseIdx ? mainToks.slice(chooseIdx + 1, splitAs) : mainToks;
    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 4,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'REDIRECT_ATTACK_TARGET',
          rule: 'MUST_ATTACK_TARGET',
          target: resolveContinuousTarget(tgtToks, mainToks),
          ...(attackerToks.length > 0 ? { attackerFilter: lowerFilterSelector(attackerToks) } : {}),
        },
      },
    ];
  }
  if (hasWordSeq(mainToks, ['active', 'enemy', 'unit'])) {
    const mayIdx = findWordSeq(mainToks, ['may']);
    const targetAsIdx = splitAs >= 0 ? splitAs : findWordSeq(mainToks, ['as']);
    const subjToks = mayIdx > 0 ? mainToks.slice(0, mayIdx) : [];
    const defToks = chooseIdx >= 0 && targetAsIdx > chooseIdx ? mainToks.slice(chooseIdx + 1, targetAsIdx) : mainToks;
    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 2,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'ALLOW_ATTACK_ACTIVE',
          target: resolveContinuousTarget(subjToks, mainToks),
          defenderFilter: lowerFilterSelector(defToks),
        },
      },
    ];
  }
  return null;
}

export function buildProhibitionContinuous(
  clauseIndex: number,
  raw: string,
  mainToks: IToken[],
  sharedMeta: ContinuousSharedMeta
): ContinuousModifierAst[] | null {
  if (!hasAnyWord(mainToks, ["can't", 'cannot', "won't"])) return null;
  const negIdx = mainToks.findIndex((t) => ["can't", 'cannot', "won't"].includes(t.image.toLowerCase()));
  const subjToks = mainToks.slice(0, negIdx);
  const predToks = mainToks.slice(negIdx + 1);

  if (
    hasWordSeq(mainToks, ["won't", 'be', 'set', 'as', 'active']) &&
    hasAnyWord(subjToks, ['enemy', 'opponent', "opponent's"])
  ) {
    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 4,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'FREEZE_AURA',
          target: lowerTargetSelector(subjToks),
        },
      },
    ];
  }

  const orderedRules = sortRulesByTokenOrder(predToks, detectAllProhibitionRules(predToks, subjToks));
  const [rule, ...additionalRules] = orderedRules;
  const target = resolveContinuousTarget(subjToks, mainToks);

  if (
    rule === 'CANT_RECEIVE_EFFECT_DAMAGE' ||
    rule === 'CANT_RECEIVE_BATTLE_DAMAGE' ||
    rule === 'CANT_RECEIVE_DAMAGE'
  ) {
    let damageMax: number | undefined;
    for (let i = 0; i < predToks.length; i += 1) {
      if (predToks[i].tokenType !== NumberTok || predToks[i - 1]?.tokenType === LvPrefix) continue;
      if (predToks[i + 1]?.image.toLowerCase() === 'or') {
        const tailWords = predToks.slice(i + 3, i + 7).map((t) => t.image.toLowerCase());
        const stopIdx = tailWords.findIndex((w) => w === '.' || w === ',');
        const window = stopIdx >= 0 ? tailWords.slice(0, stopIdx) : tailWords;
        if (!window.includes('ap') && !window.includes('hp') && window.includes('damage')) {
          damageMax = parseIntTok(predToks[i]);
          break;
        }
      }
    }
    const fromIdx = findWordSeq(predToks, ['from']);
    const sourceFilter: TargetSelector | undefined =
      fromIdx >= 0
        ? lowerFilterSelector(predToks.slice(fromIdx + 1))
        : hasAnyWord(predToks, ['enemy', 'opponent', "opponent's"])
        ? { owner: 'ENEMY' }
        : undefined;

    return [
      {
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 4,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'PROHIBITION',
          rule,
          target,
          ...(sourceFilter ? { sourceFilter } : {}),
          ...(damageMax !== undefined ? { damageMax } : {}),
          ...(additionalRules.length > 0 ? { additionalRules } : {}),
        },
      },
    ];
  }

  const byIdx = findWordSeq(predToks, ['by']);
  const sourceFilter: TargetSelector | undefined =
    byIdx >= 0 && hasAnyWord(predToks.slice(byIdx), ['enemy', 'opponent'])
      ? { owner: 'ENEMY' }
      : hasAnyWord(predToks, ['enemy', 'opponent']) && rule === 'CANT_REDUCE_AP'
      ? { owner: 'ENEMY' }
      : undefined;

  return [
    {
      kind: 'CONTINUOUS_MODIFIER',
      clauseIndex,
      raw,
      layer: 4,
      activeIn: 'BATTLE_AREA',
      ...sharedMeta,
      modifier: {
        type: 'PROHIBITION',
        rule,
        target,
        ...(sourceFilter ? { sourceFilter } : {}),
        ...(additionalRules.length > 0 ? { additionalRules } : {}),
      },
    },
  ];
}

export function buildCostReductionContinuous(
  clauseIndex: number,
  raw: string,
  mainToks: IToken[],
  condition: EffectCondition | undefined,
  pairFilter: PairFilter | undefined
): ContinuousModifierAst[] | null {
  const hasCostWord = hasWordSeq(mainToks, ['cost']);
  const isCostChange =
    mainToks.some((t) => t.tokenType === VReduce || t.tokenType === VGets) ||
    hasAnyWord(mainToks, ['less', 'reduced']);
  if (!hasCostWord || !isCostChange) return null;

  const splitIdx = mainToks.findIndex((t) => t.tokenType === VGets);
  const byIdx = findWordSeq(mainToks, ['by']);
  const subjToks =
    splitIdx > 0
      ? mainToks.slice(0, splitIdx)
      : byIdx > 0
      ? mainToks.slice(0, byIdx)
      : mainToks;

  const costIdx = findWordSeq(mainToks, ['cost']);
  const amtFromCost = costIdx >= 0 ? parseIntTok(mainToks[costIdx + 1]) : undefined;
  const amtFromBy = byIdx >= 0 ? parseIntTok(mainToks[byIdx + 1]) : undefined;
  const amount = Math.abs(amtFromCost ?? amtFromBy ?? 1);

  let lvDelta: number | undefined;
  const lvIdx = mainToks.findIndex((t) => t.tokenType === LvPrefix);
  if (lvIdx >= 0) {
    const rawLv = parseIntTok(mainToks[lvIdx + 1]);
    if (rawLv !== undefined) lvDelta = Math.abs(rawLv);
  }

  const scaleSlice = findScaleSlice(mainToks);
  const perTarget = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;
  const activeIn: ContinuousModifierAst['activeIn'] = hasAnyWord(subjToks, ['trash']) ? 'TRASH' : 'HAND';
  const target: TargetSelector = hasWordSeq(subjToks, ['this', 'card'])
    ? { owner: 'SELF', self: true, zone: activeIn }
    : lowerTargetSelector(subjToks);

  return [
    {
      kind: 'CONTINUOUS_MODIFIER',
      clauseIndex,
      raw,
      layer: 3,
      activeIn,
      ...(condition ? { condition } : {}),
      ...(pairFilter ? { pairFilter } : {}),
      modifier: {
        type: 'COST_REDUCTION',
        amount,
        ...(lvDelta !== undefined ? { lvDelta } : {}),
        ...(perTarget ? { perTarget } : {}),
        target,
      },
    },
  ];
}

export function buildStatAndGrantContinuous(
  clauseIndex: number,
  raw: string,
  mainToks: IToken[],
  sharedMeta: ContinuousSharedMeta
): ContinuousModifierAst[] | DiagnosticAst | null {
  const out: ContinuousModifierAst[] = [];
  const statToks = mainToks.filter((t) => t.tokenType === StatModTok);
  const hasGets = mainToks.some((t) => t.tokenType === VGets);
  const hasGains = mainToks.some((t) => t.tokenType === VGains);
  const hasIncRed = mainToks.some((t) => t.tokenType === VIncrease || t.tokenType === VReduce);

  if (statToks.length > 0 || hasGets || hasIncRed) {
    const getsIdx = mainToks.findIndex((t) => t.tokenType === VGets);
    const incIdx = mainToks.findIndex((t) => t.tokenType === VIncrease || t.tokenType === VReduce);
    const subjEnd = getsIdx > 0 ? getsIdx : incIdx > 0 ? incIdx : -1;
    const subjToks = subjEnd > 0 ? mainToks.slice(0, subjEnd) : [];
    const target =
      incIdx === 0 && hasAnyWord(mainToks, ['this', "unit's"])
        ? SELF_UNIT_TARGET
        : resolveContinuousTarget(subjToks, mainToks);
    const predToks = subjEnd >= 0 ? mainToks.slice(subjEnd + 1) : mainToks;
    const scaleSlice = findScaleSlice(predToks);
    const scaleBy = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;

    if (statToks.length > 0) {
      for (const st of statToks) {
        const mod = parseStatModToken(st);
        if (!mod) continue;
        out.push({
          kind: 'CONTINUOUS_MODIFIER',
          clauseIndex,
          raw,
          layer: 3,
          activeIn: 'BATTLE_AREA',
          ...sharedMeta,
          modifier: {
            type: 'MODIFY_STAT',
            stat: mod.stat,
            delta: mod.delta,
            ...(scaleBy ? { scaleBy } : {}),
            target,
          },
        });
      }
    } else if (hasIncRed) {
      const isReduce = mainToks.some((t) => t.tokenType === VReduce);
      const isHp = hasAnyWord(mainToks, ['hp']) && !hasAnyWord(mainToks, ['ap']);
      const stat: 'AP' | 'HP' = isHp ? 'HP' : 'AP';
      const byIdx = findWordSeq(mainToks, ['by']);
      const rawNum =
        (byIdx >= 0 ? parseIntTok(mainToks[byIdx + 1]) : undefined) ??
        parseIntTok(mainToks.find((t) => t.tokenType === NumberTok)) ??
        1;
      const delta = isReduce ? -Math.abs(rawNum) : Math.abs(rawNum);
      out.push({
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 3,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'MODIFY_STAT',
          stat,
          delta,
          ...(scaleBy ? { scaleBy } : {}),
          target,
        },
      });
    }

    const kws = extractKeywordsFromTokens(predToks);
    for (const kw of kws) {
      out.push({
        kind: 'CONTINUOUS_MODIFIER',
        clauseIndex,
        raw,
        layer: 2,
        activeIn: 'BATTLE_AREA',
        ...sharedMeta,
        modifier: {
          type: 'GRANT_KEYWORD',
          keyword: kw,
          ...(scaleBy ? { scaleBy } : {}),
          target,
        },
      });
    }
    if (out.length > 0) return out;
  }

  if (hasGains) {
    const gainIdx = mainToks.findIndex((t) => t.tokenType === VGains);
    const subjToks = mainToks.slice(0, gainIdx);
    const predToks = mainToks.slice(gainIdx + 1);
    const kws = extractKeywordsFromTokens(predToks);
    const traits = extractAllTraitsFromTokens(predToks);
    const scaleSlice = findScaleSlice(predToks);
    const scaleBy = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;
    const target = resolveContinuousTarget(subjToks, mainToks);
    if (kws.length > 0) {
      return kws.map((keyword) => ({
        kind: 'CONTINUOUS_MODIFIER' as const,
        clauseIndex,
        raw,
        layer: 2 as const,
        activeIn: 'BATTLE_AREA' as const,
        ...sharedMeta,
        modifier: {
          type: 'GRANT_KEYWORD' as const,
          keyword,
          ...(scaleBy ? { scaleBy } : {}),
          target,
        },
      }));
    }
    if (traits.length > 0) {
      return [
        {
          kind: 'CONTINUOUS_MODIFIER',
          clauseIndex,
          raw,
          layer: 2,
          activeIn: 'BATTLE_AREA',
          ...sharedMeta,
          modifier: { type: 'GRANT_TRAIT', traits, target },
        },
      ];
    }
  }

  return null;
}
