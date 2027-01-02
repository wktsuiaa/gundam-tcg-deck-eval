'use client';

import React, { useMemo, useState } from 'react';
import { Minus, Pin, Plus, Search, X } from 'lucide-react';
import type { BanListRules, CardColor, DeckEntry, GundamCardPrint } from '@/types/gundam';
import { CARD_COLOR_META } from '@/lib/gundam-keywords';
import {
  getCardRestrictionStatus,
  pinDeckAsLockedSeeds,
  toggleLockedSeed,
  updateLockedSeedQty,
} from '@/lib/deck-engine';

const MAIN_DECK_TYPES = new Set(['UNIT', 'PILOT', 'COMMAND', 'BASE']);

interface LockedSeedPickerProps {
  allCards: GundamCardPrint[];
  byCardNo: Map<string, GundamCardPrint>;
  lockedSeeds: DeckEntry[];
  activeDeckMainDeck: DeckEntry[];
  blueprintColors: CardColor[];
  maxCopiesPerCard: 1 | 2 | 3 | 4;
  banList: BanListRules;
  ignoreBanList: boolean;
  anchoredColors?: CardColor[];
  seedConflicts?: string[];
  onUpdateLockedSeeds: (nextSeeds: DeckEntry[]) => void;
  onInspectCard?: (cardNo: string, printId?: string) => void;
}

