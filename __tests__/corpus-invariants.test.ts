import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint } from '@/types/gundam';
import { KEYWORD_NAMES, normalizeCardEffectLines } from '@/lib/cfg-parser/normalize';
import type { AbilityAst } from '@/lib/cfg-parser';
import {
  compileCardEffect,
  type CompiledCardEffect,
  type EffectShardFile,
  type EffectStep,
} from '@/lib/effect-parser';

interface JsonSchemaNode {
  $defs?: Record<string, JsonSchemaNode>;
  $ref?: string;
  const?: unknown;
  enum?: unknown[];
  oneOf?: JsonSchemaNode[];
  properties?: Record<string, JsonSchemaNode>;
}

function loadCanonicalCorpus(): Map<string, GundamCardPrint> {
  const dir = path.join(process.cwd(), 'data', 'collections');
  const byCardNo = new Map<string, GundamCardPrint>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
      cards?: GundamCardPrint[];
    };
    for (const card of raw.cards ?? []) {
      const prev = byCardNo.get(card.cardNo);
      if (!prev || (prev.isParallel && !card.isParallel)) {
        byCardNo.set(card.cardNo, card);
      }
    }
  }
  return byCardNo;
}

function loadCommittedShards(): Map<string, CompiledCardEffect> {
  const dir = path.join(process.cwd(), 'data', 'effects');
  const out = new Map<string, CompiledCardEffect>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as EffectShardFile;
    for (const [cardNo, eff] of Object.entries(shard.effects)) {
      out.set(cardNo, eff);
    }
  }
  return out;
}

function stripRawFields(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripRawFields);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'raw') continue;
    out[k] = stripRawFields(v);
  }
  return out;
}

function resolveSchemaRef(node: JsonSchemaNode, root: JsonSchemaNode): JsonSchemaNode {
  if (node.$ref?.startsWith('#/$defs/')) {
    const key = node.$ref.slice('#/$defs/'.length);
    const resolved = root.$defs?.[key];
    if (!resolved) throw new Error(`Unresolved $ref: ${node.$ref}`);
    return resolved;
  }
  return node;
}

/**
 * Schema variants intentionally reserved in docs/schemas/effect-shard.schema.json
 * that have 0 direct occurrences in the current 1,318-card corpus.
 * Any zero-occurrence variant outside this list fails CI immediately.
 */
const ZERO_OCCURRENCE_SCHEMA_ALLOWLIST: Record<string, ReadonlySet<string>> = {
  // Committed shards must always have 0 DIAGNOSTIC nodes (Gate 1).
  AbilityAst: new Set(['DIAGNOSTIC']),
  // Emitted on ContinuousModifierAst in current sets; kept on EffectStep for lossless getAbilitySteps projection.
  EffectStep: new Set(['MODIFY_HP', 'GRANT_TRAIT', 'GRANT_PILOT_MODE', 'NAME_ALIAS']),
  // Reserved boolean disjunction combinator (current corpus uses ALL_OF, NOT, and selector.anyOf).
  EffectCondition: new Set(['ANY_OF']),
  // Reserved pre-commit replacement hooks beyond WOULD_TAKE_DAMAGE and WOULD_REST.
  ReplacementIntercepts: new Set(['WOULD_BE_DESTROYED', 'WOULD_MOVE_ZONE']),
  ReplacementOutcome: new Set(['PREVENT_DESTROY', 'PREVENT_MOVE']),
  // Reserved Layer-4 prohibition rules not printed on current cards (current cards use CANT_ACTIVATE_BLOCKER, etc.).
  ProhibitionRule: new Set(['CANT_BLOCK', 'CANT_BE_CHOSEN', 'CANT_BE_RESTED', 'CANT_DEPLOY']),
};

const FILTER_ROLE_KEYS = new Set([
  'sourceFilter',
  'attackerFilter',
  'defenderFilter',
  'actorFilter',
  'targetFilter',
  'pilotFilter',
]);

