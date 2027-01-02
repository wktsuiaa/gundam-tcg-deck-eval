import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint } from '@/types/gundam';
import { getAbilitySteps, parseCardAbilities, type AbilityAst } from '@/lib/cfg-parser';
import {
  compileCardEffect,
  evaluateCardPairSynergy,
  evaluateCardPrerequisitesInDeck,
  evaluateEffectStyleRules,
  evaluatePrerequisiteOdds,
  extractEffectPrerequisites,
  formatPrerequisiteLabel,
  getEffectSetPrefix,
  matchesEffectPrerequisite,
  type CompiledCardEffect,
  type EffectShardFile,
  type EffectStep,
} from '@/lib/effect-parser';

function loadCorpus(): Map<string, GundamCardPrint> {
  const dir = path.join(process.cwd(), 'data', 'collections');
  const byCardNo = new Map<string, GundamCardPrint>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const card of (raw.cards ?? []) as GundamCardPrint[]) {
      if (!card.isParallel && !byCardNo.has(card.cardNo)) {
        byCardNo.set(card.cardNo, card);
      }
    }
  }
  return byCardNo;
}

describe('Seam 1: Schema v2 CST Lowering & Compiler Pipeline', () => {
  const corpus = loadCorpus();

  it('parses ST09-006 Sword Impulse Gundam with trash-deploy gate and Lv<=3 destroy target', () => {
    const parsed = parseCardAbilities(corpus.get('ST09-006')!);

    expect(parsed.keywords).toEqual([]);
    expect(parsed.abilities).toHaveLength(1);
    expect(parsed.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['DEPLOY'],
      condition: { kind: 'DEPLOYED_FROM_ZONE', zone: 'trash' },
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMax: 3, bindId: 't1' }],
        },
        {
          action: 'DESTROY',
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, lvMax: 3, targetRef: 't1' },
        },
      ],
    });
  });

  it('parses ST09-001 Impulse Gundam Activate-Main cost and Lv.4+ Impulse trash deploy', () => {
    const parsed = parseCardAbilities(corpus.get('ST09-001')!);

    expect(parsed.abilities).toHaveLength(1);
    expect(parsed.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['ACTIVATE_MAIN'],
      cost: { resourceCost: 2, returnSelfToDeckBottom: true },
      steps: [
        {
          action: 'DEPLOY_FROM_TRASH',
          free: true,
          target: {
            owner: 'SELF',
            cardType: 'UNIT',
            count: 1,
            lvMin: 4,
            nameContains: 'Impulse Gundam',
          },
        },
      ],
    });
  });

  it('parses ST09-003 Saviour Gundam <Breach 3> and symmetrical AoE damage', () => {
    const parsed = parseCardAbilities(corpus.get('ST09-003')!);

    expect(parsed.keywords).toEqual([{ name: 'Breach', value: 3 }]);
    expect(parsed.abilities).toHaveLength(1);
    expect(parsed.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['WHEN_LINKED'],
      condition: { kind: 'TRASH_COUNT_AT_LEAST', count: 5, color: 'Purple' },
      steps: [
        {
          action: 'DEAL_DAMAGE',
          amount: 2,
          target: { owner: 'ANY', cardType: 'UNIT', count: 'ALL', apMax: 5 },
        },
      ],
    });
  });

  it('parses ST09-004 Freedom Gundam <Blocker> and conditional <Suppression> with Base check', () => {
    const parsed = parseCardAbilities(corpus.get('ST09-004')!);

    expect(parsed.keywords).toEqual([{ name: 'Blocker', value: null }]);
    expect(parsed.abilities).toHaveLength(1);
    expect(parsed.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      condition: { kind: 'FRIENDLY_BASE_IN_PLAY' },
      modifier: {
        type: 'GRANT_KEYWORD',
        keyword: { name: 'Suppression', value: null },
        target: { owner: 'SELF', self: true },
      },
    });
  });

  it('separates 【Burst】Add this card to your hand from 【Attack】AP-2 on ST04-010 Kira Yamato', () => {
    const parsed = parseCardAbilities(corpus.get('ST04-010')!);

    expect(parsed.abilities).toHaveLength(2);
    expect(parsed.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['BURST'],
      steps: [{ action: 'ADD_SELF_TO_HAND' }],
    });
    expect(parsed.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['ATTACK'],
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, bindId: 't1' }],
        },
        {
          action: 'MODIFY_AP',
          delta: -2,
          duration: 'THIS_BATTLE',
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, targetRef: 't1' },
        },
      ],
    });
  });

  it('handles GD01-054 continuous AP-threshold keyword and GD06-050 conditional multi-target upgrade', () => {
    const duel = parseCardAbilities(corpus.get('GD01-054')!);
    expect(duel.abilities).toHaveLength(1);
    expect(duel.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      condition: { kind: 'SELF_AP_AT_LEAST', minAp: 5 },
      modifier: { type: 'GRANT_KEYWORD', keyword: { name: 'Breach', value: 3 } },
    });

    const legend = parseCardAbilities(corpus.get('GD06-050')!);
    const deployClause = legend.abilities.find((a) => a.kind === 'EFFECT_CLAUSE' && a.timings.includes('DEPLOY'));
    expect(deployClause).toBeDefined();
    if (deployClause?.kind === 'EFFECT_CLAUSE') {
      expect(deployClause.steps.some((s) => s.action === 'DESTROY')).toBe(true);
    }
  });

  it('parses GD05-112 and GD05-113 self-pairing as PAIR_SELF_FROM_TRASH with (MF) Effect Prerequisite and primaryClause=true', () => {
    const gd112 = corpus.get('GD05-112')!;
    const parsed112 = parseCardAbilities(gd112);
    expect(parsed112.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'MF', excludeKeyword: 'Breach', bindId: 't1' }],
        },
        {
          action: 'GRANT_KEYWORD',
          keyword: { name: 'Breach', value: 3 },
          duration: 'THIS_TURN',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'MF', excludeKeyword: 'Breach', targetRef: 't1' },
        },
        {
          action: 'PAIR_SELF_FROM_TRASH',
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'MF', zone: 'BATTLE_AREA' },
        },
      ],
    });

    const prereq112 = extractEffectPrerequisites(gd112);
    expect(
      prereq112.some(
        (p) => p.kind === 'TEAMMATE_FILTER' && p.filter?.traits?.includes('MF') && p.primaryClause && p.minHits === 1
      )
    ).toBe(true);

    const prereq121 = extractEffectPrerequisites(corpus.get('GD05-121')!);
    expect(
      prereq121.some((p) => p.kind === 'TEAMMATE_FILTER' && p.filter?.traits?.includes('MF') && !p.primaryClause)
    ).toBe(true);

    const prereq4116 = extractEffectPrerequisites(corpus.get('GD04-116')!);
    expect(
      prereq4116.some(
        (p) => p.kind === 'TEAMMATE_FILTER' && p.filter?.traits?.includes('Minerva Squad') && p.minHits === 2
      )
    ).toBe(true);
  });

  it('parses GD06-001, GD06-002, GD06-003, and GD06-009 with exact triggers, conditions, and 1 HP selector', () => {
    const gd001 = parseCardAbilities(corpus.get('GD06-001')!);
    expect(gd001.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['WHEN_ATTACKED'],
      oncePerTurn: true,
      triggerEvent: { kind: 'WHEN_ATTACKED', actor: 'SELF' },
      steps: [{ action: 'DRAW', count: 1 }],
    });

    const gd002 = parseCardAbilities(corpus.get('GD06-002')!);
    expect(gd002.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['WHEN_DESTROY_BY_BATTLE'],
      oncePerTurn: true,
      triggerEvent: {
        kind: 'WHEN_DESTROY_BY_BATTLE',
        actor: 'SELF',
        targetKind: 'ANY_ENEMY_CARD',
        damageType: 'BATTLE',
      },
      condition: { kind: 'IS_YOUR_TURN' },
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'Orb', bindId: 't1' }],
        },
        {
          action: 'RECOVER_HP',
          amount: 3,
          target: { owner: 'SELF', cardType: 'UNIT', count: 1, trait: 'Orb', targetRef: 't1' },
        },
      ],
    });
    expect(gd002.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      steps: [
        { action: 'EXILE', target: { owner: 'SELF', cardType: 'UNIT', count: 3, zone: 'TRASH' } },
        {
          action: 'IF_PREVIOUS_SUCCEEDED',
          thenSteps: [
            {
              action: 'CHOOSE_TARGETS',
              targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, state: 'ACTIVE', bindId: 't2' }],
            },
            {
              action: 'BOUNCE',
              target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, state: 'ACTIVE', targetRef: 't2' },
            },
          ],
        },
      ],
    });

    const gd003 = parseCardAbilities(corpus.get('GD06-003')!);
    expect(gd003.abilities[0]).toMatchObject({
      kind: 'CONTINUOUS_MODIFIER',
      modifier: {
        type: 'MODIFY_STAT',
        stat: 'AP',
        delta: 1,
        scaleBy: { metric: 'HAND_COUNT', owner: 'SELF' },
        target: { owner: 'SELF', self: true, cardType: 'UNIT' },
      },
    });
    expect(gd003.abilities[1]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['ATTACK'],
      condition: {
        kind: 'ALL_OF',
        conditions: [
          { kind: 'BOARD_CARD_COUNT', owner: 'SELF', cardType: 'UNIT', min: 1, other: true, traits: ['Alphacide'] },
          { kind: 'HAND_COUNT', owner: 'SELF', max: 5 },
        ],
      },
      steps: [{ action: 'DRAW', count: 1 }],
    });

    const gd009 = parseCardAbilities(corpus.get('GD06-009')!);
    expect(gd009.abilities[0]).toMatchObject({
      kind: 'EFFECT_CLAUSE',
      timings: ['DEPLOY'],
      steps: [
        {
          action: 'CHOOSE_TARGETS',
          targets: [{ owner: 'ENEMY', cardType: 'UNIT', count: 1, hpMin: 1, hpMax: 1, bindId: 't1' }],
          optional: true,
        },
        {
          action: 'BOUNCE',
          target: { owner: 'ENEMY', cardType: 'UNIT', count: 1, hpMin: 1, hpMax: 1, targetRef: 't1' },
        },
      ],
    });
  });

  it('extracts structured linkRequirement, GRANT_PILOT_MODE, NAME_ALIAS, and secondary LINK prerequisites', () => {
    const st09003 = compileCardEffect(corpus.get('ST09-003')!);
    expect(st09003.abilities[0]?.kind === 'EFFECT_CLAUSE' ? st09003.abilities[0].linkRequirement : undefined).toEqual({
      role: 'UNIT_REQUIRES_PILOT',
      names: ['Athrun Zala'],
      traits: [],
      raw: '[Athrun Zala]',
    });
    expect(
      st09003.prerequisites.some((p) => p.kind === 'LINK' && p.cardType === 'PILOT' && p.names?.includes('Athrun Zala') && !p.primaryClause)
    ).toBe(true);

    const gd01088 = compileCardEffect(corpus.get('GD01-088')!);
    const linkClause = gd01088.abilities.find((c) => c.kind === 'EFFECT_CLAUSE' && c.timings.includes('WHEN_LINKED'));
    expect(linkClause?.kind === 'EFFECT_CLAUSE' ? linkClause.linkRequirement : undefined).toMatchObject({
      role: 'PILOT_MATCHING_UNIT',
      names: ['Banagher Links'],
    });
    expect(
      gd01088.prerequisites.some((p) => p.kind === 'LINK' && p.cardType === 'UNIT' && p.names?.includes('Banagher Links') && !p.primaryClause)
    ).toBe(true);

    const eb01076 = compileCardEffect(corpus.get('EB01-076')!);
    expect(
      eb01076.abilities.some((a) => a.kind === 'CONTINUOUS_MODIFIER' && a.modifier.type === 'GRANT_PILOT_MODE' && a.modifier.pilotName === 'Lowe Guele')
    ).toBe(true);

    const gd02098 = compileCardEffect(corpus.get('GD02-098')!);
    expect(
      gd02098.abilities.some((a) => a.kind === 'CONTINUOUS_MODIFIER' && a.modifier.type === 'NAME_ALIAS' && a.modifier.alias === 'Char Aznable')
    ).toBe(true);
  });

  it('recursively audits all AbilityAst nodes with 0 DIAGNOSTICs, 0 banned raw fields, 0 reminder leaks, and 100% link coverage', () => {
    let totalAbilities = 0;
    let diagnostics = 0;
    let bannedFields = 0;
    let missingLinkReq = 0;
    let missingHpExact = 0;
    let reminderLeaks = 0;

    const visitSteps = (steps: EffectStep[]) => {
      for (const s of steps) {
        const rec = s as Record<string, unknown>;
        if ('summary' in rec) bannedFields++;
        if (s.action === 'IF_CONDITION') {
          visitSteps(s.thenSteps);
          if (s.elseSteps) visitSteps(s.elseSteps);
        } else if (s.action === 'IF_PREVIOUS_SUCCEEDED') {
          visitSteps(s.thenSteps);
        } else if (s.action === 'GRANT_CLAUSE') {
          if ((s.clause.timings.includes('WHEN_LINKED') || s.clause.timings.includes('DURING_LINK')) && !s.clause.linkRequirement) {
            missingLinkReq++;
          }
          visitSteps(s.clause.steps);
        }
      }
    };

    const visitAbility = (ab: AbilityAst) => {
      totalAbilities++;
      const rec = ab as unknown as Record<string, unknown>;
      if ('insteadUpgrade' in rec || 'replacementSummary' in rec || 'unparsedResidual' in rec) {
        bannedFields++;
      }
      if (ab.kind === 'DIAGNOSTIC') {
        diagnostics++;
        return;
      }
      if (ab.kind === 'EFFECT_CLAUSE') {
        if ((ab.timings.includes('WHEN_LINKED') || ab.timings.includes('DURING_LINK')) && !ab.linkRequirement) {
          missingLinkReq++;
        }
        visitSteps(ab.steps);
      } else if (ab.kind === 'REPLACEMENT_EFFECT') {
        if (ab.steps) visitSteps(ab.steps);
        if (ab.outcome.steps) visitSteps(ab.outcome.steps);
      } else if (ab.kind === 'CUSTOM_HOOK') {
        visitSteps(ab.steps);
      } else if (ab.kind === 'CONTINUOUS_MODIFIER') {
        const modRec = ab.modifier as Record<string, unknown>;
        if (modRec.type === 'STATIC_PERMISSION' || 'summary' in modRec) bannedFields++;
      }

      if (/with \d+ HP\b(?!\s+or)/i.test(ab.raw) && !JSON.stringify(ab).includes('hpMin')) {
        missingHpExact++;
      }
      const abText = JSON.stringify(ab);
      if (abText.includes('change the attack target') || abText.includes('first card in that opponent')) {
        reminderLeaks++;
      }
    };

    for (const card of corpus.values()) {
      const compiled = compileCardEffect(card);
      expect('clauses' in compiled).toBe(false);
      for (const ab of compiled.abilities) {
        visitAbility(ab);
      }
    }

    expect(reminderLeaks).toBe(0);
    expect(totalAbilities).toBeGreaterThan(1000);
    expect(diagnostics).toBe(0);
    expect(bannedFields).toBe(0);
    expect(missingLinkReq).toBe(0);
    expect(missingHpExact).toBe(0);
  });

  it('keeps pre-compiled Effect Shards under data/effects/ complete and in sync with data/collections/ (schemaVersion 3)', () => {
    const effectsDir = path.join(process.cwd(), 'data', 'effects');
    const compiledByNo = new Map<string, CompiledCardEffect>();
    for (const file of fs.readdirSync(effectsDir).filter((f) => f.endsWith('.json')).sort()) {
      const shard = JSON.parse(fs.readFileSync(path.join(effectsDir, file), 'utf8')) as EffectShardFile;
      expect(shard.schemaVersion).toBe(3);
      expect(shard.cardCount).toBe(Object.keys(shard.effects).length);
      for (const [cardNo, eff] of Object.entries(shard.effects)) {
        expect(getEffectSetPrefix(cardNo)).toBe(shard.setPrefix);
        compiledByNo.set(cardNo, eff);
      }
    }

    for (const [cardNo, card] of corpus.entries()) {
      expect(compiledByNo.get(cardNo)).toEqual(compileCardEffect(card));
    }
  });

  it('classifies synergy channels accurately across AST structures and stores effectStyles on CompiledCardEffect', () => {
    const st14011 = compileCardEffect(corpus.get('ST14-011')!);
    expect(st14011.synergy.enables).toContain('AP_REDUCTION');
    expect(st14011.synergy.requires).toContain('RESTED_ENEMY_TARGET');
    expect(st14011.synergy.enables).not.toContain('AP_THRESHOLD_5');

    const st14012 = compileCardEffect(corpus.get('ST14-012')!);
    expect(st14012.synergy.requires).toContain('AP_REDUCTION');
    expect(st14012.synergy.enables).not.toContain('AP_THRESHOLD_5');

    const st14015 = compileCardEffect(corpus.get('ST14-015')!);
    expect(st14015.synergy.enables).toEqual(expect.arrayContaining(['RESOURCE_RAMP', 'PLAYER_LV_UP']));
    expect(st14015.synergy.requires).toEqual([]);
    expect(st14015.effectStyles).toContain('Ramp & Cost');

    const st14009 = compileCardEffect(corpus.get('ST14-009')!);
    expect(st14009.synergy.enables).toContain('RESOURCE_RAMP');
    expect(st14009.synergy.enables).not.toContain('PLAYER_LV_UP');

    const gd02026 = compileCardEffect(corpus.get('GD02-026')!);
    expect(gd02026.synergy.requires).toContain('PLAYER_LV_UP');

    const gd04085 = compileCardEffect(corpus.get('GD04-085')!);
    expect(gd04085.synergy.requires).toContain('RESOURCE_RAMP');

    // Q1 false-positive fixes: enemy trash, max:0 EX check, COST_REDUCTION, enemy discard
    const gd05037 = compileCardEffect(corpus.get('GD05-037')!);
    const gd05091 = compileCardEffect(corpus.get('GD05-091')!);
    expect(gd05037.synergy.requires).not.toContain('TRASH_COUNT_FUEL');
    expect(gd05091.synergy.requires).not.toContain('TRASH_COUNT_FUEL');

    const gd04086 = compileCardEffect(corpus.get('GD04-086')!);
    expect(gd04086.synergy.requires).not.toContain('RESOURCE_RAMP');

    const eb01039 = compileCardEffect(corpus.get('EB01-039')!);
    expect(eb01039.synergy.enables).not.toContain('RESOURCE_RAMP');
    expect(eb01039.synergy.enables).not.toContain('AP_THRESHOLD_5');
    expect(eb01039.effectStyles).toContain('Ramp & Cost');

    const enemyDiscard = compileCardEffect({
      cardNo: 'TST-EDISC',
      printId: 'TST-EDISC',
      name: 'Enemy Discard Probe',
      type: 'COMMAND',
      color: 'Purple',
      ap: null,
      effect: '【Main】Your opponent discards 1 card.',
    });
    expect(enemyDiscard.synergy.enables).not.toContain('TRASH_COUNT_FUEL');
    expect(enemyDiscard.effectStyles).toContain('Rest & Disrupt');
    expect(enemyDiscard.effectStyles).not.toContain('Trash Fuel');

    // Q2 AST coverage expansion: ab.cost, scaleBy/perTarget, trash-consuming steps (excluding ADD_FROM_TRASH_TO_HAND)
    const gd01023 = compileCardEffect(corpus.get('GD01-023')!);
    expect(gd01023.synergy.enables).toContain('TRASH_COUNT_FUEL');

    const eb01001 = compileCardEffect(corpus.get('EB01-001')!);
    expect(eb01001.synergy.requires).toContain('TRASH_COUNT_FUEL');

    const gd04057 = compileCardEffect(corpus.get('GD04-057')!);
    const gd04075 = compileCardEffect(corpus.get('GD04-075')!);
    expect(gd04057.synergy.requires).toContain('TRASH_COUNT_FUEL');
    expect(gd04075.synergy.requires).toContain('TRASH_COUNT_FUEL');
    expect(gd04075.synergy.enables).not.toContain('RESOURCE_RAMP');

    const trashRecoveryOnly = compileCardEffect({
      cardNo: 'TST-REC',
      printId: 'TST-REC',
      name: 'Trash Recovery Probe',
      type: 'COMMAND',
      color: 'Purple',
      ap: null,
      effect: '【Main】Choose 1 Unit card in your trash. Add it to your hand.',
    });
    expect(trashRecoveryOnly.synergy.requires).not.toContain('TRASH_COUNT_FUEL');

    // Q3a SELF_DAMAGE enabler & payoffs (excluding enemy effect damage)
    const st05001 = compileCardEffect(corpus.get('ST05-001')!);
    expect(st05001.synergy.enables).toContain('SELF_DAMAGE');
    expect(st05001.synergy.requires).toContain('SELF_DAMAGE');

    const gd02054 = compileCardEffect(corpus.get('GD02-054')!);
    expect(gd02054.synergy.requires).toContain('SELF_DAMAGE');

    const gd03053 = compileCardEffect(corpus.get('GD03-053')!);
    expect(gd03053.synergy.requires).toContain('SELF_DAMAGE');

    const gd02010 = compileCardEffect(corpus.get('GD02-010')!);
    expect(gd02010.synergy.requires).not.toContain('SELF_DAMAGE');

    // Q3b & Q5 Resource activation classified under Ramp & Cost Effect Style
    const st01011 = compileCardEffect(corpus.get('ST01-011')!);
    expect(st01011.effectStyles).toContain('Ramp & Cost');
  });

  it('preserves additionalRules, COST_REDUCTION.target, and CAN_ATTACK_DEPLOY_TURN in getAbilitySteps', () => {
    const prohibitionAbility: AbilityAst = {
      kind: 'CONTINUOUS_MODIFIER',
      clauseIndex: 0,
      raw: 'Cannot attack or be chosen.',
      layer: 4,
      activeIn: 'BATTLE_AREA',
      modifier: {
        type: 'PROHIBITION',
        rule: 'CANT_ATTACK',
        additionalRules: ['CANT_BE_CHOSEN', 'CANT_REDUCE_AP'],
        target: { owner: 'SELF', self: true, cardType: 'UNIT' },
      },
    };
    expect(getAbilitySteps(prohibitionAbility)).toEqual([
      { action: 'CANT_ATTACK', duration: undefined, target: { owner: 'SELF', self: true, cardType: 'UNIT' } },
      { action: 'RESTRICTION', rule: 'CANT_BE_CHOSEN', target: { owner: 'SELF', self: true, cardType: 'UNIT' }, duration: undefined },
      { action: 'RESTRICTION', rule: 'CANT_REDUCE_AP', target: { owner: 'SELF', self: true, cardType: 'UNIT' }, duration: undefined },
    ]);

    const costRedTarget = { owner: 'SELF' as const, cardType: 'COMMAND' as const, trait: 'UN', zone: 'HAND' as const };
    const costReductionAbility: AbilityAst = {
      kind: 'CONTINUOUS_MODIFIER',
      clauseIndex: 1,
      raw: 'Reduce cost of (UN) Commands in hand by 1.',
      layer: 3,
      activeIn: 'HAND',
      modifier: {
        type: 'COST_REDUCTION',
        amount: 1,
        target: costRedTarget,
      },
    };
    expect(getAbilitySteps(costReductionAbility)).toEqual([
      { action: 'COST_REDUCTION', amount: 1, zone: 'HAND', target: costRedTarget },
    ]);

    const deployAttackAbility: AbilityAst = {
      kind: 'CONTINUOUS_MODIFIER',
      clauseIndex: 2,
      raw: 'Can attack enemy Units on deploy turn.',
      layer: 2,
      activeIn: 'BATTLE_AREA',
      duration: 'THIS_TURN',
      modifier: {
        type: 'CAN_ATTACK_DEPLOY_TURN',
        target: { owner: 'SELF', self: true },
        defenderFilter: { owner: 'ENEMY', cardType: 'UNIT', state: 'RESTED' },
      },
    };
    expect(getAbilitySteps(deployAttackAbility)).toEqual([
      {
        action: 'CAN_ATTACK_DEPLOY_TURN',
        target: { owner: 'SELF', self: true },
        defenderFilter: { owner: 'ENEMY', cardType: 'UNIT', state: 'RESTED' },
        duration: 'THIS_TURN',
      },
    ]);

    // Self-drawback prohibitions do not falsely add Damage Shield Effect Style
    expect(compileCardEffect(corpus.get('GD02-018')!).effectStyles).toEqual([]);
  });

  it('extracts discardFilter/self-discount prerequisites and board-condition synergy channels accurately', () => {
    const prereq023 = extractEffectPrerequisites(corpus.get('GD01-023')!);
    expect(
      prereq023.some(
        (p) => p.kind === 'TEAMMATE_FILTER' && p.filter?.cardType === 'UNIT' && p.filter.traits?.includes('Zeon')
      )
    ).toBe(true);
    expect(
      prereq023.some(
        (p) =>
          p.kind === 'TEAMMATE_FILTER' &&
          p.filter?.cardType === 'PILOT' &&
          p.filter.traits?.includes('Newtype') &&
          p.filter.lvMax === 3
      )
    ).toBe(true);

    const prereq075 = extractEffectPrerequisites(corpus.get('GD04-075')!);
    expect(prereq075).toHaveLength(1);
    expect(prereq075[0]).toMatchObject({
      kind: 'TEAMMATE_FILTER',
      filter: { traits: ['UN', 'Superpower Bloc'] },
      primaryClause: false,
    });

    const prereq070 = extractEffectPrerequisites(corpus.get('GD01-070')!);
    expect(prereq070.every((p) => !p.primaryClause)).toBe(true);

    const prereq016 = extractEffectPrerequisites(corpus.get('ST02-016')!);
    expect(
      prereq016.some((p) => p.kind === 'TEAMMATE_FILTER' && p.filter?.names?.includes('Corsica Base'))
    ).toBe(true);

    expect(compileCardEffect(corpus.get('GD01-098')!).synergy.requires).toContain('AP_REDUCTION');
    expect(compileCardEffect(corpus.get('GD05-067')!).synergy.requires).toContain('RESTED_ENEMY_TARGET');
    expect(compileCardEffect(corpus.get('GD06-037')!).synergy.requires).toContain('DAMAGED_ENEMY_TARGET');
  });
});

