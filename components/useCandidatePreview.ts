'use client';

import { useMemo, useState } from 'react';
import type {
  BanListRules,
  CandidateDeckResult,
  DeckAnalysis,
  DeckEntry,
  GundamCardPrint,
  SavedDeck,
  StrategyBlueprint,
} from '@/types/gundam';
import {
  analyzeDeck,
  applyCandidateToDeck,
  buildCandidatePreviewDeck,
  buildDeckSelectionRationale,
  buildDeckSynergyGraph,
  computeCandidateDiffSummary,
  computeDeckLinkStatuses,
  createSavedDeckFromCandidate,
  generateTopStrategyDecks,
  normalizeLockedSeeds,
  toggleLockedSeed,
  type CandidateDiffSummary,
  type TopStrategyDecksResult,
} from '@/lib/deck-engine';

interface CandidateSession {
  ownerDeckId: string;
  blueprintKey: string;
  result: TopStrategyDecksResult;
}

interface UseCandidatePreviewArgs {
  allCards: GundamCardPrint[];
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
  banList: BanListRules;
  decksCount: number;
  activeDeck: SavedDeck | undefined;
  blueprint: StrategyBlueprint;
  feasibilityFeasible: boolean;
  onUpdateBlueprint: (patch: Partial<StrategyBlueprint>) => void;
  onSaveDeck: (deck: SavedDeck) => void;
  onCreateDeck: (deck: SavedDeck) => void;
  onResetTransientFilters: () => void;
}

