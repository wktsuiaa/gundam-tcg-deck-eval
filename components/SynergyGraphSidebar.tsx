'use client';

import React from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ExternalLink,
  Info,
  Minus,
  Plus,
  Search,
} from 'lucide-react';
import type {
  DeckFlaw,
  SynergyEdgeLayer,
  SynergyGraphEdge,
  SynergyGraphNode,
  GundamCardPrint,
} from '@/types/gundam';
import { CardArtwork } from '@/components/CardArtwork';

export const SYNERGY_LAYER_META: Record<
  SynergyEdgeLayer,
  { label: string; color: string; strokeDasharray?: string }
> = {
  LINK_PAIR: { label: 'Link Pairing', color: '#3B82F6' },
  TRAIT_SYNERGY: { label: 'Trait Synergy', color: '#10B981' },
  DEFENSE_BASE: { label: 'Defense & Base', color: '#38BDF8', strokeDasharray: '6 4' },
  REMOVAL_TRIGGER: { label: 'Removal & Triggers', color: '#F97316' },
  RESOURCE_ENGINE: { label: 'Resource & Stats', color: '#A855F7', strokeDasharray: '4 3' },
  PASSIVE_TRAIT: { label: 'Passive Trait Clusters', color: '#64748B', strokeDasharray: '2 4' },
};

interface SynergyGraphSidebarProps {
  selectedNode: SynergyGraphNode | null;
  selectedNodeEdges: {
    edge: SynergyGraphEdge;
    partner: SynergyGraphNode | undefined;
    direction: 'outgoing' | 'incoming';
  }[];
  flaws: DeckFlaw[];
  selectedCardNo: string | null;
  onSelectCardNo: (cardNo: string) => void;
  onAdjustQty: (card: GundamCardPrint, delta: number) => void;
  onInspectCard: (cardNo: string, printId?: string) => void;
  onJumpToSearch: (query: string) => void;
}

