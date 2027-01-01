'use client';

import React from 'react';
import { EFFECT_STYLE_RULE_BY_TAG } from '@/lib/effect-parser';
import type { DeckSelectionRationale } from '@/types/gundam';
import type { CardLinkStatus } from '@/lib/deck-engine';
import { CardArtwork } from '@/components/CardArtwork';
import type { DeckHealthFilter } from '@/components/DeckSummaryStrip';

interface DeckStoryListProps {
  selectionRationale: DeckSelectionRationale;
  storyTypeFilter: 'ALL' | 'UNIT' | 'PILOT' | 'COMMAND' | 'BASE';
  healthFilter: DeckHealthFilter;
  highlightedCardNos: Set<string> | null;
  linkStatuses: Record<string, CardLinkStatus>;
  showFormula: boolean;
  onChangeStoryTypeFilter: (next: 'ALL' | 'UNIT' | 'PILOT' | 'COMMAND' | 'BASE') => void;
  onInspectCard: (cardNo: string, printId?: string) => void;
}

function matchesHealth(status: 'DEAD' | 'SHAKY' | 'RELIABLE' | undefined, filter: DeckHealthFilter) {
  if (filter === 'ALL') return true;
  if (filter === 'DEAD') return status === 'DEAD';
  if (filter === 'SHAKY') return status === 'SHAKY';
  return status === 'DEAD' || status === 'SHAKY';
}

export function DeckStoryList({
  selectionRationale,
  storyTypeFilter,
  healthFilter,
  highlightedCardNos,
  linkStatuses,
  showFormula,
  onChangeStoryTypeFilter,
  onInspectCard,
}: DeckStoryListProps) {
  const filteredItems = selectionRationale.items.filter((item) => {
    if (storyTypeFilter !== 'ALL' && item.card.type !== storyTypeFilter) return false;
    return matchesHealth(item.prerequisiteEval.worstStatus, healthFilter);
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs leading-relaxed text-slate-300">{selectionRationale.headline}</p>
        {selectionRationale.items.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-0.5 text-xs">
            {(['ALL', 'UNIT', 'PILOT', 'COMMAND', 'BASE'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onChangeStoryTypeFilter(t)}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition-colors ${
                  storyTypeFilter === t ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t === 'ALL' ? `All (${selectionRationale.items.length})` : t}
              </button>
            ))}
          </div>
        )}
      </div>

      {filteredItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 py-6 text-center text-xs text-slate-400">
          {selectionRationale.items.length === 0
            ? 'Add cards from the Catalog or run Quick Build to see each card’s Selection Rationale.'
            : 'No cards match the active filter.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {filteredItems.map((item) => {
            const isHighlighted = !highlightedCardNos || highlightedCardNos.has(item.card.cardNo);
            const firstIssue = item.prerequisiteEval.items.find(
              (i) => i.status === item.prerequisiteEval.worstStatus
            );
            const linkStatus = linkStatuses[item.card.cardNo] ?? 'NONE';

            return (
              <div
                key={item.card.cardNo}
                className={`flex items-start gap-3 rounded-lg border bg-[#0B0E14] p-3 transition-opacity ${
                  highlightedCardNos?.has(item.card.cardNo)
                    ? 'border-blue-400 ring-1 ring-blue-400/60'
                    : 'border-white/[0.06]'
                } ${isHighlighted ? 'opacity-100' : 'opacity-35'}`}
              >
                <button
                  type="button"
                  onClick={() => onInspectCard(item.card.cardNo, item.card.printId)}
                  className="relative aspect-[5/7] w-16 shrink-0 overflow-hidden rounded border border-white/10 hover:border-blue-400"
                >
                  <CardArtwork card={item.card} className="h-full w-full" />
                  {linkStatus !== 'NONE' && (
                    <span
                      className={`absolute bottom-1 left-1 rounded px-1 py-0.5 font-mono text-[9px] font-semibold shadow ${
                        linkStatus === 'LINKED'
                          ? 'bg-emerald-600/90 text-white'
                          : 'bg-amber-500/95 text-slate-950'
                      }`}
                    >
                      {linkStatus === 'LINKED' ? 'Linked' : 'Unpaired'}
                    </span>
                  )}
                </button>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onInspectCard(item.card.cardNo, item.card.printId)}
                      className="truncate text-left text-xs font-semibold text-white hover:text-blue-300"
                    >
                      {item.card.name}
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.prerequisiteEval.worstStatus !== 'RELIABLE' && (
                        <span
                          title={firstIssue?.displayText}
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold shadow ${
                            item.prerequisiteEval.worstStatus === 'DEAD'
                              ? 'bg-red-600 text-white'
                              : 'bg-amber-400 text-slate-950'
                          }`}
                        >
                          {item.prerequisiteEval.worstStatus === 'DEAD'
                            ? 'Dead · 0%'
                            : firstIssue?.displayText.split(' (')[0] ?? 'Shaky'}
                        </span>
                      )}
                      <span className="font-mono text-xs font-semibold tabular-nums text-slate-200">
                        ×{item.qty}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="font-mono">{item.card.cardNo}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-blue-300">{item.role}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.primaryAxisLabel}</span>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {item.effectStyles.length === 0 ? (
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400">
                        Stats only
                      </span>
                    ) : (
                      item.effectStyles.map((st) => {
                        const isSetup = EFFECT_STYLE_RULE_BY_TAG.get(st)?.role === 'SETUP';
                        return (
                          <span
                            key={st}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              isSetup
                                ? 'bg-amber-500/15 text-amber-200'
                                : 'bg-blue-500/15 text-blue-200'
                            }`}
                          >
                            {st}
                          </span>
                        );
                      })
                    )}
                  </div>

                  <ul className="space-y-0.5 text-xs leading-snug text-slate-300">
                    {item.reasons.map((r, i) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>

                  {(item.tier1Partners.length > 0 || item.tier2Partners.length > 0) && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {item.tier1Partners.slice(0, 3).map((p) => (
                        <button
                          key={`t1-${p.cardNo}-${p.label}`}
                          type="button"
                          onClick={() => onInspectCard(p.cardNo)}
                          className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-500/20"
                          title={`Tier 1 Card Synergy: ${p.label}`}
                        >
                          T1 · {p.name}
                        </button>
                      ))}
                      {item.tier2Partners.slice(0, 3).map((p) => (
                        <button
                          key={`t2-${p.cardNo}-${p.label}`}
                          type="button"
                          onClick={() => onInspectCard(p.cardNo)}
                          className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/[0.08]"
                          title={`Tier 2 Card Synergy: ${p.label}`}
                        >
                          T2 · {p.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {showFormula && item.ruleHits.length > 0 && (
                    <div className="space-y-1 border-t border-white/[0.06] pt-1.5">
                      {item.ruleHits.map((hit, idx) => (
                        <div
                          key={`${hit.ruleId}-${idx}`}
                          className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400"
                        >
                          <span className="truncate font-sans">{hit.label}</span>
                          {hit.weight !== undefined && (
                            <span className="shrink-0 tabular-nums text-blue-300">{hit.weight}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
