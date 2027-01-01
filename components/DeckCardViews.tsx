'use client';

import React, { useMemo, useState } from 'react';
import { Compass, LayoutGrid, Minus, Network, Plus, X } from 'lucide-react';
import type {
  BanListRules,
  DeckAnalysis,
  DeckSelectionRationale,
  EffectStyleTag,
  GundamCardPrint,
  SavedDeck,
} from '@/types/gundam';
import { CARD_COLOR_META } from '@/lib/gundam-keywords';
import {
  type CardLinkStatus,
  findBannedPairConflicts,
  getCardRestrictionStatus,
  getEffectiveMaxCopies,
} from '@/lib/deck-engine';
import { CardArtwork } from '@/components/CardArtwork';
import { DeckStoryList } from '@/components/DeckStoryList';
import { SynergyGraphPanel } from '@/components/SynergyGraphPanel';
import type { DeckHealthFilter } from '@/components/DeckSummaryStrip';

export type DeckViewMode = 'grid' | 'story' | 'graph';

interface DeckCardViewsProps {
  deck: SavedDeck;
  allCards: GundamCardPrint[];
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
  banList: BanListRules;
  ignoreBanList: boolean;
  analysis: DeckAnalysis;
  selectionRationale: DeckSelectionRationale | null;
  linkStatuses: Record<string, CardLinkStatus>;
  synergyFlawCount: number;
  deckView: DeckViewMode;
  healthFilter: DeckHealthFilter;
  highlightedStyle: EffectStyleTag | null;
  showFormula: boolean;
  onChangeDeckView: (view: DeckViewMode) => void;
  onClearHealthFilter: () => void;
  onClearHighlightStyle: () => void;
  onAdjustDeckCard: (card: GundamCardPrint, delta: number) => void;
  onInspectCard: (cardNo: string, printId?: string) => void;
  onSearchCatalog?: (query: string) => void;
}

function matchesHealth(status: 'DEAD' | 'SHAKY' | 'RELIABLE' | undefined, filter: DeckHealthFilter) {
  if (filter === 'ALL') return true;
  if (filter === 'DEAD') return status === 'DEAD';
  if (filter === 'SHAKY') return status === 'SHAKY';
  return status === 'DEAD' || status === 'SHAKY';
}

