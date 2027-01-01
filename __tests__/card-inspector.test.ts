import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint } from '@/types/gundam';
import {
  hypergeometricHitProbability,
  type CompiledCardEffect,
  type EffectShardFile,
} from '@/lib/effect-parser';
import {
  computeDeckLinkStatuses,
  computeReliableCopyTarget,
  createBlankCustomDeck,
  evaluateCardDeckFit,
  evaluateCardIdentity,
  resolveCardMap,
} from '@/lib/deck-engine';

function loadRealCatalog(): GundamCardPrint[] {
  const effectsDir = path.join(process.cwd(), 'data', 'effects');
  const effectsByCardNo = new Map<string, CompiledCardEffect>();
  for (const file of fs.readdirSync(effectsDir).filter((f) => f.endsWith('.json')).sort()) {
    const shard = JSON.parse(fs.readFileSync(path.join(effectsDir, file), 'utf8')) as EffectShardFile;
    for (const [cardNo, eff] of Object.entries(shard.effects ?? {})) {
      effectsByCardNo.set(cardNo, eff);
    }
  }

  const dir = path.join(process.cwd(), 'data', 'collections');
  const out: GundamCardPrint[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const card of (raw.cards ?? []) as GundamCardPrint[]) {
      const compiledEffect = effectsByCardNo.get(card.cardNo);
      out.push(compiledEffect ? { ...card, compiledEffect } : card);
    }
  }
  return out;
}

