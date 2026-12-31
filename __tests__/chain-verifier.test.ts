import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint } from '@/types/gundam';
import { compileCardEffect } from '@/lib/effect-parser';
import {
  buildDeckChainPreviews,
  evaluateUnitEffectiveState,
  previewSandboxMoveChain,
  verifyPlayLine,
  type ChainMatchState,
  type ChainUnitInstance,
} from '@/lib/chain-verifier';
import { createInitialSandboxMatch, evaluateSandboxBestMoves } from '@/lib/sandbox-engine';

function loadCompiledCorpus(): Map<string, GundamCardPrint> {
  const colDir = path.join(process.cwd(), 'data', 'collections');
  const effDir = path.join(process.cwd(), 'data', 'effects');
  const effects = new Map<string, ReturnType<typeof compileCardEffect>>();

  for (const f of fs.readdirSync(effDir).filter((x) => x.endsWith('.json'))) {
    const shard = JSON.parse(fs.readFileSync(path.join(effDir, f), 'utf8'));
    for (const [k, v] of Object.entries(shard.effects ?? {})) {
      effects.set(k, v as ReturnType<typeof compileCardEffect>);
    }
  }

  const byCardNo = new Map<string, GundamCardPrint>();
  for (const f of fs.readdirSync(colDir).filter((x) => x.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(colDir, f), 'utf8'));
    for (const c of (raw.cards ?? []) as GundamCardPrint[]) {
      const prev = byCardNo.get(c.cardNo);
      if (!prev || (prev.isParallel && !c.isParallel)) {
        byCardNo.set(c.cardNo, { ...c, compiledEffect: effects.get(c.cardNo) });
      }
    }
  }
  return byCardNo;
}

function makeCard(overrides: Partial<GundamCardPrint>): GundamCardPrint {
  const base: GundamCardPrint = {
    printId: 'TST-001',
    cardNo: 'TST-001',
    name: 'Test Unit',
    rarity: 'C',
    blockIcon: '1',
    lv: 1,
    cost: 1,
    color: 'Blue',
    type: 'UNIT',
    effect: '',
    zones: ['Space'],
    traits: ['Earth Alliance'],
    link: '',
    apRaw: '3',
    hpRaw: '3',
    ap: 3,
    hp: 3,
    sourceTitle: '',
    whereToGet: '',
    imagePath: '',
    isParallel: false,
    faqs: [],
    packageIds: [],
    packageNames: [],
    packageCodes: [],
    ...overrides,
  };
  return { ...base, compiledEffect: overrides.compiledEffect ?? compileCardEffect(base) };
}

function makeUnit(id: string, card: GundamCardPrint, opts: Partial<ChainUnitInstance> = {}): ChainUnitInstance {
  return {
    instanceId: id,
    card,
    rested: false,
    damage: 0,
    deployedTurn: 1,
    temporaryModifiers: [],
    triggeredOnceThisTurn: [],
    ...opts,
  };
}

function makeBaseState(overrides: Partial<ChainMatchState> = {}): ChainMatchState {
  return {
    turn: 3,
    phase: 'MAIN',
    activeSide: 'A',
    players: {
      A: {
        hand: [],
        deck: [],
        trash: [],
        battleArea: [],
        base: null,
        shields: [{ id: 'A-S1', card: makeCard({ cardNo: 'SH-A1', name: 'Shield' }) }],
        activeResources: 3,
        restedResources: 0,
        exResources: 0,
      },
      B: {
        hand: [],
        deck: [],
        trash: [],
        battleArea: [],
        base: null,
        shields: [{ id: 'B-S1', card: makeCard({ cardNo: 'SH-B1', name: 'Shield' }) }],
        activeResources: 3,
        restedResources: 0,
        exResources: 0,
      },
    },
    pendingActionStep: null,
    ...overrides,
  };
}

