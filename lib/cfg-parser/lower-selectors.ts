import { type IToken } from 'chevrotain';
import type {
  EffectCondition,
  TargetCardType,
  TargetSelector,
} from '../effect-parser.ts';
import type { LoweringState } from './lowering-state.ts';
import { LvPrefix, NumberTok, TimingTag } from './tokens.ts';
import {
  extractAllTraitsFromTokens,
  extractKeywordsFromTokens,
  extractQuotes,
  findWordSeq,
  hasAnyWord,
  hasWordSeq,
  parseColorToken,
  parseIntTok,
  parseLvConstraintFromTokens,
} from './token-utils.ts';

function lowerBoardOwner(toks: IToken[]): TargetSelector['owner'] {
  if (hasAnyWord(toks, ['enemy', 'opponent', "opponent's"])) return 'ENEMY';
  if (hasAnyWord(toks, ['friendly', 'your', 'this', 'my'])) return 'SELF';
  return 'ANY';
}

function hasNonComparativeWordSeq(toks: IToken[], seq: string[]): boolean {
  let idx = findWordSeq(toks, seq);
  while (idx >= 0) {
    const prev = toks[idx - 1]?.image.toLowerCase();
    if (prev !== 'than' && prev !== 'battling' && prev !== 'plus') return true;
    idx = findWordSeq(toks, seq, idx + 1);
  }
  return false;
}

function mapCardTypeWord(word: string | undefined): TargetCardType | undefined {
  if (!word) return undefined;
  const low = word.toLowerCase();
  if (low === 'unit' || low === 'units') return 'UNIT';
  if (low === 'pilot' || low === 'pilots') return 'PILOT';
  if (low === 'base' || low === 'bases') return 'BASE';
  if (low === 'command' || low === 'commands') return 'COMMAND';
  if (low === 'shield' || low === 'shields') return 'SHIELD';
  return undefined;
}

function extractDisjunctiveCardTypes(toks: IToken[]): TargetCardType[] | undefined {
  const types: TargetCardType[] = [];
  for (let i = 0; i < toks.length; i += 1) {
    if (toks[i].image !== '/') continue;
    // Left side: look back up to 2 tokens (skipping "card" / "cards")
    let leftIdx = i - 1;
    if (leftIdx >= 0 && ['card', 'cards'].includes(toks[leftIdx].image.toLowerCase())) leftIdx -= 1;
    const leftType = mapCardTypeWord(toks[leftIdx]?.image);
    // Right side: look ahead skipping "enemy" / "friendly" / "your"
    let rightIdx = i + 1;
    while (rightIdx < toks.length && ['enemy', 'friendly', 'your', 'a', 'an'].includes(toks[rightIdx].image.toLowerCase())) {
      rightIdx += 1;
    }
    const rightType = mapCardTypeWord(toks[rightIdx]?.image);
    if (leftType && rightType && leftType !== rightType) {
      if (!types.includes(leftType)) types.push(leftType);
      if (!types.includes(rightType)) types.push(rightType);
    }
  }
  return types.length >= 2 ? types : undefined;
}

function splitTopLevelDisjunction(toks: IToken[]): IToken[][] | null {
  // Handle "This Unit and all your Units with ..." (GD05-088)
  const thisAndAllIdx = findWordSeq(toks, ['this', 'unit', 'and', 'all']);
  if (thisAndAllIdx === 0) {
    return [toks.slice(0, 2), toks.slice(3)];
  }
  // Handle "1 green (Earth Federation) Unit card / 1 card with ..." (GD02-088)
  for (let i = 1; i < toks.length - 1; i += 1) {
    if (toks[i].image === '/' && toks[i + 1].tokenType === NumberTok) {
      const left = toks.slice(0, i);
      const right = toks.slice(i + 1);
      if (left.some((t) => t.tokenType === NumberTok)) {
        return [left, right];
      }
    }
  }
  // Handle "1 of your (Neo Zeon)/(Long-Range Weapon) Units or 1 of your (Neo Zeon) Bases" (GD06-018)
  for (let i = 1; i < toks.length - 1; i += 1) {
    if (toks[i].image.toLowerCase() === 'or' && toks[i + 1].tokenType === NumberTok) {
      const left = toks.slice(0, i);
      const right = toks.slice(i + 1);
      if (left.some((t) => t.tokenType === NumberTok)) {
        return [left, right];
      }
    }
  }
  return null;
}

