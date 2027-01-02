'use client';

import React from 'react';
import { Minus, Pin, Plus } from 'lucide-react';
import type { BanListRules, DeckEntry, GundamCardPrint } from '@/types/gundam';
import { CARD_COLOR_META } from '@/lib/gundam-keywords';
import {
  type CardLinkStatus,
  findBannedPairConflicts,
  getCardRestrictionStatus,
  getEffectiveMaxCopies,
} from '@/lib/deck-engine';
import type { CardPrerequisiteEvaluation } from '@/lib/effect-parser';
import { CardArtwork } from '@/components/CardArtwork';

interface DeckGridCardTileProps {
  entry: DeckEntry;
  card: GundamCardPrint;
  banList: BanListRules;
  ignoreBanList: boolean;
  mainDeckCardNos: ReadonlySet<string>;
  byCardNo: Map<string, GundamCardPrint>;
  evalResult?: CardPrerequisiteEvaluation;
  linkStatus: CardLinkStatus;
  isDimmed: boolean;
  isStyleHighlighted: boolean;
  readOnly: boolean;
  lockedSeedQty: number;
  onInspectCard: (cardNo: string, printId?: string) => void;
  onAdjustDeckCard: (card: GundamCardPrint, delta: number) => void;
  onTogglePinSeed?: (card: GundamCardPrint, defaultQty: number) => void;
}

export function DeckGridCardTile({
  entry,
  card,
  banList,
  ignoreBanList,
  mainDeckCardNos,
  byCardNo,
  evalResult,
  linkStatus,
  isDimmed,
  isStyleHighlighted,
  readOnly,
  lockedSeedQty,
  onInspectCard,
  onAdjustDeckCard,
  onTogglePinSeed,
}: DeckGridCardTileProps) {
  const cMeta = CARD_COLOR_META[card.color] ?? CARD_COLOR_META.Colorless;
  const restriction = getCardRestrictionStatus(card, banList);
  const effectiveMax = getEffectiveMaxCopies(card, 4, banList, ignoreBanList);
  const pairConflicts = ignoreBanList
    ? []
    : findBannedPairConflicts(card, new Set(mainDeckCardNos), byCardNo, banList);
  const firstIssue = evalResult?.items.find((i) => i.status === evalResult.worstStatus);
  const isPinned = lockedSeedQty > 0;

  return (
    <div
      className={`group flex flex-col transition-opacity ${
        isDimmed ? 'opacity-35' : 'opacity-100'
      }`}
    >
      <button
        type="button"
        onClick={() => onInspectCard(card.cardNo, card.printId)}
        className={`relative aspect-[5/7] w-full overflow-hidden rounded-lg border bg-[#0B0E14] transition-transform duration-150 group-hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
          isStyleHighlighted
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

      {!readOnly && (
        <div className="mt-2 space-y-1.5">
          <div className="flex items-center gap-1.5 font-mono tabular-nums">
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
          {onTogglePinSeed && (
            <button
              type="button"
              aria-pressed={isPinned}
              onClick={() => onTogglePinSeed(card, entry.qty)}
              className={`flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-[10px] font-medium transition-colors ${
                isPinned
                  ? 'border-amber-400/55 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  : 'border-white/10 bg-[#0B0E14] text-slate-400 hover:border-amber-400/40 hover:text-amber-100'
              }`}
            >
              <Pin className="h-3 w-3" />
              <span>{isPinned ? `Pinned ×${lockedSeedQty}` : 'Pin as Seed'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
