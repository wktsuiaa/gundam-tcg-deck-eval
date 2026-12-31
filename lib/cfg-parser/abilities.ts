import { type CstNode, type IToken } from 'chevrotain';
import type { GundamCardPrint } from '../../types/gundam.ts';
import type {
  EffectStep,
  EffectTiming,
  KeywordAbility,
  LinkRequirement,
} from '../effect-parser.ts';
import {
  type AbilityAst,
  CUSTOM_HOOK_REGISTRY,
  type CfgParseResult,
  type ContinuousModifierAst,
  type ProhibitionRule,
} from './ast.ts';
import { GundamLexer, clauseParser } from './grammar.ts';
import { liftContinuousModifier, liftEffectClause, liftReplacementEffect } from './lift.ts';
import { normalizeCardEffectLines } from './normalize.ts';
import { KeywordTag, TimingTag } from './tokens.ts';
import {
  extractBracketAndParenFromCardLink,
  extractBrackets,
  flattenCstTokens,
  hasWordSeq,
  parseKeywordFromTag,
} from './token-utils.ts';

function isLeadingInnateSupportClause(effToks: IToken[]): { name: 'Support'; value: number } | null {
  let idx = 0;
  let hasActivateMain = false;
  while (idx < effToks.length && effToks[idx].tokenType === TimingTag) {
    if (/^【Activate(?:<DOT>|\s)Main】$/i.test(effToks[idx].image)) {
      hasActivateMain = true;
    }
    idx += 1;
  }
  if (!hasActivateMain) return null;
  const tok = effToks[idx];
  if (!tok || tok.tokenType !== KeywordTag) return null;
  const parsedKw = parseKeywordFromTag(tok.image);
  if (parsedKw?.name === 'Support' && parsedKw.value !== null) {
    return { name: 'Support', value: parsedKw.value };
  }
  return null;
}

function buildCardLinkRequirement(
  card: Pick<GundamCardPrint, 'cardNo' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'type' | 'name' | 'traits' | 'link'>>,
  timings: EffectTiming[],
  extraAliases: string[],
  pilotModeNames: string[]
): LinkRequirement | undefined {
  if (!timings.includes('WHEN_LINKED') && !timings.includes('DURING_LINK')) return undefined;

  if (card.type === 'UNIT' && card.link) {
    const { names, traits } = extractBracketAndParenFromCardLink(card.link);
    return {
      role: 'UNIT_REQUIRES_PILOT',
      names,
      traits,
      raw: card.link,
    };
  }

  if (card.type === 'PILOT' || pilotModeNames.length > 0) {
    const names = [
      ...new Set([
        ...(card.type === 'PILOT' && card.name ? [card.name] : []),
        ...pilotModeNames,
        ...extraAliases,
      ]),
    ];
    const traits = card.traits ?? [];
    return {
      role: 'PILOT_MATCHING_UNIT',
      names,
      traits,
      raw: names.map((n) => `[${n}]`).join(' / ') || traits.map((t) => `(${t})`).join(' / '),
    };
  }

  return undefined;
}

