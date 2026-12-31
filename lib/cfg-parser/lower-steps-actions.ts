import { type IToken } from 'chevrotain';
import type { EffectStep, TargetSelector } from '../effect-parser.ts';
import {
  type LoweringState,
  allocateBindId,
  findScaleSlice,
  hasMeaningfulFilter,
  mapDualOrSingle,
  SELF_UNIT_TARGET,
  refSelector,
  resolveSubjectTokens,
} from './lowering-state.ts';
import { lowerFilterSelector, lowerScaleMetric, lowerTargetSelector, stripFilterCount } from './lower-selectors.ts';
import { lowerTokenDeploySentence, parseTokenParenSpecs } from './lower-token-deploy.ts';
import {
  NumberTok,
  TimingTag,
  VActivate,
  VAdd,
  VCount,
  VDeal,
  VDeploy,
  VDestroy,
  VDiscard,
  VDraw,
  VExile,
  VLook,
  VPair,
  VPay,
  VPlace,
  VRecovers,
  VRest,
  VReturn,
  VReveal,
  VSet,
} from './tokens.ts';
import {
  extractAllTraitsFromTokens,
  findWordSeq,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  parseResCostValue,
} from './token-utils.ts';


export function lowerVerbActionSentence(
  toks: IToken[],
  state: LoweringState,
  optional: boolean
): EffectStep[] | null {
  const firstTok = toks[0];
  if (!firstTok) return null;

  if (firstTok.tokenType === VDeal) {
    const scaleSlice = findScaleSlice(toks);
    const scaleBy = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;
    const amt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
    const toIdx = findWordSeq(toks, ['to']);
    if (toIdx < 0) {
      // e.g. "deal 3 damage instead" (GD04-039, ST08-013) — never feed damage amount into target selector
      const target = state.lastBindId ? refSelector(state, state.lastBindId) : SELF_UNIT_TARGET;
      return [{ action: 'DEAL_DAMAGE', amount: amt, ...(scaleBy ? { scaleBy } : {}), target }];
    }
    const forEachIdx = findWordSeq(toks, ['for', 'each'], toIdx + 1);
    const targetToks = forEachIdx > toIdx ? toks.slice(toIdx + 1, forEachIdx) : toks.slice(toIdx + 1);
    return mapDualOrSingle(targetToks, state, (target) => ({
      action: 'DEAL_DAMAGE',
      amount: amt,
      ...(scaleBy ? { scaleBy } : {}),
      target,
    }));
  }

  if (firstTok.tokenType === VDestroy) {
    return mapDualOrSingle(toks.slice(1), state, (target) => ({ action: 'DESTROY', target }));
  }

  if (firstTok.tokenType === VRest) {
    return mapDualOrSingle(toks.slice(1), state, (target) => ({ action: 'REST', target }));
  }

  if (firstTok.tokenType === VSet) {
    const asIdx = findWordSeq(toks, ['as']);
    const targetToks = asIdx > 1 ? toks.slice(1, asIdx) : toks.slice(1);
    const isActive = hasWordSeq(toks, ['as', 'active']);
    const isRested = hasWordSeq(toks, ['as', 'rested']);
    if (!isActive && !isRested) return null;
    if (
      state.lastDualBindIds &&
      (hasAnyWord(targetToks, ['them', 'both']) || hasWordSeq(targetToks, ['those', 'units']))
    ) {
      const [a, b] = state.lastDualBindIds;
      return [
        { action: isActive ? 'SET_ACTIVE' : 'REST', target: refSelector(state, a) },
        { action: isActive ? 'SET_ACTIVE' : 'REST', target: refSelector(state, b) },
      ];
    }
    const target = resolveSubjectTokens(targetToks, state);
    if (!target.targetRef) {
      const bindId = allocateBindId(state, target);
      if (!target.self) target.bindId = bindId;
    }
    return [{ action: isActive ? 'SET_ACTIVE' : 'REST', target }];
  }

  if (firstTok.tokenType === VReturn) {
    const toIdx = findWordSeq(toks, ['to']);
    const targetToks = toIdx > 1 ? toks.slice(1, toIdx) : toks.slice(1);
    if (
      hasWordSeq(toks, ["owner's", 'hand']) ||
      hasWordSeq(toks, ["owners'", 'hands']) ||
      hasWordSeq(toks, ["owner's", 'hands']) ||
      hasWordSeq(toks, ['your', 'hand']) ||
      hasWordSeq(toks, ['their', 'hands'])
    ) {
      return mapDualOrSingle(targetToks, state, (target) => ({ action: 'BOUNCE', target }));
    }
    const pos = hasWordSeq(toks, ['top'])
      ? ('TOP' as const)
      : hasWordSeq(toks, ['bottom'])
      ? ('BOTTOM' as const)
      : ('SHUFFLE' as const);
    return mapDualOrSingle(targetToks, state, (target) => ({
      action: 'RETURN_TO_DECK',
      position: pos,
      ...(hasAnyWord(toks, ['shuffle']) ? { shuffle: true } : {}),
      target,
    }));
  }

  if (firstTok.tokenType === VExile) {
    const fromGameIdx = findWordSeq(toks, ['from', 'the', 'game']);
    const exileToks = fromGameIdx > 1 ? toks.slice(1, fromGameIdx) : toks.slice(1);
    return mapDualOrSingle(exileToks, state, (target) => ({ action: 'EXILE', target }));
  }

  if (toks.some((t) => t.tokenType === VRecovers)) {
    const recIdx = toks.findIndex((t) => t.tokenType === VRecovers);
    const target = resolveSubjectTokens(recIdx > 0 ? toks.slice(0, recIdx) : [firstTok], state);
    const amt = parseIntTok(toks.slice(recIdx).find((t) => t.tokenType === NumberTok)) ?? 1;
    return [{ action: 'RECOVER_HP', amount: amt, target }];
  }

  if (firstTok.tokenType === VAdd) {
    if (hasWordSeq(toks, ['this', 'card', 'to', 'your', 'hand'])) return [{ action: 'ADD_SELF_TO_HAND' }];
    if (hasAnyWord(toks, ['shield', 'shields'])) {
      const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
      return [{ action: 'ADD_SHIELD_TO_HAND', count: cnt }];
    }
    if (hasAnyWord(toks, ['resource', 'resources'])) {
      const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
      return [
        {
          action: 'ADD_RESOURCE',
          count: cnt,
          ...(hasWordSeq(toks, ['ex', 'resource']) || hasWordSeq(toks, ['ex', 'resources']) ? { ex: true } : {}),
          ...(hasAnyWord(toks, ['rested']) ? { rested: true } : {}),
        },
      ];
    }
    const lastBound = state.lastBindId ? state.boundSelectors.get(state.lastBindId) : undefined;
    if (
      hasWordSeq(toks, ['from', 'your', 'trash']) ||
      hasWordSeq(toks, ['from', 'any', "player's", 'trash']) ||
      hasWordSeq(toks, ['placed', 'from', 'your', 'deck']) ||
      lastBound?.zone === 'TRASH'
    ) {
      const toHandIdx = findWordSeq(toks, ['to', 'your', 'hand']);
      const targetToks = toHandIdx > 1 ? toks.slice(1, toHandIdx) : toks.slice(1);
      const target = resolveSubjectTokens(targetToks, state);
      if (hasWordSeq(toks, ['placed', 'from', 'your', 'deck'])) {
        target.owner = 'SELF';
        target.zone = 'TRASH';
      }
      return [{ action: 'ADD_FROM_TRASH_TO_HAND', target }];
    }
    if (hasWordSeq(toks, ['to', 'your', 'hand'])) {
      const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
      return [{ action: 'DRAW', count: cnt }];
    }
  }

  if (
    firstTok.tokenType === VDraw ||
    hasWordSeq(toks, ['all', 'players', 'draw']) ||
    hasWordSeq(toks, ['each', 'player', 'draws']) ||
    hasWordSeq(toks, ['they', 'may', 'draw']) ||
    hasWordSeq(toks, ['they', 'draw']) ||
    hasWordSeq(toks, ['destroyed', 'this', 'unit', 'draw'])
  ) {
    const scaleSlice = findScaleSlice(toks);
    const scaleBy = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;
    const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
    const both =
      hasWordSeq(toks, ['all', 'players']) ||
      hasWordSeq(toks, ['each', 'player']) ||
      hasWordSeq(toks, ['you', 'and', 'the', 'player']);
    const enemyOnly =
      !both &&
      (hasWordSeq(toks, ['enemy', 'player']) ||
        hasWordSeq(toks, ['your', 'opponent']) ||
        hasWordSeq(toks, ['they', 'may', 'draw']) ||
        hasWordSeq(toks, ['they', 'draw']));
    const isOpt = optional || hasWordSeq(toks, ['may', 'draw']);
    return [
      {
        action: 'DRAW',
        count: cnt,
        ...(scaleBy ? { scaleBy } : {}),
        ...(both ? { bothPlayers: true, targetOwner: 'ALL_PLAYERS' as const } : enemyOnly ? { targetOwner: 'ENEMY' as const } : {}),
        ...(isOpt ? { optional: true } : {}),
      },
    ];
  }

  if (
    firstTok.tokenType === VDiscard ||
    hasWordSeq(toks, ['all', 'enemy', 'players', 'each', 'discard']) ||
    hasWordSeq(toks, ['your', 'opponent', 'discards']) ||
    hasWordSeq(toks, ['enemy', 'player', 'may', 'discard']) ||
    hasWordSeq(toks, ['enemy', 'player', 'discards']) ||
    hasWordSeq(toks, ['they', 'discard']) ||
    hasWordSeq(toks, ['they', 'may', 'discard'])
  ) {
    const scaleSlice = findScaleSlice(toks);
    const scaleBy = scaleSlice ? lowerScaleMetric(scaleSlice) : undefined;
    const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
    const isEnemy =
      hasAnyWord(toks, ['enemy', 'opponent']) ||
      hasWordSeq(toks, ['they', 'discard']) ||
      hasWordSeq(toks, ['they', 'may', 'discard']);
    const owner = isEnemy
      ? hasWordSeq(toks, ['all', 'players'])
        ? ('ALL_PLAYERS' as const)
        : ('ENEMY' as const)
      : ('SELF' as const);
    const discardIdx = toks.findIndex((t) => t.tokenType === VDiscard);
    const filterSlice = discardIdx >= 0 ? toks.slice(discardIdx + 1) : [];
    const candidateFilter = filterSlice.length > 0 && !scaleSlice ? lowerFilterSelector(filterSlice, state) : undefined;
    const target =
      candidateFilter && hasMeaningfulFilter(candidateFilter)
        ? { ...candidateFilter, owner: owner === 'ENEMY' ? ('ENEMY' as const) : ('SELF' as const), zone: 'HAND' as const }
        : undefined;
    const isOpt = optional || hasWordSeq(toks, ['may', 'discard']);
    const step: EffectStep = {
      action: 'DISCARD',
      count: cnt,
      ...(scaleBy ? { scaleBy } : {}),
      targetOwner: owner,
      ...(target ? { target } : {}),
      ...(isOpt ? { optional: true } : {}),
    };
    if (state.pendingPlayerCondition && (hasWordSeq(toks, ['they', 'discard']) || hasWordSeq(toks, ['they', 'may', 'discard']))) {
      const cond = state.pendingPlayerCondition;
      state.pendingPlayerCondition = undefined;
      return [{ action: 'IF_CONDITION', condition: cond, thenSteps: [step] }];
    }
    return [step];
  }

  if (firstTok.tokenType === VLook || hasWordSeq(toks, ['all', 'players', 'each', 'look'])) {
    const topIdx = findWordSeq(toks, ['top']);
    const afterTop = topIdx >= 0 ? toks.slice(topIdx + 1) : toks;
    const cnt =
      afterTop[0]?.tokenType === NumberTok
        ? parseIntTok(afterTop[0]) ?? 1
        : afterTop[0]?.image.toLowerCase() === 'card'
        ? 1
        : parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 3;
    const deckOwner = hasWordSeq(toks, ['all', 'players']) ? ('ALL_PLAYERS' as const) : undefined;
    const remAnchor = [
      findWordSeq(toks, ['remaining']),
      findWordSeq(toks, ['rest']),
      findWordSeq(toks, ['return']),
      findWordSeq(toks, ['place']),
    ].filter((x) => x >= 0);
    const remIdx = remAnchor.length > 0 ? Math.min(...remAnchor) : -1;
    const remToks = remIdx >= 0 ? toks.slice(remIdx) : [];
    const revealSearch = hasAnyWord(toks, ['reveal']) || hasWordSeq(toks, ['add', '1']) || hasWordSeq(toks, ['add', 'it']);
    const trashRest = remToks.length > 0 && hasAnyWord(remToks, ['trash']);
    const randomRemainder = remToks.length > 0 && hasAnyWord(remToks, ['randomly']);
    const traits = extractAllTraitsFromTokens(toks);
    const remainderPosition =
      remToks.length === 0
        ? undefined
        : hasWordSeq(remToks, ['top']) && trashRest
        ? ('TOP_OR_TRASH' as const)
        : trashRest
        ? ('TRASH' as const)
        : hasWordSeq(remToks, ['top']) && hasWordSeq(remToks, ['bottom'])
        ? ('TOP_OR_BOTTOM' as const)
        : hasWordSeq(remToks, ['top'])
        ? ('TOP' as const)
        : ('BOTTOM' as const);
    return [
      {
        action: 'LOOK_TOP',
        count: cnt,
        ...(revealSearch ? { revealSearch: true, pickedDestination: 'HAND' as const } : { pickedDestination: 'NONE' as const }),
        ...(deckOwner ? { deckOwner } : {}),
        ...(optional ? { lookOptional: true } : {}),
        ...(trashRest ? { trashRest: true } : {}),
        ...(randomRemainder ? { randomRemainder: true } : {}),
        ...(traits.length > 0 ? { trait: traits[0] } : {}),
        ...(revealSearch ? { target: lowerTargetSelector(toks, state) } : {}),
        ...(remainderPosition ? { remainderPosition } : {}),
      },
    ];
  }

  if (firstTok.tokenType === VReveal) {
    if (hasWordSeq(toks, ['from', 'your', 'hand'])) {
      const target = lowerTargetSelector(toks.slice(1), state);
      target.bindId = allocateBindId(state, target);
      return [{ action: 'REVEAL_FROM_HAND', target }];
    }
    const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
    return [{ action: 'LOOK_TOP', count: cnt, revealSearch: true, pickedDestination: 'NONE' }];
  }

  if (firstTok.tokenType === VPlace || hasWordSeq(toks, ['all', 'players', 'place'])) {
    if (hasWordSeq(toks, ['ex', 'resource']) || hasWordSeq(toks, ['ex', 'resources'])) {
      const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
      return [{ action: 'ADD_RESOURCE', count: cnt, ex: true, ...(hasAnyWord(toks, ['rested']) ? { rested: true } : {}) }];
    }
    if (hasAnyWord(toks, ['resource', 'resources'])) {
      const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
      return [{ action: 'ADD_RESOURCE', count: cnt, ...(hasAnyWord(toks, ['rested']) ? { rested: true } : {}) }];
    }
    if (hasWordSeq(toks, ['ex', 'base'])) {
      return [{ action: 'DEPLOY_TOKEN', count: 1, exBase: true, baseToken: true }];
    }
    if (hasWordSeq(toks, ['in', 'your', 'trash']) || hasWordSeq(toks, ['into', 'your', 'trash'])) {
      const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
      return [{ action: 'MILL', count: cnt }];
    }
  }

  if (firstTok.tokenType === VDeploy || hasWordSeq(toks, ['destroyed', "unit's", 'owner', 'deploys'])) {
    if (hasWordSeq(toks, ['this', 'card'])) return [{ action: 'DEPLOY_SELF' }];
    if (hasWordSeq(toks, ['deploy', 'it', 'as']) && toks.some((t) => t.image.includes('AP'))) {
      const specs = parseTokenParenSpecs(toks);
      return [
        {
          action: 'DEPLOY_TOKEN',
          count: 1,
          ...(specs.ap !== undefined ? { ap: specs.ap } : {}),
          ...(specs.hp !== undefined ? { hp: specs.hp } : {}),
          ...(specs.traits.length > 0 ? { traits: specs.traits } : {}),
        },
      ];
    }
    if (hasWordSeq(toks, ['token']) || hasWordSeq(toks, ['tokens']) || hasWordSeq(toks, ['ex', 'base'])) {
      const cloneTarget = state.lastBindId ? refSelector(state, state.lastBindId) : undefined;
      return lowerTokenDeploySentence(toks, cloneTarget);
    }
    const lastBound = state.lastBindId ? state.boundSelectors.get(state.lastBindId) : undefined;
    if (hasWordSeq(toks, ['from', 'your', 'trash']) || lastBound?.zone === 'TRASH') {
      const target = resolveSubjectTokens(toks.slice(1), state);
      const free = !hasWordSeq(toks, ['by', 'paying']);
      return [{ action: 'DEPLOY_FROM_TRASH', free, ...(hasAnyWord(toks, ['rested']) ? { rested: true } : {}), target }];
    }
    if (hasWordSeq(toks, ['from', 'your', 'hand'])) {
      const target = lowerTargetSelector(toks.slice(1), state);
      const free = !hasWordSeq(toks, ['by', 'paying']);
      return [{ action: 'DEPLOY_FROM_HAND', free, ...(hasAnyWord(toks, ['rested']) ? { rested: true } : {}), target }];
    }
    if (hasWordSeq(toks, ['top', 'of', 'your', 'deck']) || hasWordSeq(toks, ['revealed', 'card'])) {
      return [{ action: 'DEPLOY_FROM_TOP_DECK', target: lowerTargetSelector(toks.slice(1), state) }];
    }
  }

  if (firstTok.tokenType === VPair) {
    if (hasWordSeq(toks, ['this', 'card']) || hasWordSeq(toks, ['it', 'from', 'your', 'trash'])) {
      const withIdx = findWordSeq(toks, ['with']);
      const targetToks = withIdx >= 0 ? toks.slice(withIdx + 1) : toks.slice(1);
      const tgt = lowerTargetSelector(targetToks, state);
      if (!tgt.zone) tgt.zone = 'BATTLE_AREA';
      return [{ action: 'PAIR_SELF_FROM_TRASH', target: tgt }];
    }
    if (hasWordSeq(toks, ['that', 'card', 'from', 'your', 'trash'])) {
      const withIdx = findWordSeq(toks, ['with']);
      const unitTarget = withIdx >= 0 ? lowerTargetSelector(toks.slice(withIdx + 1), state) : SELF_UNIT_TARGET;
      const pilotFilter: TargetSelector = state.triggerEvent?.targetFilter
        ? { ...stripFilterCount(state.triggerEvent.targetFilter), owner: 'SELF', zone: 'TRASH' }
        : { owner: 'SELF', zone: 'TRASH' };
      return [{ action: 'PAIR_CARD', fromZone: 'TRASH', target: unitTarget, pilotFilter }];
    }
    if (hasWordSeq(toks, ['it', 'with']) && state.lastBindId) {
      const withIdx = findWordSeq(toks, ['with']);
      const unitTarget = lowerTargetSelector(toks.slice(withIdx + 1), state);
      const bound = state.boundSelectors.get(state.lastBindId);
      const fromZone = bound?.zone === 'TRASH' ? 'TRASH' : bound?.zone === 'DECK' ? 'DECK' : 'HAND';
      const pilotFilter = bound ? stripFilterCount(bound) : undefined;
      return [{ action: 'PAIR_CARD', fromZone, target: unitTarget, ...(pilotFilter ? { pilotFilter } : {}) }];
    }
    const fromZone = hasWordSeq(toks, ['from', 'your', 'trash'])
      ? 'TRASH'
      : hasWordSeq(toks, ['from', 'your', 'deck'])
      ? 'DECK'
      : 'HAND';
    const fromZoneIdx = findWordSeq(toks, ['from', 'your', fromZone.toLowerCase()]);
    const withIdx =
      fromZoneIdx >= 0
        ? findWordSeq(toks, ['with'], fromZoneIdx + 3)
        : -1;
    if (withIdx > 0) {
      const pilotFilter = lowerFilterSelector(toks.slice(1, fromZoneIdx + 3), state);
      pilotFilter.owner = 'SELF';
      pilotFilter.zone = fromZone;
      const unitTarget = lowerTargetSelector(toks.slice(withIdx + 1), state);
      return [{ action: 'PAIR_CARD', fromZone, target: unitTarget, pilotFilter }];
    }
    return [{ action: 'PAIR_CARD', fromZone, target: lowerTargetSelector(toks.slice(1), state) }];
  }

  if (firstTok.tokenType === VPay) {
    if (hasWordSeq(toks, ['pay', 'its', 'cost', 'to', 'deploy'])) {
      const target = state.lastBindId
        ? refSelector(state, state.lastBindId)
        : { owner: 'SELF' as const, cardType: 'UNIT' as const, count: 1, zone: 'TRASH' as const };
      return [{ action: 'DEPLOY_FROM_TRASH', free: false, target }];
    }
    const costTok = toks.find((t) => parseResCostValue(t) !== undefined);
    const amt = (costTok ? parseResCostValue(costTok) : undefined) ?? 1;
    return [{ action: 'PAY_RESOURCE', amount: amt, ...(optional ? { optional: true } : {}) }];
  }

  if (firstTok.tokenType === VCount) {
    return [
      {
        action: 'COUNT_UNITS',
        target: lowerTargetSelector(toks.slice(1), state),
        ...(hasWordSeq(toks, ['and', 'this', 'unit']) ? { plusSelf: true } : {}),
      },
    ];
  }

  if (firstTok.tokenType === VActivate) {
    if (hasWordSeq(toks, ['card', 'paired', 'with'])) {
      const withIdx = findWordSeq(toks, ['with']);
      const target = withIdx >= 0 ? lowerTargetSelector(toks.slice(withIdx + 1), state) : SELF_UNIT_TARGET;
      const hasAction = toks.some((t) => t.tokenType === TimingTag && /action/i.test(t.image));
      return [{ action: 'ACTIVATE_PAIRED_EFFECT', timing: hasAction ? 'ACTION' : 'MAIN', target }];
    }
    const fromDiscard = hasWordSeq(toks, ['from', 'your', 'trash']) || hasWordSeq(toks, ['its', '【main】']);
    return [{ action: 'ACTIVATE_MAIN_EFFECT', ...(fromDiscard ? { fromDiscard: true } : {}) }];
  }

  return null;
}