describe('card-inspector deck-aware helpers', () => {
  const catalog = loadRealCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(catalog);
  const resCard = catalog.find((c) => c.type === 'RESOURCE')!;

  const buildDeck = (name: string, specs: readonly (readonly [string, number])[]) => {
    const deck = createBlankCustomDeck(1);
    deck.name = name;
    deck.mainDeck = specs.map(([cardNo, qty]) => {
      const card = byCardNo.get(cardNo);
      if (!card) throw new Error(`Unknown cardNo: ${cardNo}`);
      return { cardNo: card.cardNo, printId: card.printId, qty };
    });
    deck.resourceDeck = [{ cardNo: resCard.cardNo, printId: resCard.printId, qty: 10 }];
    return deck;
  };

  it('separates Payoffs vs Setup styles, detects stats-only and Burst-only cards, and includes Command Pilots as Link partners', () => {
    const sazabi052 = byCardNo.get('GD05-052')!;
    const sazabiIdentity = evaluateCardIdentity(sazabi052, catalog);
    expect(sazabiIdentity.isStatsOnly).toBe(false);
    expect(sazabiIdentity.setupStyles).toContain('Self-Sacrifice');
    expect(sazabiIdentity.setupStyles).toContain('Trash Fuel');
    expect(sazabiIdentity.payoffStyles).toContain('Trash Payoff');

    const vanillaCard = byCardNo.get('GD01-011')!;
    expect(vanillaCard).toBeDefined();
    const vanillaIdentity = evaluateCardIdentity(vanillaCard, catalog);
    expect(vanillaIdentity.isStatsOnly).toBe(true);
    expect(vanillaIdentity.payoffStyles).toEqual([]);
    expect(vanillaIdentity.setupStyles).toEqual([]);

    const gfred = byCardNo.get('GD03-048')!;
    const gfredIdentity = evaluateCardIdentity(gfred, catalog);
    expect(gfredIdentity.burst.hasBurst).toBe(true);
    expect(gfredIdentity.burst.burstOnly).toBe(true);

    const gundamRose = byCardNo.get('GD05-044')!;
    const roseIdentity = evaluateCardIdentity(gundamRose, catalog);
    expect(roseIdentity.compatibleLinkPartners.some((p) => p.isCommandPilot)).toBe(true);

    const matchTimeCard = catalog.find((c) => {
      const id = evaluateCardIdentity(c, catalog);
      return id.matchTimeNotes.length > 0;
    });
    expect(matchTimeCard).toBeDefined();
    const emptyDeck = buildDeck('Empty', []);
    const fitOnEmpty = evaluateCardDeckFit(matchTimeCard!, emptyDeck, byPrintId, byCardNo);
    const hasDeadMatchTime = fitOnEmpty.prerequisiteEval.items.some((i) =>
      evaluateCardIdentity(matchTimeCard!, catalog).matchTimeNotes.includes(i.label)
    );
    expect(hasDeadMatchTime).toBe(false);
  });

  it('computes hypergeometric fix tips and Tier 1/2 teammates on Broken vs Fixed Duel Gundam and Purple Sazabi', () => {
    const target9 = computeReliableCopyTarget(50, 9, 1);
    expect(hypergeometricHitProbability(50, target9, 9, 1)).toBeGreaterThanOrEqual(0.5);
    expect(hypergeometricHitProbability(50, target9 - 1, 9, 1)).toBeLessThan(0.5);

    const duelCard = byCardNo.get('GD01-045')!;
    const brokenDeck = buildDeck('Broken Duel Gundam', [
      ['GD01-045', 4],
      ['GD03-033', 4],
      ['GD03-042', 4],
      ['GD04-050', 4],
      ['GD04-055', 4],
      ['GD05-055', 4],
      ['GD06-050', 4],
      ['ST09-002', 4],
      ['ST09-003', 4],
      ['ST09-007', 4],
      ['ST11-005', 4],
      ['ST01-015', 4],
      ['ST04-013', 2],
    ]);
    const brokenFit = evaluateCardDeckFit(duelCard, brokenDeck, byPrintId, byCardNo);
    expect(brokenFit.prerequisiteEval.worstStatus).toBe('DEAD');
    expect(brokenFit.prerequisiteEval.items.some((i) => i.displayText === 'Dead · 0% (0 matches)')).toBe(true);
    expect(brokenFit.reliabilityFactor).toBe(0);
    expect(brokenFit.fixTips.length).toBeGreaterThan(0);
    const tip = brokenFit.fixTips[0];
    const brokenPrereq = brokenFit.prerequisiteEval.items[0].prerequisite;
    expect(tip.addNeeded).toBeGreaterThan(0);
    expect(hypergeometricHitProbability(50, tip.targetMatches, brokenPrereq.drawWindow, brokenPrereq.minHits)).toBeGreaterThanOrEqual(0.5);
    expect(brokenFit.axisStrengths.some((a) => a.potentialScore > a.score)).toBe(true);

    const fixedDeck = buildDeck('Fixed Duel Gundam', [
      ['GD01-045', 4],
      ['GD04-056', 4],
      ['GD01-046', 4],
      ['GD01-049', 4],
      ['GD01-050', 4],
      ['GD01-054', 4],
      ['GD01-055', 4],
      ['GD01-061', 4],
      ['GD01-062', 4],
      ['GD01-063', 4],
      ['GD01-064', 4],
      ['ST01-015', 4],
      ['ST04-013', 2],
    ]);
    const fixedFit = evaluateCardDeckFit(duelCard, fixedDeck, byPrintId, byCardNo);
    expect(['SHAKY', 'RELIABLE']).toContain(fixedFit.prerequisiteEval.worstStatus);
    expect(fixedFit.tier1Teammates.some((t) => t.card.cardNo === 'GD04-056' || t.card.cardNo === 'GD01-046')).toBe(true);

    const sazabiDeck = buildDeck('Purple Sazabi', [
      ['GD05-049', 4],
      ['GD05-052', 4],
      ['GD05-053', 4],
      ['GD05-057', 4],
      ['GD05-129', 4],
    ]);
    const quess = byCardNo.get('GD05-053')!;
    const quessFit = evaluateCardDeckFit(quess, sazabiDeck, byPrintId, byCardNo);
    const tier2Nos = quessFit.tier2Teammates.map((t) => t.card.cardNo);
    expect(new Set(tier2Nos).size).toBe(tier2Nos.length);
    expect(
      quessFit.tier1Teammates.some((t) => t.card.cardNo === 'GD05-049' || t.card.cardNo === 'GD05-052') ||
      quessFit.tier2Teammates.some((t) => t.card.cardNo === 'GD05-049' || t.card.cardNo === 'GD05-052')
    ).toBe(true);
  });

  it('computes deck Link statuses treating Command Pilots without a matching Unit as NONE rather than UNPAIRED', () => {
    const commandPilot = byCardNo.get('GD05-113')!;
    const gundamRose = byCardNo.get('GD05-044')!;
    const regularPilot = catalog.find((c) => c.type === 'PILOT')!;
    const unpairedLinkUnit = catalog.find(
      (c) => c.type === 'UNIT' && c.link && c.cardNo !== gundamRose.cardNo
    )!;

    const soloCmdDeck = buildDeck('Solo Command Pilot', [
      [commandPilot.cardNo, 2],
      [regularPilot.cardNo, 2],
      [unpairedLinkUnit.cardNo, 2],
    ]);
    const soloStatuses = computeDeckLinkStatuses(soloCmdDeck, byPrintId, byCardNo);
    expect(soloStatuses[commandPilot.cardNo]).toBe('NONE');
    expect(soloStatuses[regularPilot.cardNo]).toBe('UNPAIRED');
    expect(soloStatuses[unpairedLinkUnit.cardNo]).toBe('UNPAIRED');

    const pairedDeck = buildDeck('Paired Rose', [
      [commandPilot.cardNo, 4],
      [gundamRose.cardNo, 4],
    ]);
    const pairedStatuses = computeDeckLinkStatuses(pairedDeck, byPrintId, byCardNo);
    expect(pairedStatuses[commandPilot.cardNo]).toBe('LINKED');
    expect(pairedStatuses[gundamRose.cardNo]).toBe('LINKED');
  });
});
