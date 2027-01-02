'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  DeckAnalysis,
  EffectStyleTag,
  StrategyMatchScore,
  TacticalStyleTag,
} from '@/types/gundam';

export type DeckHealthFilter = 'ALL' | 'ISSUES' | 'DEAD' | 'SHAKY';

interface DeckSummaryStripProps {
  analysis: DeckAnalysis;
  ignoreBanList: boolean;
  hasRules: boolean;
  healthFilter: DeckHealthFilter;
  highlightedStyle: EffectStyleTag | null;
  showFormula: boolean;
  onChangeHealthFilter: (next: DeckHealthFilter) => void;
  onToggleHighlightStyle: (tag: EffectStyleTag) => void;
  onClearHighlightStyle: () => void;
  onToggleFormula: () => void;
  onSelectStrategy?: (tag: TacticalStyleTag) => void;
  onToggleBanList?: () => void;
  onOpenRules: () => void;
}

export function DeckSummaryStrip({
  analysis,
  ignoreBanList,
  hasRules,
  healthFilter,
  highlightedStyle,
  showFormula,
  onChangeHealthFilter,
  onToggleHighlightStyle,
  onClearHighlightStyle,
  onToggleFormula,
  onSelectStrategy,
  onToggleBanList,
  onOpenRules,
}: DeckSummaryStripProps) {
  const [selectedProfileTag, setSelectedProfileTag] = useState<TacticalStyleTag | null>(null);
  const selectedProfile: StrategyMatchScore | undefined = selectedProfileTag
    ? analysis.tacticalProfile.find((p) => p.tag === selectedProfileTag)
    : undefined;

  const { deadCardCount, shakyCardCount } = analysis.health;
  const totalIssues = deadCardCount + shakyCardCount;
  const visibleStyles = analysis.effectStyleSummary.slice(0, 10);

  return (
    <section
      aria-label="Deck summary strip"
      className="space-y-3 rounded-xl border border-white/[0.08] bg-[#131822] p-4"
    >
      {/* Row 1: Pacing, Deck Tactical Profile % badges, Health Filter Pill, Quiet Formula Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-xs font-medium text-slate-200 whitespace-nowrap">
            {analysis.pacing}
          </span>

          {analysis.tacticalProfile.map((profile) => {
            const open = selectedProfileTag === profile.tag;
            return (
              <button
                key={profile.tag}
                type="button"
                aria-expanded={open}
                onClick={() => setSelectedProfileTag(open ? null : profile.tag)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  open
                    ? 'border-blue-400/70 bg-blue-500/20 text-white'
                    : 'border-blue-500/30 bg-blue-500/10 text-blue-200 hover:border-blue-400/60 hover:text-white'
                }`}
              >
                <span>{profile.tag}</span>
                <span className="font-mono tabular-nums text-blue-300">{profile.matchPct}%</span>
              </button>
            );
          })}

          {/* Health filter pills */}
          {totalIssues === 0 ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 whitespace-nowrap">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>All Reliable</span>
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {deadCardCount > 0 && (
                <button
                  type="button"
                  aria-pressed={healthFilter === 'DEAD'}
                  onClick={() => onChangeHealthFilter(healthFilter === 'DEAD' ? 'ALL' : 'DEAD')}
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    healthFilter === 'DEAD'
                      ? 'border-red-400 bg-red-500/25 text-white'
                      : 'border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20'
                  }`}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span className="font-mono tabular-nums">Dead · {deadCardCount}</span>
                </button>
              )}
              {shakyCardCount > 0 && (
                <button
                  type="button"
                  aria-pressed={healthFilter === 'SHAKY'}
                  onClick={() => onChangeHealthFilter(healthFilter === 'SHAKY' ? 'ALL' : 'SHAKY')}
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    healthFilter === 'SHAKY'
                      ? 'border-amber-400 bg-amber-500/25 text-white'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                  }`}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span className="font-mono tabular-nums">Shaky · {shakyCardCount}</span>
                </button>
              )}
              {deadCardCount > 0 && shakyCardCount > 0 && (
                <button
                  type="button"
                  aria-pressed={healthFilter === 'ISSUES'}
                  onClick={() =>
                    onChangeHealthFilter(healthFilter === 'ISSUES' ? 'ALL' : 'ISSUES')
                  }
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    healthFilter === 'ISSUES'
                      ? 'border-white/40 bg-white/15 text-white'
                      : 'border-white/10 bg-[#0B0E14] text-slate-300 hover:text-white'
                  }`}
                >
                  All Issues · {totalIssues}
                </button>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={showFormula}
          onClick={onToggleFormula}
          className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            showFormula
              ? 'border-blue-400/60 bg-blue-500/15 text-blue-200'
              : 'border-white/10 bg-[#0B0E14] text-slate-400 hover:text-slate-200'
          }`}
        >
          <span
            className={`inline-flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors ${
              showFormula ? 'bg-blue-500 justify-end' : 'bg-white/15 justify-start'
            }`}
          >
            <span className="h-2.5 w-2.5 rounded-full bg-white" />
          </span>
          <span>See exact formula</span>
        </button>
      </div>

      {/* Expandable Deck Tactical Profile Explanation */}
      {selectedProfile && (
        <div className="rounded-lg border border-blue-500/30 bg-[#0B0E14] p-3 text-xs space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5 text-blue-400" />
                <span>
                  Deck Tactical Profile: {selectedProfile.tag} ({selectedProfile.matchPct}%)
                </span>
              </div>
              <p className="text-slate-300">{selectedProfile.summary}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onSelectStrategy && (
                <button
                  type="button"
                  onClick={() => onSelectStrategy(selectedProfile.tag)}
                  className="rounded border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-200 hover:bg-blue-500/25 whitespace-nowrap"
                >
                  Load as Build Strategy
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedProfileTag(null)}
                className="text-slate-400 hover:text-white"
                aria-label="Close profile details"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {showFormula && (
            <div className="grid grid-cols-1 gap-3 border-t border-white/[0.07] pt-2.5 md:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Profile Match Weights
                </div>
                {selectedProfile.ruleHits.map((hit) => (
                  <div
                    key={hit.ruleId}
                    className="flex items-center justify-between gap-2 rounded bg-[#131822] px-2.5 py-1 font-mono text-[11px]"
                  >
                    <span className="truncate font-sans text-slate-200">{hit.label}</span>
                    <span className="shrink-0 tabular-nums text-blue-300">
                      {hit.weight ?? 0}/{hit.threshold ?? 0}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Auto-Computed Pacing Rules ({analysis.pacing})
                </div>
                {analysis.pacingHits.map((hit) => (
                  <div
                    key={hit.ruleId}
                    className="rounded bg-[#131822] px-2.5 py-1 text-[11px] text-slate-300"
                  >
                    <span className="font-medium text-slate-100">{hit.label}</span>
                    {hit.detail ? <span className="text-slate-400"> — {hit.detail}</span> : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Row 2: Core Stats & Legality Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs tabular-nums text-slate-300">
          <span
            className={
              analysis.validation.mainCount === 50 ? 'text-emerald-400' : 'text-amber-300'
            }
          >
            Main {analysis.validation.mainCount}/50
          </span>
          <span className="text-slate-600">·</span>
          <span
            className={
              analysis.validation.resourceCount === 10 ? 'text-emerald-400' : 'text-amber-300'
            }
          >
            Resource {analysis.validation.resourceCount}/10
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Avg Cost <strong className="text-white">{analysis.avgCost}</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Avg Lv. <strong className="text-white">{analysis.avgLv}</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Link Rate <strong className="text-white">{analysis.linkCoveragePct}%</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-200">
            {analysis.validation.colors.join(' / ') || 'No Color'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1 font-medium ${
              analysis.validation.isLegal ? 'text-emerald-400' : 'text-amber-300'
            }`}
          >
            {analysis.validation.isLegal ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{ignoreBanList ? 'Casual Legal' : 'Tournament Legal'}</span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Needs {analysis.validation.errors.length} fix(es)</span>
              </>
            )}
          </span>
          {onToggleBanList ? (
            <button
              type="button"
              onClick={onToggleBanList}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                ignoreBanList
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
              }`}
            >
              <ShieldAlert className="h-3 w-3" />
              <span>{ignoreBanList ? 'Casual (Banlist Off)' : 'Banlist: Official'}</span>
            </button>
          ) : (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                ignoreBanList
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              <ShieldAlert className="h-3 w-3" />
              <span>{ignoreBanList ? 'Casual (Banlist Off)' : 'Banlist: Official'}</span>
            </span>
          )}
          {hasRules && (
            <button
              type="button"
              onClick={onOpenRules}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:bg-white/[0.08] whitespace-nowrap"
            >
              <BookOpen className="h-3 w-3" />
              <span>Official Rules</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 3: Clickable Effect Style Highlight Chips */}
      {visibleStyles.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2.5">
          <span className="mr-1 text-[11px] font-medium text-slate-400">Effect Styles:</span>
          {visibleStyles.map((style) => {
            const active = highlightedStyle === style.tag;
            const isSetup = style.folder === 'Setup & Self-Cost';
            return (
              <button
                key={style.tag}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleHighlightStyle(style.tag)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-400 bg-blue-500/25 text-white'
                    : isSetup
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                    : 'border-white/10 bg-[#0B0E14] text-slate-300 hover:border-white/25 hover:text-white'
                }`}
                title={`${style.folder} · Click to highlight matching cards`}
              >
                <span>{style.tag}</span>
                <span className="font-mono tabular-nums text-[10px] opacity-80">
                  ×{style.copyCount}
                </span>
              </button>
            );
          })}
          {highlightedStyle && (
            <button
              type="button"
              onClick={onClearHighlightStyle}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-blue-400 hover:text-blue-300"
            >
              <X className="h-3 w-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
