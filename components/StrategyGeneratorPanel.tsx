'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Search,
  SlidersHorizontal,
  Wand2,
  X,
} from 'lucide-react';
import type {
  BanListRules,
  CardColor,
  DeckEntry,
  DeckGenerationConstraints,
  GundamCardPrint,
  GundamPackage,
  StrategyBlueprint,
  TacticalStyleTag,
} from '@/types/gundam';
import {
  type ConstraintFeasibility,
  DEFAULT_BLUEPRINT,
  DEFAULT_CONSTRAINTS,
  getStrategyTargetHexagon,
  normalizeLockedSeeds,
  TACTICAL_STYLE_META,
} from '@/lib/deck-engine';
import { CARD_COLOR_META } from '@/lib/gundam-keywords';
import { HEXAGON_AXIS_META } from '@/components/HexagonRadar';
import { LockedSeedPicker } from '@/components/LockedSeedPicker';
import { StrategyAdvancedDrawer } from '@/components/StrategyAdvancedDrawer';

const COLORS: CardColor[] = ['Blue', 'Green', 'Red', 'Purple', 'White'];

interface StrategyGeneratorPanelProps {
  open: boolean;
  onToggleOpen: () => void;
  blueprint: StrategyBlueprint;
  allCards: GundamCardPrint[];
  byCardNo: Map<string, GundamCardPrint>;
  activeDeckMainDeck: DeckEntry[];
  banList: BanListRules;
  packages: GundamPackage[];
  topTraits: string[];
  feasibility: ConstraintFeasibility;
  candidateSlot?: React.ReactNode;
  onUpdateBlueprint: (patch: Partial<StrategyBlueprint>) => void;
  onUpdateConstraints: (patch: Partial<DeckGenerationConstraints>) => void;
  onUpdateLockedSeeds: (nextSeeds: DeckEntry[]) => void;
  onInspectCard?: (cardNo: string, printId?: string) => void;
  onGenerate: () => void;
}