describe('ADR-0008 Declarative Effect Style, Composite Effect Prerequisite, Hypergeometric Odds, and 3-Tier Card Synergy Rulebook', () => {
  const corpus = loadCorpus();
  const hydrate = (cardNo: string): GundamCardPrint => {
    const raw = corpus.get(cardNo)!;
    return { ...raw, compiledEffect: compileCardEffect(raw) };
  };

  it('enforces all 7 Effect Style sorting rules across canonical corpus cards and emits RuleHit traces without storing prose in shards', () => {
    // 1. Enemy-owner gating + Setup/Self-Cost separation: GD05-049 vs GD05-052 Sazabi, GD01-005 Unicorn, GD02-058 Ryusei-Go
    const sazabi049 = hydrate('GD05-049');
    expect(sazabi049.compiledEffect!.effectStyles).toEqual(['Combat Keywords', 'Enemy Destroy', 'Self-Sacrifice']);

    const sazabi052 = hydrate('GD05-052');
    expect(sazabi052.compiledEffect!.effectStyles).toEqual(['Trash Payoff', 'Trash Fuel', 'Self-Sacrifice']);
    expect(sazabi052.compiledEffect!.effectStyles).not.toContain('Enemy Destroy');

    const unicorn005 = hydrate('GD01-005');
    expect(unicorn005.compiledEffect!.effectStyles).toEqual(['Pair Utility', 'Link Payoff', 'Trash Fuel', 'Death Trigger']);
    expect(unicorn005.compiledEffect!.effectStyles).not.toContain('Bounce & Deck');

    const ryuseiGo = hydrate('GD02-058');
    expect(ryuseiGo.compiledEffect!.effectStyles).toEqual(['Card Draw', 'Trash Fuel', 'Self-Damage']);
    expect(ryuseiGo.compiledEffect!.effectStyles).not.toContain('Direct Damage');

    // Previously untagged functional cards now earn accurate Effect Styles
    expect(hydrate('EB01-013').compiledEffect!.effectStyles).toEqual(['AP Boost']);
    expect(hydrate('GD01-016').compiledEffect!.effectStyles).toEqual(['Ramp & Cost']);

    // 2. Protective-only Damage Shield (self-downsides never earn Damage Shield)
    expect(hydrate('ST01-009').compiledEffect!.effectStyles).toEqual(['Blocker & Ready']);
    expect(hydrate('ST01-009').compiledEffect!.effectStyles).not.toContain('Damage Shield');
    expect(hydrate('GD02-018').compiledEffect!.effectStyles).toEqual([]);

    // 3. Friendly-only SET_ACTIVE routing
    expect(hydrate('GD01-069').compiledEffect!.effectStyles).toEqual(['Blocker & Ready']);
    expect(hydrate('GD01-069').compiledEffect!.effectStyles).not.toContain('Combat Mobility');
    expect(hydrate('GD02-069').compiledEffect!.effectStyles).toEqual(['Combat Mobility', 'Link Payoff']);
    expect(hydrate('GD02-069').compiledEffect!.effectStyles).not.toContain('Blocker & Ready');
    expect(hydrate('GD02-069').compiledEffect!.effectStyles).not.toContain('Rest & Disrupt');
    expect(hydrate('EB01-005').compiledEffect!.effectStyles).toEqual(['Card Draw']);
    expect(hydrate('EB01-005').compiledEffect!.effectStyles).not.toContain('Blocker & Ready');
    expect(hydrate('EB01-005').compiledEffect!.effectStyles).not.toContain('Combat Mobility');

    // 4. Mass "all Units" sweeper -> Direct Damage only (never Self-Damage)
    expect(hydrate('GD01-024').compiledEffect!.effectStyles).toEqual(['Direct Damage', 'Combat Keywords']);
    expect(hydrate('GD01-024').compiledEffect!.effectStyles).not.toContain('Self-Damage');

    // 5. LOOK_TOP destination routing: GD01-045 DEPLOY -> Token & Deploy (not Deck Search)
    expect(hydrate('GD01-045').compiledEffect!.effectStyles).toEqual(['Token & Deploy', 'Pair Utility']);
    expect(hydrate('GD01-045').compiledEffect!.effectStyles).not.toContain('Deck Search');

    // 6. DEPLOY_TOKEN owner === 'SELF' only: GD06-115 gets Token & Deploy for friendly Sazabi, ignores opponent Nu Gundam's <First Strike>
    expect(hydrate('GD06-115').compiledEffect!.effectStyles).toEqual(['Enemy Destroy', 'Token & Deploy']);
    expect(hydrate('GD06-115').compiledEffect!.effectStyles).not.toContain('Combat Keywords');

    // Opponent-only DEPLOY_TOKEN never earns Token & Deploy
    const opponentGiftOnly = evaluateEffectStyleRules({
      keywords: [],
      abilities: [
        {
          kind: 'EFFECT_CLAUSE',
          clauseIndex: 0,
          raw: 'Opponent deploys 1 token.',
          timings: ['MAIN'],
          oncePerTurn: false,
          steps: [{ action: 'DEPLOY_TOKEN', count: 1, ap: 2, hp: 2, owner: 'ENEMY' }],
        },
      ],
    });
    expect(opponentGiftOnly.styles).not.toContain('Token & Deploy');

    // 7. 【Burst】 indicator preserved on Burst-only cards alongside real Effect Style + RuleHit trace
    const gfredEval = evaluateEffectStyleRules(hydrate('GD03-048').compiledEffect!);
    expect(gfredEval.styles).toEqual(['Token & Deploy']);
    expect(gfredEval.burst).toEqual({ hasBurst: true, burstOnly: true });
    expect(gfredEval.hits).toHaveLength(1);
    expect(gfredEval.hits[0].ruleId).toBe('style:token-deploy');

    // Shards remain free of explanatory prose on prerequisites
    for (const prereq of hydrate('GD01-045').compiledEffect!.prerequisites) {
      expect('reason' in prereq).toBe(false);
    }
  });

  it('evaluates composite teammate filters and hard mechanical engines with 50-card hypergeometric Dead/Shaky/Reliable odds', () => {
    // GD01-045 Duel Gundam (Assault Shroud): composite (ZAFT) + UNIT + Lv.<=4 in top 3 cards
    const duel = hydrate('GD01-045');
    expect(duel.compiledEffect!.prerequisites).toEqual([
      {
        kind: 'TEAMMATE_FILTER',
        filter: { cardType: 'UNIT', traits: ['ZAFT'], lvMax: 4, zone: 'DECK' },
        drawWindow: 3,
        minHits: 1,
        primaryClause: true,
      },
    ]);
    const zaftHighLv = hydrate('GD06-050'); // Lv.7 ZAFT Unit — fails lvMax: 4
    const zaftLowLv = hydrate('ST09-006'); // Lv.4 ZAFT Unit — matches all composite fields
    const duelPrereq = duel.compiledEffect!.prerequisites[0];
    expect(matchesEffectPrerequisite(zaftHighLv, duelPrereq, duel)).toBe(false);
    expect(matchesEffectPrerequisite(zaftLowLv, duelPrereq, duel)).toBe(true);
    expect(formatPrerequisiteLabel(duelPrereq)).toBe('Requires Lv.<=4 (ZAFT) UNIT');

    const duelDead = evaluatePrerequisiteOdds(duel, duelPrereq, [{ card: zaftHighLv, qty: 16 }], 50);
    expect(duelDead.status).toBe('DEAD');
    expect(duelDead.hitPct).toBe(0);
    expect(duelDead.displayText).toBe('Dead · 0% (0 matches)');

    const duelShaky = evaluatePrerequisiteOdds(duel, duelPrereq, [{ card: zaftLowLv, qty: 8 }], 50);
    expect(duelShaky.status).toBe('SHAKY');
    expect(duelShaky.hitPct).toBe(41);
    expect(duelShaky.displayText).toBe('Shaky · 41% (8 matches)');

    const duelReliable = evaluatePrerequisiteOdds(duel, duelPrereq, [{ card: zaftLowLv, qty: 12 }], 50);
    expect(duelReliable.status).toBe('RELIABLE');
    expect(duelReliable.hitPct).toBe(57);
    expect(duelReliable.displayText).toBe('Reliable · 57% (12 matches)');

    // GD01-069 Strike Rouge: composite White + UNIT + <Blocker> checked on the SAME teammate
    const strikeRouge = hydrate('GD01-069');
    const rougePrereq = strikeRouge.compiledEffect!.prerequisites[0];
    expect(rougePrereq).toEqual({
      kind: 'TEAMMATE_FILTER',
      filter: { cardType: 'UNIT', color: 'White', keyword: 'Blocker', zone: 'BATTLE_AREA' },
      drawWindow: 9,
      minHits: 1,
      primaryClause: true,
    });
    const whitePilot = hydrate('GD05-097'); // White PILOT (no Blocker)
    const blueBlocker = [...corpus.values()]
      .map((c) => ({ ...c, compiledEffect: compileCardEffect(c) }))
      .find((c) => c.type === 'UNIT' && c.color === 'Blue' && c.compiledEffect.keywords.some((k) => k.name === 'Blocker'))!;
    const whiteBlocker = hydrate('ST01-009'); // White UNIT with <Blocker>

    const rougeMixDead = evaluateCardPrerequisitesInDeck(
      strikeRouge,
      [
        { card: whitePilot, qty: 8 },
        { card: blueBlocker, qty: 8 },
      ],
      50
    );
    expect(rougeMixDead.worstStatus).toBe('DEAD');
    expect(rougeMixDead.hasDeadPrimary).toBe(true);
    expect(rougeMixDead.primaryReliability).toBe(0);

    const rougeShaky = evaluateCardPrerequisitesInDeck(strikeRouge, [{ card: whiteBlocker, qty: 3 }], 50);
    expect(rougeShaky.worstStatus).toBe('SHAKY');
    expect(rougeShaky.items[0].baseWindow).toBe(8);
    expect(rougeShaky.items[0].effectiveWindow).toBe(8);
    expect(rougeShaky.items[0].playTurn).toBe(3);
    expect(rougeShaky.items[0].hitPct).toBe(41);

    const rougeReliable = evaluateCardPrerequisitesInDeck(strikeRouge, [{ card: whiteBlocker, qty: 4 }], 50);
    expect(rougeReliable.worstStatus).toBe('RELIABLE');
    expect(rougeReliable.items[0].hitPct).toBe(51);

    // Hard mechanical engine check: GD03-062 GX-Bit requires DEPLOY_FROM_TRASH
    const gxBit = hydrate('GD03-062');
    expect(gxBit.compiledEffect!.prerequisites).toContainEqual({
      kind: 'ENGINE',
      engine: 'DEPLOY_FROM_TRASH',
      drawWindow: 9,
      minHits: 1,
      primaryClause: true,
    });
    expect(evaluateCardPrerequisitesInDeck(gxBit, [{ card: whiteBlocker, qty: 12 }], 50).worstStatus).toBe('DEAD');
    expect(evaluateCardPrerequisitesInDeck(gxBit, [{ card: hydrate('ST09-001'), qty: 4 }], 50).worstStatus).toBe('RELIABLE');
  });

  it('evaluates 3-Tier Rule-Verified Card Synergy with exact Command Pilot timing, hard engines, and zero false edges', () => {
    // Red/White MF: exact 【Main】 vs 【Action】 paired Command Pilot timing
    const gundamRose = hydrate('GD05-044');
    const roseScreamer = hydrate('GD05-113'); // [George de Sand] Command Pilot with 【Main】
    const shadowGundam = hydrate('GD06-066'); // (Gundam Fighter) Unit re-firing 【Action】
    const sturmUndDrang = hydrate('GD06-119'); // (Gundam Fighter) Command Pilot with 【Action】

    const roseEdges = evaluateCardPairSynergy(roseScreamer, gundamRose);
    expect(roseEdges.some((e) => e.tier === 1 && e.kind === 'LINK_PAIR')).toBe(true);
    expect(roseEdges.some((e) => e.tier === 1 && e.kind === 'PAIRED_COMMAND_LOOP' && e.channel === 'PAIRED_COMMAND_MAIN')).toBe(true);

    // Rose Screamer (MAIN) does NOT trigger Shadow Gundam's 【Action】 loop, and Sturm und Drang (ACTION) does NOT loop with Gundam Rose
    const mismatchShadow = evaluateCardPairSynergy(roseScreamer, shadowGundam);
    expect(mismatchShadow.some((e) => e.kind === 'PAIRED_COMMAND_LOOP')).toBe(false);
    const mismatchRose = evaluateCardPairSynergy(sturmUndDrang, gundamRose);
    expect(mismatchRose.some((e) => e.kind === 'PAIRED_COMMAND_LOOP')).toBe(false);

    // Shadow Gundam + Sturm und Drang forms an exact Tier 1 【Action】 Command Pilot loop
    const shadowEdges = evaluateCardPairSynergy(sturmUndDrang, shadowGundam);
    expect(shadowEdges.some((e) => e.tier === 1 && e.kind === 'LINK_PAIR')).toBe(true);
    expect(shadowEdges.some((e) => e.tier === 1 && e.kind === 'PAIRED_COMMAND_LOOP' && e.channel === 'PAIRED_COMMAND_ACTION')).toBe(true);

    // Hard engine triggers: (Special Move) Commands -> Shining Gundam (Super Mode), Shining Gundam (Meikyo Shisui), Domon Kasshu
    const shiningSuper = hydrate('GD05-068');
    const shiningMeikyo = hydrate('GD06-071');
    const domon = hydrate('GD05-097');
    for (const payoff of [shiningSuper, shiningMeikyo, domon]) {
      const edges = evaluateCardPairSynergy(roseScreamer, payoff);
      expect(edges.some((e) => e.tier === 1 && e.kind === 'HARD_ENGINE' && e.channel === 'SPECIAL_MOVE_ENGINE')).toBe(true);
    }

    // Broad single-trait (MF) pool stays Tier 2 (never promoted to Tier 1 to avoid arrow flooding)
    const mfBroadEdges = evaluateCardPairSynergy(shiningMeikyo, roseScreamer);
    expect(mfBroadEdges.some((e) => e.tier === 2 && e.kind === 'BROAD_TRAIT_PREREQ')).toBe(true);
    expect(mfBroadEdges.some((e) => e.tier === 1 && e.kind === 'COMPOSITE_PREREQ')).toBe(false);

    // Hard engine trigger: Self-Damage (GD02-058 Ryusei-Go -> ST05-001 Barbatos)
    const selfDmgEdges = evaluateCardPairSynergy(hydrate('GD02-058'), hydrate('ST05-001'));
    expect(selfDmgEdges.some((e) => e.tier === 1 && e.kind === 'HARD_ENGINE' && e.channel === 'SELF_DAMAGE')).toBe(true);

    // Tier 2 Self-Sacrifice -> Death Trigger (GD05-049/052 Sazabi <-> GD05-053 Quess's Jagd Doga & GD05-129 Axis)
    const sazabi049 = hydrate('GD05-049');
    const sazabi052 = hydrate('GD05-052');
    const quessDoga = hydrate('GD05-053');
    const axis = hydrate('GD05-129');
    expect(
      evaluateCardPairSynergy(sazabi049, quessDoga).some(
        (e) => e.tier === 2 && e.channel === 'SELF_SACRIFICE_TRIGGER'
      )
    ).toBe(true);
    expect(
      evaluateCardPairSynergy(sazabi052, axis).some(
        (e) => e.tier === 2 && e.channel === 'SELF_SACRIFICE_TRIGGER'
      )
    ).toBe(true);

    // ZERO enemy-removal -> friendly 【Destroyed】 edges
    const enemyRemovalOnly: GundamCardPrint = {
      ...hydrate('GD06-115'),
      cardNo: 'TST-EREM',
      printId: 'TST-EREM',
      name: 'Enemy Removal Probe',
      traits: [],
      effect: '【Main】Choose 1 enemy Unit. Destroy it.',
      compiledEffect: compileCardEffect({
        cardNo: 'TST-EREM',
        printId: 'TST-EREM',
        name: 'Enemy Removal Probe',
        type: 'COMMAND',
        color: 'Purple',
        ap: null,
        effect: '【Main】Choose 1 enemy Unit. Destroy it.',
      }),
    };
    expect(evaluateCardPairSynergy(enemyRemovalOnly, quessDoga)).toEqual([]);

    // ZERO AP+ edges on base AP >= 5 cards or from cost -N cards (GD01-016 Jegan)
    const ap5BaseUnit: GundamCardPrint = {
      ...hydrate('GD01-054'),
      cardNo: 'TST-AP5',
      printId: 'TST-AP5',
      name: 'Base 5AP Payoff Probe',
      ap: 5,
      traits: [],
      compiledEffect: compileCardEffect({
        cardNo: 'TST-AP5',
        printId: 'TST-AP5',
        name: 'Base 5AP Payoff Probe',
        type: 'UNIT',
        color: 'Red',
        ap: 5,
        effect: 'While this Unit has 5 or more AP, it gains <Breach 3>.',
      }),
    };
    expect(ap5BaseUnit.compiledEffect!.synergy.requires).not.toContain('AP_THRESHOLD_5');
    expect(
      evaluateCardPairSynergy(hydrate('GD05-128'), ap5BaseUnit).some((e) => e.channel === 'AP_THRESHOLD_5')
    ).toBe(false);
    expect(
      evaluateCardPairSynergy(hydrate('GD01-016'), hydrate('GD01-054')).some((e) => e.channel === 'AP_THRESHOLD_5')
    ).toBe(false);

    // Tier 1 composite teammate filter edge: GD01-045 Duel Gundam <- ST09-006 (Lv.4 ZAFT Unit)
    const duelComposite = evaluateCardPairSynergy(hydrate('ST09-006'), hydrate('GD01-045'));
    expect(duelComposite.some((e) => e.tier === 1 && e.kind === 'COMPOSITE_PREREQ')).toBe(true);
  });

  it('scales non-DECK prerequisite windows by owner Lv. (Turns 3-7) with bounded Draw/Filter/Search boost and hard guardrails (ADR-0009)', () => {
    const overflowing = hydrate('GD01-118'); // Lv.2 White Command: Draw 2, discard 1
    const airframe = hydrate('GD05-111'); // Lv.1 Red Command: Discard 1; if you do, draw 2
    const pathToVictory = hydrate('GD01-109'); // Lv.2 Green Command: LOOK_TOP 5 (Operation Meteor)/(G Team)
    const whiteBlocker = hydrate('ST01-009'); // White UNIT with <Blocker>
    const strikeRouge = hydrate('GD01-069'); // Lv.3 Unit -> Turn 3 baseWindow 8

    // 1. Lv. 3 owner (Turn 3 = 8 base) + 4x GD01-118 (+2 boost -> 10 effective) flips 3 matches from Shaky (42%) to Reliable (50%+)
    const lv3WithOverflowing = evaluateCardPrerequisitesInDeck(
      strikeRouge,
      [
        { card: whiteBlocker, qty: 3 },
        { card: overflowing, qty: 4 },
      ],
      50
    );
    expect(lv3WithOverflowing.items[0].playTurn).toBe(3);
    expect(lv3WithOverflowing.items[0].baseWindow).toBe(8);
    expect(lv3WithOverflowing.items[0].drawSearchBoost).toBe(2);
    expect(lv3WithOverflowing.items[0].effectiveWindow).toBe(10);
    expect(lv3WithOverflowing.items[0].drawWindow).toBe(10);
    expect(lv3WithOverflowing.items[0].status).toBe('RELIABLE');

    // 2. Combining 4x GD01-118 (2) + 4x GD05-111 (2) + extra draw caps boost strictly at +4
    const lv3Capped = evaluateCardPrerequisitesInDeck(
      strikeRouge,
      [
        { card: whiteBlocker, qty: 3 },
        { card: overflowing, qty: 4 },
        { card: airframe, qty: 4 },
        { card: hydrate('GD01-100'), qty: 4 }, // Lv.3 Draw 2
      ],
      50
    );
    expect(lv3Capped.items[0].drawSearchBoost).toBe(4);
    expect(lv3Capped.items[0].effectiveWindow).toBe(12);

    // 3. Lv. 6 boss scales to Turn 6 (baseWindow = 11); Lv. 8+ clamps to Turn 7 (baseWindow = 12)
    const lv6Boss: GundamCardPrint = {
      ...strikeRouge,
      cardNo: 'TST-LV6',
      printId: 'TST-LV6',
      lv: 6,
    };
    const lv6Eval = evaluateCardPrerequisitesInDeck(
      lv6Boss,
      [
        { card: whiteBlocker, qty: 3 },
        { card: overflowing, qty: 4 },
      ],
      50
    );
    expect(lv6Eval.items[0].playTurn).toBe(6);
    expect(lv6Eval.items[0].baseWindow).toBe(11);
    expect(lv6Eval.items[0].drawSearchBoost).toBe(2);
    expect(lv6Eval.items[0].effectiveWindow).toBe(13);

    const lv8Boss: GundamCardPrint = {
      ...strikeRouge,
      cardNo: 'TST-LV8',
      printId: 'TST-LV8',
      lv: 8,
    };
    const lv8Eval = evaluateCardPrerequisitesInDeck(lv8Boss, [{ card: whiteBlocker, qty: 3 }], 50);
    expect(lv8Eval.items[0].playTurn).toBe(7);
    expect(lv8Eval.items[0].baseWindow).toBe(12);
    expect(lv8Eval.items[0].drawSearchBoost).toBe(0);
    expect(lv8Eval.items[0].effectiveWindow).toBe(12);

    // 4. Higher-Lv draw cards (lv > playTurn) and Burst-only draw cards do NOT boost earlier playTurn
    const lv5DrawUnit: GundamCardPrint = {
      ...overflowing,
      cardNo: 'TST-LV5-DRAW',
      printId: 'TST-LV5-DRAW',
      lv: 5,
    };
    const burstOnlyDraw: GundamCardPrint = {
      ...overflowing,
      cardNo: 'TST-BURST-DRAW',
      printId: 'TST-BURST-DRAW',
      lv: 1,
      effect: '【Burst】Draw 2.',
      compiledEffect: compileCardEffect({
        cardNo: 'TST-BURST-DRAW',
        printId: 'TST-BURST-DRAW',
        name: 'Burst Only Draw',
        type: 'COMMAND',
        color: 'White',
        ap: null,
        effect: '【Burst】Draw 2.',
      }),
    };
    const lv3NoLateOrBurst = evaluateCardPrerequisitesInDeck(
      strikeRouge,
      [
        { card: whiteBlocker, qty: 3 },
        { card: lv5DrawUnit, qty: 4 },
        { card: burstOnlyDraw, qty: 4 },
      ],
      50
    );
    expect(lv3NoLateOrBurst.items[0].drawSearchBoost).toBe(0);
    expect(lv3NoLateOrBurst.items[0].effectiveWindow).toBe(8);

    // 5. Target-matching LOOK_TOP Deck Search boosts matching prereqs, NOT unrelated prereqs; Dead-gated draw adds 0
    const deadGatedDraw: GundamCardPrint = {
      ...overflowing,
      cardNo: 'TST-DEAD-DRAW',
      printId: 'TST-DEAD-DRAW',
      lv: 2,
      effect: '【Main】Draw 2.',
      compiledEffect: {
        ...overflowing.compiledEffect!,
        prerequisites: [
          {
            kind: 'TEAMMATE_FILTER',
            filter: { traits: ['NonexistentTrait'], zone: 'BATTLE_AREA' },
            drawWindow: 9,
            minHits: 1,
            primaryClause: true,
          },
        ],
      },
    };
    const withDeadDraw = evaluateCardPrerequisitesInDeck(
      strikeRouge,
      [
        { card: whiteBlocker, qty: 3 },
        { card: deadGatedDraw, qty: 4 },
      ],
      50
    );
    expect(withDeadDraw.items[0].drawSearchBoost).toBe(0);

    const deathscythe = hydrate('GD01-025'); // Requires (Operation Meteor) PILOT
    const duoPilot = hydrate('GD01-090'); // (Operation Meteor) PILOT
    const deathscythePrereq = deathscythe.compiledEffect!.prerequisites[0];
    const meteorWithSearch = evaluatePrerequisiteOdds(
      deathscythe,
      deathscythePrereq,
      [
        { card: duoPilot, qty: 2 },
        { card: pathToVictory, qty: 2 }, // LOOK_TOP 5 matching (Operation Meteor) Pilot -> 2 * 5 * 0.25 = 2.5 -> round 3
      ],
      50
    );
    expect(meteorWithSearch.drawSearchBoost).toBe(3);

    const unrelatedSearch = evaluateCardPrerequisitesInDeck(
      strikeRouge,
      [
        { card: whiteBlocker, qty: 3 }, // not Operation Meteor / G Team
        { card: pathToVictory, qty: 4 },
      ],
      50
    );
    expect(unrelatedSearch.items[0].drawSearchBoost).toBe(0);

    // 6. Hard guardrails: blind DECK LOOK_TOP stays strictly at N, and 0 matches stays Dead (0%) even with +4 draw
    const duel = hydrate('GD01-045');
    const zaftLowLv = hydrate('ST09-006');
    const duelWithDraws = evaluatePrerequisiteOdds(
      duel,
      duel.compiledEffect!.prerequisites[0],
      [
        { card: zaftLowLv, qty: 8 },
        { card: overflowing, qty: 4 },
        { card: airframe, qty: 4 },
      ],
      50
    );
    expect(duelWithDraws.playTurn).toBeNull();
    expect(duelWithDraws.baseWindow).toBe(3);
    expect(duelWithDraws.drawSearchBoost).toBe(0);
    expect(duelWithDraws.effectiveWindow).toBe(3);
    expect(duelWithDraws.drawWindow).toBe(3);
    expect(duelWithDraws.hitPct).toBe(41);

    const zeroMatchWithDraws = evaluateCardPrerequisitesInDeck(
      strikeRouge,
      [
        { card: overflowing, qty: 4 },
        { card: airframe, qty: 4 },
      ],
      50
    );
    expect(zeroMatchWithDraws.items[0].status).toBe('DEAD');
    expect(zeroMatchWithDraws.items[0].hitPct).toBe(0);
  });
});
