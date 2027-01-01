'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HelpCircle, RotateCcw, Search } from 'lucide-react';
import type {
  DeckSynergyGraph,
  GundamCardPrint,
  SavedDeck,
  SynergyGraphNode,
} from '@/types/gundam';
import { buildDeckSynergyGraph } from '@/lib/deck-engine';
import { SynergyCardTile, type PartnerBadgeInfo } from '@/components/SynergyGraphNode';
import { SynergyPodBand } from '@/components/SynergyPodBand';
import { SynergyPlayLineStrip } from '@/components/SynergyPlayLineStrip';
import { SynergyDeckIssuesDrawer } from '@/components/SynergyDeckIssuesDrawer';

interface SynergyGraphPanelProps {
  deck: SavedDeck;
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
  onAdjustQty: (card: GundamCardPrint, delta: number) => void;
  onInspectCard: (cardNo: string, printId?: string) => void;
  onJumpToSearch: (query: string) => void;
}

const KEY_ITEMS = [
  {
    id: 'link',
    label: 'Solid line: Pilot Link',
    tip: 'A Pilot or Command Pilot matches this Unit so it attacks right away and turns on its link bonus.',
    swatch: (
      <svg width="28" height="10" aria-hidden="true">
        <line x1="1" y1="5" x2="21" y2="5" stroke="#3B82F6" strokeWidth="2.2" />
        <polygon points="20,1.5 27,5 20,8.5" fill="#3B82F6" />
      </svg>
    ),
  },
  {
    id: 'combo',
    label: 'Dash-dot: Card Combo',
    tip: 'One card directly fetches, deploys, or boosts another card outside a Pilot Link.',
    swatch: (
      <svg width="28" height="10" aria-hidden="true">
        <line
          x1="1"
          y1="5"
          x2="21"
          y2="5"
          stroke="#A855F7"
          strokeWidth="2"
          strokeDasharray="6 2 2 2"
        />
        <polygon points="20,1.5 27,5 20,8.5" fill="#A855F7" />
      </svg>
    ),
  },
  {
    id: 'setup',
    label: 'Dashed: Support (on click)',
    tip: 'Hidden at rest to keep the map calm. Click a card to reveal sacrifice, Base, and buff chains.',
    swatch: (
      <svg width="28" height="10" aria-hidden="true">
        <line
          x1="1"
          y1="5"
          x2="21"
          y2="5"
          stroke="#38BDF8"
          strokeWidth="1.8"
          strokeDasharray="4 3"
        />
        <polygon points="20,1.8 27,5 20,8.2" fill="#0F141E" stroke="#38BDF8" strokeWidth="1.4" />
      </svg>
    ),
  },
  {
    id: 'issue',
    label: 'Colored dot: Deck Issue',
    tip: 'Red marks a Pilot with no matching Unit. Amber marks missing link partners or weak odds.',
    swatch: (
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        <span className="h-[7px] w-[7px] rounded-full bg-red-500" />
        <span className="h-[7px] w-[7px] rounded-full bg-amber-400" />
      </span>
    ),
  },
] as const;

const FLAW_ORDER: readonly [string, string][] = [
  ['Orphan Pilot', 'Orphan Pilots'],
  ['Unpaired Link Unit', 'Unpaired Link Units'],
  ['Unsupported High-Level Payoff', 'Unsupported High-Level Payoffs'],
  ['Isolated Tech Card', 'Isolated Tech Cards'],
];

