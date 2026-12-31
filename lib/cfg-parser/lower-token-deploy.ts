import { type IToken } from 'chevrotain';
import type { EffectStep, KeywordAbility, TargetSelector, TokenSpec } from '../effect-parser.ts';
import type { ProhibitionRule } from './ast.ts';
import { NumberTok, ParenToken } from './tokens.ts';
import {
  extractBrackets,
  extractTraitsFromParenString,
  hasAnyWord,
  hasWordSeq,
  parseIntTok,
  parseKeywordFromTag,
  stripParens,
} from './token-utils.ts';

export function parseTokenParenSpecs(toks: IToken[]): {
  ap?: number;
  hp?: number;
  traits: string[];
  keywords: KeywordAbility[];
  prohibitions: ProhibitionRule[];
} {
  const traits: string[] = [];
  const keywords: KeywordAbility[] = [];
  const prohibitions: ProhibitionRule[] = [];
  let ap: number | undefined;
  let hp: number | undefined;
  for (const t of toks) {
    if (t.tokenType !== ParenToken) continue;
    const inner = stripParens(t.image);
    const parts = inner.split('<DOT>');
    for (const part of parts) {
      const p = part.trim();
      const low = p.toLowerCase();
      if (p.startsWith('(') && p.endsWith(')')) {
        for (const tr of extractTraitsFromParenString(p)) {
          if (tr && !traits.includes(tr)) traits.push(tr);
        }
      } else if (p.toUpperCase().startsWith('AP')) {
        const v = Number.parseInt(p.slice(2), 10);
        if (!Number.isNaN(v)) ap = v;
      } else if (p.toUpperCase().startsWith('HP')) {
        const v = Number.parseInt(p.slice(2), 10);
        if (!Number.isNaN(v)) hp = v;
      } else if (p.startsWith('<') && p.endsWith('>')) {
        const kw = parseKeywordFromTag(p);
        if (kw) keywords.push(kw);
      } else if (low.includes("can't") || low.includes('cannot')) {
        if (low.includes('be paired') && !prohibitions.includes('CANT_BE_PAIRED')) {
          prohibitions.push('CANT_BE_PAIRED');
        }
        if (low.includes('choose the enemy player') && !prohibitions.includes('CANT_CHOOSE_ENEMY_PLAYER')) {
          prohibitions.push('CANT_CHOOSE_ENEMY_PLAYER');
        }
        if (low.includes('be blocked') && !prohibitions.includes('CANT_BLOCK')) {
          prohibitions.push('CANT_BLOCK');
        }
        if (/\battack\b/.test(low) && !low.includes('attack target') && !prohibitions.includes('CANT_ATTACK')) {
          prohibitions.push('CANT_ATTACK');
        }
      } else if (parts.length === 1 && p) {
        if (!traits.includes(p)) traits.push(p);
      }
    }
  }
  return {
    ...(ap !== undefined ? { ap } : {}),
    ...(hp !== undefined ? { hp } : {}),
    traits,
    keywords,
    prohibitions,
  };
}

function buildTokenSpec(sliceToks: IToken[]): TokenSpec {
  const names = extractBrackets(sliceToks);
  const specs = parseTokenParenSpecs(sliceToks);
  return {
    ...(specs.ap !== undefined ? { ap: specs.ap } : {}),
    ...(specs.hp !== undefined ? { hp: specs.hp } : {}),
    ...(names.length > 0 ? { name: names[0] } : {}),
    ...(specs.traits.length > 0 ? { traits: specs.traits } : {}),
    ...(specs.keywords.length > 0 ? { keywords: specs.keywords } : {}),
    ...(specs.prohibitions.length > 0 ? { prohibitions: specs.prohibitions } : {}),
    ...(hasWordSeq(sliceToks, ['base', 'token']) ? { baseToken: true } : {}),
    ...(hasWordSeq(sliceToks, ['ex', 'base']) ? { exBase: true } : {}),
  };
}

