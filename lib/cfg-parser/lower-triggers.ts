import { type IToken } from 'chevrotain';
import type {
  EffectCondition,
  EffectDuration,
  ScaleMetric,
  TargetSelector,
  TriggerEvent,
} from '../effect-parser.ts';
import { NumberTok, ParenToken } from './tokens.ts';
import {
  extractAllTraitsFromTokens,
  extractQuotes,
  findWordSeq,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  parseResCostValue,
} from './token-utils.ts';

export interface LowerTriggerResult {
  triggerEvent?: TriggerEvent;
  extraCondition?: EffectCondition;
  diagnostic?: { code: 'NO_LOWERING'; message: string };
}

export function lowerDuration(toks: IToken[]): EffectDuration | undefined {
  if (hasWordSeq(toks, ['during', 'this', 'battle'])) return 'THIS_BATTLE';
  if (
    hasWordSeq(toks, ['during', 'this', 'turn']) ||
    hasWordSeq(toks, ['until', 'the', 'end', 'of', 'this', 'turn']) ||
    hasWordSeq(toks, ['until', 'end', 'of', 'turn']) ||
    hasWordSeq(toks, ['this', 'turn'])
  ) {
    return 'THIS_TURN';
  }
  if (hasWordSeq(toks, ["opponent's", 'next', 'turn'])) return 'NEXT_TURN';
  return undefined;
}

function extractScaleCardTypes(
  toks: IToken[]
): { cardType?: ScaleMetric['cardType']; cardTypes?: ScaleMetric['cardTypes'] } {
  const found: NonNullable<ScaleMetric['cardTypes']> = [];
  if (hasWordSeq(toks, ['unit', 'tokens']) || hasWordSeq(toks, ['unit', 'token'])) found.push('UNIT_TOKEN');
  else if (hasAnyWord(toks, ['unit', 'units'])) found.push('UNIT');
  if (hasAnyWord(toks, ['pilot', 'pilots'])) found.push('PILOT');
  if (hasAnyWord(toks, ['command', 'commands'])) found.push('COMMAND');
  if (hasAnyWord(toks, ['base', 'bases'])) found.push('BASE');
  if (found.length > 1) return { cardTypes: found };
  if (found.length === 1) return { cardType: found[0] };
  return {};
}

export function lowerScaleMetric(toks: IToken[]): ScaleMetric | undefined {
  // "for each 4 AP this Unit has" (GD03-033)
  const forEachIdx = findWordSeq(toks, ['for', 'each']);
  if (forEachIdx >= 0) {
    const after = toks.slice(forEachIdx + 2);
    const numTok = after[0];
    if (numTok?.tokenType === NumberTok && after[1]?.image.toLowerCase() === 'ap') {
      const divisor = parseIntTok(numTok);
      return {
        metric: 'SELF_AP',
        owner: 'SELF',
        ...(divisor && divisor > 1 ? { divisor } : {}),
      };
    }
  }

  if (hasWordSeq(toks, ['number', 'of', 'cards', 'in', 'your', 'hand'])) {
    return { metric: 'HAND_COUNT', owner: 'SELF' };
  }
  if (hasWordSeq(toks, ['amount', 'of', 'damage', 'it', 'has', 'received'])) {
    return { metric: 'SELF_DAMAGE', owner: 'SELF' };
  }
  if (hasWordSeq(toks, ['cost', 'paid'])) return { metric: 'PAID_COST' };
  if (hasWordSeq(toks, ['number', 'of', 'enemy', 'players'])) {
    return { metric: 'ENEMY_PLAYER_COUNT', owner: 'ENEMY' };
  }
  if (hasWordSeq(toks, ['number', 'of', 'units', 'rested', 'with', 'this', 'effect'])) {
    return { metric: 'AFFECTED_COUNT' };
  }
  if (hasWordSeq(toks, ['same', 'number', 'of', 'cards', 'you', 'drew', 'with', 'this', 'effect'])) {
    return { metric: 'DRAWN_COUNT' };
  }
  if (hasWordSeq(toks, ['cards', 'placed', 'with', 'this', 'effect'])) {
    return { metric: 'AFFECTED_COUNT', traits: extractAllTraitsFromTokens(toks) };
  }
  if (hasWordSeq(toks, ['in', 'your', 'trash'])) {
    const traits = extractAllTraitsFromTokens(toks);
    const quotes = extractQuotes(toks);
    const types = extractScaleCardTypes(toks);
    return {
      metric: 'TRASH_COUNT',
      owner: 'SELF',
      ...types,
      ...(traits.length > 0 ? { traits } : {}),
      ...(quotes.length > 0 ? { nameContains: quotes[0] } : {}),
      ...(hasWordSeq(toks, ['unique', 'names']) ? { uniqueNames: true } : {}),
    };
  }
  if (hasWordSeq(toks, ['rested', 'enemy', 'units']) || hasWordSeq(toks, ['rested', 'enemy', 'unit'])) {
    return { metric: 'RESTED_ENEMY_UNIT_COUNT', owner: 'ENEMY', cardType: 'UNIT', rested: true };
  }
  if (hasWordSeq(toks, ['enemy', 'units', 'in', 'play']) || hasWordSeq(toks, ['enemy', 'unit', 'in', 'play'])) {
    return { metric: 'ENEMY_UNIT_COUNT', owner: 'ENEMY', cardType: 'UNIT' };
  }
  if (
    hasWordSeq(toks, ['unit', 'tokens', 'you', 'have', 'in', 'play']) ||
    hasWordSeq(toks, ['friendly', 'unit', 'tokens', 'in', 'play'])
  ) {
    const traits = extractAllTraitsFromTokens(toks);
    return {
      metric: 'BOARD_UNIT_COUNT',
      owner: 'SELF',
      cardType: 'UNIT_TOKEN',
      ...(traits.length > 0 ? { traits } : {}),
    };
  }
  if (
    (hasWordSeq(toks, ['in', 'play']) || hasAnyWord(toks, ['friendly', 'your'])) &&
    hasAnyWord(toks, ['unit', 'units']) &&
    !hasWordSeq(toks, ['in', 'your', 'trash'])
  ) {
    const traits = extractAllTraitsFromTokens(toks);
    const rested = hasAnyWord(toks, ['rested']);
    return {
      metric: 'BOARD_UNIT_COUNT',
      owner: hasAnyWord(toks, ['enemy', 'opponent']) ? 'ENEMY' : 'SELF',
      cardType: 'UNIT',
      ...(traits.length > 0 ? { traits } : {}),
      ...(rested ? { rested: true } : {}),
    };
  }
  return undefined;
}

