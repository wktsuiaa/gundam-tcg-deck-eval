'use client';

import React, { useMemo, useState } from 'react';
import { ExternalLink, Eye, HelpCircle, Layers, Link2, Minus, Pin, Plus, ShieldAlert, X } from 'lucide-react';
import type { BanListRules, GundamCardGroup, GundamCardPrint, SavedDeck } from '@/types/gundam';
import { CARD_COLOR_META, extractCardKeywords } from '@/lib/gundam-keywords';
import {
  OFFICIAL_BAN_LIST,
  evaluateCardDeckFit,
  evaluateCardIdentity,
  getCardRestrictionStatus,
} from '@/lib/deck-engine';
import { CardArtwork } from '@/components/CardArtwork';
import { CardDeckFitSection } from '@/components/CardDeckFitSection';

const MAIN_DECK_TYPES = new Set(['UNIT', 'PILOT', 'COMMAND', 'BASE']);

interface CardDetailDrawerProps {
  group: GundamCardGroup;
  initialPrintId?: string;
  allCards: GundamCardPrint[];
  banList?: BanListRules;
  activeDeck?: SavedDeck;
  isPreviewDeck?: boolean;
  lockedSeedQty?: number;
  byPrintId?: Map<string, GundamCardPrint>;
  byCardNo?: Map<string, GundamCardPrint>;
  onAddToDeck?: (card: GundamCardPrint) => void;
  onAdjustDeckQty?: (card: GundamCardPrint, delta: number) => void;
  onTogglePinSeed?: (card: GundamCardPrint, defaultQty: number) => void;
  activeDeckName?: string;
  onSelectCardNo: (cardNo: string) => void;
  onSearchCatalog?: (query: string) => void;
  onClose: () => void;
}