export function lowerSingleTokenDeploy(sliceToks: IToken[]): Extract<EffectStep, { action: 'DEPLOY_TOKEN' }> {
  let cnt = parseIntTok(sliceToks.find((t) => t.tokenType === NumberTok)) ?? 1;
  let maxCount: number | undefined;
  for (let i = 0; i < sliceToks.length - 2; i += 1) {
    if (
      sliceToks[i].tokenType === NumberTok &&
      sliceToks[i + 1]?.image.toLowerCase() === 'to' &&
      sliceToks[i + 2]?.tokenType === NumberTok
    ) {
      cnt = parseIntTok(sliceToks[i]) ?? cnt;
      maxCount = parseIntTok(sliceToks[i + 2]);
      break;
    }
  }
  const spec = buildTokenSpec(sliceToks);
  const rested = hasAnyWord(sliceToks, ['rested']);
  const owner = hasWordSeq(sliceToks, ['that', 'was', 'destroyed']) || hasWordSeq(sliceToks, ['destroyed', "unit's", 'owner'])
    ? ('DESTROYED_OWNER' as const)
    : hasWordSeq(sliceToks, ['enemy', 'player'])
    ? ('ENEMY' as const)
    : ('SELF' as const);
  return {
    action: 'DEPLOY_TOKEN',
    count: cnt,
    ...(maxCount !== undefined ? { maxCount } : {}),
    ...(rested ? { rested: true } : {}),
    ...(spec.ap !== undefined ? { ap: spec.ap } : {}),
    ...(spec.hp !== undefined ? { hp: spec.hp } : {}),
    ...(spec.name ? { name: spec.name } : {}),
    ...(spec.traits?.length ? { traits: spec.traits } : {}),
    ...(spec.keywords?.length ? { keywords: spec.keywords } : {}),
    ...(spec.prohibitions?.length ? { prohibitions: spec.prohibitions } : {}),
    ...(owner !== 'SELF' ? { owner } : {}),
    ...(spec.baseToken ? { baseToken: true } : {}),
    ...(spec.exBase ? { exBase: true } : {}),
  };
}

export function lowerTokenDeploySentence(
  toks: IToken[],
  cloneTarget?: TargetSelector
): EffectStep[] {
  if (hasWordSeq(toks, ['same', 'kind'])) {
    const cnt = parseIntTok(toks.find((t) => t.tokenType === NumberTok)) ?? 1;
    const rested = hasAnyWord(toks, ['rested']);
    return [
      {
        action: 'DEPLOY_TOKEN',
        count: cnt,
        ...(rested ? { rested: true } : {}),
        ...(cloneTarget ? { cloneTarget } : {}),
      },
    ];
  }

  const andIdx = toks.findIndex(
    (t, idx) =>
      idx > 1 &&
      t.image.toLowerCase() === 'and' &&
      extractBrackets(toks.slice(0, idx)).length > 0 &&
      extractBrackets(toks.slice(idx + 1)).length > 0 &&
      hasAnyWord(toks.slice(idx + 1), ['token', 'tokens'])
  );
  if (andIdx > 0) {
    return [lowerSingleTokenDeploy(toks.slice(0, andIdx)), lowerSingleTokenDeploy(toks.slice(andIdx + 1))];
  }

  const orIdx = toks.findIndex(
    (t, idx) =>
      idx > 1 &&
      t.image.toLowerCase() === 'or' &&
      extractBrackets(toks.slice(0, idx)).length > 0 &&
      extractBrackets(toks.slice(idx + 1)).length > 0 &&
      hasAnyWord(toks.slice(idx + 1), ['token', 'tokens'])
  );
  if (orIdx > 0) {
    const optA = buildTokenSpec(toks.slice(0, orIdx));
    const optB = buildTokenSpec(toks.slice(orIdx + 1));
    const rested = hasAnyWord(toks, ['rested']);
    const cnt = parseIntTok(toks.slice(0, orIdx).find((t) => t.tokenType === NumberTok)) ?? 1;
    return [
      {
        action: 'DEPLOY_TOKEN',
        count: cnt,
        ...(rested ? { rested: true } : {}),
        ...(optA.ap !== undefined ? { ap: optA.ap } : {}),
        ...(optA.hp !== undefined ? { hp: optA.hp } : {}),
        ...(optA.name ? { name: optA.name } : {}),
        ...(optA.traits?.length ? { traits: optA.traits } : {}),
        ...(optA.keywords?.length ? { keywords: optA.keywords } : {}),
        ...(optA.prohibitions?.length ? { prohibitions: optA.prohibitions } : {}),
        tokenOptions: [optA, optB],
      },
    ];
  }

  return [lowerSingleTokenDeploy(toks)];
}
