'use client';

import React, { memo } from 'react';
import type {
  GundamCardPrint,
  SynergyGraphNode,
  SynergyPartnerBadge,
  SynergyVisualFamily,
} from '@/types/gundam';
import { CardArtwork } from '@/components/CardArtwork';

export interface PartnerBadgeInfo {
  label: SynergyPartnerBadge;
  bestLink: boolean;
  family: SynergyVisualFamily;
}

interface SynergyCardTileProps {
  node: SynergyGraphNode;
  focused: boolean;
  dimmed: boolean;
  partnerBadge: PartnerBadgeInfo | null;
  onSelect: (cardNo: string) => void;
  onOpenDetails: (card: GundamCardPrint) => void;
}

function badgeClass(badge: PartnerBadgeInfo): string {
  if (badge.bestLink) {
    return 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200';
  }
  if (badge.family === 'LINK') {
    return 'border-blue-500/45 bg-blue-500/15 text-blue-200';
  }
  if (badge.label === 'Combo') {
    return 'border-purple-500/45 bg-purple-500/15 text-purple-200';
  }
  return 'border-sky-500/35 bg-sky-500/15 text-sky-200';
}

function SynergyCardTileComponent({
  node,
  focused,
  dimmed,
  partnerBadge,
  onSelect,
  onOpenDetails,
}: SynergyCardTileProps) {
  const { card, qty, issueCue, roleLabel } = node;

  let borderClass = 'border-white/15 hover:border-blue-400/70';
  if (focused) {
    borderClass = 'border-blue-400 ring-2 ring-blue-400/35';
  } else if (partnerBadge?.bestLink) {
    borderClass = 'border-emerald-400/80';
  } else if (partnerBadge) {
    borderClass = 'border-blue-400/75';
  } else if (issueCue?.level === 'error') {
    borderClass = 'border-red-500/65 hover:border-red-400';
  } else if (issueCue?.level === 'warning') {
    borderClass = 'border-amber-400/60 hover:border-amber-300';
  }

  const dotClass =
    issueCue?.level === 'error'
      ? 'bg-red-500'
      : issueCue?.level === 'warning'
      ? 'bg-amber-400'
      : 'bg-slate-400';

  const cueTextClass =
    issueCue?.level === 'error'
      ? 'text-red-300'
      : issueCue?.level === 'warning'
      ? 'text-amber-300'
      : 'text-slate-400';

  const lvCost = `Lv.${card.lv ?? '-'} / Cost ${card.cost ?? '-'}`;

  const handleClick = () => {
    if (focused) {
      onOpenDetails(card);
      return;
    }
    onSelect(node.id);
  };

  const handleDetailsClick = (ev: React.MouseEvent | React.KeyboardEvent) => {
    ev.stopPropagation();
    if ('key' in ev && ev.key !== 'Enter' && ev.key !== ' ') return;
    if ('key' in ev) ev.preventDefault();
    onOpenDetails(card);
  };

  return (
    <button
      type="button"
      data-card-id={node.id}
      data-anchor={node.id}
      onClick={handleClick}
      aria-pressed={focused}
      className={`group relative flex min-h-[62px] w-full items-center gap-2.5 rounded-[9px] border bg-[#131822] py-1.5 pl-2 pr-2.5 text-left transition-[opacity,border-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${borderClass} ${
        dimmed ? 'opacity-20' : 'opacity-100'
      }`}
    >
      <div className="h-[48px] w-[34px] shrink-0 overflow-hidden rounded-[5px] border border-white/15 bg-[#0B0E14]">
        <CardArtwork card={card} className="h-full w-full" />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <div className="flex h-5 shrink-0 items-center justify-between gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {issueCue && !focused && (
              <span
                className={`h-[7px] w-[7px] shrink-0 rounded-full ${dotClass}`}
                aria-hidden="true"
              />
            )}
            <span
              className="text-[13px] font-bold leading-tight text-slate-100 sm:whitespace-nowrap max-sm:truncate"
              title={card.name}
            >
              {card.name}
            </span>
          </span>

          {focused ? (
            <span
              role="button"
              tabIndex={0}
              onClick={handleDetailsClick}
              onKeyDown={handleDetailsClick}
              className="shrink-0 rounded border border-blue-400/50 bg-blue-500/20 px-1.5 text-[10px] font-semibold leading-4 text-blue-200 hover:bg-blue-500/35"
            >
              Details
            </span>
          ) : (
            <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-slate-400">
              ×{qty}
            </span>
          )}
        </div>

        <div className="flex h-5 shrink-0 items-center justify-between gap-1.5 text-xs">
          {issueCue ? (
            <span className={`truncate font-medium ${cueTextClass}`}>
              {issueCue.shortCue}
            </span>
          ) : (
            <span className="truncate text-slate-400">
              {roleLabel} · {lvCost}
            </span>
          )}

          {partnerBadge ? (
            <span
              className={`shrink-0 rounded border px-1.5 text-[10px] font-semibold leading-4 whitespace-nowrap ${badgeClass(
                partnerBadge
              )}`}
            >
              {partnerBadge.label}
            </span>
          ) : focused ? (
            <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-slate-400">
              ×{qty}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

export const SynergyCardTile = memo(SynergyCardTileComponent);
