import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint, RulesPayload } from '@/types/gundam';
import { compileCardEffect, type CompiledCardEffect } from '@/lib/effect-parser';
import {
  evaluateUnitEffectiveState,
  verifyPlayLine,
  type ChainMatchState,
  type ChainUnitInstance,
} from '@/lib/chain-verifier';

function loadResources() {
  const rules = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'rules.json'), 'utf8')
  ) as RulesPayload;
  const effDir = path.join(process.cwd(), 'data', 'effects');
  const colDir = path.join(process.cwd(), 'data', 'collections');
  const effects = new Map<string, CompiledCardEffect>();
  for (const f of fs.readdirSync(effDir).filter((x) => x.endsWith('.json')).sort()) {
    const shard = JSON.parse(fs.readFileSync(path.join(effDir, f), 'utf8')) as {
      effects: Record<string, CompiledCardEffect>;
    };
    for (const [k, v] of Object.entries(shard.effects)) {
      effects.set(k, v);
    }
  }
  const corpus = new Map<string, GundamCardPrint>();
  for (const f of fs.readdirSync(colDir).filter((x) => x.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(colDir, f), 'utf8')) as {
      cards?: GundamCardPrint[];
    };
    for (const c of raw.cards ?? []) {
      const prev = corpus.get(c.cardNo);
      if (!prev || (prev.isParallel && !c.isParallel)) {
        corpus.set(c.cardNo, { ...c, compiledEffect: effects.get(c.cardNo) });
      }
    }
  }
  return { rules, corpus };
}