export function lowerTargetSelector(rawToks: IToken[], state?: LoweringState): TargetSelector {
  // Handle explicit disjunctive branches (anyOf) before single-selector extraction
  const branches = splitTopLevelDisjunction(rawToks);
  if (branches && branches.length >= 2) {
    const anyOf = branches.map((b) => lowerTargetSelector(b, state));
    const commonOwner = anyOf.every((s) => s.owner === anyOf[0].owner) ? anyOf[0].owner : 'ANY';
    const isThisPlusAll = findWordSeq(rawToks, ['this', 'unit', 'and', 'all']) === 0;
    const sel: TargetSelector = {
      owner: commonOwner,
      anyOf,
    };
    if (!isThisPlusAll) {
      const firstCount = anyOf[0].count;
      if (firstCount !== undefined) sel.count = firstCount;
    }
    return sel;
  }

  // Strip trailing "using an EX Resource", "plus this Unit", and "this Unit is battling" before owner/self/cardType checks
  const usingExIdx = findWordSeq(rawToks, ['using', 'an', 'ex', 'resource']);
  const plusThisIdx = findWordSeq(rawToks, ['plus', 'this', 'unit']);
  const battlingSelfIdx = findWordSeq(rawToks, ['this', 'unit', 'is', 'battling']);
  const trimStop = [usingExIdx, plusThisIdx, battlingSelfIdx]
    .filter((idx) => idx >= 0)
    .reduce((min, idx) => Math.min(min, idx), rawToks.length);
  const workToks = rawToks.slice(0, trimStop);

  // Split comparative tail ("whose Lv. ...", "whose AP ...") so words like "rested" inside the comparative don't leak into target state
  const whoseIdx = findWordSeq(workToks, ['whose']);
  const compToks = whoseIdx >= 0 ? workToks.slice(whoseIdx) : [];
  const headWorkToks = whoseIdx >= 0 ? workToks.slice(0, whoseIdx) : workToks;

  // Trim trailing "from your/any player's trash/hand" or "equal to ..." for owner check
  const anyPlayerTrashIdx = findWordSeq(headWorkToks, ['any', "player's"]);
  const equalToIdx = findWordSeq(headWorkToks, ['equal', 'to']);
  const ownerStopIdx = [anyPlayerTrashIdx, equalToIdx]
    .filter((idx) => idx >= 0)
    .reduce((min, idx) => Math.min(min, idx), headWorkToks.length);
  const ownerToks = headWorkToks.slice(0, ownerStopIdx);
  const mainToks = anyPlayerTrashIdx >= 0 ? headWorkToks.slice(0, anyPlayerTrashIdx) : headWorkToks;

  const sel: TargetSelector = {
    owner: lowerBoardOwner(ownerToks),
  };

  if (hasWordSeq(workToks, ['belonging', 'to', 'each', 'enemy', 'player'])) {
    sel.owner = 'ENEMY';
    sel.countRef = 'ENEMY_PLAYERS';
    sel.perPlayer = 'EACH_ENEMY_PLAYER';
  } else if (hasWordSeq(workToks, ['every', 'enemy', 'player']) || hasWordSeq(workToks, ['every', 'enemy', "player's"])) {
    sel.owner = 'ENEMY';
    sel.count = 'ALL';
    sel.perPlayer = 'EACH_ENEMY_PLAYER';
  } else if (
    workToks.length >= 2 &&
    workToks[0].image.toLowerCase() === 'all' &&
    workToks[1].image.toLowerCase() === 'players'
  ) {
    sel.owner = 'ALL_PLAYERS';
  }

  const pilotBeforePaired = (() => {
    const pIdx = mainToks.findIndex((t) => ['pilot', 'pilots'].includes(t.image.toLowerCase()));
    const uIdx = mainToks.findIndex((t) => ['unit', 'units'].includes(t.image.toLowerCase()));
    const pairIdx = findWordSeq(mainToks, ['paired', 'with']);
    const precededByNo = pIdx > 0 && mainToks[pIdx - 1].image.toLowerCase() === 'no';
    return pIdx >= 0 && pairIdx > pIdx && !precededByNo && (uIdx < 0 || pIdx < uIdx);
  })();

  const isThisUnit =
    hasNonComparativeWordSeq(headWorkToks, ['this', 'unit']) ||
    hasNonComparativeWordSeq(headWorkToks, ['this', "unit's"]) ||
    hasNonComparativeWordSeq(headWorkToks, ['this', 'rested', 'unit']) ||
    hasNonComparativeWordSeq(headWorkToks, ['this', 'active', 'unit']) ||
    hasNonComparativeWordSeq(headWorkToks, ['this', 'base']);

  const pairedTargetStart = findWordSeq(headWorkToks, ['paired', 'with']);
  const isPilotPairedWithSelf = pilotBeforePaired && pairedTargetStart >= 0 && hasWordSeq(headWorkToks.slice(pairedTargetStart), ['this', 'unit']);

  const disjTypes = extractDisjunctiveCardTypes(mainToks);

  if (
    hasWordSeq(headWorkToks, ['this', "unit's", 'paired', 'pilot']) ||
    hasWordSeq(headWorkToks, ['card', 'paired', 'with', 'this', 'unit'])
  ) {
    sel.owner = 'SELF';
    sel.self = true;
    sel.cardType = 'PILOT';
  } else if (isPilotPairedWithSelf) {
    sel.cardType = 'PILOT';
    sel.owner = 'SELF';
    sel.paired = true;
  } else if (pilotBeforePaired) {
    sel.cardType = 'PILOT';
    sel.paired = true;
  } else if (hasNonComparativeWordSeq(headWorkToks, ['this', 'base'])) {
    sel.owner = 'SELF';
    sel.self = true;
    sel.cardType = 'BASE';
  } else if (isThisUnit) {
    sel.owner = 'SELF';
    sel.self = true;
    sel.cardType = 'UNIT';
  } else if (
    hasWordSeq(headWorkToks, ['other', 'than', 'unit', 'tokens']) ||
    hasWordSeq(headWorkToks, ['other', 'than', 'unit', 'token'])
  ) {
    sel.excludeToken = true;
    sel.cardType = 'UNIT';
  } else if (hasWordSeq(headWorkToks, ['unit', 'tokens']) || hasWordSeq(headWorkToks, ['unit', 'token'])) {
    sel.cardType = 'UNIT_TOKEN';
    sel.token = true;
  } else if (disjTypes) {
    sel.cardTypes = disjTypes;
  } else if (hasAnyWord(headWorkToks, ['shield', 'shields'])) {
    sel.cardType = 'SHIELD';
  } else if (hasWordSeq(headWorkToks, ['ex', 'resource']) || hasWordSeq(headWorkToks, ['ex', 'resources'])) {
    sel.cardType = 'EX_RESOURCE';
  } else if (hasAnyWord(headWorkToks, ['resource', 'resources'])) {
    sel.cardType = 'RESOURCE';
  } else if (
    hasWordSeq(headWorkToks, ['with', 'no', 'paired', 'pilot']) ||
    hasWordSeq(headWorkToks, ['has', 'no', 'paired', 'pilot']) ||
    hasWordSeq(headWorkToks, ['have', 'no', 'paired', 'pilot']) ||
    hasWordSeq(headWorkToks, ['no', 'pilot', 'paired']) ||
    hasWordSeq(headWorkToks, ['paired', 'with'])
  ) {
    sel.cardType = 'UNIT';
  } else if (hasAnyWord(headWorkToks, ['base', 'bases'])) {
    sel.cardType = 'BASE';
  } else if (hasAnyWord(headWorkToks, ['pilot', 'pilots'])) {
    sel.cardType = 'PILOT';
  } else if (hasAnyWord(headWorkToks, ['command', 'commands'])) {
    sel.cardType = 'COMMAND';
  } else if (hasAnyWord(headWorkToks, ['unit', 'units'])) {
    sel.cardType = 'UNIT';
  } else if (hasAnyWord(headWorkToks, ['card', 'cards'])) {
    sel.cardType = 'CARD';
  }

  // Count expression
  if (sel.count === undefined) {
    if ((hasAnyWord(mainToks, ['all', 'every']) && !hasWordSeq(mainToks, ['all', 'players']))) {
      sel.count = 'ALL';
    } else if (hasWordSeq(mainToks, ['equal', 'to', 'the', 'number', 'of', 'enemy', 'players'])) {
      sel.countRef = 'ENEMY_PLAYERS';
      sel.count = 'UP_TO';
    } else if (hasWordSeq(mainToks, ['specified', 'number', 'of'])) {
      sel.count = state?.devCost ?? 1;
    } else if (hasWordSeq(mainToks, ['one', 'of'])) {
      sel.count = 1;
    } else {
      let foundCount = false;
      for (let i = 0; i < mainToks.length; i += 1) {
        if (mainToks[i].tokenType !== NumberTok) continue;
        const n = parseIntTok(mainToks[i]);
        if (n === undefined) continue;
        const prev = mainToks[i - 1];
        const next1 = mainToks[i + 1]?.image.toLowerCase();
        const next2 = mainToks[i + 2]?.image.toLowerCase();
        if (prev?.tokenType === LvPrefix) continue;
        if (next1 === 'hp' || next1 === 'ap') continue;
        if (next1 === 'or' && (next2 === 'less' || next2 === 'more' || next2 === 'lower' || next2 === 'higher')) continue;
        if (prev?.image.toLowerCase() === 'to' && mainToks[i - 2]?.tokenType === NumberTok) continue;
        if (next1 === 'to' && mainToks[i + 2]?.tokenType === NumberTok) {
          sel.count = 'UP_TO';
          sel.maxCount = parseIntTok(mainToks[i + 2]);
          foundCount = true;
          break;
        }
        if (prev?.image.toLowerCase() === 'to' && mainToks[i - 2]?.image.toLowerCase() === 'up') {
          sel.count = 'UP_TO';
          sel.maxCount = n;
          foundCount = true;
          break;
        }
        sel.count = n;
        foundCount = true;
        break;
      }
      if (!foundCount && !sel.self) {
        const isPluralTarget =
          (sel.cardType === 'UNIT' && hasAnyWord(mainToks, ['units'])) ||
          (sel.cardType === 'UNIT_TOKEN' && hasAnyWord(mainToks, ['tokens'])) ||
          (sel.cardType === 'PILOT' && hasAnyWord(mainToks, ['pilots'])) ||
          (sel.cardType === 'BASE' && hasAnyWord(mainToks, ['bases'])) ||
          (sel.cardType === 'COMMAND' && hasAnyWord(mainToks, ['commands'])) ||
          ((sel.cardType === 'RESOURCE' || sel.cardType === 'EX_RESOURCE') && hasAnyWord(mainToks, ['resources'])) ||
          (sel.cardType === 'SHIELD' && hasAnyWord(mainToks, ['shields', 'cards'])) ||
          ((sel.cardType === 'CARD' || !sel.cardType) && hasAnyWord(mainToks, ['cards']));
        sel.count = isPluralTarget ? 'ALL' : 1;
      }
    }
  }

  if (hasAnyWord(mainToks, ['active'])) sel.state = 'ACTIVE';
  else if (hasAnyWord(mainToks, ['rested'])) sel.state = 'RESTED';
  else if (hasAnyWord(mainToks, ['undamaged'])) sel.state = 'UNDAMAGED';
  else if (hasAnyWord(mainToks, ['damaged'])) sel.state = 'DAMAGED';

  if (hasAnyWord(mainToks, ['other', 'another']) && !hasWordSeq(mainToks, ['other', 'than'])) {
    sel.other = true;
  }
  if (
    hasWordSeq(headWorkToks, ['other', 'than', 'unit', 'tokens']) ||
    hasWordSeq(headWorkToks, ['other', 'than', 'unit', 'token'])
  ) {
    sel.excludeToken = true;
  }
  if (hasWordSeq(mainToks, ['other', 'than', 'link', 'units']) || hasWordSeq(mainToks, ['other', 'than', 'link', 'unit'])) {
    sel.linked = false;
  } else if (hasWordSeq(mainToks, ['link', 'unit']) || hasWordSeq(mainToks, ['link', 'units'])) {
    sel.linked = true;
  }
  if (
    hasWordSeq(mainToks, ['with', 'no', 'paired', 'pilot']) ||
    hasWordSeq(mainToks, ['has', 'no', 'paired', 'pilot']) ||
    hasWordSeq(mainToks, ['have', 'no', 'paired', 'pilot']) ||
    hasWordSeq(mainToks, ['no', 'pilot', 'paired'])
  ) {
    sel.paired = 'NONE';
  } else if (hasWordSeq(mainToks, ['paired', 'with'])) {
    sel.paired = true;
  }

  const lv = parseLvConstraintFromTokens(mainToks);
  if (lv.lvMax !== undefined) sel.lvMax = lv.lvMax;
  if (lv.lvMin !== undefined) sel.lvMin = lv.lvMin;
  if (lv.lvExact !== undefined) {
    sel.lvMin = lv.lvExact;
    sel.lvMax = lv.lvExact;
  }

  const compCheckToks = compToks.length > 0 ? compToks : mainToks;
  if (
    hasWordSeq(compCheckToks, ['whose', 'lv.', 'is', 'equal', 'to', 'or', 'lower', 'than', 'this', 'unit']) ||
    hasWordSeq(compCheckToks, ['whose', 'lv.', 'are', 'equal', 'to', 'or', 'lower', 'than', 'this', 'unit']) ||
    hasWordSeq(compCheckToks, ['whose', 'lv.', 'is', 'equal', 'to', 'or', 'lower', 'than', 'it']) ||
    hasWordSeq(compCheckToks, ['whose', 'lv.', 'are', 'equal', 'to', 'or', 'lower', 'than', 'it'])
  ) {
    sel.lvMaxRef = 'SELF_LV';
  } else if (
    hasWordSeq(compCheckToks, ['whose', 'lv.', 'is', 'equal', 'to', 'or', 'lower', 'than', 'that', 'unit']) ||
    hasWordSeq(compCheckToks, ['the', 'unit', 'rested', 'with', 'this', 'ability'])
  ) {
    sel.lvMaxRef = state?.lastBindId ? { targetRef: state.lastBindId } : 'COUNTED_VALUE';
  } else if (
    hasWordSeq(compCheckToks, ['whose', 'lv.', 'is', 'equal', 'to', 'or', 'lower', 'than', 'that', 'number']) ||
    hasWordSeq(compCheckToks, ['whose', 'lv.', 'are', 'equal', 'to', 'or', 'lower', 'than', 'that', 'number'])
  ) {
    sel.lvMaxRef = 'COUNTED_VALUE';
  }
  if (hasWordSeq(mainToks, ['the', 'lowest', 'lv.']) || hasWordSeq(mainToks, ['the', 'lowest', 'lv'])) {
    sel.lvRank = 'LOWEST';
  }
  if (hasWordSeq(mainToks, ['the', 'highest', 'lv.']) || hasWordSeq(mainToks, ['the', 'highest', 'lv'])) {
    sel.lvRank = 'HIGHEST';
  }

  // AP and HP filters
  for (let i = 0; i < mainToks.length; i += 1) {
    if (mainToks[i].tokenType !== NumberTok) continue;
    const n = parseIntTok(mainToks[i]);
    if (n === undefined) continue;
    const w1 = mainToks[i + 1]?.image.toLowerCase();
    const w2 = mainToks[i + 2]?.image.toLowerCase();
    const w3 = mainToks[i + 3]?.image.toLowerCase();
    const prev = mainToks[i - 1]?.image.toLowerCase();

    if (w1 === 'or' && w2 === 'less' && w3 === 'ap') sel.apMax = n;
    else if (w1 === 'or' && w2 === 'more' && w3 === 'ap') sel.apMin = n;
    else if (w1 === 'ap' && w2 === 'or' && w3 === 'less') sel.apMax = n;
    else if (w1 === 'ap' && w2 === 'or' && w3 === 'more') sel.apMin = n;
    else if (w1 === 'or' && w2 === 'less' && w3 === 'hp') sel.hpMax = n;
    else if (w1 === 'or' && w2 === 'more' && w3 === 'hp') sel.hpMin = n;
    else if (w1 === 'hp' && w2 === 'or' && w3 === 'less') sel.hpMax = n;
    else if (w1 === 'hp' && w2 === 'or' && w3 === 'more') sel.hpMin = n;
    else if (w1 === 'hp' && prev === 'with' && w2 !== 'or') {
      sel.hpMin = n;
      sel.hpMax = n;
    }
  }
  if (
    hasWordSeq(compCheckToks, ['ap', 'equal', 'to', 'or', 'less', 'than', 'it']) ||
    hasWordSeq(compCheckToks, ['ap', 'equal', 'to', 'or', 'less', 'than', 'this', 'unit']) ||
    hasWordSeq(compCheckToks, ['ap', 'is', 'equal', 'to', 'or', 'less', 'than', 'it']) ||
    hasWordSeq(compCheckToks, ['ap', 'is', 'equal', 'to', 'or', 'less', 'than', 'this', 'unit'])
  ) {
    sel.apMaxRef = 'SELF_AP';
  }
  if (hasWordSeq(mainToks, ['the', 'lowest', 'hp'])) sel.hpRank = 'LOWEST';
  if (hasWordSeq(mainToks, ['the', 'highest', 'hp'])) sel.hpRank = 'HIGHEST';

  const traits = extractAllTraitsFromTokens(mainToks);
  if (traits.length > 0) {
    sel.trait = traits[0];
    if (traits.length > 1) sel.traits = traits;
  }

  const col = parseColorToken(mainToks);
  if (col.color) sel.color = col.color;
  if (col.notColor) sel.notColor = col.notColor;

  const withoutIdx = findWordSeq(mainToks, ['without']);
  if (withoutIdx >= 0) {
    const excludedKws = extractKeywordsFromTokens(mainToks.slice(withoutIdx + 1));
    if (excludedKws.length > 0) sel.excludeKeyword = excludedKws[0].name;
  }
  const withIdx = findWordSeq(mainToks, ['with']);
  if (withIdx >= 0) {
    const endIdx = withoutIdx > withIdx ? withoutIdx : mainToks.length;
    const kws = extractKeywordsFromTokens(mainToks.slice(withIdx, endIdx));
    if (kws.length > 0) sel.keyword = kws[0].name;
  }
  for (let i = 0; i < mainToks.length; i += 1) {
    if (
      mainToks[i].tokenType === TimingTag &&
      mainToks[i].image === '【Destroyed】' &&
      mainToks[i + 1]?.image.toLowerCase() === 'effect'
    ) {
      sel.hasDestroyedEffect = true;
    }
  }

  const quotes = extractQuotes(mainToks);
  if (quotes.length > 1) {
    sel.anyNames = quotes;
  } else if (quotes.length === 1) {
    if (hasWordSeq(mainToks, ['without', mainToks.find((t) => t.image.startsWith('"'))?.image ?? ''])) {
      sel.excludeName = quotes[0];
    } else {
      sel.nameContains = quotes[0];
    }
  }

  if (
    hasWordSeq(headWorkToks, ['from', 'your', 'trash']) ||
    hasWordSeq(headWorkToks, ['in', 'your', 'trash']) ||
    hasWordSeq(headWorkToks, ['from', 'their', 'trash']) ||
    hasWordSeq(headWorkToks, ['in', 'their', 'trash']) ||
    hasWordSeq(headWorkToks, ['from', 'any', "player's", 'trash']) ||
    hasWordSeq(headWorkToks, ['in', 'any', "player's", 'trash'])
  ) {
    sel.zone = 'TRASH';
  } else if (
    hasWordSeq(headWorkToks, ['from', 'your', 'hand']) ||
    hasWordSeq(headWorkToks, ['in', 'your', 'hand'])
  ) {
    sel.zone = 'HAND';
  } else if (hasAnyWord(headWorkToks, ['shield', 'shields'])) {
    sel.zone = 'SHIELD';
  }

  return sel;
}

export function stripFilterCount(sel: TargetSelector): TargetSelector {
  const copy: TargetSelector = { ...sel };
  delete copy.count;
  delete copy.maxCount;
  delete copy.bindId;
  if (copy.anyOf) {
    copy.anyOf = copy.anyOf.map(stripFilterCount);
  }
  return copy;
}

export function lowerFilterSelector(rawToks: IToken[], state?: LoweringState): TargetSelector {
  return stripFilterCount(lowerTargetSelector(rawToks, state));
}

export { lowerDuration, lowerScaleMetric } from './lower-triggers.ts';
import {
  lowerTriggerEventFromTokens as lowerTriggerEventImpl,
  type LowerTriggerResult,
} from './lower-triggers.ts';

export function lowerTriggerEventFromTokens(
  triggerToks: IToken[],
  extraCondToks: IToken[] | undefined,
  lowerCondFn: (toks: IToken[]) => EffectCondition | undefined
): LowerTriggerResult {
  return lowerTriggerEventImpl(triggerToks, extraCondToks, lowerCondFn, lowerFilterSelector);
}

export type { LowerTriggerResult };
