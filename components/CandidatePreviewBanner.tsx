'use client';

import React from 'react';
import { Check, Eye, Plus, RotateCcw, X } from 'lucide-react';
import type { CandidateDeckResult } from '@/types/gundam';
import type { CandidateDiffSummary } from '@/lib/deck-engine';

interface CandidatePreviewBannerProps {
  currentDeckName: string;
  currentDeckCount: number;
  candidates: CandidateDeckResult[];
  previewCandidate: CandidateDeckResult | null;
  diffSummary: CandidateDiffSummary | null;
  onSelectCurrent: () => void;
  onSelectCandidate: (candidateId: string) => void;
  onApplyCandidate: (candidate: CandidateDeckResult) => void;
  onSaveAsNewDeck: (candidate: CandidateDeckResult) => void;
  onDismissCandidates: () => void;
}

export function CandidatePreviewBanner({
  currentDeckName,
  currentDeckCount,
  candidates,
  previewCandidate,
  diffSummary,
  onSelectCurrent,
  onSelectCandidate,
  onApplyCandidate,
  onSaveAsNewDeck,
  onDismissCandidates,
}: CandidatePreviewBannerProps) {
  return (
    <div
      role="region"
      aria-label="Candidate Deck live preview switcher"
      className={`sticky top-[57px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 backdrop-blur-md ${
        previewCandidate
          ? 'border-blue-400/50 bg-[#0F172A]/95 text-blue-50 shadow-lg'
          : 'border-white/10 bg-[#131822]/95 text-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <div
          role="group"
          aria-label="Switch between Current Deck and Candidate Decks"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-0.5 text-xs"
        >
          <button
            type="button"
            aria-pressed={previewCandidate === null}
            onClick={onSelectCurrent}
            className={`whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition-colors ${
              previewCandidate === null
                ? 'bg-slate-200 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Current Deck ({currentDeckCount})
          </button>
          {candidates.map((cand) => {
            const active = previewCandidate?.id === cand.id;
            return (
              <button
                key={cand.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectCandidate(cand.id)}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 font-mono tabular-nums font-medium transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                #{cand.rank} · {cand.overallScore}
              </button>
            );
          })}
        </div>

        {previewCandidate ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded border border-blue-400/40 bg-blue-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-200">
              <Eye className="h-3 w-3" />
              <span>Live Preview · Read-Only</span>
            </span>
            <span className="font-semibold text-white">
              #{previewCandidate.rank} {previewCandidate.packageLabel}
            </span>
            {diffSummary && (
              <span
                title={diffSummary.detail}
                className="rounded border border-white/15 bg-black/30 px-2 py-0.5 font-mono text-[10px] tabular-nums text-slate-200"
              >
                {diffSummary.label}
              </span>
            )}
          </div>
        ) : (
          <span className="text-xs text-slate-400">
            Viewing <strong className="text-slate-200">{currentDeckName}</strong> — select #1–#{candidates.length} to preview
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {previewCandidate ? (
          <>
            <button
              type="button"
              onClick={() => onApplyCandidate(previewCandidate)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-blue-500"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Apply to Current Deck</span>
            </button>
            <button
              type="button"
              onClick={() => onSaveAsNewDeck(previewCandidate)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 bg-[#0B0E14] px-3 py-1.5 font-medium text-slate-100 transition-colors hover:bg-white/10"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Save as New Deck</span>
            </button>
            <button
              type="button"
              onClick={onSelectCurrent}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-transparent px-2.5 py-1.5 font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Back to Current Deck</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onDismissCandidates}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 font-medium text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
            <span>Dismiss</span>
          </button>
        )}
      </div>
    </div>
  );
}