export function SynergyGraphPanel({
  deck,
  byPrintId,
  byCardNo,
  onAdjustQty: _onAdjustQty,
  onInspectCard,
  onJumpToSearch,
}: SynergyGraphPanelProps) {
  const graph: DeckSynergyGraph = useMemo(
    () => buildDeckSynergyGraph(deck, byPrintId, byCardNo),
    [deck, byPrintId, byCardNo]
  );

  const [selectedCardNo, setSelectedCardNo] = useState<string | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [openTipId, setOpenTipId] = useState<string | null>(null);
  const [issuesDrawerOpen, setIssuesDrawerOpen] = useState(false);
  const keyAreaRef = useRef<HTMLDivElement | null>(null);

  const nodeById = useMemo(
    () => new Map<string, SynergyGraphNode>(graph.nodes.map((n) => [n.id, n])),
    [graph.nodes]
  );

  const activeSelectedNo =
    selectedCardNo && nodeById.has(selectedCardNo) ? selectedCardNo : null;

  const incidentPairs = useMemo(() => {
    if (!activeSelectedNo) return [];
    return graph.mergedPairs.filter(
      (p) => p.source === activeSelectedNo || p.target === activeSelectedNo
    );
  }, [activeSelectedNo, graph.mergedPairs]);

  const { focusIds, partnerInfo } = useMemo(() => {
    if (!activeSelectedNo) {
      return { focusIds: null, partnerInfo: new Map<string, PartnerBadgeInfo>() };
    }
    const ids = new Set<string>([activeSelectedNo]);
    const info = new Map<string, PartnerBadgeInfo>();
    for (const pair of incidentPairs) {
      const otherId = pair.source === activeSelectedNo ? pair.target : pair.source;
      ids.add(otherId);
      info.set(otherId, {
        label: pair.badge,
        bestLink: pair.bestLink,
        family: pair.family,
      });
    }
    return { focusIds: ids, partnerInfo: info };
  }, [activeSelectedNo, incidentPairs]);

  const handleOpenDetails = useCallback(
    (card: GundamCardPrint) => {
      onInspectCard(card.cardNo, card.printId);
    },
    [onInspectCard]
  );

  const handleJumpToCard = useCallback((cardNo: string) => {
    setSelectedCardNo(cardNo);
    setIssuesDrawerOpen(false);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(cardNo)}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, []);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (keyOpen && keyAreaRef.current && !keyAreaRef.current.contains(ev.target as Node)) {
        setKeyOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (issuesDrawerOpen) {
        setIssuesDrawerOpen(false);
      } else if (keyOpen) {
        setKeyOpen(false);
      } else if (activeSelectedNo) {
        setSelectedCardNo(null);
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [issuesDrawerOpen, keyOpen, activeSelectedNo]);

  if (graph.nodes.length === 0) {
    return (
      <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#131822] p-12 text-center">
        <h3 className="font-display text-xl font-bold text-white">Empty Main Deck</h3>
        <p className="mx-auto max-w-md text-xs text-slate-400">
          Add Units, Pilots, Commands, or Bases to map Link pairings, Card Synergies, and structural deck flaws.
        </p>
        <button
          type="button"
          onClick={() => onJumpToSearch('')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
        >
          <Search className="h-3.5 w-3.5" />
          <span>Browse Card Catalog</span>
        </button>
      </div>
    );
  }

  const warningSummary = (() => {
    if (graph.flaws.length === 0) return null;
    const cardCount = new Set(graph.flaws.map((f) => f.cardNo)).size;
    const hasErr = graph.flaws.some((f) => f.severity === 'error');
    const hasWarn = graph.flaws.some((f) => f.severity === 'warning');
    const counts = new Map<string, number>();
    for (const f of graph.flaws) counts.set(f.title, (counts.get(f.title) ?? 0) + 1);
    const parts = FLAW_ORDER.filter(([title]) => counts.get(title)).map(([singular, plural]) => {
      const n = counts.get(singular)!;
      return `${n} ${n === 1 ? singular : plural}`;
    });
    return {
      cardCount,
      hasErr,
      hasWarn,
      text:
        cardCount === 1
          ? `1 card note: ${graph.flaws[0].cardName} is an ${graph.flaws[0].title}.`
          : `${cardCount} cards need attention: ${parts.join(', ')}.`,
    };
  })();

  const focusedNode = activeSelectedNo ? nodeById.get(activeSelectedNo) ?? null : null;

  return (
    <div className={`space-y-2.5 ${focusedNode ? 'pb-64' : ''}`}>
      {/* Shell 0 minimal top bar */}
      <div className="relative flex items-center justify-end gap-2" ref={keyAreaRef}>
        {activeSelectedNo && (
          <button
            type="button"
            onClick={() => setSelectedCardNo(null)}
            className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#131822] px-3 py-1 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setKeyOpen((prev) => !prev);
          }}
          aria-expanded={keyOpen}
          aria-controls="synergy-key-popover"
          className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#131822] px-3 py-1 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          <span>? Key</span>
        </button>

        {keyOpen && (
          <div
            id="synergy-key-popover"
            role="dialog"
            aria-label="Visual key"
            className="absolute right-0 top-[calc(100%+6px)] z-40 flex w-[min(330px,calc(100vw-24px))] flex-col gap-2 rounded-xl border border-white/15 bg-[#131822] p-3 text-xs shadow-2xl"
          >
            <div className="text-[13px] font-bold text-white">Reading this map</div>
            <p className="leading-snug text-slate-400">
              Click any card to see partners and why they work together. Click{' '}
              <strong className="text-slate-200">Details</strong> for full card text, odds, and fixes.
            </p>
            <div className="flex flex-col gap-1.5">
              {KEY_ITEMS.map((item) => {
                const expanded = openTipId === item.id;
                return (
                  <div key={item.id} className="group flex flex-col">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpenTipId((prev) => (prev === item.id ? null : item.id))}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0B0E14] px-2.5 py-1.5 text-left text-slate-200 hover:border-blue-400/70 focus-visible:border-blue-400 focus-visible:outline-none"
                    >
                      <span className="inline-flex items-center gap-2">
                        {item.swatch}
                        <span>{item.label}</span>
                      </span>
                      <span className="font-mono text-slate-400">?</span>
                    </button>
                    <div
                      className={`${
                        expanded ? 'block' : 'hidden group-hover:block group-focus-within:block'
                      } mt-1 rounded-md border border-white/10 bg-[#0B0E14] px-2 py-1.5 text-[11px] leading-snug text-slate-300`}
                    >
                      {item.tip}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Persistent warning bar (hidden completely on clean decks) */}
      {warningSummary && (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs ${
            warningSummary.hasErr
              ? 'border-red-500/45 bg-red-500/15 text-red-100'
              : warningSummary.hasWarn
              ? 'border-amber-400/45 bg-amber-500/15 text-amber-100'
              : 'border-white/15 bg-white/[0.05] text-slate-200'
          }`}
        >
          <span className="font-medium">{warningSummary.text}</span>
          <button
            type="button"
            onClick={() => setIssuesDrawerOpen(true)}
            className="shrink-0 rounded-md border border-white/20 bg-black/25 px-2.5 py-1 font-semibold text-white hover:bg-black/40"
          >
            Review &amp; fix →
          </button>
        </div>
      )}

      {/* Expanded Synergy Pods */}
      <div className="flex flex-col gap-2.5">
        {graph.pods.map((pod) => (
          <SynergyPodBand
            key={pod.id}
            pod={pod}
            nodeById={nodeById}
            mergedPairs={graph.mergedPairs}
            focusId={activeSelectedNo}
            focusIds={focusIds}
            partnerInfo={partnerInfo}
            onSelectCard={setSelectedCardNo}
            onOpenDetails={handleOpenDetails}
          />
        ))}

        {graph.standaloneIds.length > 0 && (
          <section className="flex flex-col gap-2 rounded-xl border border-dashed border-white/20 bg-[#0F141E] px-3.5 pb-3 pt-2.5">
            <h3 className="text-[13px] font-bold tracking-tight text-slate-400">Standalone</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-x-[84px] sm:px-7">
              {graph.standaloneIds.map((id) => {
                const node = nodeById.get(id);
                if (!node) return null;
                return (
                  <SynergyCardTile
                    key={id}
                    node={node}
                    focused={activeSelectedNo === id}
                    dimmed={Boolean(focusIds && !focusIds.has(id))}
                    partnerBadge={partnerInfo.get(id) ?? null}
                    onSelect={setSelectedCardNo}
                    onOpenDetails={handleOpenDetails}
                  />
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Shell 1 docked Play-Line Strip */}
      {focusedNode && (
        <SynergyPlayLineStrip
          key={focusedNode.id}
          focusedNode={focusedNode}
          incidentPairs={incidentPairs}
          nodeById={nodeById}
          partnerInfo={partnerInfo}
          onJumpToCard={handleJumpToCard}
          onOpenDetails={handleOpenDetails}
          onClose={() => setSelectedCardNo(null)}
        />
      )}

      {/* Shell 2 on-demand Deck Issues slide-over drawer */}
      {issuesDrawerOpen && (
        <SynergyDeckIssuesDrawer
          flaws={graph.flaws}
          nodeById={nodeById}
          onSelectCard={handleJumpToCard}
          onInspectCard={(card) => {
            setIssuesDrawerOpen(false);
            handleOpenDetails(card);
          }}
          onJumpToSearch={(q) => {
            setIssuesDrawerOpen(false);
            onJumpToSearch(q);
          }}
          onClose={() => setIssuesDrawerOpen(false)}
        />
      )}
    </div>
  );
}