export function parseCardAbilities(
  card: Pick<GundamCardPrint, 'cardNo' | 'effect'> &
    Partial<Pick<GundamCardPrint, 'type' | 'name' | 'traits' | 'link'>>
): CfgParseResult {
  const lines = normalizeCardEffectLines(card.effect ?? '').filter((entry) => entry.line.length > 0);
  if (lines.length === 0) {
    return { cardNo: card.cardNo, keywords: [], abilities: [], errors: [] };
  }

  const keywords: KeywordAbility[] = [];
  const abilities: AbilityAst[] = [];
  const errors: string[] = [];

  // Pass 1: Lex & Parse CST for all lines, collecting identity aliases & 【Pilot】[Name] modes from CST
  const extraAliases: string[] = [];
  const pilotModeNames: string[] = [];

  interface ParsedLine {
    line: string;
    modalGroup?: string;
    cst?: CstNode;
    diag?: AbilityAst;
  }

  const parsedLines: ParsedLine[] = [];
  let preIdx = 0;

  for (const entry of lines) {
    const { line, modalGroup } = entry;
    const lexed = GundamLexer.tokenize(line);
    if (lexed.errors.length > 0) {
      const message = `[${card.cardNo}#${preIdx}] Lex error: ${lexed.errors.map((e) => e.message).join('; ')}`;
      errors.push(message);
      parsedLines.push({
        line,
        modalGroup,
        diag: { kind: 'DIAGNOSTIC', clauseIndex: preIdx, code: 'LEX_ERROR', message, raw: line },
      });
      preIdx += 1;
      continue;
    }

    clauseParser.input = lexed.tokens;
    const cst: CstNode = clauseParser.clauseLine();
    if (clauseParser.errors.length > 0) {
      const message = `[${card.cardNo}#${preIdx}] Parse error: ${clauseParser.errors.map((e) => e.message).join('; ')}`;
      errors.push(message);
      parsedLines.push({
        line,
        modalGroup,
        diag: { kind: 'DIAGNOSTIC', clauseIndex: preIdx, code: 'PARSE_ERROR', message, raw: line },
      });
      preIdx += 1;
      continue;
    }

    if (cst.children.continuousUnit) {
      const contNode = cst.children.continuousUnit[0] as CstNode;
      const toks = flattenCstTokens(contNode);
      if (toks[0]?.image === '【Pilot】') {
        pilotModeNames.push(...extractBrackets(toks));
      } else if (hasWordSeq(toks, ['name', 'is', 'also', 'treated', 'as'])) {
        extraAliases.push(...extractBrackets(toks));
      }
    }

    if (!cst.children.keywordOnlyUnit) preIdx += 1;
    parsedLines.push({ line, modalGroup, cst });
  }

  // Pass 2: Lower CST nodes directly into typed AbilityAst nodes
  let clauseIdx = 0;
  for (const item of parsedLines) {
    if (item.diag) {
      abilities.push({ ...item.diag, clauseIndex: clauseIdx });
      clauseIdx += 1;
      continue;
    }

    const cst = item.cst!;
    if (cst.children.keywordOnlyUnit) {
      const kwNode = cst.children.keywordOnlyUnit[0] as CstNode;
      for (const tok of [
        ...((kwNode.children.KeywordTag ?? []) as IToken[]),
        ...((kwNode.children.BracketName ?? []) as IToken[]),
      ]) {
        const parsedKw = parseKeywordFromTag(tok.image);
        if (parsedKw) keywords.push(parsedKw);
      }
      continue;
    }

    const currentIdx = clauseIdx;
    const hookId = `${card.cardNo}#${currentIdx}`;
    const registeredHook = CUSTOM_HOOK_REGISTRY[hookId];
    if (registeredHook) {
      abilities.push({
        kind: 'CUSTOM_HOOK',
        clauseIndex: currentIdx,
        hookId: registeredHook.hookId,
        version: registeredHook.version,
        raw: item.line,
        timings: registeredHook.timings,
        ...(registeredHook.cost ? { cost: registeredHook.cost } : {}),
        steps: registeredHook.steps,
        prerequisites: registeredHook.prerequisites ?? [],
      });
      clauseIdx += 1;
      continue;
    }

    if (cst.children.replacementUnit) {
      const repAst = liftReplacementEffect(currentIdx, item.line, cst.children.replacementUnit[0] as CstNode);
      if (repAst.kind === 'DIAGNOSTIC') errors.push(repAst.message);
      abilities.push(repAst);
      clauseIdx += 1;
      continue;
    }

    if (cst.children.continuousUnit) {
      const contRes = liftContinuousModifier(currentIdx, item.line, cst.children.continuousUnit[0] as CstNode);
      if (!Array.isArray(contRes)) {
        errors.push(contRes.message);
        abilities.push(contRes);
        clauseIdx += 1;
        continue;
      }
      const contToks = flattenCstTokens(cst.children.continuousUnit[0] as CstNode);
      const hasDuringLink = contToks.some((t) => t.image === '【During Link】');
      for (const contAst of contRes) {
        contAst.clauseIndex = clauseIdx;
        if (contAst.requiresLink === undefined && hasDuringLink) {
          contAst.requiresLink = buildCardLinkRequirement(card, ['DURING_LINK'], extraAliases, pilotModeNames);
        }
        abilities.push(contAst);
        clauseIdx += 1;
      }
      continue;
    }

    const effectNode = cst.children.effectClauseUnit?.[0] as CstNode | undefined;
    if (!effectNode) {
      const message = `[${card.cardNo}#${currentIdx}] Missing effectClauseUnit in CST.`;
      errors.push(message);
      abilities.push({ kind: 'DIAGNOSTIC', clauseIndex: currentIdx, code: 'NO_LOWERING', message, raw: item.line });
      clauseIdx += 1;
      continue;
    }

    const effToks = flattenCstTokens(effectNode);
    const supportKw = isLeadingInnateSupportClause(effToks);
    if (supportKw && !keywords.some((k) => k.name === supportKw.name && k.value === supportKw.value)) {
      keywords.push(supportKw);
    }

    const effAst = liftEffectClause(
      currentIdx,
      item.line,
      effectNode,
      (timings) => buildCardLinkRequirement(card, timings, extraAliases, pilotModeNames),
      item.modalGroup,
      Boolean(supportKw)
    );
    if (effAst.kind === 'DIAGNOSTIC') errors.push(effAst.message);
    abilities.push(effAst);
    clauseIdx += 1;
  }

  return {
    cardNo: card.cardNo,
    keywords,
    abilities,
    errors,
  };
}

