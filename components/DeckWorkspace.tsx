'use client';

import React, { useMemo, useState } from 'react';
import { BookOpen, Layers, Swords } from 'lucide-react';
import type {
  DeckGenerationConstraints,
  EffectStyleTag,
  GundamCardPrint,
  GundamPackage,
  HexagonAxes,
  RulesPayload,
  SavedDeck,
  StrategyBlueprint,
  TacticalStyleTag,
} from '@/types/gundam';
import {
  OFFICIAL_BAN_LIST,
  STARTER_PRESETS,
  buildOfficialReferenceDeckFromCatalog,
  buildStarterDeckFromCatalog,
  createBlankCustomDeck,
  evaluateConstraintFeasibility,
  findBannedPairConflicts,
  getEffectiveMaxCopies,
  getStrategyTargetHexagon,
  normalizeBlueprint,
  resolveCardMap,
} from '@/lib/deck-engine';
import { CandidateDeckPicker } from '@/components/CandidateDeckPicker';
import { CandidatePreviewBanner } from '@/components/CandidatePreviewBanner';
import { DeckCardViews, type DeckViewMode } from '@/components/DeckCardViews';
import { DeckExportModal, DeckImportModal } from '@/components/DeckImportExportModals';
import { DeckManagementBar, OfficialReferenceDeckSelect } from '@/components/DeckManagementBar';
import { DeckMatchupsTab } from '@/components/DeckMatchupsTab';
import { DeckPlaybookTab } from '@/components/DeckPlaybookTab';
import { DeckRadarStatsPanel } from '@/components/DeckRadarStatsPanel';
import { DeckSummaryStrip, type DeckHealthFilter } from '@/components/DeckSummaryStrip';
import { RulesModal } from '@/components/RulesModal';
import { StrategyGeneratorPanel } from '@/components/StrategyGeneratorPanel';
import { useCandidatePreview } from '@/components/useCandidatePreview';

interface DeckWorkspaceProps {
  allCards: GundamCardPrint[];
  packages: GundamPackage[];
  rules?: RulesPayload;
  decks: SavedDeck[];
  activeDeckId: string;
  onSelectDeck: (id: string) => void;
  onSaveDeck: (deck: SavedDeck) => void;
  onCreateDeck: (deck: SavedDeck) => void;
  onDeleteDeck: (id: string) => void;
  onInspectCard: (cardNo: string, printId?: string, previewDeck?: SavedDeck) => void;
  onSearchCatalog?: (query: string) => void;
}

