import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint, SavedDeck, StrategyBlueprint } from '@/types/gundam';
import type { CompiledCardEffect, EffectShardFile } from '@/lib/effect-parser';
import {
  DEFAULT_BLUEPRINT,
  OFFICIAL_BAN_LIST,
  applyCandidateToDeck,
  buildCandidatePreviewDeck,
  computeCandidateDiffSummary,
  computeDeckLinkStatuses,
  createBlankCustomDeck,
  createSavedDeckFromCandidate,
  evaluateCardDeckFit,
  evaluateConstraintFeasibility,
  generateTopStrategyDecks,
  getStrategyTargetHexagon,
  pinDeckAsLockedSeeds,
  resolveCardMap,
  toggleLockedSeed,
  updateLockedSeedQty,
} from '@/lib/deck-engine';
import { CandidateDeckPicker } from '@/components/CandidateDeckPicker';
import { CandidatePreviewBanner } from '@/components/CandidatePreviewBanner';
import { CardDeckFitSection } from '@/components/CardDeckFitSection';
import { DeckCardViews } from '@/components/DeckCardViews';
import { HexagonRadar } from '@/components/HexagonRadar';
import { LockedSeedPicker } from '@/components/LockedSeedPicker';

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

describe('Candidate Deck preview helpers, Locked Seed Card flows, and UI markup', () => {
  const catalog = loadRealCatalog();
  const { byPrintId, byCardNo } = resolveCardMap(catalog);
  const resCard = catalog.find((c) => c.type === 'RESOURCE')!;

  const makeDeck = (name: string, entries: readonly (readonly [string, number])[]): SavedDeck => {
    const deck = createBlankCustomDeck(1);
    deck.name = name;
    deck.mainDeck = entries.map(([cardNo, qty]) => {
      const card = byCardNo.get(cardNo);
      if (!card) throw new Error(`Unknown cardNo: ${cardNo}`);
      return { cardNo: card.cardNo, printId: card.printId, qty };
    });
    deck.resourceDeck = [{ cardNo: resCard.cardNo, printId: resCard.printId, qty: 10 }];
    return deck;
  };

  it('keeps activeDeck untouched during preview and applies or saves Candidate Decks cleanly', () => {
    const blueprint: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'White'],
      styles: ['Link / Synergy Combo'],
      targetHexagon: getStrategyTargetHexagon('Link / Synergy Combo'),
      lockedSeeds: [],
    };
    const activeDeck = makeDeck('Custom Deck 1', [['GD01-118', 2]]);
    const snapshotBefore = JSON.stringify(activeDeck);

    const result = generateTopStrategyDecks(catalog, blueprint, OFFICIAL_BAN_LIST);
    expect(result.candidates.length).toBeGreaterThanOrEqual(2);
    const first = result.candidates[0];
    const previewDeck = buildCandidatePreviewDeck(first, blueprint);
    expect(previewDeck.id).toBe(`preview:${first.id}`);
    expect(previewDeck.mainDeck).toHaveLength(first.mainDeck.length);
    expect(JSON.stringify(activeDeck)).toBe(snapshotBefore);

    const emptyDiff = computeCandidateDiffSummary(first.mainDeck, []);
    expect(emptyDiff.label).toBe('New 50-card build');
    expect(emptyDiff.detail).toBe('+50 copies');

    const identicalDiff = computeCandidateDiffSummary(first.mainDeck, first.mainDeck);
    expect(identicalDiff.differingSlots).toBe(0);
    expect(identicalDiff.label).toBe('Identical to Current Deck');
    expect(identicalDiff.detail).toBe('0 changes');

    const partialDiff = computeCandidateDiffSummary(first.mainDeck, activeDeck.mainDeck);
    expect(partialDiff.currentCount).toBe(2);
    expect(partialDiff.candidateCount).toBe(50);
    expect(partialDiff.differingSlots).toBeGreaterThan(0);
    expect(partialDiff.detail).toContain('shared');

    const applied = applyCandidateToDeck(activeDeck, first, blueprint, '2027-01-02T00:00:00.000Z');
    expect(applied.id).toBe(activeDeck.id);
    expect(applied.name).toContain(first.packageLabel);
    expect(applied.mainDeck.reduce((s, e) => s + e.qty, 0)).toBe(50);
    expect(JSON.stringify(activeDeck)).toBe(snapshotBefore);

    const savedNew = createSavedDeckFromCandidate(
      first,
      blueprint,
      1,
      '2027-01-02T00:00:00.000Z',
      'custom-new-2'
    );
    expect(savedNew.id).toBe('custom-new-2');
    expect(savedNew.id).not.toBe(activeDeck.id);
    expect(savedNew.mainDeck.reduce((s, e) => s + e.qty, 0)).toBe(50);
  });

  it('pins partial brews at exact copies, preserves seed updates, and surfaces fail-closed seedConflicts and diversityNote', () => {
    const whiteDraw = byCardNo.get('GD01-118')!;
    const redDraw = byCardNo.get('GD05-111')!;
    const blueCard = byCardNo.get('ST01-001')!;

    let seeds = toggleLockedSeed([], whiteDraw, 3);
    expect(seeds).toEqual([{ cardNo: whiteDraw.cardNo, printId: whiteDraw.printId, qty: 3 }]);
    seeds = updateLockedSeedQty(seeds, whiteDraw.cardNo, 2);
    expect(seeds[0].qty).toBe(2);
    seeds = updateLockedSeedQty(seeds, whiteDraw.cardNo, 0);
    expect(seeds).toEqual([]);
    expect(toggleLockedSeed([], resCard, 2)).toEqual([]);

    const pinned = pinDeckAsLockedSeeds([
      { cardNo: whiteDraw.cardNo, printId: whiteDraw.printId, qty: 3 },
    ]);
    const seededBp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: [],
      styles: ['Midrange / Value'],
      targetHexagon: getStrategyTargetHexagon('Midrange / Value'),
      lockedSeeds: pinned,
    };
    const feasibleCheck = evaluateConstraintFeasibility(catalog, seededBp, OFFICIAL_BAN_LIST);
    expect(feasibleCheck.feasible).toBe(true);
    expect(feasibleCheck.anchoredColors).toEqual(['White']);

    const seededRes = generateTopStrategyDecks(catalog, seededBp, OFFICIAL_BAN_LIST);
    expect(seededRes.candidates.length).toBeGreaterThanOrEqual(1);
    for (const cand of seededRes.candidates) {
      const hit = cand.mainDeck.find((e) => e.cardNo === whiteDraw.cardNo);
      expect(hit?.qty).toBe(3);
    }

    // Fail-closed 3-color conflict
    const conflictBp: StrategyBlueprint = {
      ...seededBp,
      lockedSeeds: [
        { cardNo: whiteDraw.cardNo, printId: whiteDraw.printId, qty: 1 },
        { cardNo: redDraw.cardNo, printId: redDraw.printId, qty: 1 },
        { cardNo: blueCard.cardNo, printId: blueCard.printId, qty: 1 },
      ],
    };
    const conflictCheck = evaluateConstraintFeasibility(catalog, conflictBp, OFFICIAL_BAN_LIST);
    expect(conflictCheck.feasible).toBe(false);
    expect(conflictCheck.seedConflicts?.length).toBeGreaterThan(0);

    // Narrow constraints force honest < 3 candidates with diversityNote
    const narrowBp: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'White'],
      styles: ['Midrange / Value'],
      targetHexagon: getStrategyTargetHexagon('Midrange / Value'),
      constraints: {
        ...DEFAULT_BLUEPRINT.constraints,
        allowedPackageCodes: ['ST01', 'GD01'],
        maxCost: 3,
      },
    };
    const narrowRes = generateTopStrategyDecks(catalog, narrowBp, OFFICIAL_BAN_LIST);
    if (narrowRes.candidates.length < 3) {
      expect(narrowRes.diversityNote).toBeTruthy();
    }
  });

  it('renders transparent Lv.-scaled Draw/Search and blind DECK windows in CardDeckFitSection', () => {
    const lv6Card = byCardNo.get('GD01-067')!;
    const deck = makeDeck('Lv6 Boost', [
      ['GD01-067', 3],
      ['GD01-118', 4], // Lv. 2 Draw 2, discard 1 -> +2 Draw/Search boost
    ]);
    const fit = evaluateCardDeckFit(lv6Card, deck, byPrintId, byCardNo);
    const htmlPreview = renderToStaticMarkup(
      React.createElement(CardDeckFitSection, {
        deckFit: fit,
        isPreview: true,
        onSelectCardNo: () => {},
      })
    );
    expect(htmlPreview).toContain('2. How it fits this candidate');
    expect(htmlPreview).toContain('Turn 6 (11 base + 2 Draw/Search = 13 cards)');

    const blindCard = byCardNo.get('GD01-045')!;
    const blindDeck = makeDeck('Blind Flip', [['GD01-045', 4]]);
    const blindFit = evaluateCardDeckFit(blindCard, blindDeck, byPrintId, byCardNo);
    const blindItem = blindFit.prerequisiteEval.items[0];
    const blindHtml = renderToStaticMarkup(
      React.createElement(CardDeckFitSection, {
        deckFit: blindFit,
        onSelectCardNo: () => {},
      })
    );
    expect(blindHtml).toContain('2. How it fits your open deck');
    expect(blindHtml).toContain(`Top ${blindItem.effectiveWindow} cards`);
  });

  it('renders HexagonRadar ghost overlay only when secondaryVariant is ghost', () => {
    const axes = { earlySpeed: 70, firepower: 60, defense: 50, flow: 55, synergy: 80, control: 45 };
    const ghostHtml = renderToStaticMarkup(
      React.createElement(HexagonRadar, {
        primary: axes,
        primaryLabel: 'Candidate #1',
        secondary: { ...axes, earlySpeed: 40 },
        secondaryLabel: 'Current: My Deck',
        secondaryVariant: 'ghost',
      })
    );
    expect(ghostHtml).toContain('data-overlay="current-deck-ghost"');
    expect(ghostHtml).toContain('Current: My Deck');

    const noOverlayHtml = renderToStaticMarkup(
      React.createElement(HexagonRadar, {
        primary: axes,
        primaryLabel: 'Current Deck',
        secondary: null,
      })
    );
    expect(noOverlayHtml).not.toContain('data-overlay="current-deck-ghost"');
  });

  it('renders LockedSeedPicker, CandidateDeckPicker, CandidatePreviewBanner, and read-only DeckCardViews accurately', () => {
    const whiteDraw = byCardNo.get('GD01-118')!;
    const seedHtml = renderToStaticMarkup(
      React.createElement(LockedSeedPicker, {
        allCards: catalog,
        byCardNo,
        lockedSeeds: [{ cardNo: whiteDraw.cardNo, printId: whiteDraw.printId, qty: 2 }],
        activeDeckMainDeck: [{ cardNo: whiteDraw.cardNo, printId: whiteDraw.printId, qty: 2 }],
        blueprintColors: [],
        maxCopiesPerCard: 4,
        banList: OFFICIAL_BAN_LIST,
        ignoreBanList: false,
        anchoredColors: ['White'],
        seedConflicts: [],
        onUpdateLockedSeeds: () => {},
      })
    );
    expect(seedHtml).toContain('Pin current deck');
    expect(seedHtml).toContain('Clear seeds');
    expect(seedHtml).toContain('Auto-anchored:');
    expect(seedHtml).toContain('×2');

    const blueprint: StrategyBlueprint = {
      ...DEFAULT_BLUEPRINT,
      colors: ['Blue', 'White'],
      styles: ['Link / Synergy Combo'],
      targetHexagon: getStrategyTargetHexagon('Link / Synergy Combo'),
      lockedSeeds: [],
    };
    const result = generateTopStrategyDecks(catalog, blueprint, OFFICIAL_BAN_LIST);
    const pickerHtml = renderToStaticMarkup(
      React.createElement(CandidateDeckPicker, {
        result: { ...result, diversityNote: 'Only 2 distinct builds available.' },
        currentDeckMain: [],
        byCardNo,
        previewCandidateId: result.candidates[0].id,
        showFormula: true,
        isStale: false,
        onSelectCandidate: () => {},
        onToggleFormula: () => {},
      })
    );
    expect(pickerHtml).toContain('See exact formula');
    expect(pickerHtml).toContain('Only 2 distinct builds available.');
    expect(pickerHtml).toContain('New 50-card build');
    expect(pickerHtml).toContain('Strategy &amp; Target Radar Alignment');

    const bannerHtml = renderToStaticMarkup(
      React.createElement(CandidatePreviewBanner, {
        currentDeckName: 'Custom Deck 1',
        currentDeckCount: 0,
        candidates: result.candidates,
        previewCandidate: result.candidates[0],
        diffSummary: computeCandidateDiffSummary(result.candidates[0].mainDeck, []),
        onSelectCurrent: () => {},
        onSelectCandidate: () => {},
        onApplyCandidate: () => {},
        onSaveAsNewDeck: () => {},
        onDismissCandidates: () => {},
      })
    );
    expect(bannerHtml).toContain('Current Deck (0)');
    expect(bannerHtml).toContain('#1 ·');
    expect(bannerHtml).toContain('Apply to Current Deck');
    expect(bannerHtml).toContain('Save as New Deck');
    expect(bannerHtml).toContain('Back to Current Deck');

    const previewDeck = buildCandidatePreviewDeck(result.candidates[0], blueprint);
    const linkStatuses = computeDeckLinkStatuses(previewDeck, byPrintId, byCardNo);
    const editableHtml = renderToStaticMarkup(
      React.createElement(DeckCardViews, {
        deck: previewDeck,
        allCards: catalog,
        byPrintId,
        byCardNo,
        banList: OFFICIAL_BAN_LIST,
        ignoreBanList: false,
        analysis: result.candidates[0].analysis,
        selectionRationale: null,
        linkStatuses,
        synergyFlawCount: 0,
        deckView: 'grid',
        healthFilter: 'ALL',
        highlightedStyle: null,
        showFormula: false,
        readOnly: false,
        lockedSeedQtyByNo: new Map([[previewDeck.mainDeck[0].cardNo, 2]]),
        onTogglePinSeed: () => {},
        onChangeDeckView: () => {},
        onClearHealthFilter: () => {},
        onClearHighlightStyle: () => {},
        onAdjustDeckCard: () => {},
        onInspectCard: () => {},
      })
    );
    expect(editableHtml).toContain('Pin as Seed');
    expect(editableHtml).toContain('Pinned ×2');
    expect(editableHtml).toContain('Remove 1 ');

    const readOnlyHtml = renderToStaticMarkup(
      React.createElement(DeckCardViews, {
        deck: previewDeck,
        allCards: catalog,
        byPrintId,
        byCardNo,
        banList: OFFICIAL_BAN_LIST,
        ignoreBanList: false,
        analysis: result.candidates[0].analysis,
        selectionRationale: null,
        linkStatuses,
        synergyFlawCount: 0,
        deckView: 'grid',
        healthFilter: 'ALL',
        highlightedStyle: null,
        showFormula: false,
        readOnly: true,
        onTogglePinSeed: () => {},
        onChangeDeckView: () => {},
        onClearHealthFilter: () => {},
        onClearHighlightStyle: () => {},
        onAdjustDeckCard: () => {},
        onInspectCard: () => {},
      })
    );
    expect(readOnlyHtml).toContain('Read-only preview');
    expect(readOnlyHtml).not.toContain('Pin as Seed');
    expect(readOnlyHtml).not.toContain('Remove 1 ');
  });
});
