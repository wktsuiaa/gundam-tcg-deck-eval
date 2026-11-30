import { type IToken } from 'chevrotain';
import type { EffectStep } from '../effect-parser.ts';
import { lowerDuration, lowerTargetSelector } from './lower-selectors.ts';
import {
  type LoweringState,
  SELF_UNIT_TARGET,
  lowerVerbActionSentence,
  resolveSubjectTokens,
} from './lower-steps-actions.ts';
import {
  lowerTailFallbackSteps,
  splitDamageSourceFilter,
  tryLowerStatOrGrantSteps,
} from './lower-steps-stats.ts';
import {
  Comma,
  LvPrefix,
  NumberTok,
  VBegin,
  VChange,
  VChoose,
  VDeal,
  VDestroy,
  VDraw,
  VExile,
  VGains,
  VGets,
  VIncrease,
  VReduce,
  VRest,
  VReturn,
  VSet,
} from './tokens.ts';
import {
  findWordSeq,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  splitTokensBy,
} from './token-utils.ts';

export { type LoweringState, resolveSubjectTokens };

export function lowerBasicSentenceTokens(
  rawToks: IToken[],
  state: LoweringState
): EffectStep[] {
  let toks = rawToks;
  // Strip trailing Period
  while (toks.length > 0 && toks[toks.length - 1].image === '.') {
    toks = toks.slice(0, -1);
  }
  // Strip leading "Then," / "After activating ..., " / "You may"
  if (toks[0]?.image.toLowerCase() === 'then' && toks[1]?.tokenType === Comma) {
    toks = toks.slice(2);
  }
  if (hasWordSeq(toks.slice(0, 3), ['after', 'activating'])) {
    const commaIdx = toks.findIndex((t) => t.tokenType === Comma);
    if (commaIdx >= 0) toks = toks.slice(commaIdx + 1);
  }
  const leadDuration = lowerDuration(toks);
  if (
    hasWordSeq(toks.slice(0, 4), ['during', 'this', 'turn', ',']) ||
    hasWordSeq(toks.slice(0, 4), ['during', 'this', 'battle', ','])
  ) {
    toks = toks.slice(4);
  } else if (hasWordSeq(toks.slice(0, 5), ['until', 'end', 'of', 'turn', ','])) {
    toks = toks.slice(5);
  } else if (hasWordSeq(toks.slice(0, 7), ['until', 'the', 'end', 'of', 'this', 'turn', ','])) {
    toks = toks.slice(7);
  }

  const optional = toks[0]?.image.toLowerCase() === 'you' && toks[1]?.image.toLowerCase() === 'may';
  if (optional) toks = toks.slice(2);
  if (toks.length === 0) return [];

  const duration = leadDuration ?? lowerDuration(toks);
  const firstTok = toks[0];
  const firstLow = firstTok.image.toLowerCase();

  // 1. Choose <target> ... (possibly followed by ", and <verb> ..." or "and <verb> ..." within same sentence)
  if (hasWordSeq(toks, ['you', 'and', 'that', 'player', 'each', 'choose'])) {
    state.chosenTargets = [
      { owner: 'SELF', cardType: 'UNIT', count: 1, chosenBy: 'SELF' },
      { owner: 'ENEMY', cardType: 'UNIT', count: 1, chosenBy: 'ENEMY' },
    ];
    return [];
  }

  if (hasWordSeq(toks.slice(0, 3), ['that', 'player', 'chooses'])) {
    const sel = lowerTargetSelector(toks.slice(3));
    if (sel.owner === 'ANY' && state.chosenTarget && (state.chosenTarget.owner === 'ENEMY' || state.chosenTarget.owner === 'SELF')) {
      sel.owner = state.chosenTarget.owner;
    }
    state.chosenTarget = sel;
    return [];
  }

  if (firstTok.tokenType === VChoose) {
    const restToks = toks.slice(1);
    // Split on ", and <verb>" or " and <verb>" if second clause performs an action on the chosen target
    const andVerbIdx = restToks.findIndex(
      (t, idx) =>
        idx > 0 &&
        t.image.toLowerCase() === 'and' &&
        (restToks[idx + 1]?.tokenType === VDestroy ||
          restToks[idx + 1]?.tokenType === VDeal ||
          restToks[idx + 1]?.tokenType === VRest ||
          restToks[idx + 1]?.tokenType === VSet ||
          restToks[idx + 1]?.tokenType === VReturn ||
          restToks[idx + 1]?.tokenType === VExile ||
          restToks[idx + 1]?.tokenType === VDraw ||
          restToks[idx + 1]?.tokenType === VBegin ||
          restToks[idx + 1]?.tokenType === VGets ||
          restToks[idx + 1]?.tokenType === VGains)
    );

    if (andVerbIdx >= 0 && hasWordSeq(restToks, ['begin', 'a', 'battle'])) {
      const targetToks = restToks.slice(0, andVerbIdx);
      const parts = splitTokensBy(targetToks, Comma);
      const sel1 = lowerTargetSelector(parts[0] ?? targetToks);
      const sel2 = parts[1] ? lowerTargetSelector(parts[1]) : { owner: 'ENEMY' as const, cardType: 'UNIT' as const, count: 1 };
      state.chosenTarget = sel1;
      return [{ action: 'FORCE_BATTLE_DAMAGE_STEP', attacker: sel1, defender: sel2 }];
    }

    if (andVerbIdx >= 0) {
      const selToks = restToks.slice(0, andVerbIdx);
      state.chosenTarget = lowerTargetSelector(selToks);
      const followToks = restToks.slice(andVerbIdx + 1);
      return lowerBasicSentenceTokens(followToks, state);
    }

    const TARGET_NOUNS = ['unit', 'units', 'token', 'tokens', 'base', 'bases', 'pilot', 'pilots', 'card', 'cards'];
    const dualAndIdx = restToks.findIndex(
      (t, idx) =>
        idx > 0 &&
        t.image.toLowerCase() === 'and' &&
        hasAnyWord(restToks.slice(0, idx), TARGET_NOUNS) &&
        hasAnyWord(restToks.slice(idx + 1), TARGET_NOUNS)
    );
    if (dualAndIdx >= 0) {
      const selA = lowerTargetSelector(restToks.slice(0, dualAndIdx));
      const selB = lowerTargetSelector(restToks.slice(dualAndIdx + 1));
      state.chosenTargets = [selA, selB];
      state.chosenTarget = selB;
      return [];
    }

    state.chosenTarget = lowerTargetSelector(restToks);
    return [];
  }

  if (hasWordSeq(toks, ['begin', 'a', 'battle'])) {
    if (hasWordSeq(toks, ['between', 'this', 'unit', 'and', 'it'])) {
      return [
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: SELF_UNIT_TARGET,
          defender: state.chosenTarget ?? { owner: 'ENEMY', cardType: 'UNIT', count: 1 },
        },
      ];
    }
    if (hasWordSeq(toks, ['between', 'them']) && state.chosenTargets && state.chosenTargets.length === 2) {
      return [
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: state.chosenTargets[0],
          defender: state.chosenTargets[1],
        },
      ];
    }
  }

  // 2. "During this turn/battle, battle damage <X> would receive is dealt to <Y> instead."
  if (hasWordSeq(toks, ['is', 'dealt', 'to']) && hasAnyWord(toks, ['instead'])) {
    const isDealtIdx = findWordSeq(toks, ['is', 'dealt', 'to']);
    const fromPart = toks.slice(0, isDealtIdx);
    const toPart = toks.slice(isDealtIdx + 3);
    const fromTarget = hasWordSeq(fromPart, ['this', 'unit'])
      ? SELF_UNIT_TARGET
      : state.chosenTarget ?? lowerTargetSelector(fromPart);
    const toTarget = hasWordSeq(toPart, ['this', 'unit'])
      ? SELF_UNIT_TARGET
      : state.chosenTarget ?? lowerTargetSelector(toPart);
    return [
      {
        action: 'REDIRECT_BATTLE_DAMAGE',
        fromTarget,
        toTarget,
        ...(duration ? { duration } : {}),
      },
    ];
  }

  // 3. "During this battle/turn, reduce the next damage it receives by N"
  if (hasWordSeq(toks, ['reduce', 'the', 'next', 'damage']) || (hasWordSeq(toks, ['reduce', 'by']) && hasAnyWord(toks, ['instead']))) {
    const byIdx = findWordSeq(toks, ['by']);
    const amt = byIdx >= 0 ? parseIntTok(toks[byIdx + 1]) : undefined;
    const { damageType, sourceFilter } = splitDamageSourceFilter(toks);
    return [
      {
        action: 'DAMAGE_PROOF',
        ...(amt !== undefined ? { amount: amt } : {}),
        damageType,
        ...(duration ? { duration } : {}),
        target: state.chosenTarget ?? SELF_UNIT_TARGET,
        ...(sourceFilter ? { sourceFilter } : {}),
      },
    ];
  }

  // 4. "Increase/Reduce ... damage ... deals/receives by N" or standalone "reduce it by N"
  if (
    (firstTok.tokenType === VIncrease || firstTok.tokenType === VReduce) &&
    (hasAnyWord(toks, ['damage']) || (hasWordSeq(toks, ['reduce', 'it', 'by']) && !hasAnyWord(toks, ['ap', 'hp', 'cost'])))
  ) {
    const byIdx = findWordSeq(toks, ['by']);
    const amt = (byIdx >= 0 ? parseIntTok(toks[byIdx + 1]) : undefined) ?? 1;
    const sign = firstTok.tokenType === VReduce ? -1 : 1;
    if (hasAnyWord(toks, ['receives']) || (firstTok.tokenType === VReduce && !hasAnyWord(toks, ['deals']))) {
      const { damageType, sourceFilter } = splitDamageSourceFilter(toks);
      return [
        {
          action: 'DAMAGE_PROOF',
          amount: amt,
          damageType,
          ...(duration ? { duration } : {}),
          target: state.chosenTarget ?? SELF_UNIT_TARGET,
          ...(sourceFilter ? { sourceFilter } : {}),
        },
      ];
    }
    return [
      {
        action: 'MODIFY_DAMAGE_DEALT',
        delta: sign * amt,
        ...(duration ? { duration } : {}),
      },
    ];
  }

  // 5. "may choose [an active enemy Unit ...] as its attack target" / "Enemy Units can't choose ..."
  if (hasWordSeq(toks, ['attack', 'target'])) {
    if (toks.some((t) => t.tokenType === VChange)) {
      return [
        {
          action: 'REDIRECT_ATTACK_TARGET',
          rule: 'MUST_ATTACK_TARGET',
          target: state.chosenTarget ?? SELF_UNIT_TARGET,
          ...(duration ? { duration } : {}),
        },
      ];
    }
    if (hasWordSeq(toks, ['same', 'player'])) {
      return [
        {
          action: 'REDIRECT_ATTACK_TARGET',
          rule: 'CANT_CHOOSE_SAME_PLAYER',
          target: state.chosenTarget ?? SELF_UNIT_TARGET,
          ...(duration ? { duration } : {}),
        },
      ];
    }
    if (hasAnyWord(toks, ["can't", 'cannot'])) {
      const chooseIdx = findWordSeq(toks, ['choose']);
      if (hasWordSeq(toks, ['choose', 'the', 'enemy', 'player'])) {
        const subjToks = chooseIdx > 1 ? toks.slice(0, chooseIdx - 1) : [firstTok];
        const target = resolveSubjectTokens(subjToks, state);
        return [
          {
            action: 'RESTRICTION',
            rule: 'CANT_CHOOSE_ENEMY_PLAYER',
            target,
            ...(duration ? { duration } : {}),
          },
        ];
      }
      const attackerFilter = chooseIdx > 0 ? lowerTargetSelector(toks.slice(0, chooseIdx)) : undefined;
      return [
        {
          action: 'REDIRECT_ATTACK_TARGET',
          rule: 'CANT_CHOOSE_TARGET',
          target: state.chosenTarget ?? resolveSubjectTokens(toks.slice(chooseIdx + 1), state),
          ...(attackerFilter ? { attackerFilter } : {}),
          ...(duration ? { duration } : {}),
        },
      ];
    }
    if (hasWordSeq(toks, ['active', 'enemy', 'unit'])) {
      const mayIdx = findWordSeq(toks, ['may']);
      const chooseIdx = findWordSeq(toks, ['choose']);
      const asIdx = findWordSeq(toks, ['as']);
      const subjToks = mayIdx > 0 ? toks.slice(0, mayIdx) : [];
      const target = subjToks.length > 0 ? resolveSubjectTokens(subjToks, state) : state.chosenTarget ?? SELF_UNIT_TARGET;
      const defToks = chooseIdx >= 0 && asIdx > chooseIdx ? toks.slice(chooseIdx + 1, asIdx) : toks;
      return [
        {
          action: 'ALLOW_ATTACK_ACTIVE',
          target,
          defenderFilter: lowerTargetSelector(defToks),
          ...(duration ? { duration } : {}),
        },
      ];
    }
  }

  // 6. Prohibitions inside effect clauses ("It can't attack", "can't activate <Blocker>", "can't receive ... damage", "can't be set as active", "won't be set as active")
  if (hasAnyWord(toks, ["can't", 'cannot', "won't"])) {
    const negIdx = toks.findIndex((t) => ["can't", 'cannot', "won't"].includes(t.image.toLowerCase()));
    const subjToks = toks.slice(0, negIdx);
    const predToks = toks.slice(negIdx + 1);
    const target = resolveSubjectTokens(subjToks.length > 0 ? subjToks : [firstTok], state);

    if (hasAnyWord(predToks, ['receive']) && hasAnyWord(predToks, ['damage'])) {
      const { damageType, sourceFilter } = splitDamageSourceFilter(predToks);
      const shieldIdx = findWordSeq(predToks, ['shield']);
      const finalTarget =
        shieldIdx >= 0 ? { owner: 'SELF' as const, cardType: 'SHIELD' as const } : target;
      let maxDamage: number | undefined;
      for (let i = 0; i < predToks.length; i += 1) {
        if (predToks[i].tokenType !== NumberTok) continue;
        if (predToks[i - 1]?.tokenType === LvPrefix) continue;
        if (predToks[i + 1]?.image.toLowerCase() === 'or') {
          const tailWords = predToks
            .slice(i + 3, i + 7)
            .map((t) => t.image.toLowerCase());
          const stopIdx = tailWords.findIndex((w) => w === '.' || w === ',');
          const window = stopIdx >= 0 ? tailWords.slice(0, stopIdx) : tailWords;
          if (!window.includes('ap') && !window.includes('hp') && window.includes('damage')) {
            maxDamage = parseIntTok(predToks[i]);
            break;
          }
        }
      }
      return [
        {
          action: 'DAMAGE_PROOF',
          ...(maxDamage !== undefined ? { maxDamage } : {}),
          damageType,
          ...(duration ? { duration } : {}),
          target: finalTarget,
          ...(sourceFilter ? { sourceFilter } : {}),
        },
      ];
    }
    if (hasWordSeq(predToks, ['activate', '<blocker>']) || hasWordSeq(predToks, ['activate']) && predToks.some((t) => t.image === '<Blocker>')) {
      return [{ action: 'RESTRICTION', rule: 'CANT_ACTIVATE_BLOCKER', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['be', 'blocked'])) {
      return [{ action: 'RESTRICTION', rule: 'CANT_BLOCK', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['be', 'paired'])) {
      return [{ action: 'RESTRICTION', rule: 'CANT_BE_PAIRED', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['set', 'as', 'active']) || hasWordSeq(predToks, ['set', 'it', 'as', 'active'])) {
      return [{ action: 'RESTRICTION', rule: 'CANT_SET_ACTIVE', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['be', 'rested'])) {
      return [{ action: 'RESTRICTION', rule: 'CANT_BE_RESTED', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['be', 'destroyed'])) {
      return [{ action: 'RESTRICTION', rule: 'CANT_BE_DESTROYED', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['be', 'chosen'])) {
      const { sourceFilter } = splitDamageSourceFilter(predToks);
      return [
        {
          action: 'RESTRICTION',
          rule: 'CANT_BE_CHOSEN',
          target,
          ...(sourceFilter ? { sourceFilter } : {}),
          ...(duration ? { duration } : {}),
        },
      ];
    }
    if (hasAnyWord(predToks, ['attack'])) {
      return [{ action: 'CANT_ATTACK', ...(duration ? { duration } : {}), target }];
    }
  }

  // 7-8. Stat modifications & Grants (<Keyword> / <Trait>)
  const statOrGrantSteps = tryLowerStatOrGrantSteps(toks, state, duration);
  if (statOrGrantSteps) return statOrGrantSteps;

  // 9-10. Board & card-flow verb sentences
  const verbSteps = lowerVerbActionSentence(toks, state, optional);
  if (verbSteps) return verbSteps;

  if (firstLow === 'instead') {
    return lowerBasicSentenceTokens(toks.slice(1), state);
  }

  return lowerTailFallbackSteps(toks, state, duration);
}