export function LockedSeedPicker({
  allCards,
  byCardNo,
  lockedSeeds,
  activeDeckMainDeck,
  blueprintColors,
  maxCopiesPerCard,
  banList,
  ignoreBanList,
  anchoredColors = [],
  seedConflicts = [],
  onUpdateLockedSeeds,
  onInspectCard,
}: LockedSeedPickerProps) {
  const [query, setQuery] = useState('');

  const canonicalMainCards = useMemo(() => {
    const map = new Map<string, GundamCardPrint>();
    for (const card of allCards) {
      if (!MAIN_DECK_TYPES.has(card.type)) continue;
      const existing = map.get(card.cardNo);
      if (!existing || (existing.isParallel && !card.isParallel)) {
        map.set(card.cardNo, card);
      }
    }
    return [...map.values()].sort((a, b) => a.cardNo.localeCompare(b.cardNo));
  }, [allCards]);

  const deckQtyByNo = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of activeDeckMainDeck) {
      if (entry.qty > 0) map.set(entry.cardNo, (map.get(entry.cardNo) ?? 0) + entry.qty);
    }
    return map;
  }, [activeDeckMainDeck]);

  const lockedQtyByNo = useMemo(
    () => new Map(lockedSeeds.map((seed) => [seed.cardNo, seed.qty])),
    [lockedSeeds]
  );

  const totalSeedCopies = lockedSeeds.reduce((sum, s) => sum + s.qty, 0);

  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return canonicalMainCards
      .filter((card) => {
        if (card.name.toLowerCase().includes(q)) return true;
        if (card.cardNo.toLowerCase().includes(q)) return true;
        return card.traits.some((t) => t.toLowerCase().includes(q));
      })
      .slice(0, 8);
  }, [canonicalMainCards, query]);

  const hasConflictForCard = (cardNo: string): boolean =>
    seedConflicts.some((msg) => msg.includes(cardNo));

  const showAnchoredColors =
    lockedSeeds.length > 0 && anchoredColors.length > 0 && blueprintColors.length < 2;

  return (
    <div className="space-y-2.5 rounded-lg border border-white/[0.07] bg-[#0B0E14]/70 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Pin className="h-3.5 w-3.5 text-amber-300" />
          <label htmlFor="locked-seed-search" className="text-xs font-medium text-slate-200">
            Locked Seed Cards (Optional)
          </label>
          <span
            className={`font-mono text-[11px] tabular-nums ${
              totalSeedCopies > 50 ? 'text-red-300' : 'text-slate-400'
            }`}
          >
            {totalSeedCopies}/50 slots
          </span>
          {showAnchoredColors && (
            <span className="inline-flex items-center gap-1.5 rounded border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
              <span>Auto-anchored:</span>
              {anchoredColors.map((col) => {
                const meta = CARD_COLOR_META[col] ?? CARD_COLOR_META.Colorless;
                return (
                  <span key={col} className="inline-flex items-center gap-1">
                    <span
                      className="h-2 w-2 rounded-xs"
                      style={{ backgroundColor: meta.hex }}
                    />
                    <span>{col}</span>
                  </span>
                );
              })}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <button
            type="button"
            disabled={activeDeckMainDeck.length === 0}
            onClick={() => onUpdateLockedSeeds(pinDeckAsLockedSeeds(activeDeckMainDeck))}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#131822] px-2.5 py-1 font-medium text-slate-200 transition-colors hover:border-amber-400/50 hover:text-white disabled:opacity-40"
          >
            <Pin className="h-3 w-3 text-amber-300" />
            <span>Pin current deck</span>
          </button>
          {lockedSeeds.length > 0 && (
            <button
              type="button"
              onClick={() => onUpdateLockedSeeds([])}
              className="rounded-md px-2 py-1 font-medium text-blue-400 hover:text-blue-300"
            >
              Clear seeds
            </button>
          )}
        </div>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          id="locked-seed-search"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search main-deck cards to lock (name, card no, or trait)..."
          className="w-full rounded-lg border border-white/10 bg-[#131822] py-1.5 pl-8 pr-8 text-xs text-white placeholder:text-slate-500 focus:border-amber-400/70 focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear seed search"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {query.trim() && (
        <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-[#131822] p-1.5">
          {searchMatches.length === 0 ? (
            <div className="px-2 py-2 text-[11px] text-slate-400">
              No main-deck cards match &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            searchMatches.map((card) => {
              const colorMeta = CARD_COLOR_META[card.color] ?? CARD_COLOR_META.Colorless;
              const lockedQty = lockedQtyByNo.get(card.cardNo) ?? 0;
              const openDeckQty = deckQtyByNo.get(card.cardNo) ?? 1;
              const restriction = ignoreBanList ? null : getCardRestrictionStatus(card, banList);

              return (
                <button
                  key={card.cardNo}
                  type="button"
                  disabled={lockedQty > 0}
                  onClick={() => {
                    onUpdateLockedSeeds(toggleLockedSeed(lockedSeeds, card, openDeckQty));
                    setQuery('');
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-white/[0.06] disabled:cursor-default disabled:opacity-60"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-xs"
                      style={{ backgroundColor: colorMeta.hex }}
                    />
                    <span className="shrink-0 font-mono text-[11px] text-slate-400">
                      {card.cardNo}
                    </span>
                    <span className="truncate font-medium text-slate-100">{card.name}</span>
                    <span className="hidden shrink-0 font-mono text-[10px] text-slate-400 sm:inline">
                      {card.type} · Lv{card.lv ?? '-'} C{card.cost ?? '-'}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                    {restriction && restriction.status !== 'LEGAL' && (
                      <span
                        className={`rounded px-1.5 py-0.5 font-bold ${
                          restriction.status === 'BANNED'
                            ? 'bg-red-600/80 text-white'
                            : 'bg-amber-500/80 text-slate-950'
                        }`}
                      >
                        {restriction.status === 'BANNED'
                          ? 'BANNED'
                          : `MAX ${restriction.maxCopies}`}
                      </span>
                    )}
                    <span className={lockedQty > 0 ? 'text-amber-300' : 'text-blue-300'}>
                      {lockedQty > 0 ? `Locked ×${lockedQty}` : `+ Lock ×${Math.min(4, openDeckQty)}`}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}

      {lockedSeeds.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {lockedSeeds.map((seed) => {
            const card = byCardNo.get(seed.cardNo);
            const colorMeta = card
              ? CARD_COLOR_META[card.color] ?? CARD_COLOR_META.Colorless
              : CARD_COLOR_META.Colorless;
            const conflicted = hasConflictForCard(seed.cardNo) || seed.qty > maxCopiesPerCard;
            const displayName = card?.name ?? seed.cardNo;

            return (
              <div
                key={seed.cardNo}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${
                  conflicted
                    ? 'border-red-500/60 bg-red-500/15 text-red-100'
                    : 'border-amber-400/35 bg-[#131822] text-slate-100'
                }`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-xs"
                  style={{ backgroundColor: colorMeta.hex }}
                />
                {onInspectCard ? (
                  <button
                    type="button"
                    onClick={() => onInspectCard(seed.cardNo, seed.printId)}
                    className="max-w-[140px] truncate font-medium hover:underline"
                    title={`${displayName} (${seed.cardNo})`}
                  >
                    {displayName}
                  </button>
                ) : (
                  <span className="max-w-[140px] truncate font-medium" title={`${displayName} (${seed.cardNo})`}>
                    {displayName}
                  </span>
                )}
                <span className="hidden font-mono text-[10px] text-slate-400 sm:inline">
                  {seed.cardNo}
                </span>
                <div className="flex shrink-0 items-center gap-0.5 border-l border-white/10 pl-1.5 font-mono tabular-nums">
                  <button
                    type="button"
                    disabled={seed.qty <= 1}
                    onClick={() =>
                      onUpdateLockedSeeds(updateLockedSeedQty(lockedSeeds, seed.cardNo, seed.qty - 1))
                    }
                    aria-label={`Decrease locked copies of ${displayName}`}
                    className="flex h-5 w-5 items-center justify-center rounded border border-white/10 bg-[#0B0E14] text-slate-200 hover:bg-white/10 disabled:opacity-30"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="px-1 font-semibold">×{seed.qty}</span>
                  <button
                    type="button"
                    disabled={seed.qty >= 4 || totalSeedCopies >= 50}
                    onClick={() =>
                      onUpdateLockedSeeds(updateLockedSeedQty(lockedSeeds, seed.cardNo, seed.qty + 1))
                    }
                    aria-label={`Increase locked copies of ${displayName}`}
                    className="flex h-5 w-5 items-center justify-center rounded border border-white/10 bg-[#0B0E14] text-slate-200 hover:bg-white/10 disabled:opacity-30"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateLockedSeeds(updateLockedSeedQty(lockedSeeds, seed.cardNo, 0))}
                    aria-label={`Remove locked seed ${displayName}`}
                    className="ml-0.5 flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