export function useCandidatePreview({
  allCards,
  byPrintId,
  byCardNo,
  banList,
  decksCount,
  activeDeck,
  blueprint,
  feasibilityFeasible,
  onUpdateBlueprint,
  onSaveDeck,
  onCreateDeck,
  onResetTransientFilters,
}: UseCandidatePreviewArgs) {
  const [session, setSession] = useState<CandidateSession | null>(null);
  const [previewCandidateId, setPreviewCandidateId] = useState<string | null>(null);

  const blueprintKey = useMemo(() => JSON.stringify(blueprint), [blueprint]);

  const activeSession =
    session && activeDeck && session.ownerDeckId === activeDeck.id ? session : null;
  const generationResult = activeSession?.result ?? null;
  const isStale = Boolean(activeSession && activeSession.blueprintKey !== blueprintKey);

  const previewCandidate: CandidateDeckResult | null = useMemo(() => {
    if (!generationResult || !previewCandidateId) return null;
    return generationResult.candidates.find((c) => c.id === previewCandidateId) ?? null;
  }, [generationResult, previewCandidateId]);

  const previewDeck: SavedDeck | null = useMemo(
    () => (previewCandidate ? buildCandidatePreviewDeck(previewCandidate, blueprint) : null),
    [previewCandidate, blueprint]
  );

  const activeDeckAnalysis: DeckAnalysis | null = useMemo(
    () => (activeDeck ? analyzeDeck(activeDeck, byPrintId, byCardNo, banList) : null),
    [activeDeck, byPrintId, byCardNo, banList]
  );

  const displayedDeck = previewDeck ?? activeDeck;
  const displayedAnalysis: DeckAnalysis | null = previewCandidate
    ? previewCandidate.analysis
    : activeDeckAnalysis;

  const linkStatuses = useMemo(
    () => (displayedDeck ? computeDeckLinkStatuses(displayedDeck, byPrintId, byCardNo) : {}),
    [displayedDeck, byPrintId, byCardNo]
  );

  const synergyFlawCount = useMemo(() => {
    if (!displayedDeck) return 0;
    const g = buildDeckSynergyGraph(displayedDeck, byPrintId, byCardNo);
    return g.summary.errorCount + g.summary.warningCount;
  }, [displayedDeck, byPrintId, byCardNo]);

  const selectionRationale = useMemo(
    () => (displayedDeck ? buildDeckSelectionRationale(displayedDeck, byPrintId, byCardNo) : null),
    [displayedDeck, byPrintId, byCardNo]
  );

  const deckPool50 = useMemo(() => {
    if (!displayedDeck) return [];
    const pool: GundamCardPrint[] = [];
    for (const entry of displayedDeck.mainDeck) {
      const card = byPrintId.get(entry.printId) ?? byCardNo.get(entry.cardNo);
      if (card) {
        for (let i = 0; i < entry.qty; i += 1) pool.push(card);
      }
    }
    return pool;
  }, [displayedDeck, byPrintId, byCardNo]);

  const deckUniqueCards = useMemo(() => {
    if (!displayedDeck) return [];
    const seen = new Set<string>();
    const out: GundamCardPrint[] = [];
    for (const e of displayedDeck.mainDeck) {
      const c = byPrintId.get(e.printId) ?? byCardNo.get(e.cardNo);
      if (c && !seen.has(c.cardNo)) {
        seen.add(c.cardNo);
        out.push(c);
      }
    }
    return out;
  }, [displayedDeck, byPrintId, byCardNo]);

  const diffSummary: CandidateDiffSummary | null = useMemo(() => {
    if (!previewCandidate || !activeDeck) return null;
    return computeCandidateDiffSummary(previewCandidate.mainDeck, activeDeck.mainDeck);
  }, [previewCandidate, activeDeck]);

  const lockedSeedQtyByNo = useMemo(
    () => new Map(normalizeLockedSeeds(blueprint.lockedSeeds).map((s) => [s.cardNo, s.qty])),
    [blueprint.lockedSeeds]
  );

  const resetPreview = () => {
    setSession(null);
    setPreviewCandidateId(null);
  };

  const handleGenerate = () => {
    if (!activeDeck || !feasibilityFeasible) return;
    const result = generateTopStrategyDecks(allCards, blueprint, banList);
    setSession({ ownerDeckId: activeDeck.id, blueprintKey, result });
    setPreviewCandidateId(result.candidates[0]?.id ?? null);
    onResetTransientFilters();
  };

  const handleSelectCandidate = (candidateId: string) => {
    setPreviewCandidateId(candidateId);
    onResetTransientFilters();
  };

  const handleSelectCurrent = () => {
    setPreviewCandidateId(null);
    onResetTransientFilters();
  };

  const handleApplyCandidate = (candidate: CandidateDeckResult) => {
    if (!activeDeck) return;
    onSaveDeck(applyCandidateToDeck(activeDeck, candidate, blueprint));
    resetPreview();
    onResetTransientFilters();
  };

  const handleSaveCandidateAsNew = (candidate: CandidateDeckResult) => {
    onCreateDeck(createSavedDeckFromCandidate(candidate, blueprint, decksCount));
    resetPreview();
    onResetTransientFilters();
  };

  const handleUpdateLockedSeeds = (nextSeeds: DeckEntry[]) => {
    onUpdateBlueprint({ lockedSeeds: normalizeLockedSeeds(nextSeeds) });
  };

  const handleTogglePinSeed = (card: GundamCardPrint, defaultQty = 1) => {
    onUpdateBlueprint({
      lockedSeeds: toggleLockedSeed(blueprint.lockedSeeds, card, defaultQty),
    });
  };

  return {
    generationResult,
    previewCandidate,
    previewDeck,
    isPreviewing: Boolean(previewCandidate),
    isStale,
    displayedDeck,
    displayedAnalysis,
    activeDeckAnalysis,
    linkStatuses,
    synergyFlawCount,
    selectionRationale,
    deckPool50,
    deckUniqueCards,
    diffSummary,
    lockedSeedQtyByNo,
    resetPreview,
    handleGenerate,
    handleSelectCandidate,
    handleSelectCurrent,
    handleApplyCandidate,
    handleSaveCandidateAsNew,
    handleUpdateLockedSeeds,
    handleTogglePinSeed,
  };
}
