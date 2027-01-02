'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type { CorePackageKind, DeckEntry, GundamCardPrint } from '@/types/gundam';
import { CARD_COLOR_META } from '@/lib/gundam-keywords';
import { computeCandidateDiffSummary, type TopStrategyDecksResult } from '@/lib/deck-engine';
import { CardArtwork } from '@/components/CardArtwork';

const PACKAGE_KIND_LABEL: Record<CorePackageKind, string> = {
  LINK_CLUSTER: 'Link Core',
  TRAIT_CLUSTER: 'Trait Core',
  MECHANICAL_ENGINE: 'Engine Core',
  SEED_ANCHORED: 'Seed Core',
};

interface CandidateDeckPickerProps {
  result: TopStrategyDecksResult | null;
  currentDeckMain: DeckEntry[];
  byCardNo: Map<string, GundamCardPrint>;
  previewCandidateId: string | null;
  showFormula: boolean;
  isStale: boolean;
  onSelectCandidate: (candidateId: string) => void;
  onToggleFormula: () => void;
}

export function CandidateDeckPicker({
  result,
  currentDeckMain,
  byCardNo,
  previewCandidateId,
  showFormula,
  isStale,
  onSelectCandidate,
  onToggleFormula,
}: CandidateDeckPickerProps) {
  if (result === null) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 bg-[#0B0E14]/60 px-3.5 py-2.5 text-[11px] text-slate-400">
        Click <strong className="text-slate-200">Generate Top 3 Candidates</strong> to build up to 3 distinct, legal 50-card Candidate Decks side by side without modifying your open deck.
      </div>
    );
  }

  if (result.candidates.length === 0) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-100">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
        <span>
          No legal Candidate Decks could be assembled under the current constraints: {result.feasibility.reason}
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-white">
            Top {result.candidates.length} Candidate Deck{result.candidates.length === 1 ? '' : 's'}
          </span>
          {isStale && (
            <span className="rounded border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
              Blueprint changed — click Generate to refresh
            </span>
          )}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={showFormula}
          onClick={onToggleFormula}
          className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
            showFormula
              ? 'border-blue-400/60 bg-blue-500/15 text-blue-200'
              : 'border-white/10 bg-[#0B0E14] text-slate-400 hover:text-slate-200'
          }`}
        >
          <span
            className={`inline-flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors ${
              showFormula ? 'justify-end bg-blue-500' : 'justify-start bg-white/15'
            }`}
          >
            <span className="h-2.5 w-2.5 rounded-full bg-white" />
          </span>
          <span>See exact formula</span>
        </button>
      </div>

      {result.diversityNote && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span>{result.diversityNote}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {result.candidates.map((cand) => {
          const isSelected = previewCandidateId === cand.id;
          const topProfile = cand.analysis.tacticalProfile[0];
          const diff = computeCandidateDiffSummary(cand.mainDeck, currentDeckMain);
          const { deadCardCount, shakyCardCount } = cand.analysis.health;
          const hasLinkUnit = cand.mainDeck.some((e) => {
            const c = byCardNo.get(e.cardNo);
            return Boolean(c && c.type === 'UNIT' && c.link);
          });
          const aceCards = cand.aceCardNos
            .slice(0, 4)
            .map((no) => byCardNo.get(no))
            .filter((c): c is GundamCardPrint => Boolean(c));

          return (
            <button
              key={cand.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectCandidate(cand.id)}
              className={`flex flex-col gap-2.5 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isSelected
                  ? 'border-blue-400 bg-blue-500/10 ring-1 ring-blue-400/60'
                  : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/25'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-blue-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      #{cand.rank}
                    </span>
                    <span className="rounded border border-white/10 bg-[#131822] px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                      {PACKAGE_KIND_LABEL[cand.packageKind]}
                    </span>
                  </div>
                  <div className="truncate text-sm font-bold text-white" title={cand.packageLabel}>
                    {cand.packageLabel}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-base font-bold text-blue-300">{cand.overallScore}</div>
                  <div className="text-[10px] text-slate-400">/ 100</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  {cand.colors.map((col) => {
                    const meta = CARD_COLOR_META[col] ?? CARD_COLOR_META.Colorless;
                    return (
                      <span
                        key={col}
                        className="h-2.5 w-2.5 rounded-xs"
                        style={{ backgroundColor: meta.hex }}
                        title={col}
                      />
                    );
                  })}
                  <span className="font-medium text-slate-200">{cand.colors.join(' / ')}</span>
                </span>
                <span className="text-slate-600">·</span>
                <span>{cand.analysis.pacing}</span>
              </div>

              {topProfile && (
                <div className="text-[11px] text-blue-200">
                  {topProfile.tag}{' '}
                  <span className="font-mono font-semibold tabular-nums text-blue-300">
                    {topProfile.matchPct}%
                  </span>
                </div>
              )}

              {aceCards.length > 0 && (
                <div className="grid grid-cols-4 gap-1.5">
                  {aceCards.map((card) => (
                    <div
                      key={card.cardNo}
                      title={`${card.name} (${card.cardNo})`}
                      className="aspect-[5/7] overflow-hidden rounded border border-white/10 bg-[#131822]"
                    >
                      <CardArtwork card={card} className="h-full w-full" />
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
                {deadCardCount === 0 && shakyCardCount === 0 ? (
                  <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>All Reliable</span>
                  </span>
                ) : (
                  <>
                    {deadCardCount > 0 && (
                      <span className="rounded border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-red-200">
                        Dead · {deadCardCount}
                      </span>
                    )}
                    {shakyCardCount > 0 && (
                      <span className="rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                        Shaky · {shakyCardCount}
                      </span>
                    )}
                  </>
                )}
                <span className="rounded border border-white/10 bg-[#131822] px-1.5 py-0.5 text-slate-300">
                  {hasLinkUnit ? `Link ${cand.analysis.linkCoveragePct}%` : 'Non-Link'}
                </span>
                <span
                  title={diff.detail}
                  className="rounded border border-white/10 bg-[#131822] px-1.5 py-0.5 text-slate-200"
                >
                  {diff.label}
                </span>
              </div>

              {showFormula && (
                <div className="space-y-1 border-t border-white/[0.08] pt-2 text-[10px]">
                  {cand.rankingBreakdown.map((pillar) => (
                    <div
                      key={pillar.ruleId}
                      className="rounded bg-[#131822] px-2 py-1"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                        <span className="truncate font-sans text-slate-200">{pillar.label}</span>
                        <span className="shrink-0 text-blue-300">
                          {pillar.score}/{pillar.weight}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] leading-snug text-slate-400">
                        {pillar.detail}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div
                className={`mt-auto border-t border-white/[0.06] pt-1.5 text-[11px] font-medium ${
                  isSelected ? 'text-blue-300' : 'text-slate-400'
                }`}
              >
                {isSelected ? 'Previewing live' : 'Click to live-preview'}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