describe('Seam 3: Rules-Accurate Chain Verifier (Core Gates & 4-Layer Modifiers)', () => {
  const corpus = loadCompiledCorpus();

  it('enforces Lv threshold separately from active Resource + EX Resource spending (exiling spent EX Resources)', () => {
    const unitLv3Cost2 = makeCard({ cardNo: 'TST-LV3', name: 'Lv3 Frame', lv: 3, cost: 2 });
    const state = makeBaseState();
    state.players.A.hand = [unitLv3Cost2];
    state.players.A.activeResources = 1;
    state.players.A.restedResources = 0;
    state.players.A.exResources = 2; // Lv = 1 + 2 = 3 >= 3

    const ok = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {
        resourceSpends: [{ regular: 1, ex: 1 }],
      },
    });

    expect(ok.legal).toBe(true);
    if (ok.legal) {
      expect(ok.finalState.players.A.restedResources).toBe(1);
      expect(ok.finalState.players.A.activeResources).toBe(0);
      expect(ok.finalState.players.A.exResources).toBe(1);
      expect(ok.finalState.players.A.battleArea).toHaveLength(1);
    }

    // Fail closed when activeResources + exResources meets Cost (2) but total Lv (2) < card.lv (3)
    const lowLvState = makeBaseState();
    lowLvState.players.A.hand = [unitLv3Cost2];
    lowLvState.players.A.activeResources = 2;
    lowLvState.players.A.exResources = 0;

    const failLv = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: lowLvState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {},
    });

    expect(failLv).toMatchObject({ legal: false, reason: 'INSUFFICIENT_LV' });
  });

  it('displaces an existing Unit on a full 6-Unit Battle Area without triggering 【Destroyed】', () => {
    const destroyedWatcher = makeCard({
      cardNo: 'TST-DIE',
      name: 'Bomb Unit',
      lv: 1,
      cost: 1,
      effect: '【Destroyed】Draw 1.',
    });
    const incoming = makeCard({ cardNo: 'TST-NEW', name: 'Newcomer', lv: 1, cost: 1 });
    const state = makeBaseState();
    state.players.A.deck = [makeCard({ cardNo: 'DK-1', name: 'Deck Card' })];
    state.players.A.hand = [incoming];
    state.players.A.battleArea = Array.from({ length: 6 }, (_, i) =>
      makeUnit(`A-U${i}`, i === 0 ? destroyedWatcher : makeCard({ cardNo: `U-${i}` }))
    );

    const res = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {
        zoneReplacements: ['A-U0'],
      },
    });

    expect(res.legal).toBe(true);
    if (res.legal) {
      expect(res.finalState.players.A.battleArea).toHaveLength(6);
      expect(res.finalState.players.A.trash.map((c) => c.cardNo)).toContain('TST-DIE');
      // Crucially: displacement to Trash is NOT destruction, so 【Destroyed】Draw 1 did NOT fire!
      expect(res.finalState.players.A.hand).toHaveLength(0);
    }
  });

  it('enforces Layer-4 "cant" overrides over active/granted state (GD02-018, GD01-097)', () => {
    // GD02-018: "This Unit can't choose the enemy player as its attack target."
    // Per official FAQ, it also cannot attack enemy Base or Shields.
    const gd02018 = corpus.get('GD02-018')!;
    const restedTarget = makeCard({ cardNo: 'TST-DEF', name: 'Target Unit', ap: 1, hp: 2 });
    const state = makeBaseState({ turn: 4 });
    state.players.A.battleArea = [makeUnit('A-1', gd02018, { deployedTurn: 1 })];
    state.players.B.battleArea = [makeUnit('B-1', restedTarget, { rested: true })];

    const attackShield = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-1' }],
      witness: {},
    });
    expect(attackShield).toMatchObject({ legal: false, reason: 'PROHIBITED_BY_CANT' });

    const attackUnit = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-1', targetId: 'B-1' }],
      witness: {},
    });
    expect(attackUnit.legal).toBe(true);

    // GD01-097 paired onto a rested Unit: Activate-Main readies it, then Layer-4 CANT_ATTACK forbids attacking
    const gd01097 = corpus.get('GD01-097')!;
    const readyState = makeBaseState({ turn: 4 });
    readyState.players.B.hand = Array.from({ length: 8 }, (_, i) => makeCard({ cardNo: `H-${i}` }));
    readyState.players.A.battleArea = [
      makeUnit('A-U1', makeCard({ cardNo: 'TST-BASE', ap: 4, hp: 4 }), {
        rested: true,
        pairedPilot: gd01097,
        deployedTurn: 1,
      }),
    ];

    const activateThenAttack = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: readyState },
      playLine: [
        { type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-U1', clauseIndex: 1 },
        { type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-U1' },
      ],
      witness: {},
    });
    expect(activateThenAttack).toMatchObject({ legal: false, reason: 'PROHIBITED_BY_CANT' });
  });

  it('computes 4-layer effective stats/keywords and blocks mandatory-target plays with 0 legal targets', () => {
    const st09004 = corpus.get('ST09-004')!; // Freedom Gundam: <Blocker>, Friendly Base -> gains <Suppression>
    const pilot = makeCard({ cardNo: 'TST-P', type: 'PILOT', ap: 2, hp: 1, traits: ['ZAFT'] });
    const state = makeBaseState();
    state.players.A.base = { instanceId: 'A-BASE', card: makeCard({ cardNo: 'B-1', type: 'BASE', hp: 5 }), damage: 0 };
    const unit = makeUnit('A-F', st09004, {
      pairedPilot: pilot,
      temporaryModifiers: [
        {
          id: 'tmp-1',
          layer: 3,
          stat: 'AP',
          delta: 1,
          duration: 'THIS_TURN',
        },
        {
          id: 'tmp-2',
          layer: 4,
          rule: 'CANT_ACTIVATE_BLOCKER',
          duration: 'THIS_TURN',
        },
      ],
    });
    state.players.A.battleArea = [unit];

    const eff = evaluateUnitEffectiveState(unit, state, 'A');
    expect(eff.ap).toBe((st09004.ap ?? 0) + 2 + 1);
    expect(eff.maxHp).toBe((st09004.hp ?? 0) + 1);
    expect(eff.keywords.has('Suppression')).toBe(true);
    expect(eff.prohibitions.has('CANT_ACTIVATE_BLOCKER')).toBe(true);
    expect(eff.canBlock).toBe(false); // Layer 4 overrides <Blocker>

    // Mandatory-target Command fails when no enemy Unit meets selector
    const destroyCmd = makeCard({
      cardNo: 'TST-CMD',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      effect: '【Main】Choose 1 enemy Unit that is Lv.2 or lower. Destroy it.',
    });
    const noTargetState = makeBaseState();
    noTargetState.players.A.hand = [destroyCmd];
    noTargetState.players.B.battleArea = [];

    const illegalNoTarget = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: noTargetState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(illegalNoTarget).toMatchObject({ legal: false, reason: 'NO_LEGAL_TARGET' });
  });

  it('resolves Turn-Player <Breach> before enemy 【Destroyed】 and resolves nested triggers depth-first', () => {
    const breachUnit = makeCard({
      cardNo: 'TST-BR',
      name: 'Breach Attacker',
      ap: 4,
      hp: 5,
      effect: '<Breach 1>',
    });
    const enemyDestroyed = makeCard({
      cardNo: 'TST-ED',
      name: 'Death Draw',
      ap: 2,
      hp: 2,
      effect: '【Destroyed】Draw 1.',
    });
    const state = makeBaseState({ turn: 3 });
    state.players.A.battleArea = [makeUnit('A-BR', breachUnit, { deployedTurn: 1 })];
    state.players.B.battleArea = [makeUnit('B-ED', enemyDestroyed, { rested: true, deployedTurn: 1 })];
    state.players.B.deck = [makeCard({ cardNo: 'B-DK1' })];

    const res = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-BR', targetId: 'B-ED' }],
      witness: {},
    });

    expect(res.legal).toBe(true);
    if (res.legal) {
      const trigTrace = res.trace.filter((t) => t.kind === 'TRIGGER').map((t) => t.detail);
      const breachIdx = trigTrace.findIndex((d) => d.includes('TST-BR'));
      const enemyIdx = trigTrace.findIndex((d) => d.includes('TST-ED'));
      expect(breachIdx).toBeGreaterThanOrEqual(0);
      expect(enemyIdx).toBeGreaterThan(breachIdx);
      expect(res.finalState.players.B.shields).toHaveLength(0);
      expect(res.finalState.players.B.hand).toHaveLength(1);
    }

    // Depth-first interrupt: Trigger 1 (DEPLOY_FROM_TRASH) spawns child 【Deploy】Draw 1 BEFORE sibling Trigger 2
    const spawner = makeCard({
      cardNo: 'TST-SP',
      name: 'Spawner',
      lv: 1,
      cost: 1,
      effect: '【Deploy】Choose 1 Lv.1 Unit card from your trash. Deploy it.\n【Deploy】Draw 1.',
    });
    const childUnit = makeCard({
      cardNo: 'TST-CH',
      name: 'Child Unit',
      lv: 1,
      cost: 1,
      effect: '【Deploy】Draw 1.',
    });
    const dfState = makeBaseState({ turn: 3 });
    dfState.players.A.hand = [spawner];
    dfState.players.A.trash = [childUnit];
    dfState.players.A.deck = [makeCard({ cardNo: 'DK-1' }), makeCard({ cardNo: 'DK-2' })];

    const dfRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: dfState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: { triggerOrders: [[0, 1]] },
    });

    expect(dfRes.legal).toBe(true);
    if (dfRes.legal) {
      const order = dfRes.trace.filter((t) => t.kind === 'TRIGGER').map((t) => t.detail);
      expect(order[0]).toContain('TST-SP');
      expect(order[1]).toContain('TST-CH');
      expect(order[2]).toContain('TST-SP');
      expect(dfRes.finalState.players.A.hand).toHaveLength(2);
    }
  });

  it('distinguishes SBA <= 0 HP (EFFECT) destruction from WHEN_DESTROY_BY_BATTLE (GD06-002)', () => {
    const gd06002 = corpus.get('GD06-002')!;
    const orbAlly = makeCard({ cardNo: 'TST-ORB', traits: ['Orb'], hp: 4 });
    const enemy = makeCard({ cardNo: 'TST-EN', ap: 2, hp: 2 });
    const hpDownCmd = makeCard({
      cardNo: 'TST-HPD',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      effect: '【Main】Choose 1 enemy Unit. It gets HP-2 during this turn.',
    });

    // Case 1: HP-2 kills enemy via SBA -> GD06-002 battle-destroy trigger MUST NOT heal Orb ally
    const sbaState = makeBaseState({ turn: 4 });
    sbaState.players.A.hand = [hpDownCmd];
    sbaState.players.A.battleArea = [
      makeUnit('A-IJ', gd06002, { deployedTurn: 1 }),
      makeUnit('A-ORB', orbAlly, { damage: 3, deployedTurn: 1 }),
    ];
    sbaState.players.B.battleArea = [makeUnit('B-EN', enemy, { rested: true, deployedTurn: 1 })];

    const sbaRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: sbaState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['B-EN']] },
    });
    expect(sbaRes.legal).toBe(true);
    if (sbaRes.legal) {
      expect(sbaRes.finalState.players.B.battleArea).toHaveLength(0);
      expect(sbaRes.finalState.players.A.battleArea[1].damage).toBe(3); // NOT healed!
    }

    // Case 2: GD06-002 attacks and kills enemy via battle damage on your turn -> heals Orb ally 3 HP
    const battleState = makeBaseState({ turn: 4 });
    battleState.players.A.battleArea = [
      makeUnit('A-IJ', gd06002, { deployedTurn: 1 }),
      makeUnit('A-ORB', orbAlly, { damage: 3, deployedTurn: 1 }),
    ];
    battleState.players.B.battleArea = [makeUnit('B-EN', enemy, { rested: true, deployedTurn: 1 })];

    const battleRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: battleState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-IJ', targetId: 'B-EN' }],
      witness: { targets: [['A-ORB']] },
    });
    expect(battleRes.legal).toBe(true);
    if (battleRes.legal) {
      expect(battleRes.finalState.players.A.battleArea[1].damage).toBe(0); // Healed 3 HP!
    }
  });

  it('handles <First Strike>, <Suppression> simultaneous Burst Base Shield boundary, and ST14-006 ReplacementEffect', () => {
    // <First Strike>: kills defender with 0 reciprocal damage
    const fsUnit = makeCard({ cardNo: 'TST-FS', ap: 4, hp: 3, effect: '<First Strike>' });
    const defUnit = makeCard({ cardNo: 'TST-DEF', ap: 4, hp: 3 });
    const fsState = makeBaseState({ turn: 3 });
    fsState.players.A.battleArea = [makeUnit('A-FS', fsUnit, { deployedTurn: 1 })];
    fsState.players.B.battleArea = [makeUnit('B-DEF', defUnit, { rested: true, deployedTurn: 1 })];

    const fsRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: fsState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-FS', targetId: 'B-DEF' }],
      witness: {},
    });
    expect(fsRes.legal).toBe(true);
    if (fsRes.legal) {
      expect(fsRes.finalState.players.B.battleArea).toHaveLength(0);
      expect(fsRes.finalState.players.A.battleArea[0].damage).toBe(0);
    }

    // <Suppression> destroys Shield 1 (Base with Burst + Deploy add Shield to hand) and Shield 2 simultaneously.
    // Per Bandai FAQ, deployed Base adds Shield 3 (first non-destroyed Shield), NOT Shield 2!
    const supUnit = makeCard({ cardNo: 'TST-SUP', ap: 3, hp: 4, effect: '<Suppression>' });
    const burstBase = makeCard({
      cardNo: 'TST-BB',
      type: 'BASE',
      hp: 5,
      effect: '【Burst】Deploy this card.\n【Deploy】Add 1 of your Shields to your hand.',
    });
    const sh2 = makeCard({ cardNo: 'SH-2', name: 'Destroyed Shield 2' });
    const sh3 = makeCard({ cardNo: 'SH-3', name: 'Surviving Shield 3' });

    const supState = makeBaseState({ turn: 3 });
    supState.players.A.battleArea = [makeUnit('A-SUP', supUnit, { deployedTurn: 1 })];
    supState.players.B.shields = [
      { id: 'S1', card: burstBase },
      { id: 'S2', card: sh2 },
      { id: 'S3', card: sh3 },
    ];

    const supRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: supState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-SUP' }],
      witness: { burstOrder: [0, 1], burstAccepts: [true] },
    });
    expect(supRes.legal).toBe(true);
    if (supRes.legal) {
      expect(supRes.finalState.players.B.base?.card.cardNo).toBe('TST-BB');
      expect(supRes.finalState.players.B.hand.map((c) => c.cardNo)).toEqual(['SH-3']);
      expect(supRes.finalState.players.B.trash.map((c) => c.cardNo)).toContain('SH-2');
      expect(supRes.finalState.players.B.shields).toHaveLength(0);
    }

    // ST14-006 paired prevents battle damage via ReplacementEffect
    const st14006 = corpus.get('ST14-006')!;
    const pilot = makeCard({ cardNo: 'TST-P', type: 'PILOT', ap: 2, hp: 1 });
    const repState = makeBaseState({ turn: 4 });
    repState.players.A.battleArea = [makeUnit('A-ATK', makeCard({ cardNo: 'ATK', ap: 4, hp: 5 }), { deployedTurn: 1 })];
    repState.players.B.battleArea = [
      makeUnit('B-14', st14006, { pairedPilot: pilot, rested: true, deployedTurn: 1 }),
    ];

    const repRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: repState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-ATK', targetId: 'B-14' }],
      witness: {},
    });
    expect(repRes.legal).toBe(true);
    if (repRes.legal) {
      expect(repRes.finalState.players.B.battleArea[0]?.damage).toBe(0);
      expect(repRes.trace.some((t) => t.kind === 'REPLACEMENT')).toBe(true);
    }
  });

  it('verifies a multi-card ST09-001 -> ST09-006 combo line in MINIMAL_FEASIBILITY mode', () => {
    const st09001 = corpus.get('ST09-001')!;
    const st09006 = corpus.get('ST09-006')!;
    const res = verifyPlayLine({
      mode: {
        kind: 'MINIMAL_FEASIBILITY',
        turn: 6,
        activeHand: [],
        activeBattleArea: [makeUnit('A-IMP', st09001, { deployedTurn: 5 })],
        activeTrash: [st09006],
        opponentDummyBoard: {
          units: [{ cardNo: 'OPP-LV3', lv: 3, ap: 3, hp: 3, rested: true }],
        },
      },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-IMP', clauseIndex: 0 }],
      witness: { targets: [['B-DUMMY-0']] },
    });

    expect(res.legal).toBe(true);
    if (res.legal) {
      expect(res.finalState.players.A.battleArea[0]?.card.cardNo).toBe('ST09-006');
      expect(res.finalState.players.B.battleArea).toHaveLength(0);
    }
  });

  it('recognizes [Link] on paired Pilots & Command-Pilots (isUnitLinked), fires WHEN_LINKED, and executes PAIR_SELF_FROM_TRASH', () => {
    const astraysUnit = makeCard({
      cardNo: 'TST-ASTRAY',
      printId: 'TST-ASTRAY',
      name: 'Gundam Astray Red Frame',
      type: 'UNIT',
      lv: 3,
      cost: 2,
      ap: 3,
      hp: 3,
      traits: ['G Generation'],
      link: '[Lowe Guele]',
      effect: '【When Linked】Draw 1.',
    });
    const eb01076 = corpus.get('EB01-076')!; // Command-Pilot 【Pilot】[Lowe Guele]
    const state = makeBaseState({ turn: 4 });
    state.players.A.activeResources = 4;
    state.players.A.hand = [astraysUnit, eb01076];
    state.players.A.deck = [makeCard({ cardNo: 'DRW-1', name: 'Drawn Card' })];

    const linkRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state },
      playLine: [
        { type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 },
        { type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-U-unit#1' },
        { type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-U-unit#1' },
      ],
      witness: {},
    });
    expect(linkRes.legal).toBe(true);
    if (linkRes.legal) {
      expect(linkRes.trace.some((t) => t.detail.includes('linked=true'))).toBe(true);
      expect(linkRes.trace.some((t) => t.detail.includes('WHEN_LINKED'))).toBe(true);
      expect(linkRes.finalState.players.A.hand.map((c) => c.cardNo)).toContain('DRW-1');
    }

    // PAIR_SELF_FROM_TRASH (GD05-112 played from hand pairs itself onto unpaired (MF) Unit)
    const mfUnit = makeCard({
      cardNo: 'TST-MF',
      printId: 'TST-MF',
      name: 'Shining Gundam',
      traits: ['MF'],
      ap: 4,
      hp: 4,
    });
    const gd05112 = corpus.get('GD05-112')!;
    const trashPairState = makeBaseState({ turn: 5 });
    trashPairState.players.A.activeResources = 5;
    trashPairState.players.A.battleArea = [makeUnit('A-MF', mfUnit, { deployedTurn: 1 })];
    trashPairState.players.A.hand = [gd05112];

    const pairSelfRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: trashPairState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(pairSelfRes.legal).toBe(true);
    if (pairSelfRes.legal) {
      expect(pairSelfRes.finalState.players.A.battleArea[0].pairedPilot?.cardNo).toBe('GD05-112');
      expect(pairSelfRes.finalState.players.A.trash.some((c) => c.cardNo === 'GD05-112')).toBe(false);
    }

    // Deck & Sandbox Chain Preview helpers
    const previews = buildDeckChainPreviews([astraysUnit, eb01076]);
    expect(previews.some((p) => p.category === 'Command-Pilot Link' && p.firstPlayerResult.legal)).toBe(true);
  });

  it('previews legal and blocked moves accurately via previewSandboxMoveChain', () => {
    const unit = makeCard({ cardNo: 'TST-U', printId: 'TST-U', name: 'Sample Unit', lv: 2, cost: 1, ap: 3, hp: 3 });
    const dummyDeck = {
      id: 'd1',
      name: 'Test',
      updatedAt: '2026-01-01',
      mainDeck: [{ cardNo: 'TST-U', printId: 'TST-U', qty: 10 }],
      resourceDeck: [],
    };
    const byPrint = new Map([[unit.printId, unit]]);
    const byNo = new Map([[unit.cardNo, unit]]);
    const sandbox = createInitialSandboxMatch(dummyDeck, dummyDeck, 'A', byPrint, byNo);
    sandbox.players.A.hand = [unit];
    sandbox.players.A.resourcesTotal = 2;
    sandbox.players.A.resourcesActive = 2;

    const moves = evaluateSandboxBestMoves(sandbox, 'A');
    const legalPreview = previewSandboxMoveChain(sandbox, moves[0]);
    expect(legalPreview.result.legal).toBe(true);

    // Exhaust active resources to verify fail-closed INSUFFICIENT_RESOURCES
    sandbox.players.A.resourcesActive = 0;
    const blockedPreview = previewSandboxMoveChain(sandbox, {
      id: 'deploy-fail',
      rank: 1,
      actionType: 'DEPLOY_UNIT',
      title: 'Deploy Sample Unit',
      reason: 'test',
      winDeltaPct: 0,
      priorityScore: 50,
      card: unit,
    });
    expect(blockedPreview.result.legal).toBe(false);
    if (!blockedPreview.result.legal) {
      expect(blockedPreview.result.reason).toBe('INSUFFICIENT_RESOURCES');
    }
  });

  it('enforces structured sourceFilter immunities (GD01-091), shield DAMAGE_PROOF (ST02-013), and ST14-006 apMaxRef', () => {
    // GD01-091 (Chang Wufei, Pilot): During your turn, if this Unit has <Breach>, it can't receive battle damage from enemy Units with 3 or less AP
    const gd01091 = corpus.get('GD01-091')!;
    const breachUnit = makeCard({ cardNo: 'TST-BR', name: 'Shenlong Frame', ap: 4, hp: 5, effect: '<Breach 3>' });
    const immState = makeBaseState({ turn: 4 });
    immState.players.A.battleArea = [
      makeUnit('A-91', breachUnit, { pairedPilot: gd01091, deployedTurn: 1 }),
    ];
    immState.players.B.battleArea = [
      makeUnit('B-3AP', makeCard({ cardNo: 'B3', ap: 3, hp: 5 }), { rested: true, deployedTurn: 1 }),
    ];
    const immRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: immState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-91', targetId: 'B-3AP' }],
      witness: {},
    });
    expect(immRes.legal).toBe(true);
    if (immRes.legal) {
      expect(immRes.finalState.players.A.battleArea[0]?.damage).toBe(0);
    }

    // ST02-013: 【Action】During this battle, your shield area cards can't receive damage from enemy Units Lv.4 or lower
    const st02013 = corpus.get('ST02-013')!;
    const shieldState = makeBaseState({ turn: 4 });
    shieldState.players.B.activeResources = 4;
    shieldState.players.B.hand = [st02013];
    shieldState.players.A.battleArea = [
      makeUnit('A-LV4', makeCard({ cardNo: 'ALV4', lv: 4, ap: 4, hp: 4 }), { deployedTurn: 1 }),
    ];
    const shieldGuard = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: shieldState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-LV4' }],
      witness: { actionSteps: [{ kind: 'PLAY_ACTION', side: 'B', handIndex: 0 }] },
    });
    expect(shieldGuard.legal).toBe(true);
    if (shieldGuard.legal) {
      expect(shieldGuard.finalState.players.B.shields).toHaveLength(1);
    }

    // ST14-006 with 5+ AP enemy ignores replacement, <= self AP prevents damage
    const st14006 = corpus.get('ST14-006')!;
    const pilot = makeCard({ cardNo: 'P14', type: 'PILOT', ap: 1, hp: 1 });
    const bigAtkState = makeBaseState({ turn: 4 });
    bigAtkState.players.A.battleArea = [makeUnit('A-BIG', makeCard({ cardNo: 'BIG', ap: 8, hp: 8 }), { deployedTurn: 1 })];
    bigAtkState.players.B.battleArea = [
      makeUnit('B-14', st14006, { pairedPilot: pilot, rested: true, deployedTurn: 1 }),
    ];
    const bigRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: bigAtkState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-BIG', targetId: 'B-14' }],
      witness: {},
    });
    expect(bigRes.legal).toBe(true);
    if (bigRes.legal) {
      expect(bigRes.finalState.players.B.battleArea).toHaveLength(0);
    }
  });

  it('enforces ST14-003 no-partial EXILE, ST14-005 same-unit target continuity, and ST14-012 ALLOW_ATTACK_ACTIVE', () => {
    const st14003 = corpus.get('ST14-003')!;
    const unitCard = makeCard({ cardNo: 'TST-U', type: 'UNIT', lv: 2, ap: 2, hp: 2 });

    // Only 1 Unit card in opponent trash -> ST14-003 exiles 0 cards per FAQ
    const exFailState = makeBaseState({ turn: 5 });
    exFailState.players.A.activeResources = 5;
    exFailState.players.A.hand = [st14003];
    exFailState.players.B.trash = [unitCard, makeCard({ cardNo: 'TST-CMD', type: 'COMMAND' })];
    const exFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: exFailState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(exFail.legal).toBe(true);
    if (exFail.legal) {
      expect(exFail.finalState.players.B.trash).toHaveLength(2);
      expect(exFail.finalState.players.B.exiled ?? []).toHaveLength(0);
    }

    // 2 Unit cards in opponent trash -> exiles both
    const exOkState = makeBaseState({ turn: 5 });
    exOkState.players.A.activeResources = 5;
    exOkState.players.A.hand = [st14003];
    exOkState.players.B.trash = [unitCard, unitCard, makeCard({ cardNo: 'TST-CMD', type: 'COMMAND' })];
    const exOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: exOkState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(exOk.legal).toBe(true);
    if (exOk.legal) {
      expect(exOk.finalState.players.B.trash).toHaveLength(1);
      expect(exOk.finalState.players.B.exiled ?? []).toHaveLength(2);
    }

    // ST14-005 rests chosen target and applies AP-2 to the exact same unit instance
    const st14005 = corpus.get('ST14-005')!;
    const fState = makeBaseState({ turn: 7 });
    fState.players.A.activeResources = 7;
    fState.players.A.hand = [st14005];
    fState.players.A.trash = Array.from({ length: 7 }, () => unitCard);
    fState.players.B.battleArea = [
      makeUnit('B-1', makeCard({ cardNo: 'B1', lv: 4, ap: 4, hp: 4 }), { rested: false }),
      makeUnit('B-2', makeCard({ cardNo: 'B2', lv: 5, ap: 5, hp: 5 }), { rested: true }),
    ];
    const fRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: fState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: { targets: [['B-2']] },
    });
    expect(fRes.legal).toBe(true);
    if (fRes.legal) {
      expect(evaluateUnitEffectiveState(fRes.finalState.players.B.battleArea[0], fRes.finalState, 'B').ap).toBe(4);
      expect(evaluateUnitEffectiveState(fRes.finalState.players.B.battleArea[1], fRes.finalState, 'B').ap).toBe(3);
    }

    // ST14-012 allows chosen Lv.5+ friendly Unit to attack active <=5 AP enemy Unit
    const st14012 = corpus.get('ST14-012')!;
    const lv5Unit = makeCard({ cardNo: 'TST-LV5', type: 'UNIT', lv: 5, ap: 5, hp: 6 });
    const aState = makeBaseState({ turn: 5 });
    aState.players.A.activeResources = 5;
    aState.players.A.battleArea = [makeUnit('A-LV5', lv5Unit, { deployedTurn: 1 })];
    aState.players.A.hand = [st14012];
    aState.players.B.battleArea = [
      makeUnit('B-ACT5', makeCard({ cardNo: 'B5', lv: 4, ap: 5, hp: 4 }), { rested: false }),
    ];
    const atkActive = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: aState },
      playLine: [
        { type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-LV5' },
        { type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-LV5', targetId: 'B-ACT5' },
      ],
      witness: { targets: [['A-LV5']] },
    });
    expect(atkActive.legal).toBe(true);
    if (atkActive.legal) {
      expect(atkActive.finalState.players.B.battleArea).toHaveLength(0);
    }
  });

  it('enforces ST13 Bit/Funnel token rules, Support/restTarget/destroyTarget costs, FORCE_BATTLE_DAMAGE_STEP, DAMAGE_PROOF amounts, and ST12/ST13 triggers', () => {
    const bitCmd = makeCard({
      ...corpus.get('ST13-013')!,
    });
    const pilot = makeCard({ cardNo: 'P-TST', type: 'PILOT', lv: 2, cost: 1, ap: 2, hp: 1 });

    // 1. ST13-013 deploys Bit/Funnel token that blocks PAIR_PILOT and ATTACK_SHIELD/ATTACK_UNIT
    const bitState = makeBaseState({ turn: 4 });
    bitState.players.A.activeResources = 4;
    bitState.players.A.hand = [bitCmd, pilot];
    const deployBits = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: bitState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(deployBits.legal).toBe(true);
    if (deployBits.legal) {
      expect(deployBits.finalState.players.A.battleArea).toHaveLength(2);
      const tokenId = deployBits.finalState.players.A.battleArea[0].instanceId;

      const pairFail = verifyPlayLine({
        mode: { kind: 'CONCRETE_SNAPSHOT', state: deployBits.finalState },
        playLine: [{ type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: tokenId }],
        witness: {},
      });
      expect(pairFail.legal).toBe(false);
      if (!pairFail.legal) expect(pairFail.reason).toBe('PROHIBITED_BY_CANT');

      const atkFail = verifyPlayLine({
        mode: { kind: 'CONCRETE_SNAPSHOT', state: deployBits.finalState },
        playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: tokenId }],
        witness: {},
      });
      expect(atkFail.legal).toBe(false);
      if (!atkFail.legal) expect(atkFail.reason).toBe('PROHIBITED_BY_CANT');
    }

    // 2. ST13-001#1 FORCE_BATTLE_DAMAGE_STEP fights token vs enemy unit (damage step only)
    const qubeley = makeCard({ ...corpus.get('ST13-001')! });
    const fbState = makeBaseState({ turn: 5 });
    fbState.players.A.activeResources = 3;
    fbState.players.A.battleArea = [
      makeUnit('A-QUB', qubeley, { deployedTurn: 1 }),
      makeUnit(
        'A-BIT',
        makeCard({
          cardNo: 'TOKEN',
          type: 'UNIT TOKEN',
          ap: 2,
          hp: 2,
          effect: "This Unit can't be paired with a Pilot or attack.",
        }),
        { deployedTurn: 5 },
      ),
    ];
    fbState.players.B.battleArea = [
      makeUnit('B-TARG', makeCard({ cardNo: 'BT', ap: 2, hp: 2 }), { rested: false, deployedTurn: 1 }),
    ];
    const fbRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: fbState },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-QUB', clauseIndex: 1 }],
      witness: { targets: [['A-BIT'], ['B-TARG']] },
    });
    expect(fbRes.legal).toBe(true);
    if (fbRes.legal) {
      expect(fbRes.finalState.players.A.battleArea.some((u) => u.instanceId === 'A-BIT')).toBe(false);
      expect(fbRes.finalState.players.B.battleArea).toHaveLength(0);
    }

    // 3. ST13-010 destroyTarget cost destroys friendly token and grants <Breach 3>; rejects if no token
    const redGundam = makeCard({ ...corpus.get('ST13-010')! });
    const noTokState = makeBaseState({ turn: 4 });
    noTokState.players.A.battleArea = [makeUnit('A-RG', redGundam, { deployedTurn: 1 })];
    const noTokFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: noTokState },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-RG', clauseIndex: 0 }],
      witness: {},
    });
    expect(noTokFail.legal).toBe(false);

    const hasTokState = makeBaseState({ turn: 4 });
    hasTokState.players.A.battleArea = [
      makeUnit('A-RG', redGundam, { deployedTurn: 1 }),
      makeUnit('A-TOK', makeCard({ cardNo: 'TOKEN', type: 'UNIT TOKEN', ap: 2, hp: 2 }), { deployedTurn: 4 }),
    ];
    const hasTokOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: hasTokState },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-RG', clauseIndex: 0 }],
      witness: { targets: [['A-TOK']] },
    });
    expect(hasTokOk.legal).toBe(true);
    if (hasTokOk.legal) {
      expect(hasTokOk.finalState.players.A.battleArea).toHaveLength(1);
      const eff = evaluateUnitEffectiveState(hasTokOk.finalState.players.A.battleArea[0], hasTokOk.finalState, 'A');
      expect(eff.keywords.has('Breach')).toBe(true);
      expect(eff.keywordValues.get('Breach')).toBe(3);
    }

    // 4. ST13-007 <Support 1> rests self and gives +1 AP to ally
    const jagdDoga = makeCard({ ...corpus.get('ST13-007')! });
    const supState = makeBaseState({ turn: 4 });
    supState.players.A.battleArea = [
      makeUnit('A-SUP', jagdDoga, { deployedTurn: 1 }),
      makeUnit('A-ALLY', makeCard({ cardNo: 'ALLY', ap: 2, hp: 3 }), { deployedTurn: 1 }),
    ];
    const supRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: supState },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-SUP', clauseIndex: 0 }],
      witness: { targets: [['A-ALLY']] },
    });
    expect(supRes.legal).toBe(true);
    if (supRes.legal) {
      expect(supRes.finalState.players.A.battleArea[0].rested).toBe(true);
      expect(evaluateUnitEffectiveState(supRes.finalState.players.A.battleArea[1], supRes.finalState, 'A').ap).toBe(3);
    }

    // 5. ST11-012 DAMAGE_PROOF amount:2 reduces battle damage from 5 to 3
    const loni = makeCard({ ...corpus.get('ST11-012')! });
    const marUnit = makeCard({ cardNo: 'MAR', traits: ['Marine'], ap: 3, hp: 4 });
    const dpState = makeBaseState({ turn: 4 });
    dpState.players.A.activeResources = 4;
    dpState.players.A.hand = [loni];
    dpState.players.A.battleArea = [makeUnit('A-MAR', marUnit, { deployedTurn: 1 })];
    dpState.players.B.battleArea = [makeUnit('B-5', makeCard({ cardNo: 'B5', ap: 5, hp: 5 }), { rested: true, deployedTurn: 1 })];
    const dpRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: dpState },
      playLine: [
        { type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-MAR' },
        { type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-MAR', targetId: 'B-5' },
      ],
      witness: { targets: [['A-MAR']] },
    });
    expect(dpRes.legal).toBe(true);
    if (dpRes.legal) {
      expect(dpRes.finalState.players.A.battleArea[0]?.damage).toBe(3);
    }

    // 6. ST12-001 pairFilter.lvMin=5 only fires when paired Pilot is Lv.5+ and unit destroys enemy with damage
    const epyon = makeCard({ ...corpus.get('ST12-001')! });
    const lv4Pilot = makeCard({ cardNo: 'P4', type: 'PILOT', lv: 4, ap: 1, hp: 1 });
    const lv5Pilot = makeCard({ cardNo: 'P5', type: 'PILOT', lv: 5, ap: 1, hp: 1 });
    const epyonLowState = makeBaseState({ turn: 6 });
    epyonLowState.players.A.battleArea = [makeUnit('A-EPY', epyon, { pairedPilot: lv4Pilot, deployedTurn: 1 })];
    epyonLowState.players.B.battleArea = [
      makeUnit('B-1', makeCard({ cardNo: 'B1', ap: 2, hp: 2 }), { rested: true, deployedTurn: 1 }),
      makeUnit('B-2', makeCard({ cardNo: 'B2', ap: 2, hp: 3 }), { rested: false, deployedTurn: 1 }),
    ];
    const epyonLow = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: epyonLowState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-EPY', targetId: 'B-1' }],
      witness: {},
    });
    expect(epyonLow.legal).toBe(true);
    if (epyonLow.legal) {
      expect(epyonLow.finalState.players.B.battleArea[0]?.damage).toBe(0);
    }

    const epyonHighState = makeBaseState({ turn: 6 });
    epyonHighState.players.A.battleArea = [makeUnit('A-EPY', epyon, { pairedPilot: lv5Pilot, deployedTurn: 1 })];
    epyonHighState.players.B.battleArea = [
      makeUnit('B-1', makeCard({ cardNo: 'B1', ap: 2, hp: 2 }), { rested: true, deployedTurn: 1 }),
      makeUnit('B-2', makeCard({ cardNo: 'B2', ap: 2, hp: 3 }), { rested: false, deployedTurn: 1 }),
    ];
    const epyonHigh = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: epyonHighState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-EPY', targetId: 'B-1' }],
      witness: {},
    });
    expect(epyonHigh.legal).toBe(true);
    if (epyonHigh.legal) {
      expect(epyonHigh.finalState.players.B.battleArea[0]?.damage).toBe(2);
    }

    // 7. ST13-006 + ST13-012: attacking player deals 2 effect damage -> kills enemy Unit while attacking -> ST13-012 draws 1
    const aerial = makeCard({ ...corpus.get('ST13-006')! });
    const suletta = makeCard({ ...corpus.get('ST13-012')! });
    const sulState = makeBaseState({ turn: 4 });
    sulState.players.A.deck = [makeCard({ cardNo: 'DRW-SUL', name: 'Drawn' })];
    sulState.players.A.battleArea = [makeUnit('A-AER', aerial, { pairedPilot: suletta, deployedTurn: 1 })];
    sulState.players.B.battleArea = [makeUnit('B-WEAK', makeCard({ cardNo: 'BW', ap: 1, hp: 2 }), { deployedTurn: 1 })];
    const sulRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: sulState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-AER' }],
      witness: { targets: [['B-WEAK']] },
    });
    expect(sulRes.legal).toBe(true);
    if (sulRes.legal) {
      expect(sulRes.finalState.players.B.battleArea).toHaveLength(0);
      expect(sulRes.finalState.players.A.hand.map((c) => c.cardNo)).toContain('DRW-SUL');
    }

    // 8. ST12-014 GRANT_CLAUSE grants WHEN_DESTROY_BY_BATTLE destroy <=2 AP during battle
    const mquveCmd = makeCard({ ...corpus.get('ST12-014')! });
    const gcState = makeBaseState({ turn: 4 });
    gcState.players.A.activeResources = 4;
    gcState.players.A.hand = [mquveCmd];
    gcState.players.A.battleArea = [makeUnit('A-ATK', makeCard({ cardNo: 'ATK', ap: 4, hp: 4 }), { deployedTurn: 1 })];
    gcState.players.B.battleArea = [
      makeUnit('B-DEF', makeCard({ cardNo: 'BDEF', ap: 2, hp: 2 }), { rested: true, deployedTurn: 1 }),
      makeUnit('B-SMALL', makeCard({ cardNo: 'BSML', ap: 2, hp: 4 }), { deployedTurn: 1 }),
    ];
    const gcRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: gcState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-ATK', targetId: 'B-DEF' }],
      witness: {
        actionSteps: [{ kind: 'PLAY_ACTION', side: 'A', handIndex: 0 }],
        targets: [['A-ATK'], ['B-SMALL']],
      },
    });
    expect(gcRes.legal).toBe(true);
    if (gcRes.legal) {
      expect(gcRes.finalState.players.B.battleArea).toHaveLength(0);
    }

    // 9. ST12-016 TURN_HISTORY: PAIRED_UNIT_DESTROYED_ENEMY_BY_BATTLE only true after paired unit kills enemy by battle
    const libra = makeCard({ ...corpus.get('ST12-016')! });
    const libState = makeBaseState({ turn: 5 });
    libState.players.A.base = { instanceId: 'BASE', card: libra, damage: 0 };
    libState.players.A.battleArea = [
      makeUnit('A-PAIR', makeCard({ cardNo: 'AP', ap: 4, hp: 4 }), { pairedPilot: lv4Pilot, deployedTurn: 1 }),
    ];
    libState.players.B.battleArea = [
      makeUnit('B-VIC', makeCard({ cardNo: 'BV', lv: 2, ap: 2, hp: 2 }), { rested: true, deployedTurn: 1 }),
      makeUnit('B-PING', makeCard({ cardNo: 'BP', lv: 3, ap: 2, hp: 3 }), { deployedTurn: 1 }),
    ];
    const libBeforeBattle = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: libState },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'BASE', clauseIndex: 2 }],
      witness: { targets: [['B-PING']] },
    });
    expect(libBeforeBattle.legal).toBe(false);

    const libAfterBattle = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: libState },
      playLine: [
        { type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-PAIR', targetId: 'B-VIC' },
        { type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'BASE', clauseIndex: 2 },
      ],
      witness: { targets: [['B-PING']] },
    });
    expect(libAfterBattle.legal).toBe(true);
    if (libAfterBattle.legal) {
      expect(libAfterBattle.finalState.players.B.battleArea[0]?.damage).toBe(1);
    }
  });

  it('enforces atomic CHOOSE_TARGETS with bindId/targetRef, { targetRef } refs, and TARGET_STATE', () => {
    const cmd = makeCard({
      cardNo: 'V3-CHOOSE',
      printId: 'V3-CHOOSE',
      type: 'COMMAND',
      lv: 2,
      cost: 1,
      compiledEffect: {
        cardNo: 'V3-CHOOSE',
        sourcePrintId: 'V3-CHOOSE',
        name: 'Atomic Choose',
        type: 'COMMAND',
        color: 'Blue',
        keywords: [],
        abilities: [
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 0,
            raw: 'Choose 2 distinct enemy Units; deal 2 damage to t1 if undamaged, and rest t2 <= Lv of t1.',
            timings: ['MAIN'],
            oncePerTurn: false,
            steps: [
              {
                action: 'CHOOSE_TARGETS',
                targets: [
                  { owner: 'ENEMY', bindId: 't1', cardType: 'UNIT', count: 1 },
                  { owner: 'ENEMY', bindId: 't2', cardType: 'UNIT', lvMaxRef: { targetRef: 't1' }, apMaxRef: { targetRef: 't1' }, count: 1 },
                ],
              },
              {
                action: 'IF_CONDITION',
                condition: { kind: 'TARGET_STATE', targetRef: 't1', damaged: false },
                thenSteps: [{ action: 'DEAL_DAMAGE', amount: 2, target: { owner: 'ENEMY', targetRef: 't1' } }],
              },
              { action: 'REST', target: { owner: 'ENEMY', targetRef: 't2' } },
            ],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });

    const singleState = makeBaseState({ turn: 4 });
    singleState.players.A.activeResources = 4;
    singleState.players.A.hand = [cmd];
    singleState.players.B.battleArea = [makeUnit('B-ONLY', makeCard({ cardNo: 'BO', lv: 3, ap: 3, hp: 4 }), { deployedTurn: 1 })];
    const failRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: singleState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(failRes.legal).toBe(false);
    if (!failRes.legal) {
      expect(failRes.reason).toBe('NO_LEGAL_TARGET');
      expect(failRes.trace).toHaveLength(0);
    }

    const okState = makeBaseState({ turn: 4 });
    okState.players.A.activeResources = 4;
    okState.players.A.hand = [cmd];
    okState.players.B.battleArea = [
      makeUnit('B-BIG', makeCard({ cardNo: 'BB', lv: 4, ap: 4, hp: 4 }), { deployedTurn: 1 }),
      makeUnit('B-SM', makeCard({ cardNo: 'BS', lv: 2, ap: 2, hp: 3 }), { deployedTurn: 1 }),
    ];
    const okRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: okState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['B-BIG'], ['B-SM']] },
    });
    expect(okRes.legal).toBe(true);
    if (okRes.legal) {
      const big = okRes.finalState.players.B.battleArea.find((u) => u.instanceId === 'B-BIG');
      const sm = okRes.finalState.players.B.battleArea.find((u) => u.instanceId === 'B-SM');
      expect(big?.damage).toBe(2);
      expect(sm?.rested).toBe(true);
    }
  });

  it('validates modalGroup branch legality independently on MAIN and Action Step PLAY_ACTION', () => {
    const modalCmd = makeCard({
      cardNo: 'V3-MODAL',
      printId: 'V3-MODAL',
      type: 'COMMAND',
      lv: 2,
      cost: 1,
      compiledEffect: {
        cardNo: 'V3-MODAL',
        sourcePrintId: 'V3-MODAL',
        name: 'Modal Probe',
        type: 'COMMAND',
        color: 'Blue',
        keywords: [],
        abilities: [
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 0,
            modalGroup: 'm1',
            raw: 'Destroy 1 enemy Unit.',
            timings: ['MAIN', 'ACTION'],
            oncePerTurn: false,
            steps: [{ action: 'DESTROY', target: { owner: 'ENEMY', cardType: 'UNIT', lvMin: 3, count: 1 } }],
          },
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 1,
            modalGroup: 'm1',
            raw: 'Draw 1.',
            timings: ['MAIN', 'ACTION'],
            oncePerTurn: false,
            steps: [{ action: 'DRAW', count: 1 }],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });

    const mainState = makeBaseState({ turn: 4 });
    mainState.players.A.activeResources = 4;
    mainState.players.A.hand = [modalCmd];
    mainState.players.A.deck = [makeCard({ cardNo: 'D1' })];
    const mainBad = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: mainState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { modalChoices: [0] },
    });
    expect(mainBad.legal).toBe(false);
    if (!mainBad.legal) expect(mainBad.reason).toBe('NO_LEGAL_TARGET');

    const mainOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: mainState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { modalChoices: [1] },
    });
    expect(mainOk.legal).toBe(true);
    if (mainOk.legal) expect(mainOk.finalState.players.A.hand.map((c) => c.cardNo)).toEqual(['D1']);

    const actState = makeBaseState({ turn: 4 });
    actState.players.A.battleArea = [makeUnit('A-ATK', makeCard({ cardNo: 'AA', ap: 2, hp: 3 }), { deployedTurn: 1 })];
    actState.players.B.activeResources = 4;
    actState.players.B.hand = [modalCmd];
    actState.players.B.deck = [makeCard({ cardNo: 'BD1' })];
    const actBad = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: actState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-ATK' }],
      witness: {
        actionSteps: [{ kind: 'PLAY_ACTION', side: 'B', handIndex: 0 }, { kind: 'PASS', side: 'A' }],
        modalChoices: [0],
      },
    });
    expect(actBad.legal).toBe(false);
    if (!actBad.legal) expect(actBad.reason).toBe('NO_LEGAL_TARGET');
  });

  it('enforces Command Pilot zone identity in TRASH and resolves ACTIVATE_PAIRED_EFFECT in place', () => {
    const cmdPilot = makeCard({
      cardNo: 'V3-CMDPIL',
      printId: 'V3-CMDPIL',
      name: 'Command Pilot Probe',
      type: 'COMMAND',
      compiledEffect: {
        cardNo: 'V3-CMDPIL',
        sourcePrintId: 'V3-CMDPIL',
        name: 'Command Pilot Probe',
        type: 'COMMAND',
        color: 'Blue',
        keywords: [],
        abilities: [
          {
            kind: 'CONTINUOUS_MODIFIER',
            clauseIndex: 0,
            raw: '【Pilot】[Probe]',
            layer: 2,
            activeIn: 'ANY',
            modifier: { type: 'GRANT_PILOT_MODE', pilotName: 'Probe' },
          },
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 1,
            raw: '【Main】Draw 1.',
            timings: ['MAIN'],
            oncePerTurn: false,
            steps: [{ action: 'DRAW', count: 1 }],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });
    const activator = makeCard({
      cardNo: 'V3-ACT',
      printId: 'V3-ACT',
      type: 'UNIT',
      link: '[Probe]',
      compiledEffect: {
        cardNo: 'V3-ACT',
        sourcePrintId: 'V3-ACT',
        name: 'Activator Unit',
        type: 'UNIT',
        color: 'Blue',
        keywords: [],
        abilities: [
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 0,
            raw: 'Activate paired Main.',
            timings: ['ACTIVATE_MAIN'],
            oncePerTurn: false,
            steps: [{ action: 'ACTIVATE_PAIRED_EFFECT', timing: 'MAIN', target: { owner: 'SELF', self: true } }],
          },
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 1,
            raw: 'Deploy Unit or Pilot from trash.',
            timings: ['ACTIVATE_MAIN'],
            oncePerTurn: false,
            steps: [{ action: 'DEPLOY_FROM_TRASH', free: true, target: { owner: 'SELF', cardTypes: ['UNIT', 'PILOT'], zone: 'TRASH' } }],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });

    const state = makeBaseState({ turn: 4 });
    state.players.A.battleArea = [makeUnit('A-U', activator, { pairedPilot: cmdPilot, deployedTurn: 1 })];
    state.players.A.trash = [cmdPilot];
    state.players.A.deck = [makeCard({ cardNo: 'P-DRAW' })];

    const res = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state },
      playLine: [
        { type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-U', clauseIndex: 0 },
        { type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-U', clauseIndex: 1 },
      ],
      witness: {},
    });
    expect(res.legal).toBe(true);
    if (res.legal) {
      expect(res.finalState.players.A.hand.map((c) => c.cardNo)).toEqual(['P-DRAW']);
      expect(res.finalState.players.A.battleArea[0]?.pairedPilot?.cardNo).toBe('V3-CMDPIL');
      expect(res.finalState.players.A.battleArea).toHaveLength(1);
      expect(res.finalState.players.A.trash).toHaveLength(1);
    }
  });

  it('distinguishes FREEZE from CANT_SET_ACTIVE across PASS_TURN and SET_ACTIVE', () => {
    const readyCmd = makeCard({
      cardNo: 'V3-READY',
      printId: 'V3-READY',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      compiledEffect: {
        cardNo: 'V3-READY',
        sourcePrintId: 'V3-READY',
        name: 'Ready Unit',
        type: 'COMMAND',
        color: 'Blue',
        keywords: [],
        abilities: [
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 0,
            raw: 'Set 1 of your Units active.',
            timings: ['MAIN'],
            oncePerTurn: false,
            steps: [{ action: 'SET_ACTIVE', target: { owner: 'SELF', cardType: 'UNIT', count: 1 } }],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });
    const freezeCmd = makeCard({
      cardNo: 'V3-FRZ',
      printId: 'V3-FRZ',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      compiledEffect: {
        cardNo: 'V3-FRZ',
        sourcePrintId: 'V3-FRZ',
        name: 'Freeze Probe',
        type: 'COMMAND',
        color: 'Blue',
        keywords: [],
        abilities: [
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 0,
            raw: 'Freeze 1 enemy Unit.',
            timings: ['MAIN'],
            oncePerTurn: false,
            steps: [{ action: 'FREEZE', target: { owner: 'ENEMY', cardType: 'UNIT', count: 1 } }],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });
    const lockCmd = makeCard({
      cardNo: 'V3-LOCK',
      printId: 'V3-LOCK',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      compiledEffect: {
        cardNo: 'V3-LOCK',
        sourcePrintId: 'V3-LOCK',
        name: 'Cant Set Active Probe',
        type: 'COMMAND',
        color: 'Blue',
        keywords: [],
        abilities: [
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 0,
            raw: 'Enemy Unit cannot be set active until end of next turn.',
            timings: ['MAIN'],
            oncePerTurn: false,
            steps: [{ action: 'RESTRICTION', rule: 'CANT_SET_ACTIVE', duration: 'NEXT_TURN', target: { owner: 'ENEMY', cardType: 'UNIT', count: 1 } }],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });

    const frzState = makeBaseState({ turn: 4 });
    frzState.players.A.activeResources = 4;
    frzState.players.A.hand = [freezeCmd];
    frzState.players.B.activeResources = 4;
    frzState.players.B.hand = [readyCmd];
    frzState.players.B.battleArea = [makeUnit('B-F', makeCard({ cardNo: 'BF' }), { rested: true, deployedTurn: 1 })];
    const frzPass = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: frzState },
      playLine: [
        { type: 'PLAY_COMMAND', side: 'A', handIndex: 0 },
        { type: 'PASS_TURN', side: 'A' },
      ],
      witness: { targets: [['B-F']] },
    });
    expect(frzPass.legal).toBe(true);
    if (frzPass.legal) {
      expect(frzPass.finalState.players.B.battleArea[0]?.rested).toBe(true);
      expect(frzPass.finalState.players.B.battleArea[0]?.temporaryModifiers).toHaveLength(0);
    }

    const frzReady = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: frzState },
      playLine: [
        { type: 'PLAY_COMMAND', side: 'A', handIndex: 0 },
        { type: 'PASS_TURN', side: 'A' },
        { type: 'PLAY_COMMAND', side: 'B', handIndex: 0 },
      ],
      witness: { targets: [['B-F'], ['B-F']] },
    });
    expect(frzReady.legal).toBe(true);
    if (frzReady.legal) expect(frzReady.finalState.players.B.battleArea[0]?.rested).toBe(false);

    const lockState = makeBaseState({ turn: 4 });
    lockState.players.A.activeResources = 4;
    lockState.players.A.hand = [lockCmd];
    lockState.players.B.activeResources = 4;
    lockState.players.B.hand = [readyCmd];
    lockState.players.B.battleArea = [makeUnit('B-L', makeCard({ cardNo: 'BL' }), { rested: true, deployedTurn: 1 })];
    const lockRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: lockState },
      playLine: [
        { type: 'PLAY_COMMAND', side: 'A', handIndex: 0 },
        { type: 'PASS_TURN', side: 'A' },
        { type: 'PLAY_COMMAND', side: 'B', handIndex: 0 },
      ],
      witness: { targets: [['B-L'], ['B-L']] },
    });
    expect(lockRes.legal).toBe(true);
    if (lockRes.legal) expect(lockRes.finalState.players.B.battleArea[0]?.rested).toBe(true);
  });

  it('supports CAN_ATTACK_DEPLOY_TURN with defenderFilter, DEPLOY_TOKEN options/clone, SELF_AP/divisor, and interceptedTarget REST_OTHER', () => {
    const rushUnit = makeCard({
      cardNo: 'V3-RUSH',
      printId: 'V3-RUSH',
      name: 'Rush Unit',
      ap: 5,
      hp: 4,
      compiledEffect: {
        cardNo: 'V3-RUSH',
        sourcePrintId: 'V3-RUSH',
        name: 'Rush Unit',
        type: 'UNIT',
        color: 'Red',
        keywords: [],
        abilities: [
          {
            kind: 'CONTINUOUS_MODIFIER',
            clauseIndex: 0,
            raw: 'Can attack rested enemy Units on deploy turn.',
            layer: 2,
            activeIn: 'BATTLE_AREA',
            modifier: {
              type: 'CAN_ATTACK_DEPLOY_TURN',
              target: { owner: 'SELF', self: true },
              defenderFilter: { owner: 'ENEMY', cardType: 'UNIT', traits: ['Zeon'] },
            },
          },
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 1,
            raw: 'Deploy token option or clone and deal floor(SELF_AP / 2) damage.',
            timings: ['ACTIVATE_MAIN'],
            oncePerTurn: false,
            steps: [
              {
                action: 'DEPLOY_TOKEN',
                count: 1,
                tokenOptions: [
                  { name: 'Guard Opt', ap: 1, hp: 3, keywords: [{ name: 'Blocker', value: null }] },
                  { name: 'Strike Opt', ap: 4, hp: 1, keywords: [{ name: 'First Strike', value: null }] },
                ],
              },
              { action: 'DEPLOY_TOKEN', count: 1, cloneTarget: { owner: 'SELF', self: true } },
              {
                action: 'DEAL_DAMAGE',
                amount: 1,
                scaleBy: { metric: 'SELF_AP', divisor: 2 },
                target: { owner: 'ENEMY', cardType: 'UNIT', traits: ['Zeon'], count: 1 },
              },
            ],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });
    const zeonEnemy = makeCard({ cardNo: 'EN-Z', name: 'Zaku', traits: ['Zeon'], ap: 2, hp: 5 });
    const fedEnemy = makeCard({ cardNo: 'EN-F', name: 'GM', traits: ['EFF'], ap: 2, hp: 5 });

    const rushState = makeBaseState({ turn: 4 });
    rushState.players.A.battleArea = [makeUnit('A-R', rushUnit, { deployedTurn: 4 })];
    rushState.players.B.battleArea = [
      makeUnit('B-Z', zeonEnemy, { rested: true, deployedTurn: 1 }),
      makeUnit('B-F', fedEnemy, { rested: true, deployedTurn: 1 }),
    ];

    expect(evaluateUnitEffectiveState(rushState.players.A.battleArea[0], rushState, 'A').canAttack).toBe(true);
    expect(evaluateUnitEffectiveState(rushState.players.A.battleArea[0], rushState, 'A').canAttackPlayer).toBe(false);

    const shieldFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: rushState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-R' }],
      witness: {},
    });
    expect(shieldFail.legal).toBe(false);
    if (!shieldFail.legal) expect(shieldFail.reason).toBe('SUMMON_SICKNESS');

    const nonMatchFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: rushState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-R', targetId: 'B-F' }],
      witness: {},
    });
    expect(nonMatchFail.legal).toBe(false);
    if (!nonMatchFail.legal) expect(nonMatchFail.reason).toBe('SUMMON_SICKNESS');

    const okRush = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: rushState },
      playLine: [
        { type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-R', clauseIndex: 1 },
        { type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-R', targetId: 'B-Z' },
      ],
      witness: { modalChoices: [1], targets: [['B-Z']] },
    });
    expect(okRush.legal).toBe(true);
    if (okRush.legal) {
      const optTok = okRush.finalState.players.A.battleArea[1];
      const cloneTok = okRush.finalState.players.A.battleArea[2];
      expect(optTok.card.name).toBe('Strike Opt');
      expect(optTok.card.compiledEffect?.keywords[0]?.name).toBe('First Strike');
      expect(cloneTok.card.name).toBe('Rush Unit');
      expect(cloneTok.card.ap).toBe(5);
      expect(okRush.finalState.players.B.battleArea.some((u) => u.instanceId === 'B-Z')).toBe(false);
    }

    // ReplacementEffectAst.interceptedTarget + REST_OTHER
    const repBase = makeCard({
      cardNo: 'V3-REPBASE',
      printId: 'V3-REPBASE',
      type: 'BASE',
      compiledEffect: {
        cardNo: 'V3-REPBASE',
        sourcePrintId: 'V3-REPBASE',
        name: 'Guard Base',
        type: 'BASE',
        color: 'White',
        keywords: [],
        abilities: [
          {
            kind: 'REPLACEMENT_EFFECT',
            clauseIndex: 0,
            raw: 'Rest this Base instead of resting an (Orb) Unit.',
            scope: 'ACTIVE_ZONE',
            intercepts: 'WOULD_REST',
            subject: { owner: 'SELF', self: true },
            interceptedTarget: { owner: 'SELF', cardType: 'UNIT', traits: ['Orb'] },
            optional: true,
            outcome: { kind: 'REST_OTHER', target: { owner: 'SELF', self: true } },
            maxPerEventInstance: 1,
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });
    const restCmd = makeCard({
      cardNo: 'V3-REST',
      printId: 'V3-REST',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      compiledEffect: {
        cardNo: 'V3-REST',
        sourcePrintId: 'V3-REST',
        name: 'Rest Enemy',
        type: 'COMMAND',
        color: 'Green',
        keywords: [],
        abilities: [
          {
            kind: 'EFFECT_CLAUSE',
            clauseIndex: 0,
            raw: 'Rest 1 enemy Unit.',
            timings: ['MAIN'],
            oncePerTurn: false,
            steps: [{ action: 'REST', target: { owner: 'ENEMY', cardType: 'UNIT', count: 1 } }],
          },
        ],
        synergy: { requires: [], enables: [] },
        prerequisites: [],
        effectStyles: [],
      },
    });
    const repState = makeBaseState({ turn: 4 });
    repState.players.A.activeResources = 4;
    repState.players.A.hand = [restCmd];
    repState.players.B.base = { instanceId: 'B-BASE', card: repBase, damage: 0 };
    repState.players.B.battleArea = [
      makeUnit('B-ORB', makeCard({ cardNo: 'BO', traits: ['Orb'] }), { deployedTurn: 1 }),
      makeUnit('B-NON', makeCard({ cardNo: 'BN', traits: ['Zeon'] }), { deployedTurn: 1 }),
    ];

    const nonMatchRep = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: repState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['B-NON']] },
    });
    expect(nonMatchRep.legal).toBe(true);
    if (nonMatchRep.legal) {
      expect(nonMatchRep.finalState.players.B.battleArea.find((u) => u.instanceId === 'B-NON')?.rested).toBe(true);
      expect(nonMatchRep.finalState.players.B.base?.rested).toBeFalsy();
    }

    const matchRep = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: repState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['B-ORB']], replacementChoices: [{ accept: true }] },
    });
    expect(matchRep.legal).toBe(true);
    if (matchRep.legal) {
      expect(matchRep.finalState.players.B.battleArea.find((u) => u.instanceId === 'B-ORB')?.rested).toBe(false);
      expect(matchRep.finalState.players.B.base?.rested).toBe(true);
    }

    repState.players.B.base.rested = true;
    const exhaustedRep = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: repState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['B-ORB']] },
    });
    expect(exhaustedRep.legal).toBe(true);
    if (exhaustedRep.legal) {
      expect(exhaustedRep.finalState.players.B.battleArea.find((u) => u.instanceId === 'B-ORB')?.rested).toBe(true);
    }
  });
});