export function SynergyGraphSidebar({
  selectedNode,
  selectedNodeEdges,
  flaws,
  selectedCardNo,
  onSelectCardNo,
  onAdjustQty,
  onInspectCard,
  onJumpToSearch,
}: SynergyGraphSidebarProps) {
  return (
    <div className="lg:col-span-4 flex max-h-[640px] flex-col divide-y divide-white/[0.08] overflow-hidden rounded-xl border border-white/[0.08] bg-[#131822]">
      {/* Selected Node Inspector */}
      <div className="p-4 space-y-3">
        {selectedNode ? (
          <>
            <div className="flex items-start gap-3">
              <button
                type="button"
                onClick={() => onInspectCard(selectedNode.card.cardNo, selectedNode.card.printId)}
                className="h-16 w-12 shrink-0 overflow-hidden rounded border border-white/10 hover:border-blue-400"
              >
                <CardArtwork card={selectedNode.card} className="h-full w-full" />
              </button>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="truncate text-sm font-semibold text-white">
                  {selectedNode.card.name}
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-400">
                  {selectedNode.card.cardNo} ·{' '}
                  {selectedNode.isCommandPilot ? 'Command Pilot' : selectedNode.card.type} · Lv
                  {selectedNode.card.lv ?? '-'}/C{selectedNode.card.cost ?? '-'}
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <div className="flex items-center gap-1 font-mono text-xs tabular-nums">
                    <button
                      type="button"
                      onClick={() => onAdjustQty(selectedNode.card, -1)}
                      aria-label={`Remove 1 ${selectedNode.card.name}`}
                      className="flex h-6 w-6 items-center justify-center rounded border border-white/10 text-slate-300 hover:bg-white/10"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-6 text-center font-semibold text-white">
                      ×{selectedNode.qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => onAdjustQty(selectedNode.card, 1)}
                      aria-label={`Add 1 ${selectedNode.card.name}`}
                      className="flex h-6 w-6 items-center justify-center rounded border border-white/10 text-slate-300 hover:bg-white/10"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onInspectCard(selectedNode.card.cardNo, selectedNode.card.printId)
                    }
                    className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#0B0E14] px-2 py-1 text-[11px] text-blue-300 hover:bg-white/10 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Inspect Card</span>
                  </button>
                </div>
              </div>
            </div>

            {selectedNode.isCommandPilot &&
              !selectedNodeEdges.some((x) => x.edge.layer === 'LINK_PAIR') && (
                <div className="text-[11px] text-slate-400">
                  Standalone Command Pilot: playable as a Command even without a matching Link Unit.
                </div>
              )}

            {selectedNode.flaws.length > 0 && (
              <div className="space-y-1.5">
                {selectedNode.flaws.map((f) => (
                  <div
                    key={f.id}
                    className="rounded-md border border-white/[0.08] bg-[#0B0E14] p-2 text-[11px] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-semibold ${
                          f.severity === 'error'
                            ? 'text-red-300'
                            : f.severity === 'warning'
                            ? 'text-amber-300'
                            : 'text-slate-200'
                        }`}
                      >
                        {f.title}
                      </span>
                      {f.suggestedSearchQuery && (
                        <button
                          type="button"
                          onClick={() => onJumpToSearch(f.suggestedSearchQuery!)}
                          className="text-[11px] font-medium text-blue-300 hover:text-blue-200 whitespace-nowrap shrink-0"
                        >
                          Find Link Match →
                        </button>
                      )}
                    </div>
                    <p className="text-slate-400 leading-snug">{f.detail}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-slate-400">
                Active Connections ({selectedNodeEdges.length})
              </div>
              {selectedNodeEdges.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No active edges under current layer filters.
                </p>
              ) : (
                <div className="max-h-32 space-y-1 overflow-y-auto pr-1 text-[11px]">
                  {selectedNodeEdges.map(({ edge, partner, direction }) => (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => partner && onSelectCardNo(partner.id)}
                      className="flex w-full items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#0B0E14] px-2 py-1 text-left hover:border-white/20"
                    >
                      <span className="truncate text-slate-200">
                        {direction === 'outgoing' ? '→ ' : '← '}
                        {partner?.card.name ?? edge.target}
                      </span>
                      <span
                        className="font-mono text-[10px] shrink-0"
                        style={{ color: SYNERGY_LAYER_META[edge.layer].color }}
                      >
                        {edge.label}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-1 py-2">
            <h4 className="font-display text-base font-bold text-white">Node Inspector</h4>
            <p className="text-xs text-slate-400">
              Click any card on the graph to isolate its 1-hop synergy network, adjust copy counts, or inspect structural flaws.
            </p>
          </div>
        )}
      </div>

      {/* Structural Deck Flaws Diagnostic List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="font-display text-base font-bold text-white">
            Structural Deck Flaws
          </h4>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            {flaws.length} flagged
          </span>
        </div>

        {flaws.length === 0 ? (
          <p className="text-xs text-emerald-400">
            No Orphan Pilots, Unpaired Link Units, Isolated Tech Cards, or Unsupported Payoffs detected.
          </p>
        ) : (
          <div className="space-y-2">
            {flaws.map((flaw) => (
              <div
                key={flaw.id}
                className={`rounded-lg border p-2.5 text-xs transition-colors ${
                  selectedCardNo === flaw.cardNo
                    ? 'border-blue-500/60 bg-blue-500/10'
                    : 'border-white/[0.07] bg-[#0B0E14]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectCardNo(flaw.cardNo)}
                    className="flex min-w-0 items-center gap-1.5 text-left"
                  >
                    {flaw.severity === 'error' ? (
                      <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-red-400" />
                    ) : flaw.severity === 'warning' ? (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    ) : (
                      <Info className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    )}
                    <span className="truncate font-semibold text-white">{flaw.cardName}</span>
                  </button>
                  <span
                    className={`font-mono text-[10px] shrink-0 ${
                      flaw.severity === 'error'
                        ? 'text-red-300'
                        : flaw.severity === 'warning'
                        ? 'text-amber-300'
                        : 'text-slate-400'
                    }`}
                  >
                    {flaw.severity === 'error'
                      ? 'Error'
                      : flaw.severity === 'warning'
                      ? 'Warning'
                      : 'Info'}{' '}
                    · {flaw.title}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-300">{flaw.detail}</p>
                {flaw.suggestedSearchQuery && (
                  <button
                    type="button"
                    onClick={() => onJumpToSearch(flaw.suggestedSearchQuery!)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-300 hover:text-blue-200"
                  >
                    <Search className="h-3 w-3" />
                    <span>Search &ldquo;{flaw.suggestedSearchQuery}&rdquo;</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