export function lowerTriggerEventFromTokens(
  triggerToks: IToken[],
  extraCondToks: IToken[] | undefined,
  lowerCondFn: (toks: IToken[]) => EffectCondition | undefined,
  lowerFilterFn: (toks: IToken[]) => TargetSelector
): LowerTriggerResult {
  let activeToks = triggerToks;
  let extraCondition: EffectCondition | undefined = extraCondToks ? lowerCondFn(extraCondToks) : undefined;
  let whileAttacking = false;

  const whileIdx = findWordSeq(activeToks, ['while']);
  if (whileIdx > 0) {
    const whileSlice = activeToks.slice(whileIdx);
    activeToks = activeToks.slice(0, whileIdx);
    if (hasWordSeq(whileSlice, ['while', 'this', 'unit', 'is', 'attacking'])) {
      whileAttacking = true;
    } else {
      const parsed = lowerCondFn(whileSlice);
      if (parsed) extraCondition = parsed;
    }
  }

  let kind: TriggerEvent['kind'] | undefined;
  let actor: TriggerEvent['actor'] = 'SELF';
  let actorFilter: TargetSelector | undefined;
  let targetKind: TriggerEvent['targetKind'];
  let targetFilter: TargetSelector | undefined;
  let damageType: TriggerEvent['damageType'];
  let damageSource: TriggerEvent['damageSource'];

  // Check WHEN_PLAYING before generic link-word checks so "[Name] link condition" doesn't misclassify (GD06-086)
  if (hasWordSeq(activeToks, ['playing', 'this', 'card'])) {
    kind = 'WHEN_PLAYING';
    actor = 'SELF';
    const pairIdx = findWordSeq(activeToks, ['pairing', 'it', 'with']);
    if (pairIdx >= 0) {
      const pairingToks = activeToks.slice(pairIdx + 3);
      const tgt = lowerFilterFn(pairingToks);
      const linkCondIdx = findWordSeq(pairingToks, ['link', 'condition']);
      const bracketTok =
        linkCondIdx > 0 && pairingToks[linkCondIdx - 1]?.image.startsWith('[')
          ? pairingToks[linkCondIdx - 1].image.slice(1, -1).trim()
          : undefined;
      extraCondition = {
        kind: 'SELF_STATE',
        pairedWithUnit: {
          ...(tgt.traits ? { traits: tgt.traits } : tgt.trait ? { traits: [tgt.trait] } : {}),
          ...(tgt.nameContains ? { nameContains: tgt.nameContains } : {}),
          ...(bracketTok ? { linkNames: [bracketTok] } : {}),
          ...(tgt.lvMin !== undefined ? { lvMin: tgt.lvMin } : {}),
        },
      };
    }
  } else if (hasWordSeq(activeToks, ['this', 'unit', 'is', 'attacked'])) {
    kind = 'WHEN_ATTACKED';
    actor = 'SELF';
  } else if (hasWordSeq(activeToks, ['use', 'this', "unit's"]) && activeToks.some((t) => /<Support/i.test(t.image))) {
    // GD01-046#1
    kind = 'WHEN_SUPPORT';
    actor = 'SELF';
    actorFilter = { owner: 'SELF', self: true, cardType: 'UNIT', keyword: 'Support' };
    const incIdx = findWordSeq(activeToks, ['increase']);
    targetKind = 'UNIT';
    targetFilter = incIdx >= 0 ? lowerFilterFn(activeToks.slice(incIdx + 1)) : { owner: 'SELF', cardType: 'UNIT' };
  } else if (hasWordSeq(activeToks, ['is', 'set', 'as', 'active'])) {
    // GD03-098#1
    kind = 'WHEN_SET_ACTIVE';
    actor = 'SELF';
    targetKind = 'UNIT';
    targetFilter = lowerFilterFn(activeToks);
  } else if (hasWordSeq(activeToks, ['this', 'effect', 'destroys'])) {
    // GD03-001
    kind = 'WHEN_UNIT_DESTROYED';
    actor = 'SELF';
    damageType = 'EFFECT';
    targetKind = 'UNIT';
    const destIdx = activeToks.findIndex((t) => t.image.toLowerCase() === 'destroys');
    if (destIdx >= 0) targetFilter = lowerFilterFn(activeToks.slice(destIdx + 1));
  } else if (hasWordSeq(activeToks, ['another', 'unit', 'attacks'])) {
    kind = 'ATTACK';
    actor = 'ANY';
    actorFilter = lowerFilterFn(activeToks.slice(1));
  } else if (
    hasWordSeq(activeToks, ['one', 'of', 'your']) &&
    hasAnyWord(activeToks, ['attacks', 'attack'])
  ) {
    // GD03-002 "When one of your other Units with <Repair> attacks"
    kind = 'ATTACK';
    actor = 'FRIENDLY';
    const atkIdx = activeToks.findIndex((t) => ['attacks', 'attack'].includes(t.image.toLowerCase()));
    actorFilter = lowerFilterFn(activeToks.slice(0, atkIdx >= 0 ? atkIdx : activeToks.length));
  } else if (
    hasAnyWord(activeToks, ['destroy', 'destroys', 'destroyed']) &&
    (hasWordSeq(activeToks, ['with', 'damage']) ||
      hasWordSeq(activeToks, ['with', 'battle', 'damage']) ||
      hasWordSeq(activeToks, ['with', 'effect', 'damage']) ||
      hasWordSeq(activeToks, ['damage', 'from']))
  ) {
    kind = 'WHEN_DESTROY_BY_BATTLE';
    damageType = hasWordSeq(activeToks, ['battle', 'damage'])
      ? 'BATTLE'
      : hasWordSeq(activeToks, ['effect', 'damage'])
      ? 'EFFECT'
      : 'ANY';
    const destIdx = activeToks.findIndex((t) => ['destroy', 'destroys', 'destroyed'].includes(t.image.toLowerCase()));
    const beforeDest = activeToks.slice(0, destIdx);
    if (hasWordSeq(beforeDest, ['an', 'enemy'])) {
      actor = 'ANY';
      targetKind = 'UNIT';
      targetFilter = lowerFilterFn(activeToks);
    } else if (hasAnyWord(beforeDest, ['your', 'friendly'])) {
      actor = 'FRIENDLY';
      actorFilter = lowerFilterFn(beforeDest);
    } else {
      actor = 'SELF';
    }
    const afterDest = destIdx >= 0 ? activeToks.slice(destIdx + 1) : activeToks;
    if (hasWordSeq(afterDest, ['enemy', 'card'])) targetKind = 'ANY_ENEMY_CARD';
    else if (hasWordSeq(afterDest, ['shield', 'area', 'card'])) targetKind = 'SHIELD';
    else if (hasWordSeq(afterDest, ['enemy', 'unit'])) {
      targetKind = 'UNIT';
      targetFilter = lowerFilterFn(afterDest);
    }
  } else if (
    hasWordSeq(activeToks, ['deals', 'damage']) ||
    hasWordSeq(activeToks, ['deals', 'battle', 'damage']) ||
    hasWordSeq(activeToks, ['deal', 'damage'])
  ) {
    kind = 'WHEN_DEAL_DAMAGE';
    damageType = hasWordSeq(activeToks, ['battle', 'damage']) ? 'BATTLE' : 'ANY';
    const dealIdx = activeToks.findIndex((t) => ['deals', 'deal'].includes(t.image.toLowerCase()));
    const subjSlice = dealIdx > 0 ? activeToks.slice(0, dealIdx) : activeToks.slice(0, 6);
    actor = hasAnyWord(subjSlice, ['your', 'friendly']) ? 'FRIENDLY' : 'SELF';
    if (subjSlice.some((t) => t.tokenType === ParenToken) || hasAnyWord(subjSlice, ['other'])) {
      actorFilter = lowerFilterFn(subjSlice);
    }
    const toIdx = findWordSeq(activeToks, ['to']);
    if (toIdx >= 0) targetFilter = lowerFilterFn(activeToks.slice(toIdx + 1));
    targetKind = 'UNIT';
  } else if (hasAnyWord(activeToks, ['receive', 'receives']) && hasAnyWord(activeToks, ['damage'])) {
    kind = 'WHEN_RECEIVE_DAMAGE';
    damageType = hasWordSeq(activeToks, ['battle', 'damage'])
      ? 'BATTLE'
      : hasWordSeq(activeToks, ['effect', 'damage'])
      ? 'EFFECT'
      : 'ANY';
    const recvIdx = activeToks.findIndex((t) => ['receive', 'receives'].includes(t.image.toLowerCase()));
    const targetSlice = recvIdx > 0 ? activeToks.slice(0, recvIdx) : activeToks;
    const fromIdx = findWordSeq(activeToks, ['from']);
    const sourceSlice = fromIdx >= 0 ? activeToks.slice(fromIdx + 1) : [];
    damageSource = hasAnyWord(sourceSlice.length > 0 ? sourceSlice : activeToks, ['enemy']) ? 'ENEMY' : undefined;
    actor = hasAnyWord(targetSlice, ['friendly', 'your']) ? 'FRIENDLY' : 'SELF';
    targetKind = hasAnyWord(targetSlice, ['shield'])
      ? 'SHIELD'
      : hasWordSeq(targetSlice, ['this', 'base'])
      ? 'BASE'
      : 'UNIT';
    if (
      targetSlice.some((t) => t.tokenType === ParenToken) ||
      hasAnyWord(targetSlice, ['other']) ||
      hasWordSeq(targetSlice, ['unit', 'token'])
    ) {
      targetFilter = lowerFilterFn(targetSlice);
      if (targetFilter.owner === 'ANY') targetFilter.owner = 'SELF';
    }
    if (sourceSlice.length > 0) {
      actorFilter = lowerFilterFn(sourceSlice);
    }
  } else if (hasWordSeq(activeToks, ['recovers', 'hp'])) {
    kind = 'WHEN_RECOVER_HP';
    actor = 'SELF';
  } else if (hasWordSeq(activeToks, ['is', 'deployed']) || hasWordSeq(activeToks, ['are', 'deployed'])) {
    kind = 'WHEN_UNIT_DEPLOYED';
    actor =
      hasWordSeq(activeToks, ['this', 'unit', 'or']) || hasAnyWord(activeToks, ['your', 'friendly', 'another'])
        ? 'FRIENDLY'
        : 'SELF';
    actorFilter = lowerFilterFn(activeToks);
  } else if (hasAnyWord(activeToks, ['pair']) && hasAnyWord(activeToks, ['pilot', 'pilots'])) {
    kind = 'WHEN_UNIT_PAIRED';
    actor = 'FRIENDLY';
    const pairIdx = activeToks.findIndex((t) => t.image.toLowerCase() === 'pair');
    const withIdx = findWordSeq(activeToks, ['with'], Math.max(0, pairIdx + 1));
    const pilotSlice = withIdx > pairIdx ? activeToks.slice(pairIdx + 1, withIdx) : activeToks.slice(pairIdx + 1);
    const pilotFilter = lowerFilterFn(pilotSlice);
    if (
      pilotFilter.trait ||
      pilotFilter.traits?.length ||
      pilotFilter.color ||
      pilotFilter.lvMin !== undefined ||
      pilotFilter.lvMax !== undefined ||
      pilotFilter.nameContains
    ) {
      pilotFilter.owner = 'SELF';
      actorFilter = pilotFilter;
    }
    if (withIdx >= 0) {
      const unitSlice = activeToks.slice(withIdx + 1);
      const unitFilter = lowerFilterFn(unitSlice);
      if (unitFilter.color || unitFilter.trait || unitFilter.traits?.length || unitFilter.other) {
        unitFilter.owner = 'SELF';
        targetKind = 'UNIT';
        targetFilter = unitFilter;
      }
    }
  } else if (hasAnyWord(activeToks, ['link', 'links'])) {
    kind = 'WHEN_UNIT_LINKED';
    actor = 'FRIENDLY';
    actorFilter = lowerFilterFn(activeToks);
  } else if (hasWordSeq(activeToks, ['is', 'destroyed', 'by', 'an', 'effect'])) {
    kind = 'WHEN_UNIT_DESTROYED';
    actor = 'FRIENDLY';
  } else if (hasWordSeq(activeToks, ['is', 'rested']) || hasWordSeq(activeToks, ['would', 'rest'])) {
    kind = 'WHEN_RESTED';
    actor = hasWordSeq(activeToks, ['this', 'unit']) ? 'SELF' : 'FRIENDLY';
  } else if (hasWordSeq(activeToks, ['is', 'blocked']) || hasAnyWord(activeToks, ['activates'])) {
    kind = 'WHEN_BLOCKED';
    actor = 'SELF';
    const byIdx = findWordSeq(activeToks, ['by']);
    if (byIdx >= 0) {
      actorFilter = lowerFilterFn(activeToks.slice(byIdx + 1));
    } else if (activeToks.some((t) => /<Blocker>/i.test(t.image))) {
      actorFilter = { owner: 'SELF', self: true, cardType: 'UNIT', keyword: 'Blocker' };
    }
  } else if (
    (hasWordSeq(activeToks, ['ex', 'resource']) || hasWordSeq(activeToks, ['ex', 'resources'])) &&
    hasAnyWord(activeToks, ['exile', 'exiled', 'exiles'])
  ) {
    kind = 'WHEN_EXILE_EX_RESOURCE';
    actor = 'FRIENDLY';
  } else if (hasWordSeq(activeToks, ['place', 'an', 'ex', 'resource'])) {
    kind = 'WHEN_PLACE_EX_RESOURCE';
    actor = 'SELF';
  } else if (hasWordSeq(activeToks, ['using', 'an', 'ex', 'resource'])) {
    kind = 'WHEN_PLAY_CARD_WITH_EX_RESOURCE';
    actor = 'SELF';
    const usingIdx = findWordSeq(activeToks, ['using', 'an', 'ex', 'resource']);
    targetFilter = lowerFilterFn(activeToks.slice(0, usingIdx));
    targetFilter.owner = 'SELF';
  } else if (hasAnyWord(activeToks, ['activate', 'activates']) && hasAnyWord(activeToks, ['command', "command's"])) {
    kind = 'WHEN_ACTIVATE_COMMAND';
    actor = 'SELF';
    targetKind = 'COMMAND';
    targetFilter = lowerFilterFn(activeToks);
    targetFilter.owner = 'SELF';
    targetFilter.cardType = 'COMMAND';
  } else if (hasAnyWord(activeToks, ['pay']) && activeToks.some((t) => parseResCostValue(t) !== undefined)) {
    kind = 'WHEN_PAY_EFFECT_COST';
    actor = 'FRIENDLY';
  } else if (hasWordSeq(activeToks, ['draw', 'with', 'an', 'effect'])) {
    kind = 'WHEN_DRAW';
    actor = 'SELF';
  } else if (hasWordSeq(activeToks, ['ap', 'is', 'reduced'])) {
    kind = 'WHEN_AP_REDUCED';
    actor = 'SELF';
  }

  if (!kind) {
    return {
      diagnostic: {
        code: 'NO_LOWERING',
        message: `Unlowered trigger clause: ${triggerToks.map((t) => t.image).join(' ')}`,
      },
    };
  }

  return {
    triggerEvent: {
      kind,
      actor,
      ...(actorFilter ? { actorFilter } : {}),
      ...(targetKind ? { targetKind } : {}),
      ...(targetFilter ? { targetFilter } : {}),
      ...(damageType ? { damageType } : {}),
      ...(damageSource ? { damageSource } : {}),
      ...(whileAttacking ? { whileAttacking } : {}),
      raw: triggerToks.map((t) => t.image).join(' '),
    },
    ...(extraCondition ? { extraCondition } : {}),
  };
}