export function DeckWorkspace({
  allCards,
  packages,
  rules,
  decks,
  activeDeckId,
  onSelectDeck,
  onSaveDeck,
  onCreateDeck,
  onDeleteDeck,
  onInspectCard,
  onSearchCatalog,
}: DeckWorkspaceProps) {
  const [subTab, setSubTab] = useState<'deck' | 'matchups' | 'playbook'>('deck');
  const [deckView, setDeckView] = useState<DeckViewMode>('grid');
  const [strategyOpen, setStrategyOpen] = useState(true);
  const [healthFilter, setHealthFilter] = useState<DeckHealthFilter>('ALL');
  const [highlightedStyle, setHighlightedStyle] = useState<EffectStyleTag | null>(null);
  const [selectedAxis, setSelectedAxis] = useState<keyof HexagonAxes | null>(null);
  const [showFormula, setShowFormula] = useState(false);

  const [rulesOpen, setRulesOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const { byPrintId, byCardNo } = useMemo(() => resolveCardMap(allCards), [allCards]);
  const activeDeck = decks.find((d) => d.id === activeDeckId) ?? decks[0];
  const banList = rules?.banList ?? OFFICIAL_BAN_LIST;

  const resetTransientFilters = () => {
    setHealthFilter('ALL');
    setHighlightedStyle(null);
    setSelectedAxis(null);
  };

  const blueprint = useMemo(
    () => normalizeBlueprint(activeDeck?.strategyBlueprint),
    [activeDeck?.strategyBlueprint]
  );

  const updateBlueprint = (patch: Partial<StrategyBlueprint>) => {
    if (!activeDeck) return;
    onSaveDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString(),
      strategyBlueprint: { ...blueprint, ...patch },
    });
  };

  const updateConstraints = (patch: Partial<DeckGenerationConstraints>) => {
    updateBlueprint({ constraints: { ...blueprint.constraints, ...patch } });
  };

  const handleSelectStrategy = (tag: TacticalStyleTag) => {
    updateBlueprint({ styles: [tag], targetHexagon: getStrategyTargetHexagon(tag) });
    setStrategyOpen(true);
  };

  const feasibility = useMemo(
    () => evaluateConstraintFeasibility(allCards, blueprint, banList),
    [allCards, blueprint, banList]
  );

  const preview = useCandidatePreview({
    allCards,
    byPrintId,
    byCardNo,
    banList,
    decksCount: decks.length,
    activeDeck,
    blueprint,
    feasibilityFeasible: feasibility.feasible,
    onUpdateBlueprint: updateBlueprint,
    onSaveDeck,
    onCreateDeck,
    onResetTransientFilters: resetTransientFilters,
  });

  const {
    displayedDeck,
    displayedAnalysis,
    linkStatuses,
    synergyFlawCount,
    selectionRationale,
    deckPool50,
    deckUniqueCards,
  } = preview;

  // Popular traits for Trait Focus filter (Series excluded per domain contract)
  const topTraits = useMemo(() => {
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    for (const c of allCards) {
      if (!['UNIT', 'PILOT', 'COMMAND', 'BASE', 'RESOURCE'].includes(c.type)) continue;
      if (seen.has(c.cardNo)) continue;
      seen.add(c.cardNo);
      for (const t of c.traits) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()]
      .filter(([, cnt]) => cnt >= 4)
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t);
  }, [allCards]);

  const adjustDeckCard = (card: GundamCardPrint, delta: number) => {
    if (!activeDeck) return;
    const isResource = card.type === 'RESOURCE';
    const ignoreBanList = Boolean(blueprint.constraints.ignoreBanList);
    const list = isResource ? [...activeDeck.resourceDeck] : [...activeDeck.mainDeck];
    const idx = list.findIndex((e) => e.cardNo === card.cardNo);
    const maxPerCard = isResource ? 10 : getEffectiveMaxCopies(card, 4, banList, ignoreBanList);

    if (delta > 0 && !isResource && !ignoreBanList) {
      if (maxPerCard === 0) return;
      const selectedNos = new Set(list.filter((e) => e.qty > 0).map((e) => e.cardNo));
      if (
        !selectedNos.has(card.cardNo) &&
        findBannedPairConflicts(card, selectedNos, byCardNo, banList).length > 0
      ) {
        return;
      }
    }

    if (idx === -1 && delta > 0) {
      list.push({ cardNo: card.cardNo, printId: card.printId, qty: Math.min(maxPerCard, delta) });
    } else if (idx !== -1) {
      const nextQty = Math.min(maxPerCard, Math.max(0, list[idx].qty + delta));
      if (nextQty === 0) list.splice(idx, 1);
      else list[idx] = { ...list[idx], qty: nextQty };
    }

    onSaveDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString(),
      mainDeck: isResource ? activeDeck.mainDeck : list,
      resourceDeck: isResource ? list : activeDeck.resourceDeck,
    });
  };

  const handleInspectDisplayedCard = (cardNo: string, printId?: string) => {
    onInspectCard(cardNo, printId, preview.previewDeck ?? undefined);
  };

  const handleCreateNewBlank = () => {
    preview.resetPreview();
    resetTransientFilters();
    onCreateDeck(createBlankCustomDeck(decks.length + 1));
    setSubTab('deck');
    setDeckView('grid');
    setStrategyOpen(true);
  };

  const handleCloneStarter = (code: string) => {
    preview.resetPreview();
    resetTransientFilters();
    onCreateDeck(buildStarterDeckFromCatalog(code, allCards));
    setSubTab('deck');
    setDeckView('grid');
  };

  const handleLoadOfficialReferenceDeck = (deckId: string) => {
    const refDeck = buildOfficialReferenceDeckFromCatalog(deckId, allCards);
    if (!refDeck) return;
    preview.resetPreview();
    resetTransientFilters();
    onCreateDeck(refDeck);
    setSubTab('deck');
    setDeckView('grid');
  };

  if (!activeDeck || !displayedDeck || !displayedAnalysis) {
    return (
      <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-12 text-center">
        <h2 className="font-display text-2xl font-bold text-white">No Active Deck</h2>
        <p className="text-sm text-slate-400">
          Start with an empty Custom Deck, clone a Starter Preset, or load an Official Reference Deck.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={handleCreateNewBlank}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            Create Custom Deck
          </button>
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) handleCloneStarter(e.target.value);
            }}
            aria-label="Load starter deck preset"
            className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-slate-200"
          >
            <option value="">
              {STARTER_PRESETS.length > 1
                ? `Starter Presets (${STARTER_PRESETS[0].code}–${STARTER_PRESETS[STARTER_PRESETS.length - 1].code})...`
                : 'Starter Presets...'}
            </option>
            {STARTER_PRESETS.map((st) => (
              <option key={st.code} value={st.code}>
                {st.name}
              </option>
            ))}
          </select>
          <OfficialReferenceDeckSelect
            onSelect={handleLoadOfficialReferenceDeck}
            className="max-w-[260px] rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-slate-200"
          />
        </div>
      </div>
    );
  }

  const currentDeckCount = activeDeck.mainDeck.reduce((sum, e) => sum + e.qty, 0);
  const comparisonHexagon =
    preview.isPreviewing && activeDeck.mainDeck.length > 0 && preview.activeDeckAnalysis
      ? preview.activeDeckAnalysis.hexagon
      : null;

  return (
    <div className="space-y-4">
      <DeckManagementBar
        decks={decks}
        activeDeck={activeDeck}
        onSelectDeck={(id) => {
          preview.resetPreview();
          resetTransientFilters();
          onSelectDeck(id);
        }}
        onRenameDeck={(name) =>
          onSaveDeck({ ...activeDeck, name, updatedAt: new Date().toISOString() })
        }
        onCreateNewBlank={handleCreateNewBlank}
        onCloneStarter={handleCloneStarter}
        onLoadOfficialReferenceDeck={handleLoadOfficialReferenceDeck}
        onOpenImport={() => setImportOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onDeleteDeck={() => {
          preview.resetPreview();
          resetTransientFilters();
          onDeleteDeck(activeDeck.id);
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#131822] p-1">
          {[
            { id: 'deck' as const, label: 'Deck & Analytics', icon: Layers },
            { id: 'matchups' as const, label: 'Matchups', icon: Swords },
            { id: 'playbook' as const, label: 'Playbook & Mulligan', icon: BookOpen },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {preview.generationResult && preview.generationResult.candidates.length > 0 && (
        <CandidatePreviewBanner
          currentDeckName={activeDeck.name}
          currentDeckCount={currentDeckCount}
          candidates={preview.generationResult.candidates}
          previewCandidate={preview.previewCandidate}
          diffSummary={preview.diffSummary}
          onSelectCurrent={preview.handleSelectCurrent}
          onSelectCandidate={preview.handleSelectCandidate}
          onApplyCandidate={preview.handleApplyCandidate}
          onSaveAsNewDeck={preview.handleSaveCandidateAsNew}
          onDismissCandidates={preview.resetPreview}
        />
      )}

      {subTab === 'deck' && (
        <div className="space-y-4">
          <StrategyGeneratorPanel
            open={strategyOpen}
            onToggleOpen={() => setStrategyOpen((v) => !v)}
            blueprint={blueprint}
            allCards={allCards}
            byCardNo={byCardNo}
            activeDeckMainDeck={activeDeck.mainDeck}
            banList={banList}
            packages={packages}
            topTraits={topTraits}
            feasibility={feasibility}
            candidateSlot={
              <CandidateDeckPicker
                result={preview.generationResult}
                currentDeckMain={activeDeck.mainDeck}
                byCardNo={byCardNo}
                previewCandidateId={preview.previewCandidate?.id ?? null}
                showFormula={showFormula}
                isStale={preview.isStale}
                onSelectCandidate={preview.handleSelectCandidate}
                onToggleFormula={() => setShowFormula((v) => !v)}
              />
            }
            onUpdateBlueprint={updateBlueprint}
            onUpdateConstraints={updateConstraints}
            onUpdateLockedSeeds={preview.handleUpdateLockedSeeds}
            onInspectCard={(cardNo, printId) => onInspectCard(cardNo, printId)}
            onGenerate={() => {
              preview.handleGenerate();
              setStrategyOpen(true);
            }}
          />

          <DeckSummaryStrip
            analysis={displayedAnalysis}
            ignoreBanList={Boolean(blueprint.constraints.ignoreBanList)}
            hasRules={Boolean(rules)}
            healthFilter={healthFilter}
            highlightedStyle={highlightedStyle}
            showFormula={showFormula}
            onChangeHealthFilter={(next) => {
              setHealthFilter(next);
              if (next !== 'ALL' && deckView === 'graph') setDeckView('grid');
            }}
            onToggleHighlightStyle={(tag) =>
              setHighlightedStyle((prev) => {
                const next = prev === tag ? null : tag;
                if (next && deckView === 'graph') setDeckView('grid');
                return next;
              })
            }
            onClearHighlightStyle={() => setHighlightedStyle(null)}
            onToggleFormula={() => setShowFormula((v) => !v)}
            onSelectStrategy={preview.isPreviewing ? undefined : handleSelectStrategy}
            onToggleBanList={
              preview.isPreviewing
                ? undefined
                : () => updateConstraints({ ignoreBanList: !blueprint.constraints.ignoreBanList })
            }
            onOpenRules={() => setRulesOpen(true)}
          />

          <DeckCardViews
            deck={displayedDeck}
            allCards={allCards}
            byPrintId={byPrintId}
            byCardNo={byCardNo}
            banList={banList}
            ignoreBanList={Boolean(blueprint.constraints.ignoreBanList)}
            analysis={displayedAnalysis}
            selectionRationale={selectionRationale}
            linkStatuses={linkStatuses}
            synergyFlawCount={synergyFlawCount}
            deckView={deckView}
            healthFilter={healthFilter}
            highlightedStyle={highlightedStyle}
            showFormula={showFormula}
            readOnly={preview.isPreviewing}
            lockedSeedQtyByNo={preview.lockedSeedQtyByNo}
            onTogglePinSeed={preview.handleTogglePinSeed}
            onChangeDeckView={setDeckView}
            onClearHealthFilter={() => setHealthFilter('ALL')}
            onClearHighlightStyle={() => setHighlightedStyle(null)}
            onAdjustDeckCard={preview.isPreviewing ? () => {} : adjustDeckCard}
            onInspectCard={handleInspectDisplayedCard}
            onSearchCatalog={onSearchCatalog}
          />

          <DeckRadarStatsPanel
            deckName={displayedDeck.name}
            analysis={displayedAnalysis}
            selectedAxis={selectedAxis}
            showFormula={showFormula}
            comparisonHexagon={comparisonHexagon}
            comparisonLabel={`Current: ${activeDeck.name}`}
            onSelectAxis={setSelectedAxis}
            onInspectCard={(cardNo) => handleInspectDisplayedCard(cardNo)}
          />
        </div>
      )}

      {subTab === 'matchups' && (
        <DeckMatchupsTab
          activeDeck={displayedDeck}
          decks={decks}
          allCards={allCards}
          byPrintId={byPrintId}
          byCardNo={byCardNo}
          analysis={displayedAnalysis}
        />
      )}

      {subTab === 'playbook' && (
        <DeckPlaybookTab
          key={displayedDeck.id}
          analysis={displayedAnalysis}
          deckPool50={deckPool50}
          deckUniqueCards={deckUniqueCards}
          onInspectCard={handleInspectDisplayedCard}
        />
      )}

      {importOpen && (
        <DeckImportModal
          activeDeck={activeDeck}
          byPrintId={byPrintId}
          byCardNo={byCardNo}
          onSaveDeck={(updated) => {
            preview.resetPreview();
            onSaveDeck(updated);
          }}
          onClose={() => setImportOpen(false)}
        />
      )}

      {exportOpen && (
        <DeckExportModal
          activeDeck={activeDeck}
          byPrintId={byPrintId}
          byCardNo={byCardNo}
          onClose={() => setExportOpen(false)}
        />
      )}

      {rulesOpen && rules && <RulesModal rules={rules} onClose={() => setRulesOpen(false)} />}
    </div>
  );
}
