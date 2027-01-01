'use client';

import React, { useMemo, useState } from 'react';
import type { DeckAnalysis, GundamCardPrint, SavedDeck } from '@/types/gundam';
import {
  META_ARCHETYPES,
  STARTER_PRESETS,
  analyzeDeck,
  buildStarterDeckFromCatalog,
  evaluateMatchupBetween,
} from '@/lib/deck-engine';
import { HexagonRadar } from '@/components/HexagonRadar';

interface DeckMatchupsTabProps {
  activeDeck: SavedDeck;
  decks: SavedDeck[];
  allCards: GundamCardPrint[];
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
  analysis: DeckAnalysis;
}

export function DeckMatchupsTab({
  activeDeck,
  decks,
  allCards,
  byPrintId,
  byCardNo,
  analysis,
}: DeckMatchupsTabProps) {
  const [compareTargetId, setCompareTargetId] = useState<string>('arch:0');

  const h2hComparison = useMemo(() => {
    if (compareTargetId.startsWith('arch:')) {
      const idx = Number(compareTargetId.split(':')[1] ?? 0);
      const arch = META_ARCHETYPES[idx] ?? META_ARCHETYPES[0];
      return {
        label: arch.name,
        hexagon: arch.hexagon,
        assessment: evaluateMatchupBetween(
          activeDeck.name,
          analysis.hexagon,
          analysis.pacing,
          arch.name,
          arch.colors,
          arch.pacing,
          arch.hexagon
        ),
      };
    }
    if (compareTargetId.startsWith('starter:')) {
      const code = compareTargetId.split(':')[1];
      const stDeck = buildStarterDeckFromCatalog(code, allCards);
      const stAnalysis = analyzeDeck(stDeck, byPrintId, byCardNo);
      return {
        label: stDeck.name,
        hexagon: stAnalysis.hexagon,
        assessment: evaluateMatchupBetween(
          activeDeck.name,
          analysis.hexagon,
          analysis.pacing,
          stDeck.name,
          stAnalysis.validation.colors,
          stAnalysis.pacing,
          stAnalysis.hexagon
        ),
      };
    }
    const other = decks.find((d) => d.id === compareTargetId);
    if (other) {
      const otherAnalysis = analyzeDeck(other, byPrintId, byCardNo);
      return {
        label: other.name,
        hexagon: otherAnalysis.hexagon,
        assessment: evaluateMatchupBetween(
          activeDeck.name,
          analysis.hexagon,
          analysis.pacing,
          other.name,
          otherAnalysis.validation.colors,
          otherAnalysis.pacing,
          otherAnalysis.hexagon
        ),
      };
    }
    return null;
  }, [compareTargetId, analysis, activeDeck, decks, allCards, byPrintId, byCardNo]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-xl font-bold text-white">Head-to-Head Overlay</h3>
            <select
              value={compareTargetId}
              onChange={(e) => setCompareTargetId(e.target.value)}
              aria-label="Overlay comparison deck or archetype"
              className="max-w-[220px] rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-200"
            >
              <optgroup label="Meta Archetypes">
                {META_ARCHETYPES.map((a, idx) => (
                  <option key={a.name} value={`arch:${idx}`}>
                    vs {a.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Starter Deck Presets">
                {STARTER_PRESETS.map((st) => (
                  <option key={st.code} value={`starter:${st.code}`}>
                    vs {st.name}
                  </option>
                ))}
              </optgroup>
              {decks.filter((d) => d.id !== activeDeck.id).length > 0 && (
                <optgroup label="Your Saved Decks">
                  {decks
                    .filter((d) => d.id !== activeDeck.id)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        vs {d.name}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </div>

          <div className="flex justify-center">
            <HexagonRadar
              primary={analysis.hexagon}
              primaryLabel={activeDeck.name}
              secondary={h2hComparison?.hexagon ?? null}
              secondaryLabel={h2hComparison?.label}
              secondaryColor="#F59E0B"
              size={320}
            />
          </div>
        </div>

        <div className="space-y-4 lg:col-span-7">
          {h2hComparison && (
            <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#131822] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-lg font-bold text-white">
                  Head-to-Head: {h2hComparison.label}
                </h3>
                <span
                  className={`font-mono text-xs font-semibold ${
                    h2hComparison.assessment.difficultyScore <= 2
                      ? 'text-emerald-400'
                      : h2hComparison.assessment.difficultyScore === 3
                      ? 'text-slate-200'
                      : 'text-red-400'
                  }`}
                >
                  {h2hComparison.assessment.verdict} (Diff{' '}
                  {h2hComparison.assessment.difficultyScore}/5)
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-300">
                {h2hComparison.assessment.keyTip}
              </p>
              <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] pt-3 sm:grid-cols-2">
                <div className="space-y-1 text-xs text-slate-200">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                    Advantages
                  </div>
                  {h2hComparison.assessment.advantages.map((a, i) => (
                    <div key={i}>+ {a}</div>
                  ))}
                </div>
                <div className="space-y-1 text-xs text-slate-300">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                    Risks
                  </div>
                  {h2hComparison.assessment.risks.map((r, i) => (
                    <div key={i}>! {r}</div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-white/[0.08] bg-[#131822] p-5 space-y-3">
            <div>
              <h3 className="font-display text-lg font-bold text-white">
                Difficulty Against Meta Deck Archetypes
              </h3>
              <p className="text-xs text-slate-400">
                Click any matchup row to overlay its Hexagon on the radar chart.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {analysis.matchups.map((m, idx) => (
                <button
                  key={m.opponentName}
                  type="button"
                  onClick={() => setCompareTargetId(`arch:${idx}`)}
                  className={`rounded-xl border p-3.5 text-left transition-colors ${
                    compareTargetId === `arch:${idx}`
                      ? 'border-amber-400/60 bg-amber-500/10'
                      : 'border-white/[0.07] bg-[#0B0E14] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white">{m.opponentName}</div>
                      <div className="text-[11px] text-slate-400">{m.opponentPacing}</div>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-xs font-semibold ${
                        m.difficultyScore <= 2
                          ? 'text-emerald-400'
                          : m.difficultyScore === 3
                          ? 'text-slate-200'
                          : 'text-red-400'
                      }`}
                    >
                      {m.verdict}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center gap-1.5">
                    <span className="mr-1 text-[11px] text-slate-400">Difficulty</span>
                    {[1, 2, 3, 4, 5].map((step) => (
                      <span
                        key={step}
                        className={`h-1.5 flex-1 rounded-full ${
                          step <= m.difficultyScore
                            ? m.difficultyScore >= 4
                              ? 'bg-red-500'
                              : m.difficultyScore === 3
                              ? 'bg-amber-400'
                              : 'bg-emerald-500'
                            : 'bg-white/10'
                        }`}
                      />
                    ))}
                    <span className="ml-1 font-mono text-[11px] tabular-nums text-slate-300">
                      {m.difficultyScore}/5
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