describe('ADR-0007 Gate 2: Corpus-Wide Semantic & Lexical Conservation Invariants', () => {
  const corpus = loadCanonicalCorpus();
  const committedShards = loadCommittedShards();
  const compiledByCardNo = new Map<string, CompiledCardEffect>();
  const knownTraits = new Set<string>();

  for (const [cardNo, card] of corpus.entries()) {
    compiledByCardNo.set(cardNo, compileCardEffect(card));
    for (const tr of card.traits ?? []) {
      knownTraits.add(tr.toLowerCase());
    }
  }

  it('covers all canonical cards (>= 1,300) with 0 DIAGNOSTICs, 0 empty step branches, and 0 empty SELF_STATE guards', () => {
    expect(corpus.size).toBeGreaterThanOrEqual(1300);
    expect(committedShards.size).toBe(corpus.size);

    const diagnostics: string[] = [];
    const emptyStepClauses: string[] = [];
    const emptyThenBranches: string[] = [];
    const emptyGrantClauses: string[] = [];
    const emptySelfStates: string[] = [];

    const checkSteps = (steps: EffectStep[], cardNo: string, loc: string) => {
      for (const s of steps) {
        if (s.action === 'IF_CONDITION') {
          if (s.thenSteps.length === 0) emptyThenBranches.push(`${cardNo}:${loc}:IF_CONDITION`);
          checkSteps(s.thenSteps, cardNo, `${loc}.then`);
          if (s.elseSteps) checkSteps(s.elseSteps, cardNo, `${loc}.else`);
        } else if (s.action === 'IF_PREVIOUS_SUCCEEDED') {
          if (s.thenSteps.length === 0) emptyThenBranches.push(`${cardNo}:${loc}:IF_PREVIOUS_SUCCEEDED`);
          checkSteps(s.thenSteps, cardNo, `${loc}.then`);
        } else if (s.action === 'GRANT_CLAUSE') {
          if (s.clause.steps.length === 0) emptyGrantClauses.push(`${cardNo}:${loc}:GRANT_CLAUSE`);
          checkSteps(s.clause.steps, cardNo, `${loc}.grant`);
        }
      }
    };

    const checkSelfState = (node: unknown, cardNo: string) => {
      if (Array.isArray(node)) {
        for (const item of node) checkSelfState(item, cardNo);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      if (obj.kind === 'SELF_STATE' && Object.keys(obj).length === 1) {
        emptySelfStates.push(cardNo);
      }
      for (const v of Object.values(obj)) checkSelfState(v, cardNo);
    };

    for (const [cardNo, eff] of compiledByCardNo.entries()) {
      for (const ab of eff.abilities) {
        if (ab.kind === 'DIAGNOSTIC') {
          diagnostics.push(`${cardNo}#${ab.clauseIndex}:${ab.code}:${ab.message}`);
          continue;
        }
        if (ab.kind === 'EFFECT_CLAUSE') {
          if (ab.steps.length === 0) emptyStepClauses.push(`${cardNo}#${ab.clauseIndex}`);
          checkSteps(ab.steps, cardNo, `#${ab.clauseIndex}`);
        } else if (ab.kind === 'REPLACEMENT_EFFECT') {
          if (ab.steps) checkSteps(ab.steps, cardNo, `#${ab.clauseIndex}.rep`);
          if (ab.outcome.steps) checkSteps(ab.outcome.steps, cardNo, `#${ab.clauseIndex}.outcome`);
        } else if (ab.kind === 'CUSTOM_HOOK') {
          if (ab.steps.length === 0) emptyStepClauses.push(`${cardNo}#${ab.clauseIndex}:CUSTOM_HOOK`);
          checkSteps(ab.steps, cardNo, `#${ab.clauseIndex}.hook`);
        }
        checkSelfState(ab, cardNo);
      }
    }

    expect(diagnostics).toEqual([]);
    expect(emptyStepClauses).toEqual([]);
    expect(emptyThenBranches).toEqual([]);
    expect(emptyGrantClauses).toEqual([]);
    expect(emptySelfStates).toEqual([]);
  });

  it('conserves 100% of (Trait) tokens, "Quoted" card names, and ability-body <Keyword> tokens into non-raw AST fields', () => {
    const missingTraits: string[] = [];
    const missingQuotes: string[] = [];
    const missingKeywords: string[] = [];

    for (const [cardNo, eff] of compiledByCardNo.entries()) {
      const card = corpus.get(cardNo)!;
      const lines = normalizeCardEffectLines(card.effect ?? '');
      const cardAstJson = JSON.stringify(stripRawFields(eff.abilities)).toLowerCase();
      const innateKeywordNames = new Set(eff.keywords.map((k) => k.name.toLowerCase()));

      // Group lowered abilities by raw line because compound continuous clauses split 1 raw line into 2+ nodes.
      const abilitiesByRaw = new Map<string, AbilityAst[]>();
      for (const ab of eff.abilities) {
        const list = abilitiesByRaw.get(ab.raw) ?? [];
        list.push(ab);
        abilitiesByRaw.set(ab.raw, list);
      }

      // 1. Per-normalized-line conservation across the card's compiled non-raw AST
      for (const { line } of lines) {
        for (const m of line.matchAll(/\(([A-Za-z0-9][A-Za-z0-9 '/\-&.]+?)\)/g)) {
          const trait = m[1].trim();
          if (knownTraits.has(trait.toLowerCase()) && !cardAstJson.includes(trait.toLowerCase())) {
            missingTraits.push(`${cardNo}:(${trait})`);
          }
        }
        for (const m of line.matchAll(/"([^"]+)"/g)) {
          const quoted = m[1].trim();
          if (!cardAstJson.includes(quoted.toLowerCase())) {
            missingQuotes.push(`${cardNo}:"${quoted}"`);
          }
        }
        for (const m of line.matchAll(/<([A-Za-z\- ]+?)(?:\s+(\d+))?>/g)) {
          const kwName = KEYWORD_NAMES[m[1].trim().toLowerCase()];
          if (!kwName) continue;
          const kwLower = kwName.toLowerCase();
          if (!innateKeywordNames.has(kwLower) && !cardAstJson.includes(kwLower)) {
            missingKeywords.push(`${cardNo}:<${kwName}>`);
          }
        }
      }

      // 2. Per-ability conservation (prevents a trait/quote/keyword on clause A from masking a drop on clause B)
      for (const [raw, abs] of abilitiesByRaw.entries()) {
        const groupAstJson = JSON.stringify(stripRawFields(abs)).toLowerCase();

        for (const m of raw.matchAll(/\(([A-Za-z0-9][A-Za-z0-9 '/\-&.]+?)\)/g)) {
          const trait = m[1].trim();
          if (knownTraits.has(trait.toLowerCase()) && !groupAstJson.includes(trait.toLowerCase())) {
            missingTraits.push(`${cardNo}[ability]:(${trait})`);
          }
        }

        for (const m of raw.matchAll(/"([^"]+)"/g)) {
          const quoted = m[1].trim();
          if (!groupAstJson.includes(quoted.toLowerCase())) {
            missingQuotes.push(`${cardNo}[ability]:"${quoted}"`);
          }
        }

        const isInnateSupportLine = /^【Activate<DOT>Main】\s*<Support\s+\d+>\s*$/i.test(raw.trim());
        for (const m of raw.matchAll(/<([A-Za-z\- ]+?)(?:\s+(\d+))?>/g)) {
          const kwName = KEYWORD_NAMES[m[1].trim().toLowerCase()];
          if (!kwName) continue;
          if (isInnateSupportLine && kwName === 'Support') {
            if (!innateKeywordNames.has('support')) {
              missingKeywords.push(`${cardNo}[innate]:<Support>`);
            }
            continue;
          }
          if (!groupAstJson.includes(kwName.toLowerCase())) {
            missingKeywords.push(`${cardNo}[ability]:<${kwName}>`);
          }
        }
      }
    }

    expect(missingTraits).toEqual([]);
    expect(missingQuotes).toEqual([]);
    expect(missingKeywords).toEqual([]);
  });

  it('conserves 100% of modalGroup markers, DEVELOPMENT_EXILE(N) counts, and filter-role count === undefined purity', () => {
    const missingModals: string[] = [];
    const singletonModalGroups: string[] = [];
    const missingDevExile: string[] = [];
    const filterCountLeaks: string[] = [];
    let modalCardCount = 0;
    let devCardCount = 0;

    const visitFilterRoles = (node: unknown, key: string, cardNo: string) => {
      if (Array.isArray(node)) {
        for (const item of node) visitFilterRoles(item, key, cardNo);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      if (FILTER_ROLE_KEYS.has(key) && obj.count !== undefined) {
        filterCountLeaks.push(`${cardNo}.${key}.count=${String(obj.count)}`);
      }
      for (const [k, v] of Object.entries(obj)) {
        visitFilterRoles(v, k, cardNo);
      }
    };

    for (const [cardNo, card] of corpus.entries()) {
      const eff = compiledByCardNo.get(cardNo)!;
      const lines = normalizeCardEffectLines(card.effect ?? '');

      const expectedModalGroups = new Map<string, number>();
      for (const { line, modalGroup } of lines) {
        if (modalGroup) {
          expectedModalGroups.set(modalGroup, (expectedModalGroups.get(modalGroup) ?? 0) + 1);
        }
        const devMatch = line.match(/Development\s+(\d+)/i);
        if (devMatch) {
          devCardCount += 1;
          const expectedCount = Number(devMatch[1]);
          const matched = eff.abilities.some(
            (ab) =>
              ab.kind === 'EFFECT_CLAUSE' &&
              ab.condition?.kind === 'DEVELOPMENT_EXILE' &&
              ab.condition.count === expectedCount &&
              ab.steps.some(
                (s) => s.action === 'EXILE' && s.target.zone === 'TRASH' && s.target.count === expectedCount
              )
          );
          if (!matched) {
            missingDevExile.push(`${cardNo}:Development ${expectedCount}`);
          }
        }
      }

      if (expectedModalGroups.size > 0) {
        modalCardCount += 1;
        for (const [group, expectedBranches] of expectedModalGroups.entries()) {
          const actualBranches = eff.abilities.filter(
            (ab) => ab.kind === 'EFFECT_CLAUSE' && ab.modalGroup === group
          ).length;
          if (actualBranches !== expectedBranches) {
            missingModals.push(`${cardNo}:${group} (expected ${expectedBranches}, got ${actualBranches})`);
          }
          if (actualBranches < 2) {
            singletonModalGroups.push(`${cardNo}:${group}`);
          }
        }
      }

      visitFilterRoles(eff.abilities, '', cardNo);
    }

    expect(modalCardCount).toBeGreaterThanOrEqual(5);
    expect(devCardCount).toBeGreaterThanOrEqual(9);
    expect(missingModals).toEqual([]);
    expect(singletonModalGroups).toEqual([]);
    expect(missingDevExile).toEqual([]);
    expect(filterCountLeaks).toEqual([]);
  });

  it('has 0 unallowlisted zero-occurrence schema variants across docs/schemas/effect-shard.schema.json', () => {
    const schema = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'docs', 'schemas', 'effect-shard.schema.json'), 'utf8')
    ) as JsonSchemaNode;
    const defs = schema.$defs!;

    const oneOfConsts = (def: JsonSchemaNode, field: string): string[] =>
      (def.oneOf ?? [])
        .map((branch) => resolveSchemaRef(branch, schema).properties?.[field]?.const)
        .filter((v): v is string => typeof v === 'string');

    const enumStrings = (node: JsonSchemaNode | undefined): string[] =>
      (node?.enum ?? []).filter((v): v is string => typeof v === 'string');

    const counts: Record<string, Record<string, number>> = {
      AbilityAst: Object.fromEntries(oneOfConsts(defs.AbilityAst, 'kind').map((k) => [k, 0])),
      EffectStep: Object.fromEntries(oneOfConsts(defs.EffectStep, 'action').map((k) => [k, 0])),
      EffectCondition: Object.fromEntries(oneOfConsts(defs.EffectCondition, 'kind').map((k) => [k, 0])),
      ContinuousModifier: Object.fromEntries(
        oneOfConsts(defs.ContinuousModifierAst.properties!.modifier, 'type').map((k) => [k, 0])
      ),
      ReplacementIntercepts: Object.fromEntries(
        enumStrings(defs.ReplacementEffectAst.properties!.intercepts).map((k) => [k, 0])
      ),
      ReplacementOutcome: Object.fromEntries(
        enumStrings(defs.ReplacementOutcome.properties!.kind).map((k) => [k, 0])
      ),
      EffectPrerequisite: Object.fromEntries(oneOfConsts(defs.EffectPrerequisite, 'kind').map((k) => [k, 0])),
      HardEngineRequirement: Object.fromEntries(enumStrings(defs.HardEngineRequirement).map((k) => [k, 0])),
      ScaleMetric: Object.fromEntries(enumStrings(defs.ScaleMetric.properties!.metric).map((k) => [k, 0])),
      EffectTiming: Object.fromEntries(enumStrings(defs.EffectTiming).map((k) => [k, 0])),
      ProhibitionRule: Object.fromEntries(enumStrings(defs.ProhibitionRule).map((k) => [k, 0])),
      EffectStyleTag: Object.fromEntries(enumStrings(defs.EffectStyleTag).map((k) => [k, 0])),
      SynergyNodeKey: Object.fromEntries(enumStrings(defs.SynergyNodeKey).map((k) => [k, 0])),
    };

    const walk = (node: unknown, key: string) => {
      if (Array.isArray(node)) {
        for (const item of node) walk(item, key);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;

      if (key === 'abilities' && typeof obj.kind === 'string' && obj.kind in counts.AbilityAst) {
        counts.AbilityAst[obj.kind] += 1;
      }
      if (
        (key === 'steps' || key === 'thenSteps' || key === 'elseSteps') &&
        typeof obj.action === 'string' &&
        obj.action in counts.EffectStep
      ) {
        counts.EffectStep[obj.action] += 1;
      }
      if (
        (key === 'condition' || key === 'conditions') &&
        typeof obj.kind === 'string' &&
        obj.kind in counts.EffectCondition
      ) {
        counts.EffectCondition[obj.kind] += 1;
      }
      if (key === 'modifier' && typeof obj.type === 'string' && obj.type in counts.ContinuousModifier) {
        counts.ContinuousModifier[obj.type] += 1;
      }
      if (key === 'abilities' && typeof obj.intercepts === 'string' && obj.intercepts in counts.ReplacementIntercepts) {
        counts.ReplacementIntercepts[obj.intercepts] += 1;
      }
      if (key === 'outcome' && typeof obj.kind === 'string' && obj.kind in counts.ReplacementOutcome) {
        counts.ReplacementOutcome[obj.kind] += 1;
      }
      if (key === 'prerequisites' && typeof obj.kind === 'string' && obj.kind in counts.EffectPrerequisite) {
        counts.EffectPrerequisite[obj.kind] += 1;
      }
      if (key === 'prerequisites' && typeof obj.engine === 'string' && obj.engine in counts.HardEngineRequirement) {
        counts.HardEngineRequirement[obj.engine] += 1;
      }
      if (
        (key === 'scaleBy' || key === 'perTarget') &&
        typeof obj.metric === 'string' &&
        obj.metric in counts.ScaleMetric
      ) {
        counts.ScaleMetric[obj.metric] += 1;
      }
      if (Array.isArray(obj.timings)) {
        for (const t of obj.timings) {
          if (typeof t === 'string' && t in counts.EffectTiming) counts.EffectTiming[t] += 1;
        }
      }
      if (obj.triggerEvent && typeof obj.triggerEvent === 'object') {
        const kind = (obj.triggerEvent as Record<string, unknown>).kind;
        if (typeof kind === 'string' && kind in counts.EffectTiming) counts.EffectTiming[kind] += 1;
      }
      if (key === 'modifier' && obj.type === 'PROHIBITION') {
        if (typeof obj.rule === 'string' && obj.rule in counts.ProhibitionRule) {
          counts.ProhibitionRule[obj.rule] += 1;
        }
        if (Array.isArray(obj.additionalRules)) {
          for (const r of obj.additionalRules) {
            if (typeof r === 'string' && r in counts.ProhibitionRule) counts.ProhibitionRule[r] += 1;
          }
        }
      }
      if (Array.isArray(obj.prohibitions)) {
        for (const r of obj.prohibitions) {
          if (typeof r === 'string' && r in counts.ProhibitionRule) counts.ProhibitionRule[r] += 1;
        }
      }
      if (obj.action === 'RESTRICTION' && typeof obj.rule === 'string' && obj.rule in counts.ProhibitionRule) {
        counts.ProhibitionRule[obj.rule] += 1;
      }
      if (Array.isArray(obj.effectStyles)) {
        for (const s of obj.effectStyles) {
          if (typeof s === 'string' && s in counts.EffectStyleTag) counts.EffectStyleTag[s] += 1;
        }
      }
      if (obj.synergy && typeof obj.synergy === 'object') {
        const syn = obj.synergy as { requires?: unknown[]; enables?: unknown[] };
        for (const s of [...(syn.requires ?? []), ...(syn.enables ?? [])]) {
          if (typeof s === 'string' && s in counts.SynergyNodeKey) counts.SynergyNodeKey[s] += 1;
        }
      }

      for (const [k, v] of Object.entries(obj)) walk(v, k);
    };

    for (const eff of committedShards.values()) {
      walk(eff, 'root');
    }

    // Gate 1 lock: committed shards must have 0 DIAGNOSTICs
    expect(counts.AbilityAst.DIAGNOSTIC).toBe(0);

    const unallowlistedZeros: string[] = [];
    const staleAllowlistEntries: string[] = [];

    for (const [group, map] of Object.entries(counts)) {
      const allowlist = ZERO_OCCURRENCE_SCHEMA_ALLOWLIST[group] ?? new Set<string>();
      for (const [variant, count] of Object.entries(map)) {
        if (count === 0 && !allowlist.has(variant)) {
          unallowlistedZeros.push(`${group}.${variant}`);
        }
        if (count > 0 && allowlist.has(variant)) {
          staleAllowlistEntries.push(`${group}.${variant} (count=${count})`);
        }
      }
    }

    expect(unallowlistedZeros).toEqual([]);
    expect(staleAllowlistEntries).toEqual([]);
  });
});