function makeCard(overrides: Partial<GundamCardPrint>): GundamCardPrint {
  const base: GundamCardPrint = {
    printId: 'TST-001',
    cardNo: 'TST-001',
    name: 'Test Unit',
    rarity: 'C',
    blockIcon: '1',
    lv: 2,
    cost: 1,
    color: 'Blue',
    type: 'UNIT',
    effect: '',
    zones: ['Space'],
    traits: [],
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

function makeUnit(
  id: string,
  card: GundamCardPrint,
  opts: Partial<ChainUnitInstance> = {}
): ChainUnitInstance {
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

function makeState(turn = 6): ChainMatchState {
  return {
    turn,
    phase: 'MAIN',
    activeSide: 'A',
    pendingActionStep: null,
    players: {
      A: {
        hand: [],
        deck: [],
        trash: [],
        battleArea: [],
        base: null,
        shields: [{ id: 'A-SH-1', card: makeCard({ cardNo: 'SH-A1', name: 'Shield A' }) }],
        activeResources: turn,
        restedResources: 0,
        exResources: 0,
      },
      B: {
        hand: [],
        deck: [],
        trash: [],
        battleArea: [],
        base: null,
        shields: [{ id: 'B-SH-1', card: makeCard({ cardNo: 'SH-B1', name: 'Shield B' }) }],
        activeResources: turn,
        restedResources: 0,
        exResources: 0,
      },
    },
  };
}

describe('ADR-0007 Gate 3b: All 8 Official FAQ Ruling Classes in lib/chain-verifier.ts', () => {
  const { rules, corpus } = loadResources();
  const card = (cardNo: string): GundamCardPrint => {
    const found = corpus.get(cardNo);
    if (!found) throw new Error(`Missing corpus card ${cardNo}`);
    return found;
  };
  const assertFaqExists = (cardNo: string, questionSubstring: string) => {
    const list = rules.cardFaqs[cardNo] ?? [];
    expect(
      list.some((f) => f.q.includes(questionSubstring)),
      `Expected FAQ on ${cardNo} containing "${questionSubstring}"`
    ).toBe(true);
  };

  it('Class 1 (Start-Phase FREEZE vs CANT_SET_ACTIVE): GD02-004 skips Start Phase untap yet allows GD01-121 SET_ACTIVE, while paired GD06-037 blocks effect untaps', () => {
    assertFaqExists('GD02-004', 'GD01-121 Midair Modifications');
    assertFaqExists('ST08-009', 'GD01-121 Midair Modifications');

    const pilot = makeCard({ cardNo: 'TST-PIL', name: 'Test Pilot', type: 'PILOT', lv: 1, cost: 1, ap: 1, hp: 1 });
    const blockerEnemy = makeCard({ cardNo: 'EN-BLK', name: 'Blocker Unit', ap: 2, hp: 3, effect: '<Blocker>' });

    // GD02-004 Byarlant freezes rested enemy Blocker: stays rested after PASS_TURN, then GD01-121 sets it active
    const freezeState = makeState(5);
    freezeState.players.A.battleArea = [makeUnit('A-BYA', card('GD02-004'))];
    freezeState.players.A.hand = [pilot];
    freezeState.players.B.battleArea = [makeUnit('B-BLK', blockerEnemy, { rested: true })];
    freezeState.players.B.hand = [card('GD01-121')];

    const afterPass = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: freezeState },
      playLine: [
        { type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-BYA' },
        { type: 'PASS_TURN', side: 'A' },
      ],
      witness: { targets: [['B-BLK']] },
    });
    expect(afterPass.legal).toBe(true);
    if (afterPass.legal) {
      expect(afterPass.finalState.players.B.battleArea[0]?.rested).toBe(true);
    }

    const readyByEffect = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: freezeState },
      playLine: [
        { type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-BYA' },
        { type: 'PASS_TURN', side: 'A' },
        { type: 'PLAY_COMMAND', side: 'B', handIndex: 0 },
      ],
      witness: { targets: [['B-BLK'], ['B-BLK']] },
    });
    expect(readyByEffect.legal).toBe(true);
    if (readyByEffect.legal) {
      expect(readyByEffect.finalState.players.B.battleArea[0]?.rested).toBe(false);
    }

    // Paired GD06-037 Reginlaze Julia (Layer-4 CANT_SET_ACTIVE aura) blocks GD01-121 from readying enemy Unit
    const auraState = makeState(6);
    auraState.activeSide = 'B';
    auraState.players.A.battleArea = [makeUnit('A-JUL', card('GD06-037'), { pairedPilot: pilot })];
    auraState.players.B.battleArea = [makeUnit('B-BLK', blockerEnemy, { rested: true })];
    auraState.players.B.hand = [card('GD01-121')];

    const blockedByAura = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: auraState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'B', handIndex: 0 }],
      witness: { targets: [['B-BLK']] },
    });
    expect(blockedByAura.legal).toBe(true);
    if (blockedByAura.legal) {
      expect(blockedByAura.finalState.players.B.battleArea[0]?.rested).toBe(true);
    }

    // GD06-037 only blocks enemy effects, not Start Phase untap during PASS_TURN
    const startPhaseState = makeState(5);
    startPhaseState.activeSide = 'A';
    startPhaseState.players.A.battleArea = [makeUnit('A-JUL', card('GD06-037'), { pairedPilot: pilot })];
    startPhaseState.players.B.battleArea = [makeUnit('B-BLK', blockerEnemy, { rested: true })];

    const startPhaseUntap = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: startPhaseState },
      playLine: [{ type: 'PASS_TURN', side: 'A' }],
      witness: {},
    });
    expect(startPhaseUntap.legal).toBe(true);
    if (startPhaseUntap.legal) {
      expect(startPhaseUntap.finalState.players.B.battleArea[0]?.rested).toBe(false);
    }
  });

  it('Class 2 (Mandatory single/dual CHOOSE_TARGETS vs partial sequential execution): GD01-103, EB01-072, GD05-110, ST13-009, and GD03-039', () => {
    assertFaqExists('GD01-103', 'only choose an enemy Unit');
    assertFaqExists('EB01-072', 'only choose an enemy Unit');
    assertFaqExists('GD05-110', 'no enemy Units in play');
    assertFaqExists('ST13-009', 'only one Unit card');
    assertFaqExists('GD03-039', 'no enemy Units with 2 or less AP');

    const efUnit = makeCard({ cardNo: 'EF-1', name: 'GM', traits: ['Earth Federation'], lv: 2, ap: 2, hp: 3 });
    const enemyUnit = makeCard({ cardNo: 'EN-1', name: 'Zaku II', lv: 3, ap: 2, hp: 3 });

    // GD01-103 fails NO_LEGAL_TARGET when friendly (Earth Federation) active Unit is missing
    const cogFailState = makeState(5);
    cogFailState.players.A.hand = [card('GD01-103')];
    cogFailState.players.B.battleArea = [makeUnit('B-1', enemyUnit)];
    const cogFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: cogFailState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(cogFail.legal).toBe(false);
    if (!cogFail.legal) expect(cogFail.reason).toBe('NO_LEGAL_TARGET');

    // GD01-103 succeeds and rests both when both legal targets exist
    const cogOkState = makeState(5);
    cogOkState.players.A.hand = [card('GD01-103')];
    cogOkState.players.A.battleArea = [makeUnit('A-EF', efUnit)];
    cogOkState.players.B.battleArea = [makeUnit('B-1', enemyUnit)];
    const cogOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: cogOkState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['A-EF'], ['B-1']] },
    });
    expect(cogOk.legal).toBe(true);
    if (cogOk.legal) {
      expect(cogOk.finalState.players.A.battleArea[0]?.rested).toBe(true);
      expect(cogOk.finalState.players.B.battleArea[0]?.rested).toBe(true);
    }

    // EB01-072 Yuu Kajima: triggered dual target does NOT rest enemy if friendly active <Blocker> is missing
    const yuuState = makeState(5);
    yuuState.players.A.hand = [card('EB01-072')];
    yuuState.players.A.battleArea = [makeUnit('A-NO-BLK', efUnit)];
    yuuState.players.B.battleArea = [makeUnit('B-1', enemyUnit)];
    const yuuRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: yuuState },
      playLine: [{ type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-NO-BLK' }],
      witness: {},
    });
    expect(yuuRes.legal).toBe(true);
    if (yuuRes.legal) {
      expect(yuuRes.finalState.players.B.battleArea[0]?.rested).toBe(false);
    }

    // GD05-110 Darkness Finger: cannot play without enemy Unit even with Master Gundam in play
    const dfState = makeState(6);
    dfState.players.A.hand = [card('GD05-110')];
    dfState.players.A.battleArea = [makeUnit('A-MG', card('GD05-033'))];
    const dfFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: dfState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(dfFail.legal).toBe(false);
    if (!dfFail.legal) expect(dfFail.reason).toBe('NO_LEGAL_TARGET');

    // ST13-009 Gundam Pharact: exact 2 Unit cards required in enemy trash; 1 Unit card -> 0 exiled
    const pharactState = makeState(6);
    pharactState.players.A.battleArea = [makeUnit('A-PH', card('ST13-009'))];
    pharactState.players.B.trash = [enemyUnit];
    const pharactRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: pharactState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-PH' }],
      witness: {},
    });
    expect(pharactRes.legal).toBe(true);
    if (pharactRes.legal) {
      expect(pharactRes.finalState.players.B.trash.some((c) => c.cardNo === 'EN-1')).toBe(true);
      expect(pharactRes.finalState.players.B.exiled ?? []).toHaveLength(0);
    }

    // GD03-039 Red Gundam: partial sequential execution rests friendly (Clan) Unit even with 0 enemy Units
    const clanAlly = makeCard({ cardNo: 'CLAN-1', name: 'Clan Ally', traits: ['Clan'], lv: 2, ap: 3, hp: 3 });
    const redState = makeState(6);
    redState.players.A.hand = [card('GD03-039')];
    redState.players.A.battleArea = [makeUnit('A-CLAN', clanAlly)];
    const redRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: redState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: { targets: [['A-CLAN']] },
    });
    expect(redRes.legal).toBe(true);
    if (redRes.legal) {
      expect(redRes.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-CLAN')?.rested).toBe(true);
    }
  });

  it('Class 3 (■ modal branch exclusivity): ST12-015 and GD05-102 check targets and execute only the chosen branch', () => {
    assertFaqExists('ST12-015', 'no enemy Units that are Lv.2 or lower');
    assertFaqExists('GD05-102', 'no enemy Units with 5 or less HP');

    const atkUnit = makeCard({ cardNo: 'ATK-5', name: 'Lv5 Attacker', lv: 5, ap: 4, hp: 6 });
    const defAlly = makeCard({ cardNo: 'DEF-1', name: 'Friendly Unit', lv: 3, ap: 3, hp: 4 });

    // ST12-015 Two Unicorns during Action Step: branch 0 fails (no Lv<=2 enemy), branch 1 succeeds (damages both)
    const uniState = makeState(6);
    uniState.players.A.battleArea = [makeUnit('A-ATK', atkUnit)];
    uniState.players.B.hand = [card('ST12-015')];
    uniState.players.B.battleArea = [makeUnit('B-ALLY', defAlly)];

    const branch0Fail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: uniState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-ATK' }],
      witness: {
        actionSteps: [{ kind: 'PLAY_ACTION', side: 'B', handIndex: 0 }, { kind: 'PASS', side: 'A' }],
        modalChoices: [0],
      },
    });
    expect(branch0Fail.legal).toBe(false);
    if (!branch0Fail.legal) expect(branch0Fail.reason).toBe('NO_LEGAL_TARGET');

    const branch1Ok = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: uniState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-ATK' }],
      witness: {
        actionSteps: [{ kind: 'PLAY_ACTION', side: 'B', handIndex: 0 }, { kind: 'PASS', side: 'A' }],
        modalChoices: [1],
        targets: [['B-ALLY'], ['A-ATK']],
      },
    });
    expect(branch1Ok.legal).toBe(true);
    if (branch1Ok.legal) {
      expect(branch1Ok.finalState.players.A.battleArea[0]?.damage).toBe(2);
      expect(branch1Ok.finalState.players.B.battleArea[0]?.damage).toBe(2);
    }

    // GD05-102 Wings of Light: branch 0 fails (enemy has 6 HP > 5), branch 1 heals friendly Unit by 3
    const wolState = makeState(6);
    wolState.players.A.battleArea = [makeUnit('A-ATK', atkUnit)];
    wolState.players.B.hand = [card('GD05-102')];
    wolState.players.B.battleArea = [makeUnit('B-DMG', defAlly, { damage: 3 })];

    const wolBranch0Fail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: wolState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-ATK' }],
      witness: {
        actionSteps: [{ kind: 'PLAY_ACTION', side: 'B', handIndex: 0 }, { kind: 'PASS', side: 'A' }],
        modalChoices: [0],
      },
    });
    expect(wolBranch0Fail.legal).toBe(false);
    if (!wolBranch0Fail.legal) expect(wolBranch0Fail.reason).toBe('NO_LEGAL_TARGET');

    const wolBranch1Ok = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: wolState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-ATK' }],
      witness: {
        actionSteps: [{ kind: 'PLAY_ACTION', side: 'B', handIndex: 0 }, { kind: 'PASS', side: 'A' }],
        modalChoices: [1],
        targets: [['B-DMG']],
      },
    });
    expect(wolBranch1Ok.legal).toBe(true);
    if (wolBranch1Ok.legal) {
      expect(wolBranch1Ok.finalState.players.B.battleArea[0]?.damage).toBe(0);
    }
  });

  it('Class 4 (Cost-only vs Lv.+cost reductions): GD01-070 keeps Lv.5, while ST08-001 and GD05-004 reduce both Lv. and Cost', () => {
    assertFaqExists('GD01-070', 'Is Lv. also reduced');
    assertFaqExists('ST08-001', 'Lv.6 cost 5 when three enemy Units');
    assertFaqExists('GD05-004', 'Lv.0 cost 0');

    const dummyCmd = makeCard({ cardNo: 'CMD-T', type: 'COMMAND', effect: '【Main】Draw 1.' });

    // GD01-070 Gundam Aerial (Lv.5, Cost 3, -2 cost with 4 Commands in trash): Lv stays 5!
    const aerialLowLv = makeState(4);
    aerialLowLv.players.A.hand = [card('GD01-070')];
    aerialLowLv.players.A.trash = [dummyCmd, dummyCmd, dummyCmd, dummyCmd];
    const aerialFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: aerialLowLv },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(aerialFail.legal).toBe(false);
    if (!aerialFail.legal) expect(aerialFail.reason).toBe('INSUFFICIENT_LV');

    const aerialOkState = makeState(5);
    aerialOkState.players.A.activeResources = 1;
    aerialOkState.players.A.restedResources = 4; // Lv = 5, active = 1 (pays reduced cost 1)
    aerialOkState.players.A.hand = [card('GD01-070')];
    aerialOkState.players.A.trash = [dummyCmd, dummyCmd, dummyCmd, dummyCmd];
    const aerialOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: aerialOkState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(aerialOk.legal).toBe(true);
    if (aerialOk.legal) {
      expect(aerialOk.finalState.players.A.activeResources).toBe(0);
      expect(aerialOk.finalState.players.A.battleArea).toHaveLength(1);
    }

    // ST08-001 Ξ Gundam (Lv.9 Cost 8): with 3 enemy Units, plays as Lv.6 Cost 5
    const enemyFiller = makeCard({ cardNo: 'EN-F', lv: 2, ap: 2, hp: 2 });
    const xiState = makeState(6);
    xiState.players.A.activeResources = 5;
    xiState.players.A.restedResources = 1; // Lv = 6, active = 5
    xiState.players.A.hand = [card('ST08-001')];
    xiState.players.B.battleArea = [
      makeUnit('B-1', enemyFiller),
      makeUnit('B-2', enemyFiller),
      makeUnit('B-3', enemyFiller),
    ];
    const xiOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: xiState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(xiOk.legal).toBe(true);
    if (xiOk.legal) {
      expect(xiOk.finalState.players.A.activeResources).toBe(0);
      expect(xiOk.finalState.players.A.battleArea[0]?.card.cardNo).toBe('ST08-001');
    }

    // GD05-004 Akatsuki (Oowashi) (Lv.6 Cost 6): with 4 friendly (Orb) Units Lv<=5, plays as Lv.2 Cost 2
    const orbUnit = makeCard({ cardNo: 'ORB-1', traits: ['Orb'], lv: 3, ap: 2, hp: 2 });
    const akaState = makeState(2);
    akaState.players.A.activeResources = 2;
    akaState.players.A.hand = [card('GD05-004')];
    akaState.players.A.battleArea = [
      makeUnit('A-O1', orbUnit),
      makeUnit('A-O2', orbUnit),
      makeUnit('A-O3', orbUnit),
      makeUnit('A-O4', orbUnit),
    ];
    const akaOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: akaState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: {},
    });
    expect(akaOk.legal).toBe(true);
    if (akaOk.legal) {
      expect(akaOk.finalState.players.A.activeResources).toBe(0);
      expect(akaOk.finalState.players.A.battleArea).toHaveLength(5);
    }
  });

  it('Class 5 (Command Pilot zone identity & paired ACTIVATE_PAIRED_EFFECT): GD01-109 excludes Command Pilots in Deck, while GD05-044/GD06-066 fire MAIN vs ACTION in place', () => {
    assertFaqExists('GD01-109', 'Command card with an (Operation Meteor) or (G Team) 【Pilot】 effect');
    assertFaqExists('GD06-066', 'does that card\'s cost need to be paid');
    assertFaqExists('GD06-066', 'placed into the trash');

    const nonMatch = makeCard({ cardNo: 'NON-1', traits: ['Zeon'], type: 'UNIT' });

    // GD01-109 looking at top 5 containing ST02-013 (Operation Meteor Command Pilot): cannot add it to hand!
    const pathState = makeState(5);
    pathState.players.A.hand = [card('GD01-109')];
    pathState.players.A.deck = [card('ST02-013'), nonMatch, nonMatch, nonMatch, nonMatch];
    const pathNoPick = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: pathState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { optionalAccepts: [true] },
    });
    expect(pathNoPick.legal).toBe(true);
    if (pathNoPick.legal) {
      expect(pathNoPick.finalState.players.A.hand).toHaveLength(0);
      expect(pathNoPick.finalState.players.A.deck).toHaveLength(5);
    }

    // With a true (Operation Meteor) Pilot GD01-090 in top 5, GD01-109 adds GD01-090 to hand
    const pathWithPilot = makeState(5);
    pathWithPilot.players.A.hand = [card('GD01-109')];
    pathWithPilot.players.A.deck = [card('ST02-013'), card('GD01-090'), nonMatch, nonMatch, nonMatch];
    const pathPick = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: pathWithPilot },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { optionalAccepts: [true] },
    });
    expect(pathPick.legal).toBe(true);
    if (pathPick.legal) {
      expect(pathPick.finalState.players.A.hand.map((c) => c.cardNo)).toEqual(['GD01-090']);
    }

    // GD06-066 Shadow Gundam paired with GD06-119 Sturm und Drang (【Action】): fires 【Action】 at 0 cost and stays paired!
    const shadowState = makeState(6);
    shadowState.players.A.activeResources = 0;
    shadowState.players.A.restedResources = 6; // 0 active resources proves 0-cost execution
    shadowState.players.A.battleArea = [
      makeUnit('A-SHD', card('GD06-066'), { pairedPilot: card('GD06-119') }),
    ];
    shadowState.players.B.battleArea = [
      makeUnit('B-LOW', makeCard({ cardNo: 'EN-HP3', ap: 2, hp: 3 })),
    ];
    const shadowOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: shadowState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-SHD' }],
      witness: { targets: [['B-LOW']] },
    });
    expect(shadowOk.legal).toBe(true);
    if (shadowOk.legal) {
      expect(shadowOk.finalState.players.B.battleArea[0]?.rested).toBe(true);
      expect(shadowOk.finalState.players.A.battleArea[0]?.pairedPilot?.cardNo).toBe('GD06-119');
      expect(shadowOk.finalState.players.A.trash).toHaveLength(0);
    }

    // GD05-044 Gundam Rose paired with GD05-113 Rose Screamer (【Main】): fires 【Main】 (+2 AP) at 0 cost and stays paired!
    const roseState = makeState(6);
    roseState.players.A.activeResources = 0;
    roseState.players.A.restedResources = 6;
    roseState.players.A.battleArea = [
      makeUnit('A-ROSE', card('GD05-044'), { pairedPilot: card('GD05-113') }),
      makeUnit('A-MF', makeCard({ cardNo: 'MF-3', traits: ['MF'], ap: 3, hp: 3 })),
    ];
    const roseOk = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: roseState },
      playLine: [{ type: 'ATTACK_SHIELD', side: 'A', attackerId: 'A-ROSE' }],
      witness: { targets: [['A-MF']], optionalAccepts: [false] },
    });
    expect(roseOk.legal).toBe(true);
    if (roseOk.legal) {
      const mfUnit = roseOk.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-MF')!;
      expect(evaluateUnitEffectiveState(mfUnit, roseOk.finalState, 'A').ap).toBe(5);
      expect(roseOk.finalState.players.A.battleArea[0]?.pairedPilot?.cardNo).toBe('GD05-113');
    }
  });

  it('Class 6 (ReplacementEffectAst.interceptedTarget presence & caps): GD03-079 requires a Base, and GD05-124 requires a Unit and caps at 1 of 2 Units', () => {
    assertFaqExists('GD03-079', 'no friendly Bases in play');
    assertFaqExists('GD05-124', 'no other Units');
    assertFaqExists('GD05-124', 'instead of the two Units');

    // GD03-079 G-Defenser + GD02-069 Zeta Gundam: fails NO_LEGAL_TARGET when no friendly Base is in play
    const noBaseState = makeState(6);
    noBaseState.players.A.battleArea = [
      makeUnit('A-ZETA', card('GD02-069'), { pairedPilot: card('GD02-097'), rested: true }),
      makeUnit('A-GDEF', card('GD03-079')),
    ];
    const noBaseRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: noBaseState },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-ZETA', clauseIndex: 0 }],
      witness: {},
    });
    expect(noBaseRes.legal).toBe(false);
    if (!noBaseRes.legal) expect(noBaseRes.reason).toBe('NO_LEGAL_TARGET');

    // With an active friendly Base in play, G-Defenser rests instead of the Base and Zeta sets active!
    const withBaseState = makeState(6);
    withBaseState.players.A.base = { instanceId: 'A-BASE', card: makeCard({ cardNo: 'BASE-1', type: 'BASE', hp: 5 }), damage: 0 };
    withBaseState.players.A.battleArea = [
      makeUnit('A-ZETA', card('GD02-069'), { pairedPilot: card('GD02-097'), rested: true }),
      makeUnit('A-GDEF', card('GD03-079')),
    ];
    const withBaseRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: withBaseState },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-ZETA', clauseIndex: 0 }],
      witness: { replacementChoices: [{ accept: true }] },
    });
    expect(withBaseRes.legal).toBe(true);
    if (withBaseRes.legal) {
      expect(withBaseRes.finalState.players.A.base?.rested).toBeFalsy();
      expect(withBaseRes.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-GDEF')?.rested).toBe(true);
      expect(withBaseRes.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-ZETA')?.rested).toBe(false);
    }

    // GD05-124 White Ark + GD04-006 V-Dash Gundam: fails NO_LEGAL_TARGET with no other (League Militaire) Unit
    const noOtherLm = makeState(6);
    noOtherLm.players.A.base = { instanceId: 'A-WA', card: card('GD05-124'), damage: 0 };
    noOtherLm.players.A.battleArea = [makeUnit('A-VD', card('GD04-006'))];
    noOtherLm.players.B.battleArea = [makeUnit('B-E', makeCard({ cardNo: 'E1', hp: 3 }))];
    const vDashFail = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: noOtherLm },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-VD', clauseIndex: 0 }],
      witness: {},
    });
    expect(vDashFail.legal).toBe(false);
    if (!vDashFail.legal) expect(vDashFail.reason).toBe('NO_LEGAL_TARGET');

    // GD05-124 White Ark + GD05-001 V2 Gundam (Rest 2 Units): replaces at most 1 of the 2 Units
    const lmAlly = makeCard({ cardNo: 'LM-1', traits: ['League Militaire'], ap: 2, hp: 2 });
    const v2State = makeState(6);
    v2State.players.A.base = { instanceId: 'A-WA', card: card('GD05-124'), damage: 0 };
    v2State.players.A.battleArea = [
      makeUnit('A-V2', card('GD05-001'), { rested: true }),
      makeUnit('A-LM1', lmAlly),
      makeUnit('A-LM2', lmAlly),
    ];
    const v2Res = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: v2State },
      playLine: [{ type: 'ACTIVATE_ABILITY', side: 'A', sourceId: 'A-V2', clauseIndex: 0 }],
      witness: { targets: [['A-LM1', 'A-LM2']], replacementChoices: [{ accept: true }] },
    });
    expect(v2Res.legal).toBe(true);
    if (v2Res.legal) {
      expect(v2Res.finalState.players.A.base?.rested).toBe(true);
      const lm1Rested = v2Res.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-LM1')?.rested;
      const lm2Rested = v2Res.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-LM2')?.rested;
      expect([lm1Rested, lm2Rested].filter(Boolean)).toHaveLength(1);
      expect(v2Res.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-V2')?.rested).toBe(false);
    }
  });

  it('Class 7 (Mandatory LOOK_TOP prefix vs optional pick): ST13-005 rotates top 5 on declined pick, EB01-067 returns to top, GD01-045 deploys free & triggers Deploy', () => {
    assertFaqExists('ST13-005', 'choose not to activate this 【Deploy】 effect');
    assertFaqExists('EB01-067', 'choose not to activate this 【When Paired】 ability');
    assertFaqExists('GD01-045', 'pay that Unit\'s cost');
    assertFaqExists('GD01-045', 'has a 【Deploy】 effect, does it activate');

    const filler = (n: number) => makeCard({ cardNo: `DK-${n}`, name: `Deck ${n}`, traits: ['Zeon'] });
    const enemy = makeCard({ cardNo: 'EN-1', ap: 2, hp: 3 });

    // ST13-005 GFreD: declining optional Pilot pick still rotates top 5 cards to bottom!
    const gfredState = makeState(6);
    gfredState.players.A.hand = [card('ST13-005')];
    gfredState.players.A.deck = [card('GD01-090'), filler(1), filler(2), filler(3), filler(4), filler(5)];
    gfredState.players.B.battleArea = [
      makeUnit('B-1', enemy),
      makeUnit('B-2', enemy),
      makeUnit('B-3', enemy),
      makeUnit('B-4', enemy),
    ];
    const gfredDecline = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: gfredState },
      playLine: [{ type: 'DEPLOY_UNIT', side: 'A', handIndex: 0 }],
      witness: { optionalAccepts: [false] },
    });
    expect(gfredDecline.legal).toBe(true);
    if (gfredDecline.legal) {
      expect(gfredDecline.finalState.players.A.hand).toHaveLength(0);
      expect(gfredDecline.finalState.players.A.deck[0]?.cardNo).toBe('DK-5');
      expect(gfredDecline.finalState.players.A.deck).toHaveLength(6);
    }

    // EB01-067 Asuna Elmarit: pickedDestination: TOP returns matching (G Generation) Unit to top (NOT hand)
    const gGenUnit = makeCard({ cardNo: 'GG-1', traits: ['G Generation'], type: 'UNIT' });
    const asunaState = makeState(5);
    asunaState.players.A.hand = [card('EB01-067')];
    asunaState.players.A.battleArea = [makeUnit('A-U', filler(99))];
    asunaState.players.A.deck = [filler(1), gGenUnit, filler(2), filler(3)];
    const asunaRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: asunaState },
      playLine: [{ type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-U' }],
      witness: { optionalAccepts: [true] },
    });
    expect(asunaRes.legal).toBe(true);
    if (asunaRes.legal) {
      expect(asunaRes.finalState.players.A.hand).toHaveLength(0);
      expect(asunaRes.finalState.players.A.deck[0]?.cardNo).toBe('GG-1');
      expect(asunaRes.finalState.players.A.deck[1]?.cardNo).toBe('DK-3');
    }

    // GD01-045 Duel Gundam (Assault Shroud): deploys GD04-056 free (0 resources spent) and fires its 【Deploy】!
    const duelPilot = makeCard({ cardNo: 'PIL-1', type: 'PILOT', lv: 1, cost: 1, ap: 1, hp: 1 });
    const duelState = makeState(5);
    duelState.players.A.activeResources = 1;
    duelState.players.A.restedResources = 4; // only enough to pay Pilot cost 1; deployed Unit must be free
    duelState.players.A.hand = [duelPilot];
    duelState.players.A.battleArea = [makeUnit('A-DUEL', card('GD01-045'))];
    duelState.players.A.deck = [filler(1), card('GD04-056'), filler(2), filler(3)];
    duelState.players.B.battleArea = [makeUnit('B-E1', enemy)];
    const duelRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: duelState },
      playLine: [{ type: 'PAIR_PILOT', side: 'A', handIndex: 0, targetUnitId: 'A-DUEL' }],
      witness: { optionalAccepts: [true], targets: [['B-E1']] },
    });
    expect(duelRes.legal).toBe(true);
    if (duelRes.legal) {
      const deployed = duelRes.finalState.players.A.battleArea.find((u) => u.card.cardNo === 'GD04-056');
      expect(deployed).toBeDefined();
      expect(deployed?.damage).toBe(1);
      expect(duelRes.finalState.players.B.battleArea[0]?.rested).toBe(true);
    }
  });

  it('Class 8 (No-op state changes & mutual-destruction survival): GD02-002 preserves oncePerTurn on active no-op, GD02-085 ignores 0-HP heal, GD03-097 fires on mutual death, GD03-052 separates effect destroy', () => {
    assertFaqExists('GD02-002', 'While this Unit is active');
    assertFaqExists('GD02-085', 'undamaged Unit receives a recover HP effect');
    assertFaqExists('GD03-097', 'both Units are destroyed in battle');
    assertFaqExists('GD03-052', 'destroys an enemy Unit with its second effect'.replace('destroys an enemy Unit', 'deals battle damage and destroys an enemy Unit'));

    // GD02-002 Gundam Epyon: already-active no-op does NOT consume oncePerTurn; later rested Epyon DOES ready!
    const allyKiller = makeCard({ cardNo: 'ALLY-K', ap: 4, hp: 4 });
    const smallEnemy = makeCard({ cardNo: 'EN-SM', ap: 1, hp: 2 });
    const epyonState = makeState(7);
    epyonState.players.A.battleArea = [
      makeUnit('A-EPY', card('GD02-002'), { pairedPilot: card('ST02-011'), rested: false }),
      makeUnit('A-ALLY', allyKiller, { rested: false }),
    ];
    epyonState.players.B.battleArea = [
      makeUnit('B-E1', smallEnemy, { rested: true }),
      makeUnit('B-E2', smallEnemy, { rested: true }),
    ];
    const epyonRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: epyonState },
      playLine: [
        { type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-ALLY', targetId: 'B-E1' },
        { type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-EPY', targetId: 'B-E2' },
      ],
      witness: {},
    });
    expect(epyonRes.legal).toBe(true);
    if (epyonRes.legal) {
      expect(epyonRes.finalState.players.A.battleArea.find((u) => u.instanceId === 'A-EPY')?.rested).toBe(false);
    }

    // GD02-085 Four Murasame: undamaged RECOVER_HP does NOT fire WHEN_RECOVER_HP; damaged RECOVER_HP DOES draw 1
    const healCmd = makeCard({
      cardNo: 'TST-HEAL',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      effect: '【Main】Choose 1 of your Units. It recovers 2 HP.',
    });
    const fourUndamaged = makeState(6);
    fourUndamaged.players.A.hand = [healCmd];
    fourUndamaged.players.A.deck = [makeCard({ cardNo: 'DRAW-1' })];
    fourUndamaged.players.A.battleArea = [
      makeUnit('A-PSY', card('GD02-001'), { pairedPilot: card('GD02-085'), damage: 0 }),
    ];
    const fourNoOp = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: fourUndamaged },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['A-PSY']] },
    });
    expect(fourNoOp.legal).toBe(true);
    if (fourNoOp.legal) {
      expect(fourNoOp.finalState.players.A.hand).toHaveLength(0);
    }

    const fourDamaged = makeState(6);
    fourDamaged.players.A.hand = [healCmd];
    fourDamaged.players.A.deck = [makeCard({ cardNo: 'DRAW-1' })];
    fourDamaged.players.A.battleArea = [
      makeUnit('A-PSY', card('GD02-001'), { pairedPilot: card('GD02-085'), damage: 2 }),
    ];
    const fourHealed = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: fourDamaged },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['A-PSY']] },
    });
    expect(fourHealed.legal).toBe(true);
    if (fourHealed.legal) {
      expect(fourHealed.finalState.players.A.battleArea[0]?.damage).toBe(0);
      expect(fourHealed.finalState.players.A.hand.map((c) => c.cardNo)).toEqual(['DRAW-1']);
    }

    // GD03-097 Wistario Afam: mutual destruction still fires WHEN_DESTROY_BY_BATTLE (LOOK_TOP 2: 1 top, 1 trash)
    const mutualEnemy = makeCard({ cardNo: 'EN-MUT', ap: 6, hp: 4 });
    const wistState = makeState(6);
    wistState.players.A.deck = [makeCard({ cardNo: 'TOP-1' }), makeCard({ cardNo: 'TOP-2' })];
    wistState.players.A.battleArea = [
      makeUnit('A-HAJ', card('GD03-055'), { pairedPilot: card('GD03-097') }),
    ];
    wistState.players.B.battleArea = [makeUnit('B-MUT', mutualEnemy, { rested: true })];
    const wistRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: wistState },
      playLine: [{ type: 'ATTACK_UNIT', side: 'A', attackerId: 'A-HAJ', targetId: 'B-MUT' }],
      witness: {},
    });
    expect(wistRes.legal).toBe(true);
    if (wistRes.legal) {
      expect(wistRes.finalState.players.A.battleArea).toHaveLength(0);
      expect(wistRes.finalState.players.B.battleArea).toHaveLength(0);
      expect(wistRes.finalState.players.A.deck.map((c) => c.cardNo)).toEqual(['TOP-1']);
      expect(wistRes.finalState.players.A.trash.some((c) => c.cardNo === 'TOP-2')).toBe(true);
    }

    // GD03-052 Gundam Virtue: effect DESTROY does not count as destroying with battle damage for GD02-002 Epyon
    const destroyCmd = makeCard({
      cardNo: 'TST-EDEST',
      type: 'COMMAND',
      lv: 1,
      cost: 1,
      effect: '【Main】Choose 1 enemy Unit. Destroy it.',
    });
    const effDestState = makeState(6);
    effDestState.players.A.hand = [destroyCmd];
    effDestState.players.A.battleArea = [
      makeUnit('A-EPY', card('GD02-002'), { pairedPilot: card('ST02-011'), rested: true }),
    ];
    effDestState.players.B.battleArea = [makeUnit('B-E1', smallEnemy)];
    const effDestRes = verifyPlayLine({
      mode: { kind: 'CONCRETE_SNAPSHOT', state: effDestState },
      playLine: [{ type: 'PLAY_COMMAND', side: 'A', handIndex: 0 }],
      witness: { targets: [['B-E1']] },
    });
    expect(effDestRes.legal).toBe(true);
    if (effDestRes.legal) {
      expect(effDestRes.finalState.players.A.battleArea[0]?.rested).toBe(true);
    }
  });
});
