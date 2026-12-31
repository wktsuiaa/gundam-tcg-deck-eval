import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint } from '@/types/gundam';
import {
  CUSTOM_HOOK_REGISTRY,
  normalizeCardEffectText,
  parseCardAbilities,
} from '@/lib/cfg-parser';
import { compileCardEffect } from '@/lib/effect-parser';

function loadCorpus(): Map<string, GundamCardPrint> {
  const dir = path.join(process.cwd(), 'data', 'collections');
  const byCardNo = new Map<string, GundamCardPrint>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const card of (raw.cards ?? []) as GundamCardPrint[]) {
      const prev = byCardNo.get(card.cardNo);
      if (!prev || (prev.isParallel && !card.isParallel)) {
        byCardNo.set(card.cardNo, card);
      }
    }
  }
  return byCardNo;
}

describe('Seam 1: Chevrotain CFG Parser & CST Lowering', () => {
  const corpus = loadCorpus();

  it('normalizes reminder text, modal ■ headers, and full-width glyphs deterministically', () => {
    const gd06114 = corpus.get('GD06-114');
    expect(gd06114).toBeDefined();
    const normalized = normalizeCardEffectText(gd06114!.effect);
    expect(normalized.toLowerCase()).not.toContain('choose 1 of the following effects');
    expect(normalized).toContain('【Action】');

    const st01015 = corpus.get('ST01-015')!;
    const normBase = normalizeCardEffectText(st01015.effect);
    expect(normBase).toContain('<COST_SEP>');
    expect(normBase).toContain('<RES_COST:2>');
    expect(normBase).toContain('((White Base Team)<DOT>AP3<DOT>HP3)');
  });

  it('classifies reactive triggers and Layer-2 continuous keyword grants cleanly (GD06-001)', () => {
    const res = parseCardAbilities(corpus.get('GD06-001')!);
    expect(res.errors).toEqual([]);
    expect(res.abilities).toHaveLength(2);

    expect(res.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      clauseIndex: 0,
      timings: ['WHEN_ATTACKED'],
      oncePerTurn: true,
    });
    expect(res.abilities[1]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      clauseIndex: 1,
      layer: 2,
      requiresPair: true,
      modifier: {
        type: 'GRANT_KEYWORD',
        keyword: { name: 'High-Maneuver', value: null },
      },
    });
  });

  it('elevates event-level "would ... instead" clauses to structured ReplacementEffectAst (GD05-124, GD03-079, ST14-006)', () => {
    const gd05124 = parseCardAbilities(corpus.get('GD05-124')!);
    expect(gd05124.errors).toEqual([]);
    const rep05124 = gd05124.abilities.find((a) => a.kind === 'REPLACEMENT_EFFECT');
    expect(rep05124).toMatchObject({
      kind: 'REPLACEMENT_EFFECT',
      intercepts: 'WOULD_REST',
      optional: true,
      subject: { owner: 'SELF', cardType: 'BASE', self: true },
      outcome: { kind: 'REST_OTHER', target: { owner: 'SELF', cardType: 'BASE', self: true } },
      maxPerEventInstance: 1,
    });

    const gd03079 = parseCardAbilities(corpus.get('GD03-079')!);
    expect(gd03079.errors).toEqual([]);
    expect(gd03079.abilities[0]).toMatchObject({
      kind: 'REPLACEMENT_EFFECT',
      intercepts: 'WOULD_REST',
      optional: true,
      outcome: { kind: 'REST_OTHER' },
      maxPerEventInstance: 1,
    });

    const st14006 = parseCardAbilities(corpus.get('ST14-006')!);
    expect(st14006.errors).toEqual([]);
    const rep14006 = st14006.abilities.find((a) => a.kind === 'REPLACEMENT_EFFECT');
    expect(rep14006).toMatchObject({
      kind: 'REPLACEMENT_EFFECT',
      scope: 'PAIRED',
      oncePerTurn: true,
      intercepts: 'WOULD_TAKE_DAMAGE',
      sourceFilter: { owner: 'ENEMY', cardType: 'UNIT', apMaxRef: 'SELF_AP' },
      outcome: { kind: 'PREVENT_DAMAGE', damageType: 'BATTLE' },
      maxPerEventInstance: 1,
    });
  });

  it('lowers complex prohibitions, redirects, and token exclusions to structured Layer-4 ASTs', () => {
    const gd02129 = parseCardAbilities(corpus.get('GD02-129')!);
    expect(gd02129.abilities[2]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      layer: 4,
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_RECEIVE_EFFECT_DAMAGE',
        target: { owner: 'SELF', self: true, cardType: 'BASE' },
        sourceFilter: { owner: 'ENEMY' },
      },
    });

    const gd05123 = parseCardAbilities(corpus.get('GD05-123')!);
    expect(gd05123.abilities[2]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      condition: { kind: 'IS_OPPONENT_TURN' },
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_RECEIVE_EFFECT_DAMAGE',
        target: { owner: 'SELF', cardType: 'UNIT', trait: 'Orb' },
        sourceFilter: { owner: 'ENEMY' },
        damageMax: 2,
      },
    });

    const st11002 = parseCardAbilities(corpus.get('ST11-002')!);
    expect(st11002.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      condition: {
        kind: 'ALL_OF',
        conditions: [{ kind: 'IS_OPPONENT_TURN' }, { kind: 'SELF_RESTED' }],
      },
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_RECEIVE_EFFECT_DAMAGE',
        target: { owner: 'SELF', cardType: 'UNIT', trait: 'Marine', hpMax: 2 },
        sourceFilter: { owner: 'ENEMY' },
      },
    });

    const gd01090 = parseCardAbilities(corpus.get('GD01-090')!);
    expect(gd01090.abilities[1]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_REDUCE_AP',
        target: { owner: 'SELF', self: true, cardType: 'UNIT' },
        sourceFilter: { owner: 'ENEMY' },
      },
    });

    const st11001 = parseCardAbilities(corpus.get('ST11-001')!);
    expect(st11001.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'REDIRECT_ATTACK_TARGET',
        rule: 'CANT_CHOOSE_TARGET',
        target: { owner: 'SELF', self: true, cardType: 'UNIT' },
      },
    });

    const st11014 = parseCardAbilities(corpus.get('ST11-014')!);
    expect(st11014.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'Marine', bindId: 't1' }],
        },
        {
          action: 'REDIRECT_ATTACK_TARGET',
          rule: 'CANT_CHOOSE_TARGET',
          duration: 'THIS_TURN',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'Marine', targetRef: 't1' },
        },
      ],
    });

    const st07015 = parseCardAbilities(corpus.get('ST07-015')!);
    expect(st07015.abilities[2]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_RECEIVE_DAMAGE',
        target: { owner: 'SELF', self: true, cardType: 'BASE' },
        sourceFilter: { owner: 'ENEMY', cardType: 'UNIT', lvMax: 3, excludeToken: true },
      },
    });

    const gd04022 = parseCardAbilities(corpus.get('GD04-022')!);
    expect(gd04022.abilities[1]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'RESTRICTION',
        rule: 'DEPLOYED_RESTED',
        target: { owner: 'ANY', cardType: 'UNIT', lvMax: 3, excludeToken: true },
      },
    });

    const t014 = parseCardAbilities({
      cardNo: 'T-014',
      effect: "This Unit can't be set as active or paired with a Pilot.",
    });
    expect(t014.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_SET_ACTIVE',
        additionalRules: ['CANT_BE_PAIRED'],
      },
    });

    const t029 = parseCardAbilities({
      cardNo: 'T-029',
      effect: "This Unit can't be paired with a Pilot or attack.",
    });
    expect(t029.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_BE_PAIRED',
        additionalRules: ['CANT_ATTACK'],
      },
    });
  });

  it('lowers GD03-120 grant-clause reactive trigger without RAW_CONDITION, and handles instead upgrades & CustomHook v2', () => {
    const gd03120 = parseCardAbilities(corpus.get('GD03-120')!);
    expect(gd03120.errors).toEqual([]);
    expect(gd03120.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['MAIN'],
      steps: [
        {
          action: 'GRANT_CLAUSE',
          duration: 'THIS_TURN',
          clause: {
            timings: ['WHEN_DESTROY_BY_BATTLE'],
            steps: expect.arrayContaining([
              expect.objectContaining({ action: 'SET_ACTIVE' }),
              expect.objectContaining({ action: 'CANT_ATTACK', duration: 'THIS_TURN' }),
            ]),
          },
        },
      ],
    });

    const gd03109 = parseCardAbilities(corpus.get('GD03-109')!);
    expect(gd03109.errors).toEqual([]);
    const cl03109 = gd03109.abilities[1];
    expect(cl03109?.kind).toBe('EFFECT_CLAUSE');
    if (cl03109?.kind === 'EFFECT_CLAUSE') {
      expect(cl03109.steps.some((s) => s.action === 'IF_CONDITION' && s.replacesPrevious === true)).toBe(true);
    }

    const gd06050 = parseCardAbilities(corpus.get('GD06-050')!);
    const dep06050 = gd06050.abilities[1];
    expect(dep06050?.kind).toBe('EFFECT_CLAUSE');
    if (dep06050?.kind === 'EFFECT_CLAUSE') {
      expect(dep06050.steps.some((s) => s.action === 'IF_CONDITION' && s.replacesPrevious === true)).toBe(true);
    }

    const st12012 = parseCardAbilities(corpus.get('ST12-012')!);
    const link12012 = st12012.abilities[2];
    expect(link12012?.kind).toBe('EFFECT_CLAUSE');
    if (link12012?.kind === 'EFFECT_CLAUSE') {
      expect(link12012.steps.some((s) => s.action === 'IF_CONDITION' && s.replacesPrevious === true)).toBe(true);
    }

    const st01015 = parseCardAbilities(corpus.get('ST01-015')!);
    expect(st01015.errors).toEqual([]);
    const hook = st01015.abilities.find((a) => a.kind === 'CUSTOM_HOOK');
    expect(hook).toMatchObject({
      kind: 'CUSTOM_HOOK',
      hookId: 'ST01-015#2',
      version: 3,
      timings: ['ACTIVATE_MAIN'],
      cost: { resourceCost: 2 },
      steps: [
        {
          action: 'IF_CONDITION',
          condition: { kind: 'BOARD_CARD_COUNT', owner: 'SELF', cardType: 'UNIT', min: 0, max: 0 },
          thenSteps: [expect.objectContaining({ action: 'DEPLOY_TOKEN', name: 'Gundam', ap: 3, hp: 3 })],
          elseSteps: [
            {
              action: 'IF_CONDITION',
              condition: { kind: 'BOARD_CARD_COUNT', owner: 'SELF', cardType: 'UNIT', min: 1, max: 1 },
              thenSteps: [expect.objectContaining({ action: 'DEPLOY_TOKEN', name: 'Guncannon', ap: 2, hp: 2 })],
              elseSteps: [expect.objectContaining({ action: 'DEPLOY_TOKEN', name: 'Guntank', ap: 1, hp: 1 })],
            },
          ],
        },
      ],
    });
    if (hook && hook.kind === 'CUSTOM_HOOK') {
      expect(CUSTOM_HOOK_REGISTRY[hook.hookId]).toBeDefined();
    }
  });

  it('lowers ST14-001..015, LOOK_TOP sequences, ALLOW_ATTACK_ACTIVE defenderFilter, and plural targets accurately', () => {
    const st14001 = parseCardAbilities(corpus.get('ST14-001')!);
    expect(st14001.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'FREEZE_AURA',
        target: { owner: 'ENEMY', cardType: 'UNIT', state: 'RESTED', lvRank: 'LOWEST', count: 'ALL' },
      },
    });

    for (const no of ['ST14-003', 'ST13-009']) {
      const ab = parseCardAbilities(corpus.get(no)!);
      expect(ab.abilities[0]).toMatchObject({
        kind: 'EFFECT_CLAUSE',
        steps: [
          {
            action: 'CHOOSE_TARGETS',
            targets: [{ owner: 'ENEMY', count: 1 }],
          },
          {
            action: 'EXILE',
            target: { owner: 'ENEMY', cardType: 'UNIT', count: 2, zone: 'TRASH', chosenBy: 'ENEMY' },
          },
        ],
      });
    }

    const st14006 = parseCardAbilities(corpus.get('ST14-006')!);
    expect(st14006.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'LOOK_TOP',
          count: 3,
          revealSearch: true,
          remainderPosition: 'BOTTOM',
          target: { owner: 'SELF', cardType: 'CARD', count: 'UP_TO', countRef: 'ENEMY_PLAYERS', zone: 'DECK' },
        },
      ],
    });

    const gd01039 = parseCardAbilities(corpus.get('GD01-039')!);
    expect(gd01039.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [{ action: 'LOOK_TOP', count: 1, remainderPosition: 'TOP_OR_BOTTOM' }],
    });

    const gd01048 = parseCardAbilities(corpus.get('GD01-048')!);
    expect(gd01048.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'LOOK_TOP',
          count: 1,
          revealSearch: true,
          trait: 'Zeon',
          remainderPosition: 'BOTTOM',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, traits: ['Zeon', 'Neo Zeon'], zone: 'DECK' },
        },
      ],
    });

    const gd06049 = parseCardAbilities(corpus.get('GD06-049')!);
    expect(gd06049.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'LOOK_TOP',
          count: 3,
          revealSearch: true,
          trashRest: true,
          remainderPosition: 'TRASH',
          trait: 'Delaz Fleet',
        },
      ],
    });

    const gd02038 = parseCardAbilities(corpus.get('GD02-038')!);
    expect(gd02038.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'LOOK_TOP', count: 3, trait: 'Clan', remainderPosition: 'BOTTOM' },
        { action: 'DEPLOY_FROM_TOP_DECK', target: { owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'Clan', lvMax: 4, zone: 'DECK' } },
      ],
    });

    const gd06042 = parseCardAbilities(corpus.get('GD06-042')!);
    expect(gd06042.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'LOOK_TOP', count: 4, trait: 'Biological CPU', remainderPosition: 'BOTTOM' },
        { action: 'PAIR_CARD', fromZone: 'DECK', target: { owner: 'SELF', self: true, cardType: 'UNIT' }, pilotFilter: { owner: 'SELF', cardType: 'PILOT', trait: 'Biological CPU', zone: 'DECK' } },
      ],
    });

    const st12012 = parseCardAbilities(corpus.get('ST12-012')!);
    expect(st12012.abilities[2]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'LOOK_TOP', count: 2, trashRest: true, remainderPosition: 'TRASH' },
        {
          action: 'IF_CONDITION',
          replacesPrevious: true,
          thenSteps: [
            {
              action: 'LOOK_TOP',
              count: 2,
              revealSearch: true,
              trashRest: true,
              remainderPosition: 'TRASH',
              target: { owner: 'SELF', cardType: 'CARD', count: 1, zone: 'DECK' },
            },
          ],
        },
      ],
    });

    const st14011 = parseCardAbilities(corpus.get('ST14-011')!);
    expect(st14011.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, bindId: 't1' }],
        },
        {
          action: 'MODIFY_AP',
          delta: -1,
          duration: 'THIS_BATTLE',
          scaleBy: { metric: 'RESTED_ENEMY_UNIT_COUNT', owner: 'ENEMY' },
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, targetRef: 't1' },
        },
      ],
    });

    const gd06130 = parseCardAbilities(corpus.get('GD06-130')!);
    expect(gd06130.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'ADD_SHIELD_TO_HAND', count: 1 },
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, paired: 'NONE', bindId: 't1' }],
        },
        {
          action: 'MODIFY_AP',
          delta: -1,
          duration: 'THIS_TURN',
          scaleBy: { metric: 'BOARD_UNIT_COUNT', owner: 'SELF', traits: ['Dianna Counter', 'Militia'] },
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, paired: 'NONE', targetRef: 't1' },
        },
      ],
    });

    const gd04057 = parseCardAbilities(corpus.get('GD04-057')!);
    expect(gd04057.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMax: 6, bindId: 't1' }],
        },
        {
          action: 'MODIFY_AP',
          delta: -1,
          duration: 'THIS_TURN',
          scaleBy: { metric: 'TRASH_COUNT', owner: 'SELF', nameContains: 'Gundam Virtue' },
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMax: 6, targetRef: 't1' },
        },
      ],
    });

    const st14012 = parseCardAbilities(corpus.get('ST14-012')!);
    expect(st14012.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'SELF', cardType: 'UNIT', count: 1, lvMin: 5, bindId: 't1' }],
        },
        {
          action: 'ALLOW_ATTACK_ACTIVE',
          duration: 'THIS_TURN',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, lvMin: 5, targetRef: 't1' },
          defenderFilter: { owner: 'ENEMY', cardType: 'UNIT', state: 'ACTIVE', apMax: 5 },
        },
      ],
    });

    const gd03105 = parseCardAbilities(corpus.get('GD03-105')!);
    expect(gd03105.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'SELF', cardType: 'UNIT', count: 1, bindId: 't1' }],
        },
        {
          action: 'ALLOW_ATTACK_ACTIVE',
          duration: 'THIS_TURN',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, targetRef: 't1' },
          defenderFilter: { owner: 'ENEMY', cardType: 'UNIT', state: 'ACTIVE', paired: 'NONE' },
        },
      ],
    });

    const st07011 = parseCardAbilities(corpus.get('ST07-011')!);
    expect(st07011.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      condition: { kind: 'UNIT_TRAIT_IS', trait: 'CB' },
      steps: [
        {
          action: 'ALLOW_ATTACK_ACTIVE',
          duration: 'THIS_TURN',
          target: { owner: 'SELF', self: true, cardType: 'UNIT' },
          defenderFilter: { owner: 'ENEMY', cardType: 'UNIT', state: 'ACTIVE', lvMaxRef: 'SELF_LV' },
        },
      ],
    });

    const st02001 = parseCardAbilities(corpus.get('ST02-001')!);
    expect(st02001.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'ALLOW_ATTACK_ACTIVE',
        target: { owner: 'SELF', self: true, cardType: 'UNIT' },
        defenderFilter: { owner: 'ENEMY', cardType: 'UNIT', state: 'ACTIVE', lvMax: 4 },
      },
    });

    const st14015 = parseCardAbilities(corpus.get('ST14-015')!);
    expect(st14015.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'ADD_RESOURCE', count: 1, rested: true },
        {
          action: 'IF_CONDITION',
          condition: { kind: 'NOT', condition: { kind: 'TURN_HISTORY', event: 'SET_RESOURCE_ACTIVE_BY_EFFECT' } },
          thenSteps: [
            {
              action: 'CHOOSE_TARGETS',
              targets: [{ owner: 'SELF', cardType: 'RESOURCE', count: 'UP_TO', countRef: 'ENEMY_PLAYERS', bindId: 't1' }],
            },
            {
              action: 'SET_ACTIVE',
              target: { owner: 'SELF', cardType: 'RESOURCE', count: 'UP_TO', countRef: 'ENEMY_PLAYERS', targetRef: 't1' },
            },
          ],
        },
      ],
    });

    const gd01107 = parseCardAbilities(corpus.get('GD01-107')!);
    expect(gd01107.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [{ action: 'ADD_RESOURCE', count: 1, rested: true }],
    });
  });

  it('lowers lexer failures to explicit DIAGNOSTIC nodes instead of dropping the line', () => {
    const res = parseCardAbilities({ cardNo: 'X-1', effect: '】【 ???' });
    expect(res.errors).toHaveLength(1);
    expect(res.abilities).toEqual([
      expect.objectContaining({ kind: 'DIAGNOSTIC', code: 'LEX_ERROR', clauseIndex: 0, raw: expect.any(String) }),
    ]);
  });

  it('achieves 100% Chevrotain CFG coverage across all 1,290+ unique cards with 0 errors and 0 unregistered CustomHooks', () => {
    expect(corpus.size).toBeGreaterThanOrEqual(1290);
    const allErrors: string[] = [];
    const unregisteredHooks: string[] = [];

    for (const card of corpus.values()) {
      const res = parseCardAbilities(card);
      allErrors.push(...res.errors);
      for (const ab of res.abilities) {
        if (ab.kind === 'DIAGNOSTIC') allErrors.push(ab.message);
        if (ab.kind === 'CUSTOM_HOOK' && !CUSTOM_HOOK_REGISTRY[ab.hookId]) {
          unregisteredHooks.push(ab.hookId);
        }
      }
    }

    expect(allErrors).toEqual([]);
    expect(unregisteredHooks).toEqual([]);
  });

  it('attaches typed abilities on compileCardEffect and avoids false replacement/continuous classifications', () => {
    const compiled = compileCardEffect(corpus.get('GD05-124')!);
    expect(compiled.abilities.length).toBeGreaterThanOrEqual(3);
    expect(compiled.abilities.some((a) => a.kind === 'REPLACEMENT_EFFECT')).toBe(true);

    // Triggered/activated "would ... instead" clauses remain EFFECT_CLAUSE
    for (const no of ['GD04-087', 'GD04-095', 'GD06-018']) {
      const ab = parseCardAbilities(corpus.get(no)!);
      expect(ab.abilities.some((a) => a.kind === 'REPLACEMENT_EFFECT')).toBe(false);
    }

    // Untagged one-shot temporary AP deduction + conditional Destroy stays EFFECT_CLAUSE
    const spell = compileCardEffect({
      printId: 'TST-095',
      cardNo: 'TST-095',
      name: 'Test Spell',
      type: 'COMMAND',
      color: 'Blue',
      ap: null,
      effect: 'Choose 1 enemy Unit. It gets AP-3 until end of turn. Destroy it if AP is 0.',
    });
    expect(spell.abilities[0]?.kind).toBe('EFFECT_CLAUSE');
    if (spell.abilities[0]?.kind === 'EFFECT_CLAUSE') {
      expect(spell.abilities[0].steps.map((s) => s.action)).toEqual(['CHOOSE_TARGETS', 'MODIFY_AP', 'DESTROY']);
    }
  });

  it('parses ST11, ST12, ST13, and sibling corpus fixes accurately', () => {
    // ST11-004 & ST03-009: multi-trait & rested token deployment
    const st11004 = parseCardAbilities(corpus.get('ST11-004')!);
    expect(st11004.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'DEPLOY_TOKEN',
          count: 1,
          rested: true,
          ap: 1,
          hp: 1,
          name: 'GOOhN',
          traits: ['ZAFT', 'Marine'],
        },
      ],
    });

    // ST11-006 & ST11-012 & siblings: DAMAGE_PROOF reduction amounts
    const st11006 = parseCardAbilities(corpus.get('ST11-006')!);
    expect(st11006.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['START_OF_OPPONENT_TURN'],
      steps: [
        {
          action: 'DAMAGE_PROOF',
          amount: 5,
          damageType: 'EFFECT',
          duration: 'THIS_TURN',
          target: { owner: 'SELF', cardType: 'SHIELD', count: 1 },
          sourceFilter: { owner: 'ENEMY' },
        },
      ],
    });

    const st11012 = parseCardAbilities(corpus.get('ST11-012')!);
    expect(st11012.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['WHEN_PAIRED'],
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'Marine', bindId: 't1' }],
        },
        {
          action: 'DAMAGE_PROOF',
          amount: 2,
          damageType: 'BATTLE',
          duration: 'THIS_TURN',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'Marine', targetRef: 't1' },
          sourceFilter: { owner: 'ENEMY', cardType: 'UNIT' },
        },
      ],
    });

    for (const no of ['GD04-029', 'GD04-053', 'GD04-068', 'GD04-098', 'GD05-018', 'GD05-021', 'GD05-055', 'GD05-084', 'GD05-125', 'GD06-093', 'GD06-114', 'GD06-128']) {
      const parsed = parseCardAbilities(corpus.get(no)!);
      const hasDmgProof = parsed.abilities.some(
        (a) =>
          a.kind === 'EFFECT_CLAUSE' &&
          a.steps.some(
            (s) =>
              s.action === 'DAMAGE_PROOF' ||
              (s.action === 'IF_CONDITION' && s.thenSteps.some((t) => t.action === 'DAMAGE_PROOF')) ||
              (s.action === 'GRANT_CLAUSE' && s.clause.steps.some((g) => g.action === 'DAMAGE_PROOF')),
          ),
      );
      expect(hasDmgProof).toBe(true);
    }

    // ST12-011, GD02-073, GD03-073: "enemy Unit battling this Unit" targets ENEMY, not SELF
    const st12011 = parseCardAbilities(corpus.get('ST12-011')!);
    expect(st12011.abilities[2]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, state: 'DAMAGED', bindId: 't1' }],
        },
        {
          action: 'DEAL_DAMAGE',
          amount: 2,
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, state: 'DAMAGED', targetRef: 't1' },
        },
      ],
    });

    const gd02073 = parseCardAbilities(corpus.get('GD02-073')!);
    expect(gd02073.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'GRANT_KEYWORD',
        target: { owner: 'ENEMY', cardType: 'UNIT', count: 1 },
      },
    });

    const gd03073 = parseCardAbilities(corpus.get('GD03-073')!);
    expect(gd03073.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, bindId: 't1' }],
        },
        {
          action: 'MODIFY_AP',
          delta: -3,
          duration: 'THIS_BATTLE',
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, targetRef: 't1' },
        },
      ],
    });

    // ST12-013, ST13-001#1, GD05-017, GD06-022: FORCE_BATTLE_DAMAGE_STEP + chosenBy
    const st12013 = parseCardAbilities(corpus.get('ST12-013')!);
    expect(st12013.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['MAIN'],
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', count: 1 }],
        },
        {
          action: 'CHOOSE_TARGETS',
          targets: [
            { owner: 'SELF', cardType: 'UNIT', count: 1, chosenBy: 'SELF', bindId: 't1' },
            { owner: 'ENEMY', cardType: 'UNIT', count: 1, chosenBy: 'ENEMY', bindId: 't2' },
          ],
        },
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: { owner: 'SELF', cardType: 'UNIT', count: 1, chosenBy: 'SELF', targetRef: 't1' },
          defender: { owner: 'ENEMY', cardType: 'UNIT', count: 1, chosenBy: 'ENEMY', targetRef: 't2' },
        },
      ],
    });

    const st13001 = parseCardAbilities(corpus.get('ST13-001')!);
    expect(st13001.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['WHEN_UNIT_PAIRED'],
      oncePerTurn: true,
      steps: [
        {
          action: 'DEPLOY_TOKEN',
          count: 1,
          maxCount: 2,
          ap: 2,
          hp: 2,
          name: 'Bit / Funnel',
          traits: ['Long-Range Weapon'],
          prohibitions: ['CANT_BE_PAIRED', 'CANT_ATTACK'],
        },
      ],
    });
    expect(st13001.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['ACTIVATE_MAIN'],
      oncePerTurn: true,
      cost: { resourceCost: 1 },
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [
            { owner: 'SELF', cardType: 'UNIT_TOKEN', token: true, count: 1, bindId: 't1' },
            { owner: 'ENEMY', cardType: 'UNIT', count: 1, bindId: 't2' },
          ],
        },
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: { owner: 'SELF', cardType: 'UNIT_TOKEN', token: true, count: 1, targetRef: 't1' },
          defender: { owner: 'ENEMY', cardType: 'UNIT', count: 1, targetRef: 't2' },
        },
      ],
    });

    const gd05017 = parseCardAbilities(corpus.get('GD05-017')!);
    expect(gd05017.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'EXILE' },
        {
          action: 'IF_PREVIOUS_SUCCEEDED',
          thenSteps: [
            {
              action: 'CHOOSE_TARGETS',
              targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, bindId: 't2' }],
            },
            {
              action: 'FORCE_BATTLE_DAMAGE_STEP',
              attacker: { owner: 'SELF', self: true, cardType: 'UNIT' },
              defender: { owner: 'ENEMY', cardType: 'UNIT', count: 1, targetRef: 't2' },
            },
          ],
        },
      ],
    });

    const gd06022 = parseCardAbilities(corpus.get('GD06-022')!);
    expect(gd06022.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, apMax: 3, bindId: 't1' }],
        },
        {
          action: 'FORCE_BATTLE_DAMAGE_STEP',
          attacker: { owner: 'SELF', self: true, cardType: 'UNIT' },
          defender: { owner: 'ENEMY', cardType: 'UNIT', count: 1, apMax: 3, targetRef: 't1' },
        },
      ],
    });

    // ST12-014: no double comma in granted clause raw
    const st12014 = parseCardAbilities(corpus.get('ST12-014')!);
    if (st12014.abilities[0]?.kind === 'EFFECT_CLAUSE' && st12014.abilities[0].steps[0]?.action === 'GRANT_CLAUSE') {
      expect(st12014.abilities[0].steps[0].clause.raw).not.toContain(',,');
    }

    // ST12-015 & GD03-116: dualChoose emits dual CHOOSE_TARGETS + 2 bound DEAL_DAMAGE steps
    const st12015 = parseCardAbilities(corpus.get('ST12-015')!);
    expect(st12015.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [
            { owner: 'SELF', cardType: 'UNIT', count: 1, bindId: 't1' },
            { owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMin: 5, bindId: 't2' },
          ],
        },
        { action: 'DEAL_DAMAGE', amount: 2, target: { owner: 'SELF', cardType: 'UNIT', count: 1, targetRef: 't1' } },
        { action: 'DEAL_DAMAGE', amount: 2, target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMin: 5, targetRef: 't2' } },
      ],
    });

    // ST13-004, ST13-005, ST13-011: LOOK_TOP TOP_OR_BOTTOM, optional, randomRemainder
    const st13004 = parseCardAbilities(corpus.get('ST13-004')!);
    expect(st13004.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [{ action: 'LOOK_TOP', count: 1, remainderPosition: 'TOP_OR_BOTTOM' }],
    });

    const st13005 = parseCardAbilities(corpus.get('ST13-005')!);
    expect(st13005.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'LOOK_TOP',
          count: 5,
          revealSearch: true,
          pickedDestination: 'HAND',
          pickOptional: true,
          randomRemainder: true,
          remainderPosition: 'BOTTOM',
          target: { owner: 'SELF', cardType: 'PILOT', count: 1, zone: 'DECK' },
        },
      ],
    });

    // ST13-006: attackingTarget condition + restTarget cost
    const st13006 = parseCardAbilities(corpus.get('ST13-006')!);
    expect(st13006.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      condition: { kind: 'SELF_STATE', attackingTarget: 'ENEMY_PLAYER' },
      steps: [
        { action: 'CHOOSE_TARGETS', targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, bindId: 't1' }] },
        { action: 'DEAL_DAMAGE', amount: 2, target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, targetRef: 't1' } },
      ],
    });
    expect(st13006.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      cost: { restTarget: { owner: 'SELF', cardType: 'UNIT', count: 1 } },
      steps: [
        { action: 'CHOOSE_TARGETS', targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMax: 4, bindId: 't1' }] },
        { action: 'DEAL_DAMAGE', amount: 1, target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMax: 4, targetRef: 't1' } },
      ],
    });

    // ST13-007 & GD01-046: Support keyword + restSelf + MODIFY_AP
    const st13007 = parseCardAbilities(corpus.get('ST13-007')!);
    expect(st13007.keywords).toEqual([{ name: 'Support', value: 1 }]);
    expect(st13007.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['ACTIVATE_MAIN'],
      cost: { restSelf: true },
      steps: [
        {
          action: 'MODIFY_AP',
          delta: 1,
          duration: 'THIS_TURN',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, other: true },
        },
      ],
    });

    // ST13-010: destroyTarget cost
    const st13010 = parseCardAbilities(corpus.get('ST13-010')!);
    expect(st13010.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      cost: { destroyTarget: { owner: 'SELF', cardType: 'UNIT_TOKEN', token: true, count: 1 } },
      steps: [{ action: 'GRANT_KEYWORD', keyword: { name: 'Breach', value: 3 }, duration: 'THIS_TURN' }],
    });

    // ST13-012: actor ANY for "When an enemy Unit is destroyed with effect damage"
    const st13012 = parseCardAbilities(corpus.get('ST13-012')!);
    expect(st13012.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['WHEN_DESTROY_BY_BATTLE'],
      oncePerTurn: true,
      triggerEvent: {
        kind: 'WHEN_DESTROY_BY_BATTLE',
        actor: 'ANY',
        damageType: 'EFFECT',
        whileAttacking: true,
      },
      steps: [{ action: 'DRAW', count: 1 }],
    });

    // ST13-013, ST13-016, GD04-007, GD04-121, GD06-019: token prohibitions, multi-trait, multi-token
    const st13013 = parseCardAbilities(corpus.get('ST13-013')!);
    expect(st13013.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'DEPLOY_TOKEN',
          count: 1,
          maxCount: 2,
          prohibitions: ['CANT_BE_PAIRED', 'CANT_ATTACK'],
        },
      ],
    });

    const gd04007 = parseCardAbilities(corpus.get('GD04-007')!);
    expect(gd04007.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [{ action: 'DEPLOY_TOKEN', name: 'Parts', prohibitions: ['CANT_CHOOSE_ENEMY_PLAYER'] }],
    });

    const gd04121 = parseCardAbilities(corpus.get('GD04-121')!);
    expect(gd04121.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'ADD_SHIELD_TO_HAND', count: 1 },
        {
          action: 'IF_CONDITION',
          thenSteps: [{ action: 'DEPLOY_TOKEN', name: 'Parts', prohibitions: ['CANT_CHOOSE_ENEMY_PLAYER'] }],
        },
      ],
    });

    const gd06019 = parseCardAbilities(corpus.get('GD06-019')!);
    expect(gd06019.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'DEPLOY_TOKEN',
          count: 1,
          rested: true,
          ap: 2,
          hp: 3,
          name: 'Turn X (Arms)',
          traits: ['Ghingnham Fleet', 'Long-Range Weapon'],
        },
        {
          action: 'DEPLOY_TOKEN',
          count: 1,
          rested: true,
          ap: 3,
          hp: 2,
          name: 'Turn X (Legs)',
          traits: ['Ghingnham Fleet', 'Long-Range Weapon'],
        },
      ],
    });
  });

  it('fails closed with DIAGNOSTIC nodes on unlowerable continuous, sentence, and trigger clauses', () => {
    const unlowerableCont = parseCardAbilities({
      cardNo: 'TST-CONT',
      effect: '【During Pair】Each player secretly writes a number.',
    });
    expect(unlowerableCont.errors.length).toBeGreaterThan(0);
    expect(unlowerableCont.abilities[0]).toMatchObject({ kind: 'DIAGNOSTIC', code: 'NO_LOWERING' });

    const unlowerableSent = parseCardAbilities({
      cardNo: 'TST-SENT',
      effect: '【Main】Swap the AP and HP of all cards in both players\' shield areas.',
    });
    expect(unlowerableSent.errors.length).toBeGreaterThan(0);
    expect(unlowerableSent.abilities[0]).toMatchObject({ kind: 'DIAGNOSTIC', code: 'NO_LOWERING' });

    const unlowerableTrig = parseCardAbilities({
      cardNo: 'TST-TRIG',
      effect: 'When the moon enters the seventh house, draw 1.',
    });
    expect(unlowerableTrig.errors.length).toBeGreaterThan(0);
    expect(unlowerableTrig.abilities[0]).toMatchObject({ kind: 'DIAGNOSTIC', code: 'NO_LOWERING' });
  });

  it('resolves all 8 corpus semantic mismatch families with zero filter counts, modalGroup, and Development exile', () => {
    // 1. Lv. sentence split & ST14-001
    for (const no of ['GD06-038', 'ST08-001', 'GD05-002']) {
      const ab = parseCardAbilities(corpus.get(no)!);
      expect(ab.errors).toEqual([]);
      expect(JSON.stringify(ab.abilities)).toContain('"lvRank"');
    }
    expect(parseCardAbilities(corpus.get('ST14-001')!).abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: { type: 'FREEZE_AURA' },
    });

    // 2. Development N & exile count
    for (const [no, count] of [
      ['EB01-010', 3],
      ['ST10-008', 2],
    ] as const) {
      const ab = parseCardAbilities(corpus.get(no)!);
      expect(ab.abilities[0]).toMatchObject({
        kind: 'EFFECT_CLAUSE',
        condition: { kind: 'DEVELOPMENT_EXILE', count },
        steps: [
          { action: 'EXILE', target: { owner: 'SELF', zone: 'TRASH', count } },
          { action: 'IF_PREVIOUS_SUCCEEDED' },
        ],
      });
    }

    // 3. Target continuity & dual choice (including GD04-071 self anaphora fix)
    expect(parseCardAbilities(corpus.get('GD04-071')!).abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [
            { owner: 'SELF', trait: 'Superpower Bloc', zone: 'TRASH', bindId: 't1' },
            { owner: 'SELF', trait: 'UN', zone: 'TRASH', bindId: 't2' },
          ],
        },
        { action: 'EXILE', target: { targetRef: 't1' } },
        { action: 'EXILE', target: { targetRef: 't2' } },
        {
          action: 'IF_PREVIOUS_SUCCEEDED',
          thenSteps: [
            { action: 'SET_ACTIVE', target: { owner: 'SELF', self: true, cardType: 'UNIT' } },
            { action: 'CANT_ATTACK', target: { owner: 'SELF', self: true, cardType: 'UNIT' } },
          ],
        },
      ],
    });
    for (const no of ['GD03-113', 'ST14-011', 'GD04-057', 'GD06-130', 'GD02-047', 'GD03-118', 'GD04-002', 'GD04-035']) {
      const ab = parseCardAbilities(corpus.get(no)!);
      expect(ab.errors).toEqual([]);
      expect(JSON.stringify(ab.abilities)).toContain('"CHOOSE_TARGETS"');
      expect(JSON.stringify(ab.abilities)).toContain('"targetRef"');
    }
    expect(parseCardAbilities(corpus.get('GD03-113')!).abilities[0]).toMatchObject({
      steps: [
        { action: 'CHOOSE_TARGETS', targets: [{ state: 'ACTIVE', bindId: 't1' }] },
        { action: 'REST', target: { state: 'ACTIVE', targetRef: 't1' } },
        { action: 'IF_PREVIOUS_SUCCEEDED' },
      ],
    });
    expect(parseCardAbilities(corpus.get('GD04-035')!).abilities[0]).toMatchObject({
      steps: [
        { action: 'CHOOSE_TARGETS' },
        { action: 'GRANT_CLAUSE', clause: { steps: [{ action: 'IF_CONDITION', condition: { kind: 'HAND_COUNT', max: 3 } }] } },
      ],
    });

    // 4. Conditions & sibling/lead guards
    expect(parseCardAbilities(corpus.get('GD03-117')!).abilities[0]).toMatchObject({
      steps: [
        { action: 'IF_CONDITION', condition: { kind: 'BOARD_CARD_COUNT', min: 1, max: 4 } },
        { action: 'IF_CONDITION', condition: { kind: 'BOARD_CARD_COUNT', min: 5 } },
      ],
    });
    expect(parseCardAbilities(corpus.get('GD04-049')!).abilities[0]).toMatchObject({
      condition: { kind: 'SELF_STATE', attackingTarget: 'ENEMY_PLAYER' },
    });
    expect(parseCardAbilities(corpus.get('ST12-009')!).abilities[0]).toMatchObject({
      condition: { kind: 'SHIELD_COUNT', owner: 'ANY', max: 3 },
    });
    expect(parseCardAbilities(corpus.get('GD03-020')!).abilities[1]).toMatchObject({
      condition: { kind: 'BOARD_CARD_COUNT', nameContains: 'Ad Balloon', min: 1 },
    });
    expect(parseCardAbilities(corpus.get('GD05-110')!).abilities[1]).toMatchObject({
      steps: [
        { action: 'CHOOSE_TARGETS' },
        { action: 'DEAL_DAMAGE' },
        { action: 'IF_CONDITION', condition: { kind: 'BOARD_CARD_COUNT', nameContains: 'Master Gundam', min: 1 } },
      ],
    });
    expect(parseCardAbilities(corpus.get('GD01-001')!).abilities[1]).toMatchObject({
      condition: { kind: 'BOARD_CARD_COUNT', min: 2, other: true },
    });
    expect(parseCardAbilities(corpus.get('GD05-041')!).abilities[0]).toMatchObject({
      condition: { kind: 'TURN_HISTORY', event: 'OPPONENT_DISCARDED_BY_EFFECT' },
    });
    expect(parseCardAbilities(corpus.get('GD05-046')!).abilities[0]).toMatchObject({
      steps: [
        { action: 'CHOOSE_TARGETS', targets: [{ owner: 'ENEMY', count: 1 }] },
        { action: 'IF_CONDITION', condition: { kind: 'HAND_COUNT', owner: 'ENEMY', min: 4 }, thenSteps: [{ action: 'DISCARD', count: 1, targetOwner: 'ENEMY' }] },
      ],
    });
    expect(parseCardAbilities(corpus.get('ST02-016')!).abilities[1]).toMatchObject({
      steps: [
        { action: 'ADD_SHIELD_TO_HAND' },
        { action: 'IF_CONDITION' },
        { action: 'IF_CONDITION', condition: { kind: 'ALL_OF', conditions: [{ kind: 'IS_YOUR_TURN' }, { kind: 'TRASH_COUNT_AT_LEAST', count: 1, nameContains: 'Corsica Base' }] } },
      ],
    });

    // 5. Selectors, disjunctions & filter-role purity
    expect(JSON.stringify(parseCardAbilities(corpus.get('GD05-088')!).abilities[1])).toContain('"anyOf"');
    expect(JSON.stringify(parseCardAbilities(corpus.get('GD05-026')!).abilities[0])).toContain('"anyNames"');
    expect(JSON.stringify(parseCardAbilities(corpus.get('GD02-088')!).abilities[1])).toContain('"anyOf"');
    expect(JSON.stringify(parseCardAbilities(corpus.get('GD06-018')!).abilities[0])).toContain('"anyOf"');
    expect(parseCardAbilities(corpus.get('GD02-011')!).abilities[0]).toMatchObject({
      steps: [{ action: 'CHOOSE_TARGETS', targets: [{ cardTypes: ['BASE', 'SHIELD'] }] }, { action: 'DEAL_DAMAGE' }],
    });
    expect(parseCardAbilities(corpus.get('GD03-110')!).abilities[0]).toMatchObject({
      steps: [{ action: 'CHOOSE_TARGETS', targets: [{ cardType: 'PILOT', paired: true }] }, { action: 'DESTROY' }],
    });
    expect(parseCardAbilities(corpus.get('GD04-001')!).abilities[0]).toMatchObject({
      steps: [{ action: 'BOUNCE', target: { cardType: 'PILOT', paired: true, color: 'Blue' } }],
    });
    expect(parseCardAbilities(corpus.get('GD05-050')!).abilities[0]).toMatchObject({
      triggerEvent: { targetFilter: { paired: 'NONE', lvMax: 4 } },
    });
    expect(parseCardAbilities(corpus.get('GD05-086')!).abilities[1]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: { type: 'REDIRECT_ATTACK_TARGET', rule: 'MUST_ATTACK_TARGET', attackerFilter: { linked: false } },
    });

    // 6. Triggers & reactive events
    expect(parseCardAbilities(corpus.get('GD01-046')!).abilities[1]).toMatchObject({ timings: ['DURING_PAIR', 'WHEN_SUPPORT'] });
    expect(parseCardAbilities(corpus.get('GD03-098')!).abilities[1]).toMatchObject({ timings: ['DURING_LINK', 'WHEN_SET_ACTIVE'] });
    expect(parseCardAbilities(corpus.get('GD03-001')!).abilities[0]).toMatchObject({
      steps: [{ action: 'CHOOSE_TARGETS' }, { action: 'DEAL_DAMAGE' }, { action: 'GRANT_CLAUSE', clause: { timings: ['WHEN_UNIT_DESTROYED'] } }],
    });
    expect(parseCardAbilities(corpus.get('GD03-002')!).abilities[0]).toMatchObject({
      triggerEvent: { kind: 'ATTACK', actor: 'FRIENDLY', actorFilter: { keyword: 'Repair', other: true } },
    });
    expect(parseCardAbilities(corpus.get('GD04-042')!).abilities[0]).toMatchObject({
      triggerEvent: { kind: 'WHEN_DESTROY_BY_BATTLE', actor: 'FRIENDLY', targetKind: 'SHIELD' },
    });
    expect(parseCardAbilities(corpus.get('GD06-033')!).abilities[0]).toMatchObject({
      triggerEvent: { kind: 'WHEN_DEAL_DAMAGE', actor: 'FRIENDLY', actorFilter: { trait: 'AEUG' } },
    });
    expect(parseCardAbilities(corpus.get('GD06-086')!).abilities[0]).toMatchObject({ timings: ['WHEN_PLAYING'] });
    expect(parseCardAbilities(corpus.get('GD06-100')!).abilities[0]).toMatchObject({ timings: ['WHEN_PLAYING'] });

    // 7. Continuous splits, scaling, redirects, tokens, costs, replacements & GD04-067 Support guard
    expect(parseCardAbilities(corpus.get('GD01-076')!).abilities).toHaveLength(2);
    expect(parseCardAbilities(corpus.get('GD01-081')!).abilities).toHaveLength(2);
    expect(parseCardAbilities(corpus.get('GD01-070')!).abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      activeIn: 'HAND',
      modifier: { type: 'COST_REDUCTION', amount: 2 },
    });
    expect(parseCardAbilities(corpus.get('GD04-075')!).abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      activeIn: 'HAND',
      modifier: { type: 'COST_REDUCTION', amount: 1 },
    });
    expect(parseCardAbilities(corpus.get('GD03-085')!).abilities[1]).toMatchObject({
      steps: [{ action: 'COST_REDUCTION', exactCost: 0 }],
    });
    expect(parseCardAbilities(corpus.get('GD05-030')!).abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: { type: 'CAN_ATTACK_DEPLOY_TURN' },
    });
    expect(parseCardAbilities(corpus.get('GD03-033')!).abilities[1]).toMatchObject({
      steps: [{ action: 'CHOOSE_TARGETS' }, { action: 'DEAL_DAMAGE', scaleBy: { metric: 'SELF_AP', divisor: 4 } }],
    });
    expect(parseCardAbilities(corpus.get('GD03-071')!).abilities[0]).toMatchObject({
      steps: [{ action: 'CHOOSE_TARGETS' }, { action: 'MODIFY_AP', delta: -1, scaleBy: { metric: 'TRASH_COUNT' } }],
    });
    expect(parseCardAbilities(corpus.get('GD03-019')!).abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: { type: 'REDIRECT_ATTACK_TARGET', rule: 'MUST_ATTACK_TARGET' },
    });
    expect(parseCardAbilities(corpus.get('GD03-081')!).abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      condition: { kind: 'TURN_HISTORY', event: 'FRIENDLY_UNIT_DEPLOYED' },
      modifier: { type: 'RESTRICTION', rule: 'ONLY_ATTACK_WHEN_DEPLOYED' },
    });
    expect(parseCardAbilities(corpus.get('ST10-001')!).abilities[0]).toMatchObject({
      steps: [{ action: 'SET_ACTIVE' }, { action: 'REDIRECT_ATTACK_TARGET', rule: 'CANT_CHOOSE_SAME_PLAYER' }],
    });
    expect(JSON.stringify(parseCardAbilities(corpus.get('GD06-105')!).abilities[0])).toContain('"tokenOptions"');
    expect(JSON.stringify(parseCardAbilities(corpus.get('GD06-021')!).abilities[0])).toContain('"cloneTarget"');
    expect(parseCardAbilities(corpus.get('GD03-079')!).abilities[0]).toMatchObject({ kind: 'REPLACEMENT_EFFECT', interceptedTarget: { cardType: 'BASE' } });
    expect(parseCardAbilities(corpus.get('GD05-124')!).abilities[2]).toMatchObject({ kind: 'REPLACEMENT_EFFECT', interceptedTarget: { cardType: 'UNIT' } });
    expect(parseCardAbilities(corpus.get('GD01-023')!).abilities[0]).toMatchObject({ cost: { discardCount: 1, discardFilter: { cardType: 'UNIT' } } });
    const gd04067 = parseCardAbilities(corpus.get('GD04-067')!);
    expect(gd04067.keywords).toEqual([]);
    expect(gd04067.abilities[0]).toMatchObject({ cost: { resourceCost: 1 } });
    expect((gd04067.abilities[0] as { cost?: { restSelf?: boolean } }).cost?.restSelf).toBeUndefined();

    // 8. Modal command modalGroup across all 5 modal commands
    for (const no of ['GD05-102', 'GD05-106', 'GD06-114', 'ST12-015', 'ST14-013']) {
      const ab = parseCardAbilities(corpus.get(no)!);
      const modalClauses = ab.abilities.filter((a) => a.kind === 'EFFECT_CLAUSE' && a.modalGroup);
      expect(modalClauses.length).toBe(2);
    }

    // Corpus-wide filter-role purity & zero empty branches
    const filterRoles = new Set(['sourceFilter', 'attackerFilter', 'defenderFilter', 'actorFilter', 'targetFilter', 'pilotFilter']);
    const visit = (node: unknown, key: string, cardNo: string) => {
      if (Array.isArray(node)) {
        for (const item of node) visit(item, key, cardNo);
        return;
      }
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      if (filterRoles.has(key) && obj.count !== undefined) {
        throw new Error(`Filter selector ${cardNo}.${key} unexpectedly has count=${String(obj.count)}`);
      }
      if (obj.kind === 'SELF_STATE' && Object.keys(obj).length === 1) {
        throw new Error(`Empty SELF_STATE on ${cardNo}`);
      }
      for (const [k, v] of Object.entries(obj)) visit(v, k, cardNo);
    };
    for (const card of corpus.values()) {
      const parsed = parseCardAbilities(card);
      visit(parsed.abilities, '', card.cardNo);
    }
  });
});