export function getAbilityTimings(ab: AbilityAst): EffectTiming[] {
  switch (ab.kind) {
    case 'EFFECT_CLAUSE':
      return ab.timings;
    case 'CONTINUOUS_MODIFIER': {
      const timings: EffectTiming[] = [];
      if (ab.requiresPair) timings.push('DURING_PAIR');
      if (ab.requiresLink) timings.push('DURING_LINK');
      timings.push('CONTINUOUS');
      return timings;
    }
    case 'REPLACEMENT_EFFECT': {
      const timings: EffectTiming[] = [];
      if (ab.scope === 'PAIRED') timings.push('DURING_PAIR');
      if (ab.scope === 'LINKED') timings.push('DURING_LINK');
      timings.push('CONTINUOUS');
      return timings;
    }
    case 'CUSTOM_HOOK':
      return ab.timings;
    case 'DIAGNOSTIC':
      return [];
  }
}

function prohibitionRuleToStep(
  rule: ProhibitionRule,
  m: Extract<ContinuousModifierAst['modifier'], { type: 'PROHIBITION' }>,
  duration: ContinuousModifierAst['duration']
): EffectStep | null {
  if (rule === 'CANT_ATTACK') {
    return { action: 'CANT_ATTACK', duration, target: m.target };
  }
  if (
    rule === 'CANT_RECEIVE_BATTLE_DAMAGE' ||
    rule === 'CANT_RECEIVE_EFFECT_DAMAGE' ||
    rule === 'CANT_RECEIVE_DAMAGE'
  ) {
    return {
      action: 'DAMAGE_PROOF',
      ...(m.damageMax !== undefined ? { maxDamage: m.damageMax } : {}),
      damageType:
        rule === 'CANT_RECEIVE_BATTLE_DAMAGE'
          ? 'BATTLE'
          : rule === 'CANT_RECEIVE_EFFECT_DAMAGE'
          ? 'EFFECT'
          : 'ANY',
      duration,
      target: m.target,
      ...(m.sourceFilter ? { sourceFilter: m.sourceFilter } : {}),
    };
  }
  if (
    rule === 'CANT_SET_ACTIVE' ||
    rule === 'CANT_BE_RESTED' ||
    rule === 'CANT_BE_PAIRED' ||
    rule === 'CANT_ACTIVATE_BLOCKER' ||
    rule === 'CANT_BE_DESTROYED' ||
    rule === 'CANT_BE_CHOSEN' ||
    rule === 'CANT_BLOCK' ||
    rule === 'CANT_CHOOSE_ENEMY_PLAYER' ||
    rule === 'CANT_REDUCE_AP'
  ) {
    return {
      action: 'RESTRICTION',
      rule,
      target: m.target,
      ...(m.sourceFilter ? { sourceFilter: m.sourceFilter } : {}),
      duration,
    };
  }
  return null;
}

