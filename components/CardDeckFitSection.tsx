'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2, Search, Sparkles } from 'lucide-react';
import { formatPrerequisiteWindow } from '@/lib/effect-parser';
import type { CardDeckFitSummary } from '@/lib/deck-engine';

interface CardDeckFitSectionProps {
  deckFit: CardDeckFitSummary;
  isPreview?: boolean;
  onSelectCardNo: (cardNo: string) => void;
  onSearchCatalog?: (query: string) => void;
}

export function CardDeckFitSection({
  deckFit,
  isPreview = false,
  onSelectCardNo,
  onSearchCatalog,
}: CardDeckFitSectionProps) {
  return (
    <section className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            {isPreview ? '2. How it fits this candidate' : '2. How it fits your open deck'}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="rounded border border-white/10 bg-[#0B0E14] px-2 py-0.5 text-slate-200">
            {deckFit.copiesInDeck > 0
              ? `In "${deckFit.deckName}" · ×${deckFit.copiesInDeck}`
              : `Not in "${deckFit.deckName}" yet`}
          </span>
          {deckFit.linkStatus !== 'NONE' && (
            <span
              className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                deckFit.linkStatus === 'LINKED'
                  ? 'bg-emerald-500/20 text-emerald-200'
                  : 'bg-amber-500/20 text-amber-200'
              }`}
            >
              {deckFit.linkStatus === 'LINKED' ? 'Linked' : 'Unpaired'}
            </span>
          )}
        </div>
      </div>

      {/* Live Prerequisite Hit Odds & Fix Tips */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Live Hit Odds &amp; Fix Tips
        </div>
        {deckFit.deckCardCount === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 bg-[#0B0E14] p-3 text-xs text-slate-400">
            Your open deck is empty. Add cards or run Quick Build to calculate live hit odds and teammates.
          </div>
        ) : deckFit.prerequisiteEval.items.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>Reliable · No teammate prerequisites — plays cleanly in any shell.</span>
          </div>
        ) : (
          <div className="space-y-2">
            {deckFit.prerequisiteEval.items.map((item, idx) => {
              const fixTip = deckFit.fixTips.find((t) => t.label === item.label);
              const boxClass =
                item.status === 'DEAD'
                  ? 'border-red-500/40 bg-red-500/10 text-red-100'
                  : item.status === 'SHAKY'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100';
              return (
                <div key={idx} className={`space-y-1.5 rounded-lg border p-3 text-xs ${boxClass}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      {item.status === 'RELIABLE' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      )}
                      <span>{item.label}</span>
                    </span>
                    <span className="font-mono text-[11px] font-bold tabular-nums">
                      {item.displayText}
                    </span>
                  </div>
                  <div className="text-[11px] opacity-85">
                    Window: {formatPrerequisiteWindow(item)}
                    {item.minHits > 1 ? ` · needs ${item.minHits}+ hits` : ''}
                  </div>
                  {fixTip && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[11px]">
                      <span>{fixTip.tip}</span>
                      {onSearchCatalog && fixTip.suggestedSearchQuery && (
                        <button
                          type="button"
                          onClick={() => onSearchCatalog(fixTip.suggestedSearchQuery!)}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-white/20 bg-black/25 px-2 py-0.5 font-medium text-white hover:bg-black/40"
                        >
                          <Search className="h-3 w-3" />
                          <span>Find in Catalog</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Structural Deck Flaws on This Card */}
      {deckFit.structuralFlaws && deckFit.structuralFlaws.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            Deck Issues on This Card ({deckFit.structuralFlaws.length})
          </div>
          <div className="space-y-2">
            {deckFit.structuralFlaws.map((flaw) => (
              <div
                key={flaw.id}
                className={`space-y-1.5 rounded-lg border p-2.5 text-xs ${
                  flaw.severity === 'error'
                    ? 'border-red-500/40 bg-red-500/10 text-red-100'
                    : flaw.severity === 'warning'
                    ? 'border-amber-400/40 bg-amber-500/10 text-amber-100'
                    : 'border-white/15 bg-[#0B0E14] text-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{flaw.title}</span>
                  {onSearchCatalog && flaw.suggestedSearchQuery && (
                    <button
                      type="button"
                      onClick={() => onSearchCatalog(flaw.suggestedSearchQuery!)}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-white/20 bg-black/25 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-black/40"
                    >
                      <Search className="h-3 w-3" />
                      <span>Find &ldquo;{flaw.suggestedSearchQuery}&rdquo;</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] opacity-90">{flaw.detail}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Complete Merged Card Synergies */}
      {deckFit.mergedSynergies && deckFit.mergedSynergies.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            All Card Synergies ({deckFit.mergedSynergies.length})
          </div>
          <div className="space-y-1.5">
            {deckFit.mergedSynergies.map(({ partner, qty, pair }) => (
              <button
                key={pair.id}
                type="button"
                onClick={() => onSelectCardNo(partner.cardNo)}
                className="flex w-full flex-col gap-1 rounded-lg border border-white/[0.08] bg-[#0B0E14] px-3 py-2 text-left text-xs transition-colors hover:border-blue-400/60"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    {partner.name} <span className="font-mono text-[10px] text-slate-400">×{qty}</span>
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                      pair.bestLink
                        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                        : pair.family === 'LINK'
                        ? 'border-blue-500/45 bg-blue-500/15 text-blue-200'
                        : pair.primaryOnFocus
                        ? 'border-purple-500/45 bg-purple-500/15 text-purple-200'
                        : 'border-sky-500/35 bg-sky-500/15 text-sky-200'
                    }`}
                  >
                    {pair.badge}
                  </span>
                </div>
                {pair.reasons.map((reason, idx) => (
                  <span key={idx} className="text-[11px] leading-snug text-slate-300">
                    • {reason}
                  </span>
                ))}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Tier 1 & Tier 2 Teammates in Deck */}
      {(!deckFit.mergedSynergies || deckFit.mergedSynergies.length === 0) &&
        (deckFit.tier1Teammates.length > 0 || deckFit.tier2Teammates.length > 0) && (
        <div className="space-y-3">
          {deckFit.tier1Teammates.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                Tier 1 Teammates in Deck ({deckFit.tier1Teammates.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {deckFit.tier1Teammates.map((tm) => (
                  <button
                    key={`t1-${tm.card.cardNo}`}
                    type="button"
                    onClick={() => onSelectCardNo(tm.card.cardNo)}
                    title={tm.summaries.join(' ')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-100 hover:bg-emerald-500/20"
                  >
                    <span className="font-medium">{tm.card.name}</span>
                    <span className="font-mono text-[10px] opacity-80">×{tm.qty}</span>
                    <span className="text-[10px] text-emerald-300">{tm.labels[0]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {deckFit.tier2Teammates.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Tier 2 Teammates in Deck ({deckFit.tier2Teammates.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {deckFit.tier2Teammates.map((tm) => (
                  <button
                    key={`t2-${tm.card.cardNo}`}
                    type="button"
                    onClick={() => onSelectCardNo(tm.card.cardNo)}
                    title={tm.summaries.join(' ')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-xs text-slate-200 hover:border-blue-400/50 hover:text-white"
                  >
                    <span className="font-medium">{tm.card.name}</span>
                    <span className="font-mono text-[10px] text-slate-400">×{tm.qty}</span>
                    <span className="text-[10px] text-slate-400">{tm.labels[0]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6-Bar Strengths */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold uppercase tracking-wider text-slate-400">
            6-Bar Deck Strengths
          </span>
          {deckFit.reliabilityFactor < 1 && (
            <span className="font-mono text-[10px] text-amber-300">
              Scaled to {Math.round(deckFit.reliabilityFactor * 100)}% reliability
            </span>
          )}
        </div>
        <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#0B0E14] p-3">
          {deckFit.axisStrengths.map((axis) => (
            <div key={axis.key} className="grid grid-cols-12 items-center gap-2 text-[11px]">
              <span className="col-span-4 truncate text-slate-300">{axis.shortLabel}</span>
              <div className="relative col-span-6 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                {axis.potentialScore > axis.score && (
                  <div
                    className="absolute inset-y-0 left-0 bg-amber-400/30"
                    style={{ width: `${axis.potentialScore}%` }}
                    title={`Full-reliability potential: ${axis.potentialScore}/100`}
                  />
                )}
                <div
                  className="relative h-full bg-blue-500 transition-all"
                  style={{ width: `${axis.score}%` }}
                />
              </div>
              <span className="col-span-2 text-right font-mono tabular-nums text-slate-200">
                {axis.score}
                {axis.potentialScore > axis.score ? (
                  <span className="text-amber-300">/{axis.potentialScore}</span>
                ) : null}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
