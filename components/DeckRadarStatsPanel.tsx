'use client';

import React from 'react';
import type { AxisBreakdown, DeckAnalysis, HexagonAxes } from '@/types/gundam';
import { HEXAGON_AXIS_META } from '@/lib/deck-engine';
import { CARD_COLOR_META } from '@/lib/gundam-keywords';
import { HexagonRadar } from '@/components/HexagonRadar';

interface DeckRadarStatsPanelProps {
  deckName: string;
  analysis: DeckAnalysis;
  selectedAxis: keyof HexagonAxes | null;
  showFormula: boolean;
  comparisonHexagon?: HexagonAxes | null;
  comparisonLabel?: string;
  onSelectAxis: (axis: keyof HexagonAxes) => void;
  onInspectCard: (cardNo: string) => void;
}

const TYPE_BAR_COLORS: Record<string, string> = {
  UNIT: 'bg-blue-500',
  PILOT: 'bg-emerald-500',
  COMMAND: 'bg-amber-400',
  BASE: 'bg-purple-400',
};

export function DeckRadarStatsPanel({
  deckName,
  analysis,
  selectedAxis,
  showFormula,
  comparisonHexagon = null,
  comparisonLabel,
  onSelectAxis,
  onInspectCard,
}: DeckRadarStatsPanelProps) {
  const highestAxis =
    [...analysis.breakdowns].sort((a, b) => b.score - a.score)[0]?.key ?? 'earlySpeed';
  const effectiveAxis = selectedAxis ?? highestAxis;
  const activeBreakdown: AxisBreakdown | undefined = analysis.breakdowns.find(
    (b) => b.key === effectiveAxis
  );
  const activeMeta = HEXAGON_AXIS_META.find((m) => m.key === effectiveAxis);

  const totalTypeCards = Math.max(
    1,
    analysis.typeSplit.reduce((sum, item) => sum + item.count, 0)
  );
  const maxCostCount = Math.max(1, ...analysis.costCurve.map((b) => b.count));
  const maxLvCount = Math.max(1, ...analysis.lvCurve.map((b) => b.count));

  return (
    <section
      aria-label="Deck radar and statistics"
      className="grid grid-cols-1 gap-5 lg:grid-cols-12"
    >
      {/* Left: Interactive 6-Corner Radar + Corner Story */}
      <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5 lg:col-span-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-lg font-bold text-white">6-Corner Deck Radar</h3>
            <p className="text-[11px] text-slate-400">
              Click any corner to see why it scored that way and jump to top contributors.
            </p>
          </div>
        </div>

        <div className="flex justify-center">
          <HexagonRadar
            primary={analysis.hexagon}
            primaryLabel={deckName}
            secondary={comparisonHexagon}
            secondaryLabel={comparisonLabel}
            secondaryVariant={comparisonHexagon ? 'ghost' : 'default'}
            selectedAxis={effectiveAxis}
            onSelectAxis={onSelectAxis}
            size={300}
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {analysis.breakdowns.map((bd) => {
            const active = bd.key === effectiveAxis;
            return (
              <button
                key={bd.key}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectAxis(bd.key)}
                className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                  active
                    ? 'border-blue-400/70 bg-blue-500/15 text-white'
                    : 'border-white/[0.07] bg-[#0B0E14] text-slate-300 hover:border-white/20'
                }`}
              >
                <span className="truncate">{bd.shortLabel}</span>
                <span className="font-mono font-semibold tabular-nums text-blue-300">
                  {bd.score}
                </span>
              </button>
            );
          })}
        </div>

        {activeBreakdown && (
          <div className="space-y-3 rounded-lg border border-white/[0.08] bg-[#0B0E14] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">{activeBreakdown.label}</span>
              <span className="font-mono text-sm font-bold tabular-nums text-blue-300">
                {activeBreakdown.score}/100
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className="h-full bg-blue-500 transition-all"
                style={{ width: `${activeBreakdown.score}%` }}
              />
            </div>
            <p className="text-xs leading-relaxed text-slate-200">{activeBreakdown.summary}</p>
            {activeMeta && (
              <p className="text-[11px] leading-relaxed text-slate-400">{activeMeta.description}</p>
            )}

            {/* Clickable Top Contributors */}
            <div className="space-y-1.5 pt-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Top Contributors
              </div>
              {activeBreakdown.topContributors.length === 0 ? (
                <div className="text-xs text-slate-500">No cards contribute to this corner yet.</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {activeBreakdown.topContributors.map((c) => (
                    <button
                      key={c.cardNo}
                      type="button"
                      onClick={() => onInspectCard(c.cardNo)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${
                        c.status === 'DEAD'
                          ? 'border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20'
                          : c.status === 'SHAKY'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                          : 'border-white/10 bg-[#131822] text-slate-200 hover:border-blue-400/50 hover:text-white'
                      }`}
                    >
                      <span>{c.name}</span>
                      <span className="font-mono text-[10px] tabular-nums text-slate-400">
                        ×{c.qty}
                      </span>
                      {showFormula && (
                        <span className="font-mono text-[10px] tabular-nums text-blue-300">
                          +{c.points}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Formula C2 Breakdown — visible only when the quiet toggle is ON */}
            {showFormula && (
              <div className="space-y-2 border-t border-white/[0.08] pt-3 text-[11px]">
                <div className="font-mono text-blue-200 tabular-nums">
                  Card pts ({activeBreakdown.cardPoints}) + Team bonuses (
                  {activeBreakdown.teamBonusPoints}) = {activeBreakdown.rawPoints} /{' '}
                  {activeBreakdown.targetPoints} target ({activeBreakdown.linearPct}% linear →{' '}
                  {activeBreakdown.score}/100)
                </div>
                {activeBreakdown.linearPct > 80 && (
                  <div className="text-slate-400">
                    Above 80%, Formula C2 applies diminishing returns: 80 + 20 × (1 − exp(−(pct − 80) / 35)).
                  </div>
                )}
                {activeBreakdown.teamBonuses.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Named Team Bonuses
                    </div>
                    {activeBreakdown.teamBonuses.map((tb) => (
                      <div
                        key={tb.ruleId}
                        className="flex items-center justify-between gap-2 rounded bg-[#131822] px-2.5 py-1"
                      >
                        <span className="text-slate-200">{tb.label}</span>
                        <span className="font-mono tabular-nums text-emerald-300">
                          +{tb.points}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {activeBreakdown.ruleHits.length > 0 && (
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Rule Hits
                    </div>
                    {activeBreakdown.ruleHits.slice(0, 12).map((hit, idx) => (
                      <div
                        key={`${hit.ruleId}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded bg-[#131822] px-2 py-1 font-mono text-[10px]"
                      >
                        <span className="truncate font-sans text-slate-300">
                          {hit.detail ?? hit.label}
                        </span>
                        <span className="shrink-0 tabular-nums text-blue-300">
                          {hit.weight ?? 0}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Deck Statistics & Curves */}
      <div className="flex flex-col justify-between space-y-5 rounded-xl border border-white/[0.08] bg-[#131822] p-5 lg:col-span-6">
        <div className="space-y-3">
          <h3 className="font-display text-lg font-bold text-white">Deck Statistics &amp; Curves</h3>

          {/* Type Split */}
          <div className="space-y-2 rounded-lg border border-white/[0.07] bg-[#0B0E14] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Type Split</span>
              <span className="font-mono tabular-nums text-slate-400">
                {analysis.validation.mainCount} cards
              </span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              {analysis.typeSplit.map((t) => {
                if (t.count === 0) return null;
                return (
                  <div
                    key={t.type}
                    className={TYPE_BAR_COLORS[t.type] ?? 'bg-slate-400'}
                    style={{ width: `${(t.count / totalTypeCards) * 100}%` }}
                    title={`${t.type}: ${t.count}`}
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
              {analysis.typeSplit.map((t) => (
                <span key={t.type} className="inline-flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-xs ${TYPE_BAR_COLORS[t.type] ?? 'bg-slate-400'}`}
                  />
                  <span>{t.type}</span>
                  <strong className="text-white">{t.count}</strong>
                </span>
              ))}
            </div>
            {analysis.colorSplit.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-white/[0.06] pt-2 text-[11px] font-mono tabular-nums text-slate-400">
                {analysis.colorSplit.map((cs) => {
                  const meta = CARD_COLOR_META[cs.color] ?? CARD_COLOR_META.Colorless;
                  return (
                    <span key={cs.color} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-xs"
                        style={{ backgroundColor: meta.hex }}
                      />
                      <span>{cs.color}</span>
                      <strong className="text-slate-200">{cs.count}</strong>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Cost Curve */}
        <div className="space-y-2 rounded-lg border border-white/[0.07] bg-[#0B0E14] p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">Cost Curve</span>
            <span className="font-mono tabular-nums text-slate-400">
              Avg {analysis.avgCost}
            </span>
          </div>
          <div className="flex h-28 items-end gap-2 pt-2">
            {analysis.costCurve.map((b) => {
              const h = Math.round((b.count / maxCostCount) * 100);
              return (
                <div key={b.cost} className="flex flex-1 flex-col items-center gap-1">
                  <span className="font-mono text-[10px] tabular-nums text-slate-300">
                    {b.count}
                  </span>
                  <div className="flex h-16 w-full items-end rounded bg-white/[0.04]">
                    <div
                      className="w-full rounded-t bg-blue-500/80 transition-all"
                      style={{ height: `${h}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">C{b.cost}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Level Curve */}
        <div className="space-y-2 rounded-lg border border-white/[0.07] bg-[#0B0E14] p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">Level Curve</span>
            <span className="font-mono tabular-nums text-slate-400">
              Avg Lv.{analysis.avgLv}
            </span>
          </div>
          <div className="flex h-28 items-end gap-2 pt-2">
            {analysis.lvCurve.map((b) => {
              const h = Math.round((b.count / maxLvCount) * 100);
              return (
                <div key={b.lv} className="flex flex-1 flex-col items-center gap-1">
                  <span className="font-mono text-[10px] tabular-nums text-slate-300">
                    {b.count}
                  </span>
                  <div className="flex h-16 w-full items-end rounded bg-white/[0.04]">
                    <div
                      className="w-full rounded-t bg-emerald-500/75 transition-all"
                      style={{ height: `${h}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">Lv{b.lv}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Compact Strengths & Weaknesses */}
        <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] pt-3 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              Strengths
            </div>
            <ul className="space-y-1 text-xs leading-snug text-slate-200">
              {analysis.strengths.slice(0, 3).map((s, i) => (
                <li key={i}>• {s}</li>
              ))}
            </ul>
          </div>
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
              Weaknesses
            </div>
            <ul className="space-y-1 text-xs leading-snug text-slate-200">
              {analysis.weaknesses.slice(0, 3).map((w, i) => (
                <li key={i}>• {w}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