export function DeckCardViews({
  deck,
  allCards,
  byPrintId,
  byCardNo,
  banList,
  ignoreBanList,
  analysis,
  selectionRationale,
  linkStatuses,
  synergyFlawCount,
  deckView,
  healthFilter,
  highlightedStyle,
  showFormula,
  onChangeDeckView,
  onClearHealthFilter,
  onClearHighlightStyle,
  onAdjustDeckCard,
  onInspectCard,
  onSearchCatalog,
}: DeckCardViewsProps) {
  const [storyTypeFilter, setStoryTypeFilter] = useState<'ALL' | 'UNIT' | 'PILOT' | 'COMMAND' | 'BASE'>('ALL');
  const mainQtyByNo = useMemo(() => new Map(deck.mainDeck.map((e) => [e.cardNo, e.qty])), [deck.mainDeck]);
  const highlightedCardNos = useMemo(() => {
    if (!highlightedStyle) return null;
    const summary = analysis.effectStyleSummary.find((s) => s.tag === highlightedStyle);
    return new Set(summary?.cardNos ?? []);
  }, [highlightedStyle, analysis.effectStyleSummary]);

  return (
    <section className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
        <div
          role="tablist"
          aria-label="Deck view switch"
          className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-1"
        >
          {[
            { id: 'grid' as const, label: 'Card Grid', icon: LayoutGrid },
            { id: 'story' as const, label: 'Deck Story', icon: Compass },
            {
              id: 'graph' as const,
              label: synergyFlawCount > 0 ? `Synergy Graph · ${synergyFlawCount}` : 'Synergy Graph',
              icon: Network,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = deckView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeDeckView(tab.id)}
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

        <div className="flex flex-wrap items-center gap-2">
          {healthFilter !== 'ALL' && (
            <button
              type="button"
              onClick={onClearHealthFilter}
              className="inline-flex items-center gap-1 rounded-md border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-[11px] font-medium text-red-100 hover:bg-red-500/25"
            >
              <span>Filter: {healthFilter === 'ISSUES' ? 'Dead & Shaky' : healthFilter}</span>
              <X className="h-3 w-3" />
            </button>
          )}
          {highlightedStyle && (
            <button
              type="button"
              onClick={onClearHighlightStyle}
              className="inline-flex items-center gap-1 rounded-md border border-blue-400/50 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-100 hover:bg-blue-500/25"
            >
              <span>Highlight: {highlightedStyle}</span>
              <X className="h-3 w-3" />
            </button>
          )}
          {onSearchCatalog && (
            <button
              type="button"
              onClick={() => onSearchCatalog('')}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-blue-300 hover:bg-white/[0.06]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Cards in Catalog</span>
            </button>
          )}
        </div>
      </div>

      {analysis.validation.errors.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          {analysis.validation.errors.map((err, i) => (
            <div key={i}>• {err}</div>
          ))}
        </div>
      )}
      {ignoreBanList &&
        analysis.validation.warnings.some((w) => w.startsWith('[Casual Mode]')) && (
          <div className="space-y-1 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-200">
            {analysis.validation.warnings
              .filter((w) => w.startsWith('[Casual Mode]'))
              .map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
          </div>
        )}

      {deckView === 'grid' && (() => {
        const hasAnyHealthMatch =
          healthFilter === 'ALL' ||
          deck.mainDeck.some((e) => {
            const card = byPrintId.get(e.printId) ?? byCardNo.get(e.cardNo);
            return Boolean(
              card &&
                matchesHealth(analysis.health.byCardNo[card.cardNo]?.worstStatus, healthFilter)
            );
          });

        if (!hasAnyHealthMatch) {
          return (
            <div className="space-y-3 rounded-lg border border-dashed border-white/10 py-8 text-center">
              <p className="text-xs text-slate-300">
                No cards match the active health filter.
              </p>
              <button
                type="button"
                onClick={onClearHealthFilter}
                className="rounded-md border border-blue-400/50 bg-blue-500/15 px-3 py-1.5 text-xs font-medium text-blue-100 hover:bg-blue-500/25"
              >
                Show all cards
              </button>
            </div>
          );
        }

        return (
        <div className="space-y-6">
          {(['UNIT', 'PILOT', 'COMMAND', 'BASE'] as const).map((cardType) => {
            const entries = deck.mainDeck
              .map((e) => ({ entry: e, card: byPrintId.get(e.printId) ?? byCardNo.get(e.cardNo) }))
              .filter((x): x is { entry: typeof x.entry; card: GundamCardPrint } =>
                Boolean(x.card && x.card.type === cardType)
              )
              .filter((x) =>
                matchesHealth(analysis.health.byCardNo[x.card.cardNo]?.worstStatus, healthFilter)
              )
              .sort((a, b) => (a.card.cost ?? 0) - (b.card.cost ?? 0) || a.card.cardNo.localeCompare(b.card.cardNo));

            if (healthFilter !== 'ALL' && entries.length === 0) return null;
            const count = entries.reduce((s, x) => s + x.entry.qty, 0);

            return (
              <div key={cardType} className="space-y-3">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5 text-xs font-semibold text-slate-300">
                  <span>{cardType}</span>
                  <span className="font-mono tabular-nums text-slate-400">{count}</span>
                </div>
                {entries.length === 0 ? (
                  <div className="py-1 text-xs text-slate-500">None added yet</div>
                ) : (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                    {entries.map(({ entry, card }) => {
                      const cMeta = CARD_COLOR_META[card.color] ?? CARD_COLOR_META.Colorless;
                      const restriction = getCardRestrictionStatus(card, banList);
                      const effectiveMax = getEffectiveMaxCopies(card, 4, banList, ignoreBanList);
                      const pairConflicts = ignoreBanList
                        ? []
                        : findBannedPairConflicts(card, new Set(mainQtyByNo.keys()), byCardNo, banList);
                      const evalResult = analysis.health.byCardNo[card.cardNo];
                      const firstIssue = evalResult?.items.find((i) => i.status === evalResult.worstStatus);
                      const linkStatus = linkStatuses[card.cardNo] ?? 'NONE';
                      const isHighlighted = !highlightedCardNos || highlightedCardNos.has(card.cardNo);

                      return (
                        <div
                          key={card.cardNo}
                          className={`group flex flex-col transition-opacity ${
                            isHighlighted ? 'opacity-100' : 'opacity-35'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onInspectCard(card.cardNo, card.printId)}
                            className={`relative aspect-[5/7] w-full overflow-hidden rounded-lg border bg-[#0B0E14] transition-transform duration-150 group-hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                              highlightedCardNos?.has(card.cardNo)
                                ? 'border-blue-400 ring-2 ring-blue-400/70'
                                : 'border-white/10 group-hover:border-blue-500/60'
                            }`}
                            aria-label={`Inspect ${card.name} (${card.cardNo})`}
                          >
                            <CardArtwork card={card} className="h-full w-full" />
                            {(restriction.status === 'BANNED' ||
                              restriction.status === 'RESTRICTED' ||
                              pairConflicts.length > 0) && (
                              <span
                                className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                  restriction.status === 'BANNED' || pairConflicts.length > 0
                                    ? 'bg-red-600 text-white'
                                    : 'bg-amber-500 text-slate-950'
                                }`}
                              >
                                {restriction.status === 'BANNED'
                                  ? 'BANNED'
                                  : pairConflicts.length > 0
                                  ? 'PAIR BAN'
                                  : `MAX ${restriction.maxCopies}`}
                              </span>
                            )}
                            {evalResult && evalResult.worstStatus !== 'RELIABLE' && (
                              <span
                                title={firstIssue?.displayText}
                                className={`absolute right-1.5 top-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold shadow ${
                                  evalResult.worstStatus === 'DEAD'
                                    ? 'bg-red-600 text-white'
                                    : 'bg-amber-400 text-slate-950'
                                }`}
                              >
                                {evalResult.worstStatus === 'DEAD'
                                  ? 'Dead · 0%'
                                  : firstIssue?.displayText.split(' (')[0] ?? 'Shaky'}
                              </span>
                            )}
                            {linkStatus !== 'NONE' && (
                              <span
                                className={`absolute bottom-1.5 left-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold shadow ${
                                  linkStatus === 'LINKED'
                                    ? 'bg-emerald-600/90 text-white'
                                    : 'bg-amber-500/95 text-slate-950'
                                }`}
                              >
                                {linkStatus === 'LINKED' ? 'Linked' : 'Unpaired'}
                              </span>
                            )}
                            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/85 px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums text-white shadow">
                              ×{entry.qty}
                            </span>
                          </button>

                          <div className="mt-2 min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-100" title={card.name}>
                              {card.name}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-400">
                              <span
                                className="h-2 w-2 shrink-0 rounded-xs"
                                style={{ backgroundColor: cMeta.hex }}
                              />
                              <span>{card.cardNo}</span>
                              <span aria-hidden="true">·</span>
                              <span>Lv{card.lv ?? '-'} C{card.cost ?? '-'}</span>
                            </div>
                          </div>

                          <div className="mt-2 flex items-center gap-1.5 font-mono tabular-nums">
                            <button
                              type="button"
                              onClick={() => onAdjustDeckCard(card, -1)}
                              className="flex h-7 flex-1 items-center justify-center rounded border border-white/10 bg-[#0B0E14] text-slate-300 hover:bg-white/10"
                              aria-label={`Remove 1 ${card.name}`}
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="px-2 text-xs font-semibold text-white">×{entry.qty}</span>
                            <button
                              type="button"
                              onClick={() => onAdjustDeckCard(card, 1)}
                              disabled={entry.qty >= effectiveMax}
                              className="flex h-7 flex-1 items-center justify-center rounded border border-white/10 bg-[#0B0E14] text-slate-300 hover:bg-white/10 disabled:opacity-30"
                              aria-label={`Add 1 ${card.name}`}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {healthFilter === 'ALL' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5 text-xs font-semibold text-slate-300">
                <span>RESOURCE DECK</span>
                <span className="font-mono tabular-nums text-slate-400">
                  {analysis.validation.resourceCount} / 10
                </span>
              </div>
              {deck.resourceDeck.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const res = allCards.find((c) => c.type === 'RESOURCE');
                    if (res) onAdjustDeckCard(res, 10);
                  }}
                  className="w-full rounded-md border border-dashed border-white/15 py-2.5 text-xs text-blue-300 hover:bg-white/[0.04]"
                >
                  + Fill 10 Standard Resource Cards
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {deck.resourceDeck.map((entry) => {
                    const card = byPrintId.get(entry.printId) ?? byCardNo.get(entry.cardNo);
                    if (!card) return null;
                    return (
                      <div key={card.cardNo} className="group flex flex-col">
                        <button
                          type="button"
                          onClick={() => onInspectCard(card.cardNo, card.printId)}
                          className="relative aspect-[5/7] w-full overflow-hidden rounded-lg border border-white/10 bg-[#0B0E14] transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:border-blue-500/60"
                        >
                          <CardArtwork card={card} className="h-full w-full" />
                          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/85 px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums text-white shadow">
                            ×{entry.qty}
                          </span>
                        </button>
                        <div className="mt-2 min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-200">{card.name}</div>
                          <div className="font-mono text-[11px] text-slate-400">{card.cardNo}</div>
                        </div>
                        <div className="mt-2 flex items-center gap-1.5 font-mono tabular-nums">
                          <button
                            type="button"
                            onClick={() => onAdjustDeckCard(card, -1)}
                            className="flex h-7 flex-1 items-center justify-center rounded border border-white/10 bg-[#0B0E14] text-slate-300 hover:bg-white/10"
                            aria-label={`Remove 1 ${card.name}`}
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="px-2 text-xs font-semibold text-white">×{entry.qty}</span>
                          <button
                            type="button"
                            onClick={() => onAdjustDeckCard(card, 1)}
                            disabled={entry.qty >= 10}
                            className="flex h-7 flex-1 items-center justify-center rounded border border-white/10 bg-[#0B0E14] text-slate-300 hover:bg-white/10 disabled:opacity-30"
                            aria-label={`Add 1 ${card.name}`}
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
        );
      })()}

      {deckView === 'story' && selectionRationale && (
        <DeckStoryList
          selectionRationale={selectionRationale}
          storyTypeFilter={storyTypeFilter}
          healthFilter={healthFilter}
          highlightedCardNos={highlightedCardNos}
          linkStatuses={linkStatuses}
          showFormula={showFormula}
          onChangeStoryTypeFilter={setStoryTypeFilter}
          onInspectCard={onInspectCard}
        />
      )}

      {deckView === 'graph' && (
        <SynergyGraphPanel
          deck={deck}
          byPrintId={byPrintId}
          byCardNo={byCardNo}
          onAdjustQty={onAdjustDeckCard}
          onInspectCard={onInspectCard}
          onJumpToSearch={(q) => onSearchCatalog?.(q)}
        />
      )}
    </section>
  );
}
