'use client';

import React, { useState } from 'react';
import type { GundamCardPrint, MergedSynergyPair, SynergyGraphNode } from '@/types/gundam';
import type { PartnerBadgeInfo } from '@/components/SynergyGraphNode';

interface SynergyPlayLineStripProps {
  focusedNode: SynergyGraphNode;
  incidentPairs: MergedSynergyPair[];
  nodeById: Map<string, SynergyGraphNode>;
  partnerInfo: Map<string, PartnerBadgeInfo>;
  onJumpToCard: (cardNo: string) => void;
  onOpenDetails: (card: GundamCardPrint) => void;
  onClose: () => void;
}

function tagClass(badge: PartnerBadgeInfo): string {
  if (badge.bestLink) return 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200';
  if (badge.family === 'LINK') return 'border-blue-500/45 bg-blue-500/15 text-blue-200';
  if (badge.label === 'Combo') return 'border-purple-500/45 bg-purple-500/15 text-purple-200';
  return 'border-sky-500/35 bg-sky-500/15 text-sky-200';
}

export function SynergyPlayLineStrip({
  focusedNode,
  incidentPairs,
  nodeById,
  partnerInfo,
  onJumpToCard,
  onOpenDetails,
  onClose,
}: SynergyPlayLineStripProps) {
  const [showSecondary, setShowSecondary] = useState(false);

  const items = incidentPairs
    .map((pair) => {
      const otherId = pair.source === focusedNode.id ? pair.target : pair.source;
      const other = nodeById.get(otherId);
      const badge = partnerInfo.get(otherId);
      if (!other || !badge) return null;
      return { pair, other, badge, crossPod: other.podId !== focusedNode.podId };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const primaryItems = items.filter((it) => it.pair.primaryOnFocus);
  const secondaryItems = items.filter((it) => !it.pair.primaryOnFocus);
  const autoExpandSec = primaryItems.length === 0;
  const expandSecondary = autoExpandSec || showSecondary;

  const issue = focusedNode.issueCue;
  const showWarningLine = issue && issue.level !== 'info';

  const renderRow = (it: (typeof items)[number]) => (
    <button
      key={it.pair.id}
      type="button"
      onClick={() => onJumpToCard(it.other.id)}
      className="flex w-full flex-col items-start justify-between gap-1 rounded-lg border border-white/[0.08] bg-[#0B0E14] px-2.5 py-1.5 text-left text-xs transition-colors hover:border-blue-400/70 sm:flex-row sm:items-center sm:gap-2.5"
    >
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <strong className="whitespace-nowrap text-slate-100">{it.other.card.name}</strong>
        <span
          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${tagClass(
            it.badge
          )}`}
        >
          {it.badge.label}
        </span>
        {it.crossPod && (
          <span className="shrink-0 rounded border border-white/15 bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-medium leading-none text-slate-300">
            Other group
          </span>
        )}
      </span>
      <span className="text-xs text-slate-300">{it.pair.benefit}</span>
    </button>
  );

  return (
    <section
      aria-label="Selected card synergies"
      className="fixed bottom-3.5 left-1/2 z-40 flex max-h-[260px] w-[min(960px,calc(100vw-20px))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#131822]/98 shadow-2xl backdrop-blur-md"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0F141E] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <strong className="truncate text-sm text-white">{focusedNode.card.name}</strong>
          <span className="shrink-0 text-xs text-slate-400">{focusedNode.roleLabel}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenDetails(focusedNode.card)}
            className="rounded-md border border-blue-400/45 bg-blue-500/15 px-2.5 py-1 text-xs font-semibold text-blue-200 hover:bg-blue-500/25"
          >
            Details &amp; odds
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            Close
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 overflow-y-auto px-3 pb-2.5 pt-2">
        {showWarningLine && (
          <div
            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
              issue.level === 'error'
                ? 'border-red-500/45 bg-red-500/15 text-red-100'
                : 'border-amber-400/45 bg-amber-500/15 text-amber-100'
            }`}
          >
            <span>
              {issue.prereqDisplayText
                ? `${issue.shortCue} · ${issue.prereqDisplayText}`
                : issue.shortCue}
            </span>
            <button
              type="button"
              onClick={() => onOpenDetails(focusedNode.card)}
              className="shrink-0 font-semibold underline"
            >
              Fix →
            </button>
          </div>
        )}

        {primaryItems.length > 0 && (
          <div className="flex flex-col gap-1.5">{primaryItems.map(renderRow)}</div>
        )}

        {items.length === 0 && (
          <div className="py-1 text-xs text-slate-400">
            No direct card synergies in this deck.
          </div>
        )}

        {secondaryItems.length > 0 &&
          (expandSecondary ? (
            <div className="flex flex-col gap-1.5">
              {primaryItems.length > 0 && (
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                  <span>Also supports</span>
                  <button
                    type="button"
                    onClick={() => setShowSecondary(false)}
                    className="underline hover:text-slate-200"
                  >
                    Hide
                  </button>
                </div>
              )}
              {secondaryItems.map(renderRow)}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowSecondary(true)}
              className="self-start rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              Show {secondaryItems.length} supporting play{secondaryItems.length === 1 ? '' : 's'}
            </button>
          ))}
      </div>
    </section>
  );
}
