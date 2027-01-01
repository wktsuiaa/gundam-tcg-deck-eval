'use client';

import React from 'react';
import { AlertOctagon, AlertTriangle, Info, Search, X } from 'lucide-react';
import type { DeckFlaw, GundamCardPrint, SynergyGraphNode } from '@/types/gundam';
import { CardArtwork } from '@/components/CardArtwork';

interface SynergyDeckIssuesDrawerProps {
  flaws: DeckFlaw[];
  nodeById: Map<string, SynergyGraphNode>;
  onSelectCard: (cardNo: string) => void;
  onInspectCard: (card: GundamCardPrint) => void;
  onJumpToSearch: (query: string) => void;
  onClose: () => void;
}

const SEVERITY_ORDER: Record<DeckFlaw['severity'], number> = {
  error: 0,
  warning: 1,
  info: 2,
};

export function SynergyDeckIssuesDrawer({
  flaws,
  nodeById,
  onSelectCard,
  onInspectCard,
  onJumpToSearch,
  onClose,
}: SynergyDeckIssuesDrawerProps) {
  const sorted = [...flaws].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.cardName.localeCompare(b.cardName)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Deck issues"
      onClick={onClose}
    >
      <div
        className="flex h-full w-[min(420px,94vw)] flex-col overflow-y-auto border-l border-white/15 bg-[#131822] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0F141E] px-4 py-3">
          <strong className="text-sm text-white">Deck Issues ({flaws.length})</strong>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
            <span>Close</span>
          </button>
        </div>

        <div className="flex flex-col gap-2.5 p-4">
          {sorted.length === 0 ? (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              Zero structural deck flaws detected.
            </div>
          ) : (
            sorted.map((flaw) => {
              const card = nodeById.get(flaw.cardNo)?.card;
              const badgeCls =
                flaw.severity === 'error'
                  ? 'border-red-500/45 bg-red-500/15 text-red-200'
                  : flaw.severity === 'warning'
                  ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                  : 'border-white/15 bg-white/[0.06] text-slate-300';
              return (
                <div
                  key={flaw.id}
                  className="flex flex-col gap-2 rounded-lg border border-white/[0.08] bg-[#0B0E14] p-3 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    {card && (
                      <div className="h-[48px] w-[34px] shrink-0 overflow-hidden rounded-[5px] border border-white/15 bg-[#131822]">
                        <CardArtwork card={card} className="h-full w-full" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectCard(flaw.cardNo)}
                          className="flex items-center gap-1.5 text-left font-bold text-white underline-offset-2 hover:underline"
                        >
                          {flaw.severity === 'error' ? (
                            <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-red-400" />
                          ) : flaw.severity === 'warning' ? (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          ) : (
                            <Info className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                          <span>{flaw.cardName}</span>
                        </button>
                        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badgeCls}`}>
                          {flaw.title}
                        </span>
                      </div>
                      <p className="leading-snug text-slate-300">{flaw.detail}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {card && (
                      <button
                        type="button"
                        onClick={() => onInspectCard(card)}
                        className="rounded-md border border-white/10 bg-[#131822] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                      >
                        Inspect
                      </button>
                    )}
                    {flaw.suggestedSearchQuery && (
                      <button
                        type="button"
                        onClick={() => onJumpToSearch(flaw.suggestedSearchQuery!)}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-400/45 bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-500/25"
                      >
                        <Search className="h-3 w-3" />
                        <span>Find &ldquo;{flaw.suggestedSearchQuery}&rdquo;</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
