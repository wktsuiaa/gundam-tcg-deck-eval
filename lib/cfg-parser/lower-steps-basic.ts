import { type IToken } from 'chevrotain';
import type { EffectStep, TargetSelector } from '../effect-parser.ts';
import { lowerDuration, lowerFilterSelector, lowerTargetSelector } from './lower-selectors.ts';
import { lowerVerbActionSentence } from './lower-steps-actions.ts';
import {
  type LoweringState,
  SELF_UNIT_TARGET,
  allocateBindId,
  refSelector,
  resolveSubjectTokens,
} from './lowering-state.ts';
import {
  lowerTailFallbackSteps,
  splitDamageSourceFilter,
  tryLowerStatOrGrantSteps,
} from './lower-steps-stats.ts';
import {
  Comma,
  LvPrefix,
  NumberTok,
  VAdd,
  VBegin,
  VChange,
  VChoose,
  VDeal,
  VDeploy,
  VDestroy,
  VDraw,
  VExile,
  VGains,
  VGets,
  VIncrease,
  VPair,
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

const TARGET_NOUNS = ['unit', 'units', 'token', 'tokens', 'base', 'bases', 'pilot', 'pilots', 'card', 'cards', 'resource', 'resources'];

function bindAndEmitChoose(
  state: LoweringState,
  sel: TargetSelector,
  optional: boolean
): EffectStep {
  const bindId = allocateBindId(state, sel);
  return {
    action: 'CHOOSE_TARGETS',
    targets: [{ ...sel, bindId }],
    ...(optional ? { optional: true } : {}),
  };
}

export function lowerBasicSentenceTokens(
  rawToks: IToken[],
  state: LoweringState
): EffectStep[] {
  let toks = rawToks;
  while (toks.length > 0 && toks[toks.length - 1].image === '.') {
    toks = toks.slice(0, -1);
  }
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

  // GD02-047: "Destroy this and choose 1 enemy Unit that is Lv.5 or lower."
  if (firstTok.tokenType === VDestroy && hasWordSeq(toks, ['this', 'and', 'choose'])) {
    const chooseIdx = toks.findIndex((t) => t.tokenType === VChoose);
    const chosenSel = lowerTargetSelector(toks.slice(chooseIdx + 1), state);
    return [
      { action: 'DESTROY', target: SELF_UNIT_TARGET },
      bindAndEmitChoose(state, chosenSel, false),
    ];
  }

  // 1. Choose targets -> atomic CHOOSE_TARGETS with clause-local bindId
  if (hasWordSeq(toks, ['you', 'and', 'that', 'player', 'each', 'choose'])) {
    const selA: TargetSelector = { owner: 'SELF', cardType: 'UNIT', count: 1, chosenBy: 'SELF' };
    const selB: TargetSelector = { owner: 'ENEMY', cardType: 'UNIT', count: 1, chosenBy: 'ENEMY' };
    const bindA = allocateBindId(state, selA);
    const bindB = allocateBindId(state, selB);
    state.lastDualBindIds = [bindA, bindB];
    return [
      {
        action: 'CHOOSE_TARGETS',
        targets: [{ ...selA, bindId: bindA }, { ...selB, bindId: bindB }],
        ...(optional ? { optional: true } : {}),
      },
    ];
  }

  // Multiplayer "All enemy players each choose ..." / "All players each choose ..."
  if (
    hasWordSeq(toks.slice(0, 5), ['all', 'enemy', 'players', 'each', 'choose']) ||
    hasWordSeq(toks.slice(0, 4), ['all', 'players', 'each', 'choose'])
  ) {
    const isEnemy = hasWordSeq(toks.slice(0, 5), ['all', 'enemy', 'players', 'each', 'choose']);
    const chooseIdx = toks.findIndex((t) => t.tokenType === VChoose);
    const sel = lowerTargetSelector(toks.slice(chooseIdx + 1), state);
    sel.owner = isEnemy ? 'ENEMY' : 'ALL_PLAYERS';
    sel.perPlayer = isEnemy ? 'EACH_ENEMY_PLAYER' : 'EACH_PLAYER';
    if (isEnemy) sel.chosenBy = 'ENEMY';
    state.lastDualBindIds = undefined;
    return [bindAndEmitChoose(state, sel, optional)];
  }

  if (hasWordSeq(toks.slice(0, 3), ['that', 'player', 'chooses'])) {
    const sel = lowerTargetSelector(toks.slice(3), state);
    if (sel.owner === 'ANY' && state.lastChosenPlayerOwner) {
      sel.owner = state.lastChosenPlayerOwner;
    }
    sel.chosenBy = 'ENEMY';
    state.lastDualBindIds = undefined;
    return [bindAndEmitChoose(state, sel, optional)];
  }

  if (firstTok.tokenType === VChoose) {
    const restToks = toks.slice(1);
    // Player choice: "Choose 1 enemy player [with 4 or more cards in their hand]" (GD05-046, EB01-062)
    const enemyPlayerIdx = findWordSeq(restToks, ['enemy', 'player']);
    const afterEnemyPlayer = enemyPlayerIdx >= 0 ? restToks[enemyPlayerIdx + 2]?.image.toLowerCase() : undefined;
    if (
      enemyPlayerIdx >= 0 &&
      enemyPlayerIdx <= 2 &&
      !hasAnyWord(restToks.slice(0, enemyPlayerIdx), ['of', ...TARGET_NOUNS]) &&
      (!afterEnemyPlayer || afterEnemyPlayer === 'with')
    ) {
      state.lastChosenPlayerOwner = 'ENEMY';
      if (hasWordSeq(restToks, ['in', 'their', 'hand'])) {
        for (let i = 0; i < restToks.length; i += 1) {
          if (restToks[i].tokenType !== NumberTok) continue;
          const n = parseIntTok(restToks[i]);
          const dir = restToks[i + 2]?.image.toLowerCase();
          if (n !== undefined && restToks[i + 1]?.image.toLowerCase() === 'or' && (dir === 'more' || dir === 'less')) {
            state.pendingPlayerCondition = {
              kind: 'HAND_COUNT',
              owner: 'ENEMY',
              ...(dir === 'more' ? { min: n } : { max: n }),
            };
            break;
          }
        }
      }
      return [{ action: 'CHOOSE_TARGETS', targets: [{ owner: 'ENEMY', count: 1 }], ...(optional ? { optional: true } : {}) }];
    }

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
          restToks[idx + 1]?.tokenType === VGains ||
          restToks[idx + 1]?.tokenType === VAdd ||
          restToks[idx + 1]?.tokenType === VPair ||
          restToks[idx + 1]?.tokenType === VDeploy)
    );

    if (andVerbIdx >= 0 && hasWordSeq(restToks, ['begin', 'a', 'battle'])) {
      const targetToks = restToks.slice(0, andVerbIdx);
      const parts = splitTokensBy(targetToks, Comma);
      const sel1 = lowerTargetSelector(parts[0] ?? targetToks, state);
      const sel2 = parts[1]
        ? lowerTargetSelector(parts[1], state)
        : { owner: 'ENEMY' as const, cardType: 'UNIT' as const, count: 1 };
      const bind1 = allocateBindId(state, sel1);
      const bind2 = allocateBindId(state, sel2);
      state.lastDualBindIds = [bind1, bind2];
      return [
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: { ...sel1, bindId: bind1 },
          defender: { ...sel2, bindId: bind2 },
        },
      ];
    }

    if (andVerbIdx >= 0) {
      const selToks = restToks.slice(0, andVerbIdx);
      const sel = lowerTargetSelector(selToks, state);
      const chooseStep = bindAndEmitChoose(state, sel, optional);
      state.lastDualBindIds = undefined;
      const followToks = restToks.slice(andVerbIdx + 1);
      const followSteps = lowerBasicSentenceTokens(followToks, state);
      return [chooseStep, ...followSteps];
    }

    const dualAndIdx = restToks.findIndex(
      (t, idx) =>
        idx > 0 &&
        t.image.toLowerCase() === 'and' &&
        hasAnyWord(restToks.slice(0, idx), TARGET_NOUNS) &&
        hasAnyWord(restToks.slice(idx + 1), TARGET_NOUNS) &&
        restToks[idx + 1]?.tokenType === NumberTok
    );
    if (dualAndIdx >= 0) {
      const selA = lowerTargetSelector(restToks.slice(0, dualAndIdx), state);
      const selB = lowerTargetSelector(restToks.slice(dualAndIdx + 1), state);
      if (!selA.zone && selB.zone) selA.zone = selB.zone;
      if (selA.owner === 'ANY' && selB.owner !== 'ANY') selA.owner = selB.owner;
      const bindA = allocateBindId(state, selA);
      const bindB = allocateBindId(state, selB);
      state.lastDualBindIds = [bindA, bindB];
      return [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ ...selA, bindId: bindA }, { ...selB, bindId: bindB }],
          ...(optional ? { optional: true } : {}),
        },
      ];
    }

    const sel = lowerTargetSelector(restToks, state);
    state.lastDualBindIds = undefined;
    return [bindAndEmitChoose(state, sel, optional)];
  }

  if (hasWordSeq(toks, ['begin', 'a', 'battle'])) {
    if (hasWordSeq(toks, ['between', 'this', 'unit', 'and', 'it'])) {
      return [
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: SELF_UNIT_TARGET,
          defender: state.lastBindId ? refSelector(state, state.lastBindId) : { owner: 'ENEMY', cardType: 'UNIT', count: 1 },
        },
      ];
    }
    if (hasWordSeq(toks, ['between', 'them']) && state.lastDualBindIds) {
      return [
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: refSelector(state, state.lastDualBindIds[0]),
          defender: refSelector(state, state.lastDualBindIds[1]),
        },
      ];
    }
  }

  // GD01-066#1: "It may attack on the turn it is deployed."
  if (hasWordSeq(toks, ['attack', 'on', 'the', 'turn', 'it', 'is', 'deployed'])) {
    const mayIdx = findWordSeq(toks, ['may']);
    const subjToks = mayIdx > 0 ? toks.slice(0, mayIdx) : [];
    const target = subjToks.length > 0 ? resolveSubjectTokens(subjToks, state) : state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
    return [{ action: 'CAN_ATTACK_DEPLOY_TURN', target, ...(duration ? { duration } : {}) }];
  }

  // 2. "battle damage <X> would receive is dealt to <Y> instead."
  if (hasWordSeq(toks, ['is', 'dealt', 'to']) && hasAnyWord(toks, ['instead'])) {
    const isDealtIdx = findWordSeq(toks, ['is', 'dealt', 'to']);
    const fromPart = toks.slice(0, isDealtIdx);
    const toPart = toks.slice(isDealtIdx + 3);
    const fromTarget = hasWordSeq(fromPart, ['this', 'unit'])
      ? SELF_UNIT_TARGET
      : state.lastBindId
      ? refSelector(state, state.lastBindId)
      : lowerTargetSelector(fromPart, state);
    const toTarget = hasWordSeq(toPart, ['this', 'unit'])
      ? SELF_UNIT_TARGET
      : state.lastBindId
      ? refSelector(state, state.lastBindId)
      : lowerTargetSelector(toPart, state);
    return [{ action: 'REDIRECT_BATTLE_DAMAGE', fromTarget, toTarget, ...(duration ? { duration } : {}) }];
  }

  // 3. Damage proof reductions
  if (hasWordSeq(toks, ['reduce', 'the', 'next', 'damage']) || (hasWordSeq(toks, ['reduce', 'by']) && hasAnyWord(toks, ['instead']))) {
    const byIdx = findWordSeq(toks, ['by']);
    const amt = byIdx >= 0 ? parseIntTok(toks[byIdx + 1]) : undefined;
    const { damageType, sourceFilter } = splitDamageSourceFilter(toks);
    const target = state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
    return [
      {
        action: 'DAMAGE_PROOF',
        ...(amt !== undefined ? { amount: amt } : {}),
        damageType,
        ...(duration ? { duration } : {}),
        target,
        ...(sourceFilter ? { sourceFilter } : {}),
      },
    ];
  }

  // 4. Increase/Reduce damage
  if (
    (firstTok.tokenType === VIncrease || firstTok.tokenType === VReduce) &&
    (hasAnyWord(toks, ['damage']) || (hasWordSeq(toks, ['reduce', 'it', 'by']) && !hasAnyWord(toks, ['ap', 'hp', 'cost'])))
  ) {
    const byIdx = findWordSeq(toks, ['by']);
    const amt = (byIdx >= 0 ? parseIntTok(toks[byIdx + 1]) : undefined) ?? 1;
    const sign = firstTok.tokenType === VReduce ? -1 : 1;
    if (hasAnyWord(toks, ['receives']) || (firstTok.tokenType === VReduce && !hasAnyWord(toks, ['deals']))) {
      const { damageType, sourceFilter } = splitDamageSourceFilter(toks);
      const target = state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
      return [
        {
          action: 'DAMAGE_PROOF',
          amount: amt,
          damageType,
          ...(duration ? { duration } : {}),
          target,
          ...(sourceFilter ? { sourceFilter } : {}),
        },
      ];
    }
    return [{ action: 'MODIFY_DAMAGE_DEALT', delta: sign * amt, ...(duration ? { duration } : {}) }];
  }

  // 5. Attack target directives
  if (hasWordSeq(toks, ['attack', 'target'])) {
    if (toks.some((t) => t.tokenType === VChange)) {
      return [
        {
          action: 'REDIRECT_ATTACK_TARGET',
          rule: 'MUST_ATTACK_TARGET',
          target: state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET,
          ...(duration ? { duration } : {}),
        },
      ];
    }
    if (hasWordSeq(toks, ['same', 'player']) || hasWordSeq(toks, ['same', 'enemy', 'player'])) {
      const negIdx = toks.findIndex((t) => ["can't", 'cannot'].includes(t.image.toLowerCase()));
      const subjToks = negIdx > 0 ? toks.slice(0, negIdx) : [];
      const target = subjToks.length > 0 ? resolveSubjectTokens(subjToks, state) : state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
      return [{ action: 'REDIRECT_ATTACK_TARGET', rule: 'CANT_CHOOSE_SAME_PLAYER', target, ...(duration ? { duration } : {}) }];
    }
    const mustIdx = toks.findIndex((t) => t.image.toLowerCase() === 'must');
    if ((mustIdx >= 0 || hasWordSeq(toks, ['if', 'possible'])) && hasWordSeq(toks, ['choose'])) {
      // GD04-107#1: "all enemy Units must choose that Unit as their attack target when attacking."
      // GD03-019: "Enemy Units choose this rested Unit as their attack target if possible when attacking."
      const chooseIdx = findWordSeq(toks, ['choose']);
      const subjEnd = mustIdx >= 0 && mustIdx < chooseIdx ? mustIdx : chooseIdx;
      const asIdx = findWordSeq(toks, ['as']);
      const attackerFilter = subjEnd > 0 ? lowerFilterSelector(toks.slice(0, subjEnd), state) : undefined;
      const tgtToks = asIdx > chooseIdx ? toks.slice(chooseIdx + 1, asIdx) : toks.slice(chooseIdx + 1);
      const target = resolveSubjectTokens(tgtToks, state);
      return [
        {
          action: 'REDIRECT_ATTACK_TARGET',
          rule: 'MUST_ATTACK_TARGET',
          target,
          ...(attackerFilter ? { attackerFilter } : {}),
          ...(duration ? { duration } : {}),
        },
      ];
    }
    if (hasAnyWord(toks, ["can't", 'cannot'])) {
      const chooseIdx = findWordSeq(toks, ['choose']);
      if (hasWordSeq(toks, ['choose', 'the', 'enemy', 'player'])) {
        const subjToks = chooseIdx > 1 ? toks.slice(0, chooseIdx - 1) : [firstTok];
        const target = resolveSubjectTokens(subjToks, state);
        return [{ action: 'RESTRICTION', rule: 'CANT_CHOOSE_ENEMY_PLAYER', target, ...(duration ? { duration } : {}) }];
      }
      const attackerFilter = chooseIdx > 0 ? lowerFilterSelector(toks.slice(0, chooseIdx), state) : undefined;
      return [
        {
          action: 'REDIRECT_ATTACK_TARGET',
          rule: 'CANT_CHOOSE_TARGET',
          target: state.lastBindId ? refSelector(state, state.lastBindId) : resolveSubjectTokens(toks.slice(chooseIdx + 1), state),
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
      const target = subjToks.length > 0 ? resolveSubjectTokens(subjToks, state) : state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
      const defToks = chooseIdx >= 0 && asIdx > chooseIdx ? toks.slice(chooseIdx + 1, asIdx) : toks;
      return [
        {
          action: 'ALLOW_ATTACK_ACTIVE',
          target,
          defenderFilter: lowerFilterSelector(defToks, state),
          ...(duration ? { duration } : {}),
        },
      ];
    }
  }

  // 6. Prohibitions & Start-Phase FREEZE inside effect clauses
  if (hasAnyWord(toks, ["can't", 'cannot', "won't"])) {
    const negIdx = toks.findIndex((t) => ["can't", 'cannot', "won't"].includes(t.image.toLowerCase()));
    const subjToks = toks.slice(0, negIdx);
    const predToks = toks.slice(negIdx + 1);
    const target = resolveSubjectTokens(subjToks.length > 0 ? subjToks : [firstTok], state);

    if (
      (toks[negIdx].image.toLowerCase() === "won't" || hasWordSeq(predToks, ['start', 'phase'])) &&
      (hasWordSeq(predToks, ['set', 'as', 'active']) || hasWordSeq(predToks, ['set', 'it', 'as', 'active']))
    ) {
      return [{ action: 'FREEZE', target }];
    }
    if (hasAnyWord(predToks, ['receive']) && hasAnyWord(predToks, ['damage'])) {
      const { damageType, sourceFilter } = splitDamageSourceFilter(predToks);
      const shieldIdx = findWordSeq(predToks, ['shield']);
      const finalTarget = shieldIdx >= 0 ? { owner: 'SELF' as const, cardType: 'SHIELD' as const } : target;
      let maxDamage: number | undefined;
      for (let i = 0; i < predToks.length; i += 1) {
        if (predToks[i].tokenType !== NumberTok || predToks[i - 1]?.tokenType === LvPrefix) continue;
        if (predToks[i + 1]?.image.toLowerCase() === 'or') {
          const tailWords = predToks.slice(i + 3, i + 7).map((t) => t.image.toLowerCase());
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
    if (hasWordSeq(predToks, ['activate', '<blocker>']) || (hasWordSeq(predToks, ['activate']) && predToks.some((t) => t.image === '<Blocker>'))) {
      return [{ action: 'RESTRICTION', rule: 'CANT_ACTIVATE_BLOCKER', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['be', 'blocked'])) return [{ action: 'RESTRICTION', rule: 'CANT_BLOCK', target, ...(duration ? { duration } : {}) }];
    if (hasWordSeq(predToks, ['be', 'paired'])) return [{ action: 'RESTRICTION', rule: 'CANT_BE_PAIRED', target, ...(duration ? { duration } : {}) }];
    if (hasWordSeq(predToks, ['set', 'as', 'active']) || hasWordSeq(predToks, ['set', 'it', 'as', 'active'])) {
      return [{ action: 'RESTRICTION', rule: 'CANT_SET_ACTIVE', target, ...(duration ? { duration } : {}) }];
    }
    if (hasWordSeq(predToks, ['be', 'rested'])) return [{ action: 'RESTRICTION', rule: 'CANT_BE_RESTED', target, ...(duration ? { duration } : {}) }];
    if (hasWordSeq(predToks, ['be', 'destroyed'])) return [{ action: 'RESTRICTION', rule: 'CANT_BE_DESTROYED', target, ...(duration ? { duration } : {}) }];
    if (hasWordSeq(predToks, ['be', 'chosen'])) {
      const { sourceFilter } = splitDamageSourceFilter(predToks);
      return [{ action: 'RESTRICTION', rule: 'CANT_BE_CHOSEN', target, ...(sourceFilter ? { sourceFilter } : {}), ...(duration ? { duration } : {}) }];
    }
    if (hasAnyWord(predToks, ['attack'])) return [{ action: 'CANT_ATTACK', ...(duration ? { duration } : {}), target }];
  }

  const statOrGrantSteps = tryLowerStatOrGrantSteps(toks, state, duration);
  if (statOrGrantSteps) return statOrGrantSteps;

  const verbSteps = lowerVerbActionSentence(toks, state, optional);
  if (verbSteps) return verbSteps;

  if (firstLow === 'instead') {
    return lowerBasicSentenceTokens(toks.slice(1), state);
  }

  return lowerTailFallbackSteps(toks, state, duration);
}