export function StrategyGeneratorPanel({
  open,
  onToggleOpen,
  blueprint,
  allCards,
  byCardNo,
  activeDeckMainDeck,
  banList,
  packages,
  topTraits,
  feasibility,
  candidateSlot,
  onUpdateBlueprint,
  onUpdateConstraints,
  onUpdateLockedSeeds,
  onInspectCard,
  onGenerate,
}: StrategyGeneratorPanelProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [traitQuery, setTraitQuery] = useState('');
  const lockedSeeds = useMemo(
    () => normalizeLockedSeeds(blueprint.lockedSeeds),
    [blueprint.lockedSeeds]
  );

  const activeStrategy = blueprint.styles[0] ?? DEFAULT_BLUEPRINT.styles[0];
  const strategyDefaults = useMemo(() => getStrategyTargetHexagon(activeStrategy), [activeStrategy]);
  const hasCustomSliders = HEXAGON_AXIS_META.some(
    (ax) => blueprint.targetHexagon[ax.key] !== strategyDefaults[ax.key]
  );
  const hasCustomConstraints =
    blueprint.constraints.allowedPackageCodes.length > 0 ||
    blueprint.constraints.maxCopiesPerCard !== DEFAULT_CONSTRAINTS.maxCopiesPerCard ||
    blueprint.constraints.maxCost !== DEFAULT_CONSTRAINTS.maxCost ||
    blueprint.constraints.maxLv !== DEFAULT_CONSTRAINTS.maxLv ||
    blueprint.constraints.rarityCap !== DEFAULT_CONSTRAINTS.rarityCap ||
    blueprint.constraints.strictTraitLinkLock !== DEFAULT_CONSTRAINTS.strictTraitLinkLock ||
    Boolean(blueprint.constraints.ignoreBanList) !== Boolean(DEFAULT_CONSTRAINTS.ignoreBanList);
  const isCustomized = hasCustomSliders || hasCustomConstraints;

  const availableTraits = useMemo(() => {
    const merged = new Set<string>([...blueprint.traitFocus, ...topTraits]);
    const list = [...merged];
    const q = traitQuery.trim().toLowerCase();
    return q ? list.filter((tr) => tr.toLowerCase().includes(q)) : list;
  }, [topTraits, blueprint.traitFocus, traitQuery]);

  const selectStrategy = (tag: TacticalStyleTag) => {
    onUpdateBlueprint({ styles: [tag], targetHexagon: getStrategyTargetHexagon(tag) });
  };

  const toggleTraitFocus = (trait: string) => {
    const exists = blueprint.traitFocus.includes(trait);
    const next = exists
      ? blueprint.traitFocus.filter((t) => t !== trait)
      : [...blueprint.traitFocus, trait];
    onUpdateBlueprint({ traitFocus: next });
  };

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#131822]">
      <button
        type="button"
        onClick={onToggleOpen}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-4 rounded-xl px-5 py-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Wand2 className="h-4 w-4 shrink-0 text-blue-400" />
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-bold text-white">
              Quick Build Deck Generator
            </h2>
            <p className="truncate text-[11px] text-slate-400">
              Pick colors, optional Trait Focus, and a Build Deck Strategy — Pacing and Effect Styles compute automatically.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5 text-xs text-slate-300">
          {isCustomized && (
            <span className="whitespace-nowrap rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
              Advanced
            </span>
          )}
          <span className="hidden whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-400 md:inline">
            {blueprint.colors.length > 0 ? blueprint.colors.join('/') : 'Auto Best 2'} ·{' '}
            {activeStrategy} ·{' '}
            {blueprint.traitFocus.length === 0
              ? 'Any Trait'
              : `${blueprint.traitFocus.length} trait(s)`}
            {lockedSeeds.length > 0 ? ` · ${lockedSeeds.length} seed(s)` : ''}
          </span>
          {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
        </div>
      </button>

      {open && (
        <div className="space-y-4 border-t border-white/[0.08] p-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="space-y-2 lg:col-span-5">
              <div className="text-xs font-medium text-slate-300">Colors (1–2 or Auto Best 2)</div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateBlueprint({ colors: [] })}
                  className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    blueprint.colors.length === 0
                      ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 bg-[#0B0E14] text-slate-400 hover:text-white'
                  }`}
                >
                  Auto Best 2
                </button>
                {COLORS.map((col) => {
                  const selected = blueprint.colors.includes(col);
                  const meta = CARD_COLOR_META[col];
                  return (
                    <button
                      key={col}
                      type="button"
                      onClick={() => {
                        const next = selected
                          ? blueprint.colors.filter((c) => c !== col)
                          : blueprint.colors.length < 2
                          ? [...blueprint.colors, col]
                          : [blueprint.colors[1], col];
                        onUpdateBlueprint({ colors: next });
                      }}
                      className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        selected
                          ? `${meta.softBg} ${meta.border} text-white`
                          : 'border-white/10 bg-[#0B0E14] text-slate-400 hover:text-white'
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: meta.hex }}
                      />
                      <span>{col}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="quick-build-trait-search" className="text-xs font-medium text-slate-300">
                  Trait Focus (Optional)
                </label>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="font-mono tabular-nums text-slate-400">
                    {blueprint.traitFocus.length === 0
                      ? 'Any Trait'
                      : `${blueprint.traitFocus.length} selected`}
                  </span>
                  {blueprint.traitFocus.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onUpdateBlueprint({ traitFocus: [] })}
                      className="text-blue-400 hover:text-blue-300"
                    >
                      Any Trait
                    </button>
                  )}
                </div>
              </div>

              {blueprint.traitFocus.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {blueprint.traitFocus.map((tr) => (
                    <button
                      key={tr}
                      type="button"
                      onClick={() => toggleTraitFocus(tr)}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-500/60 bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-100 hover:bg-blue-500/25"
                    >
                      <span>{tr}</span>
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative shrink-0 sm:w-56">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    id="quick-build-trait-search"
                    type="text"
                    value={traitQuery}
                    onChange={(e) => setTraitQuery(e.target.value)}
                    placeholder="Filter traits (Zeon, ZAFT)..."
                    className="w-full rounded-lg border border-white/10 bg-[#0B0E14] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="flex flex-1 gap-1.5 overflow-x-auto pb-1">
                  {availableTraits.slice(0, 18).map((tr) => {
                    const selected = blueprint.traitFocus.includes(tr);
                    return (
                      <button
                        key={tr}
                        type="button"
                        onClick={() => toggleTraitFocus(tr)}
                        aria-pressed={selected}
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          selected
                            ? 'border-blue-500/60 bg-blue-500/15 text-white'
                            : 'border-white/[0.08] bg-[#0B0E14] text-slate-300 hover:border-white/20'
                        }`}
                      >
                        <span>{tr}</span>
                        {selected && <Check className="h-3 w-3 text-blue-400" />}
                      </button>
                    );
                  })}
                  {availableTraits.length === 0 && (
                    <span className="self-center text-[11px] text-slate-500">No matching traits</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">Build Deck Strategy</span>
              <span className="font-mono text-[11px] tabular-nums text-blue-300">{activeStrategy}</span>
            </div>
            <div
              role="radiogroup"
              aria-label="Build Deck Strategy"
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
            >
              {TACTICAL_STYLE_META.map((item) => {
                const active = activeStrategy === item.tag;
                return (
                  <button
                    key={item.tag}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => selectStrategy(item.tag)}
                    className={`rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      active
                        ? 'border-blue-500/70 bg-blue-500/15 text-white'
                        : 'border-white/[0.07] bg-[#0B0E14] text-slate-300 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{item.tag}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-blue-400" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-400">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <LockedSeedPicker
            allCards={allCards}
            byCardNo={byCardNo}
            lockedSeeds={lockedSeeds}
            activeDeckMainDeck={activeDeckMainDeck}
            blueprintColors={blueprint.colors}
            maxCopiesPerCard={blueprint.constraints.maxCopiesPerCard}
            banList={banList}
            ignoreBanList={Boolean(blueprint.constraints.ignoreBanList)}
            anchoredColors={feasibility.anchoredColors}
            seedConflicts={feasibility.seedConflicts}
            onUpdateLockedSeeds={onUpdateLockedSeeds}
            onInspectCard={onInspectCard}
          />

          <div className="flex flex-wrap items-start justify-between gap-3 border-t border-white/[0.06] pt-3.5">
            <div
              className={`flex min-w-0 flex-1 items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                feasibility.feasible
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-red-500/40 bg-red-500/10 text-red-200'
              }`}
            >
              {feasibility.feasible ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              )}
              <div className="min-w-0 space-y-1">
                {feasibility.seedConflicts && feasibility.seedConflicts.length > 0 ? (
                  <>
                    <div className="font-semibold">Pool Feasibility — Locked Seed conflict(s):</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-snug">
                      {feasibility.seedConflicts.map((msg, idx) => (
                        <li key={idx}>{msg}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <span className="leading-snug">
                    <strong>Pool Feasibility:</strong> {feasibility.reason}
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                  advancedOpen || isCustomized
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/20'
                    : 'border-white/10 bg-[#0B0E14] text-slate-200 hover:bg-white/[0.06]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Advanced Tuning</span>
                {isCustomized && (
                  <span className="rounded bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-100">
                    Customized
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={onGenerate}
                disabled={!feasibility.feasible}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-40"
              >
                <Wand2 className="h-3.5 w-3.5 shrink-0" />
                <span>Generate Top 3 Candidates</span>
              </button>
            </div>
          </div>

          <div data-slot="top3-candidate-picker">
            {candidateSlot ?? (
              <div className="rounded-lg border border-dashed border-white/10 bg-[#0B0E14]/60 px-3.5 py-2 text-[11px] text-slate-400">
                Top 3 candidate deck picker slot — single-deck Quick Build active; multi-candidate comparison arrives in the next generator update.
              </div>
            )}
          </div>

          {advancedOpen && (
            <StrategyAdvancedDrawer
              blueprint={blueprint}
              activeStrategy={activeStrategy}
              packages={packages}
              onUpdateBlueprint={onUpdateBlueprint}
              onUpdateConstraints={onUpdateConstraints}
            />
          )}
        </div>
      )}
    </section>
  );
}