export function getAbilitySteps(ab: AbilityAst): EffectStep[] {
  switch (ab.kind) {
    case 'EFFECT_CLAUSE':
      return ab.steps;
    case 'REPLACEMENT_EFFECT':
      if (ab.steps?.length) return ab.steps;
      if (ab.outcome.kind === 'PREVENT_DAMAGE') {
        return [
          {
            action: 'DAMAGE_PROOF',
            damageType: ab.outcome.damageType ?? 'ANY',
            duration: ab.duration,
            target: ab.subject,
            ...(ab.sourceFilter ? { sourceFilter: ab.sourceFilter } : {}),
          },
        ];
      }
      if (ab.outcome.kind === 'REST_OTHER') {
        return [{ action: 'REST', target: ab.outcome.target ?? ab.subject }];
      }
      return ab.outcome.steps ?? [];
    case 'CONTINUOUS_MODIFIER': {
      const m = ab.modifier;
      switch (m.type) {
        case 'MODIFY_STAT':
          return [
            m.stat === 'AP'
              ? { action: 'MODIFY_AP', delta: m.delta, ...(m.scaleBy ? { scaleBy: m.scaleBy } : {}), duration: ab.duration, target: m.target }
              : { action: 'MODIFY_HP', delta: m.delta, ...(m.scaleBy ? { scaleBy: m.scaleBy } : {}), duration: ab.duration, target: m.target },
          ];
        case 'COST_REDUCTION':
          return [
            {
              action: 'COST_REDUCTION',
              amount: m.amount,
              ...(m.lvDelta !== undefined ? { lvDelta: m.lvDelta } : {}),
              ...(m.perTarget ? { perTarget: m.perTarget } : {}),
              ...(ab.activeIn === 'TRASH' ? { zone: 'TRASH' as const } : { zone: 'HAND' as const }),
              target: m.target,
            },
          ];
        case 'GRANT_KEYWORD':
          return [
            {
              action: 'GRANT_KEYWORD',
              keyword: m.keyword,
              ...(m.scaleBy ? { scaleBy: m.scaleBy } : {}),
              duration: ab.duration,
              target: m.target,
            },
          ];
        case 'GRANT_TRAIT':
          return [{ action: 'GRANT_TRAIT', traits: m.traits, duration: ab.duration, target: m.target }];
        case 'NAME_ALIAS':
          return [{ action: 'NAME_ALIAS', alias: m.alias }];
        case 'GRANT_PILOT_MODE':
          return [{ action: 'GRANT_PILOT_MODE', pilotName: m.pilotName }];
        case 'PROHIBITION': {
          const allRules = [m.rule, ...(m.additionalRules ?? [])];
          return allRules
            .map((rule) => prohibitionRuleToStep(rule, m, ab.duration))
            .filter((step): step is EffectStep => step !== null);
        }
        case 'ALLOW_ATTACK_ACTIVE':
          return [
            {
              action: 'ALLOW_ATTACK_ACTIVE',
              target: m.target,
              ...(m.defenderFilter ? { defenderFilter: m.defenderFilter } : {}),
              ...(ab.duration ? { duration: ab.duration } : {}),
            },
          ];
        case 'CAN_ATTACK_DEPLOY_TURN':
          return [
            {
              action: 'CAN_ATTACK_DEPLOY_TURN',
              target: m.target,
              ...(m.defenderFilter ? { defenderFilter: m.defenderFilter } : {}),
              ...(ab.duration ? { duration: ab.duration } : {}),
            },
          ];
        case 'FREEZE_AURA':
          return [{ action: 'FREEZE', target: m.target }];
        case 'RESTRICTION':
          return [
            {
              action: 'RESTRICTION',
              rule: m.rule as Extract<EffectStep, { action: 'RESTRICTION' }>['rule'],
              target: m.target,
              ...(m.sourceFilter ? { sourceFilter: m.sourceFilter } : {}),
              duration: ab.duration,
            },
          ];
        case 'REDIRECT_ATTACK_TARGET':
          return [
            {
              action: 'REDIRECT_ATTACK_TARGET',
              rule: m.rule,
              target: m.target,
              ...(m.attackerFilter ? { attackerFilter: m.attackerFilter } : {}),
              duration: ab.duration,
            },
          ];
      }
    }
    case 'CUSTOM_HOOK':
      return ab.steps;
    case 'DIAGNOSTIC':
      return [];
  }
}