export function CardDetailDrawer({
  group,
  initialPrintId,
  allCards,
  banList = OFFICIAL_BAN_LIST,
  activeDeck,
  isPreviewDeck = false,
  lockedSeedQty = 0,
  byPrintId,
  byCardNo,
  onAddToDeck,
  onAdjustDeckQty,
  onTogglePinSeed,
  activeDeckName,
  onSelectCardNo,
  onSearchCatalog,
  onClose,
}: CardDetailDrawerProps) {
  const [selectedPrintId, setSelectedPrintId] = useState<string>(
    initialPrintId || group.primary.printId
  );

  const activeCard =
    group.variants.find((v) => v.printId === selectedPrintId) ?? group.primary;

  const colorMeta = CARD_COLOR_META[activeCard.color] ?? CARD_COLOR_META.Colorless;
  const keywords = useMemo(() => extractCardKeywords(activeCard), [activeCard]);
  const restriction = useMemo(
    () => getCardRestrictionStatus(activeCard, banList),
    [activeCard, banList]
  );

  const deckQtyByNo = useMemo(() => {
    const map = new Map<string, number>();
    if (!activeDeck) return map;
    for (const entry of activeDeck.mainDeck) {
      if (entry.qty > 0) map.set(entry.cardNo, (map.get(entry.cardNo) ?? 0) + entry.qty);
    }
    return map;
  }, [activeDeck]);

  const identity = useMemo(
    () => evaluateCardIdentity(activeCard, allCards, deckQtyByNo),
    [activeCard, allCards, deckQtyByNo]
  );

  const deckFit = useMemo(() => {
    if (!activeDeck || !byPrintId || !byCardNo) return null;
    return evaluateCardDeckFit(activeCard, activeDeck, byPrintId, byCardNo);
  }, [activeCard, activeDeck, byPrintId, byCardNo]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${activeCard.name} Details`}
    >
      <div
        className="relative flex h-full w-full max-w-3xl flex-col overflow-y-auto border-l border-white/10 bg-[#0F141E] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.08] bg-[#0F141E]/95 px-6 py-4 backdrop-blur-sm">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-slate-400">
              <span className="font-semibold text-slate-200">{activeCard.cardNo}</span>
              <span aria-hidden="true">·</span>
              <span>{activeCard.rarity}</span>
              <span aria-hidden="true">·</span>
              <span>Block {activeCard.blockIcon}</span>
              {activeCard.sourceTitle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate font-sans">{activeCard.sourceTitle}</span>
                </>
              )}
            </div>
            <h2 className="mt-0.5 truncate font-display text-2xl font-bold tracking-wide text-white">
              {activeCard.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ml-4 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Close card inspector"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-7 p-6 md:grid-cols-12">
          <div className="space-y-4 md:col-span-5">
            <div className="aspect-[5/7] w-full overflow-hidden rounded-xl border border-white/10 bg-[#0B0E14] shadow-lg">
              <CardArtwork key={activeCard.printId} card={activeCard} className="h-full w-full" />
            </div>

            {group.variants.length > 1 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
                  <Layers className="h-3.5 w-3.5" />
                  <span>Prints &amp; Alternate Arts ({group.variants.length})</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {group.variants.map((variant, idx) => {
                    const isSelected = variant.printId === activeCard.printId;
                    const label = variant.isParallel
                      ? `Alt Art ${idx} (${variant.rarity})`
                      : `Standard (${variant.rarity})`;
                    return (
                      <button
                        key={variant.printId}
                        type="button"
                        onClick={() => setSelectedPrintId(variant.printId)}
                        className={`flex items-center justify-between whitespace-nowrap rounded-md border px-2.5 py-2 text-left text-xs transition-colors ${
                          isSelected
                            ? 'border-blue-500/70 bg-blue-500/15 text-white'
                            : 'border-white/[0.08] bg-white/[0.02] text-slate-300 hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-3 border-t border-white/[0.08] pt-4">
              {isPreviewDeck ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-400/35 bg-blue-500/10 px-3 py-2.5 text-xs text-blue-100">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                    <Eye className="h-3.5 w-3.5 shrink-0 text-blue-300" />
                    <span className="truncate">
                      Previewing {activeDeckName ? `"${activeDeckName}"` : 'Candidate'} (read-only)
                    </span>
                  </span>
                  <span className="shrink-0 font-mono font-bold tabular-nums text-white">
                    {deckFit && deckFit.copiesInDeck > 0 ? `×${deckFit.copiesInDeck}` : 'Not in list'}
                  </span>
                </div>
              ) : (
                <>
                  {onAdjustDeckQty && deckFit && deckFit.copiesInDeck > 0 ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#131822] px-3 py-2">
                      <span className="truncate text-xs text-slate-300">
                        In {activeDeckName ? `"${activeDeckName}"` : 'Active Deck'}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums">
                        <button
                          type="button"
                          onClick={() => onAdjustDeckQty(activeCard, -1)}
                          aria-label={`Remove 1 ${activeCard.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded border border-white/15 bg-[#0B0E14] text-slate-200 hover:bg-white/10"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-7 text-center font-bold text-white">
                          ×{deckFit.copiesInDeck}
                        </span>
                        <button
                          type="button"
                          onClick={() => onAdjustDeckQty(activeCard, 1)}
                          disabled={deckFit.copiesInDeck >= (activeCard.type === 'RESOURCE' ? 10 : 4)}
                          aria-label={`Add 1 ${activeCard.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded border border-white/15 bg-[#0B0E14] text-slate-200 hover:bg-white/10 disabled:opacity-35"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : onAddToDeck ? (
                    <button
                      type="button"
                      onClick={() => onAddToDeck(activeCard)}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500"
                    >
                      <Plus className="h-4 w-4" />
                      <span>
                        Add to {activeDeckName ? `"${activeDeckName}"` : 'Active Deck'}
                      </span>
                    </button>
                  ) : null}

                  {onTogglePinSeed && MAIN_DECK_TYPES.has(activeCard.type) && (
                    <button
                      type="button"
                      aria-pressed={lockedSeedQty > 0}
                      onClick={() =>
                        onTogglePinSeed(activeCard, Math.max(1, deckFit?.copiesInDeck ?? 1))
                      }
                      className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium transition-colors ${
                        lockedSeedQty > 0
                          ? 'border-amber-400/55 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          : 'border-white/10 bg-[#131822] text-slate-200 hover:border-amber-400/45 hover:text-white'
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                      <span>
                        {lockedSeedQty > 0
                          ? `Pinned as Seed (×${lockedSeedQty}) — Unpin`
                          : `Pin as Seed (×${Math.max(1, deckFit?.copiesInDeck ?? 1)})`}
                      </span>
                    </button>
                  )}
                </>
              )}

              <a
                href={`https://www.gundam-gcg.com/asia-en/cards/detail.php?detailSearch=${encodeURIComponent(
                  activeCard.printId
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.02] px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <span>View on Official Gundam GCG</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          <div className="space-y-6 md:col-span-7">
            <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.06] sm:grid-cols-6">
              {[
                { label: 'Lv.', value: activeCard.lv ?? '-', cls: 'font-mono text-base text-white' },
                { label: 'Cost', value: activeCard.cost ?? '-', cls: 'font-mono text-base text-white' },
                { label: 'Color', value: activeCard.color, cls: `text-sm ${colorMeta.text}` },
                { label: 'Type', value: activeCard.type, cls: 'text-xs text-slate-100' },
                { label: 'AP', value: activeCard.apRaw, cls: 'font-mono text-base text-amber-300' },
                { label: 'HP', value: activeCard.hpRaw, cls: 'font-mono text-base text-emerald-300' },
              ].map((stat) => (
                <div key={stat.label} className="bg-[#131822] p-3">
                  <div className="text-[11px] text-slate-400">{stat.label}</div>
                  <div className={`mt-0.5 font-semibold tabular-nums ${stat.cls}`}>{stat.value}</div>
                </div>
              ))}
            </div>

            {restriction.status !== 'LEGAL' && (
              <div
                className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-xs ${
                  restriction.status === 'BANNED'
                    ? 'border-red-500/40 bg-red-500/10 text-red-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <div className="font-semibold tracking-wide">
                    Official Tournament Status: {restriction.label}
                  </div>
                  <p className="leading-relaxed opacity-90">{restriction.detail}</p>
                </div>
              </div>
            )}

            <section className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                  1. What this card does
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  {identity.isCommandPilot && (
                    <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                      Command Pilot
                    </span>
                  )}
                  {identity.burst.hasBurst && (
                    <span className="rounded border border-purple-500/40 bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-200">
                      {identity.burst.burstOnly ? '【Burst】 only' : '【Burst】'}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {identity.isStatsOnly ? (
                  <span className="inline-block rounded bg-white/[0.06] px-2.5 py-1 text-xs text-slate-300">
                    Stats only
                  </span>
                ) : (
                  <>
                    {identity.payoffStyles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-400">Payoffs:</span>
                        {identity.payoffStyles.map((st) => (
                          <span
                            key={st}
                            className="rounded border border-blue-500/30 bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-100"
                          >
                            {st}
                          </span>
                        ))}
                      </div>
                    )}
                    {identity.setupStyles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-400">
                          Setup / Self-Cost:
                        </span>
                        {identity.setupStyles.map((st) => (
                          <span
                            key={st}
                            className="rounded border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-100"
                          >
                            {st}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              {(identity.prerequisiteLabels.length > 0 || identity.matchTimeNotes.length > 0) && (
                <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#0B0E14] p-3 text-xs">
                  {identity.prerequisiteLabels.map((lbl, idx) => (
                    <div key={`req-${idx}`} className="text-slate-200">
                      <span className="font-semibold text-amber-300">Deck requirement:</span> {lbl}
                    </div>
                  ))}
                  {identity.matchTimeNotes.map((note, idx) => (
                    <div key={`mt-${idx}`} className="text-slate-300">
                      <span className="font-medium text-slate-400">Match-time condition:</span>{' '}
                      {note}
                    </div>
                  ))}
                </div>
              )}

              {identity.compatibleLinkPartners.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <Link2 className="h-3.5 w-3.5 text-blue-400" />
                    <span>
                      Compatible{' '}
                      {activeCard.type === 'UNIT' ? 'Link Pilots & Command Pilots' : 'Link Units'} (
                      {identity.compatibleLinkPartners.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {identity.compatibleLinkPartners.map((partner) => (
                      <button
                        key={partner.card.printId}
                        type="button"
                        onClick={() => onSelectCardNo(partner.card.cardNo)}
                        className="group flex flex-col overflow-hidden rounded-lg border border-white/[0.08] bg-[#0B0E14] p-1.5 text-left transition-colors hover:border-blue-500/50"
                      >
                        <div className="relative aspect-[5/7] w-full overflow-hidden rounded">
                          <CardArtwork card={partner.card} className="h-full w-full" />
                          {partner.copiesInDeck > 0 && (
                            <span className="absolute right-1 top-1 rounded bg-emerald-600/90 px-1 py-0.5 font-mono text-[9px] font-bold text-white">
                              In deck ×{partner.copiesInDeck}
                            </span>
                          )}
                          {partner.isCommandPilot && (
                            <span className="absolute bottom-1 left-1 rounded bg-cyan-600/90 px-1 py-0.5 font-mono text-[9px] font-semibold text-white">
                              Cmd Pilot
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 truncate text-[11px] font-medium text-slate-200 group-hover:text-white">
                          {partner.card.name}
                        </div>
                        <div className="font-mono text-[10px] tabular-nums text-slate-400">
                          {partner.card.cardNo}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {deckFit && (
              <CardDeckFitSection
                deckFit={deckFit}
                isPreview={isPreviewDeck}
                onSelectCardNo={onSelectCardNo}
                onSearchCatalog={onSearchCatalog}
              />
            )}

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Card Text &amp; Abilities
              </h3>
              <div className="whitespace-pre-line rounded-lg border border-white/[0.08] bg-[#131822] p-4 text-sm leading-relaxed text-slate-100">
                {activeCard.effect || 'No card text (Vanilla / Resource card).'}
              </div>
            </div>

            <dl className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#131822] text-sm">
              {[
                { label: 'Zone', value: activeCard.zones.length > 0 ? activeCard.zones.join(' · ') : '—' },
                { label: 'Trait', value: activeCard.traits.length > 0 ? activeCard.traits.join(' · ') : '—' },
                { label: 'Link Condition', value: activeCard.link || '—', cls: 'font-medium text-blue-300' },
                {
                  label: 'Where to Get',
                  value: activeCard.packageNames.length > 0 ? activeCard.packageNames.join(' · ') : activeCard.whereToGet || '—',
                },
              ].map((row) => (
                <div key={row.label} className="flex items-start justify-between gap-4 px-4 py-2.5">
                  <dt className="shrink-0 text-slate-400">{row.label}</dt>
                  <dd className={`text-right ${row.cls ?? 'text-slate-100'}`}>{row.value}</dd>
                </div>
              ))}
            </dl>

            {keywords.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Mechanics &amp; Keyword Glossary
                </h3>
                <div className="space-y-2">
                  {keywords.map((kw) => (
                    <div
                      key={kw.tag}
                      className="rounded-lg border border-white/[0.06] bg-[#131822] px-3.5 py-2.5"
                    >
                      <div className="text-xs font-semibold text-blue-300">{kw.label}</div>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-300">{kw.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeCard.faqs.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <HelpCircle className="h-3.5 w-3.5" />
                  <span>Official Card Rulings ({activeCard.faqs.length})</span>
                </div>
                <div className="space-y-2">
                  {activeCard.faqs.map((faq, i) => (
                    <div
                      key={i}
                      className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#131822] p-3 text-xs"
                    >
                      <div className="font-medium text-slate-100">{faq.q}</div>
                      <div className="leading-relaxed text-slate-300">{faq.a}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
