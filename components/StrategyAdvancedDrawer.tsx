'use client';

import React from 'react';
import { Lock } from 'lucide-react';
import type {
  DeckGenerationConstraints,
  GundamPackage,
  StrategyBlueprint,
  TacticalStyleTag,
} from '@/types/gundam';
import { getStrategyTargetHexagon } from '@/lib/deck-engine';
import { HEXAGON_AXIS_META } from '@/components/HexagonRadar';

interface StrategyAdvancedDrawerProps {
  blueprint: StrategyBlueprint;
  activeStrategy: TacticalStyleTag;
  packages: GundamPackage[];
  onUpdateBlueprint: (patch: Partial<StrategyBlueprint>) => void;
  onUpdateConstraints: (patch: Partial<DeckGenerationConstraints>) => void;
}

export function StrategyAdvancedDrawer({
  blueprint,
  activeStrategy,
  packages,
  onUpdateBlueprint,
  onUpdateConstraints,
}: StrategyAdvancedDrawerProps) {
  const toggleAllowedSet = (code: string) => {
    const prev = blueprint.constraints.allowedPackageCodes;
    const next = prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code];
    onUpdateConstraints({ allowedPackageCodes: next });
  };

  return (
    <div className="grid grid-cols-1 gap-5 rounded-xl border border-white/[0.08] bg-[#0B0E14] p-4 lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-6">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-white">Generation Constraints</h3>
          <span className="font-mono text-[10px] text-slate-400">Official 50+10 · ≤2 Colors</span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <label className="space-y-1 text-[11px] text-slate-400">
            <span className="block">Max Copies</span>
            <select
              value={blueprint.constraints.maxCopiesPerCard}
              onChange={(e) =>
                onUpdateConstraints({
                  maxCopiesPerCard: Number(e.target.value) as 1 | 2 | 3 | 4,
                })
              }
              className="w-full rounded-md border border-white/10 bg-[#131822] px-2 py-1.5 font-mono text-xs text-white"
            >
              <option value={4}>4 (Official)</option>
              <option value={3}>3 copies</option>
              <option value={2}>2 copies</option>
              <option value={1}>1 (Highlander)</option>
            </select>
          </label>

          <label className="space-y-1 text-[11px] text-slate-400">
            <span className="block">Max Cost</span>
            <select
              value={blueprint.constraints.maxCost ?? ''}
              onChange={(e) =>
                onUpdateConstraints({ maxCost: e.target.value ? Number(e.target.value) : null })
              }
              className="w-full rounded-md border border-white/10 bg-[#131822] px-2 py-1.5 font-mono text-xs text-white"
            >
              <option value="">No Cap</option>
              {[2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  Cost ≤ {n}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-[11px] text-slate-400">
            <span className="block">Max Lv.</span>
            <select
              value={blueprint.constraints.maxLv ?? ''}
              onChange={(e) =>
                onUpdateConstraints({ maxLv: e.target.value ? Number(e.target.value) : null })
              }
              className="w-full rounded-md border border-white/10 bg-[#131822] px-2 py-1.5 font-mono text-xs text-white"
            >
              <option value="">No Cap</option>
              {[3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  Lv. ≤ {n}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-[11px] text-slate-400">
            <span className="block">Rarity Cap</span>
            <select
              value={blueprint.constraints.rarityCap}
              onChange={(e) =>
                onUpdateConstraints({
                  rarityCap: e.target.value as DeckGenerationConstraints['rarityCap'],
                })
              }
              className="w-full rounded-md border border-white/10 bg-[#131822] px-2 py-1.5 text-xs text-white"
            >
              <option value="ALL">All Rarities</option>
              <option value="NO_LR">No LR</option>
              <option value="C_U_R_ONLY">C / U / R Only</option>
            </select>
          </label>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>
              Allowed Set Pool (
              {blueprint.constraints.allowedPackageCodes.length === 0
                ? 'All Sets'
                : `${blueprint.constraints.allowedPackageCodes.length} selected`}
              )
            </span>
            {blueprint.constraints.allowedPackageCodes.length > 0 && (
              <button
                type="button"
                onClick={() => onUpdateConstraints({ allowedPackageCodes: [] })}
                className="text-blue-400 hover:text-blue-300"
              >
                Reset to All Sets
              </button>
            )}
          </div>
          <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto pr-1">
            {packages.map((pkg) => {
              const active = blueprint.constraints.allowedPackageCodes.includes(pkg.code);
              return (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => toggleAllowedSet(pkg.code)}
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                    active
                      ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                      : 'border-white/[0.08] bg-[#131822] text-slate-400 hover:text-white'
                  }`}
                >
                  {pkg.code}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-white/[0.08] bg-[#131822] p-2.5 text-[11px]">
            <input
              type="checkbox"
              checked={!blueprint.constraints.ignoreBanList}
              onChange={(e) => onUpdateConstraints({ ignoreBanList: !e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-blue-500"
            />
            <span>
              <strong className="block font-medium text-white">Official Banlist</strong>
              <span className="text-slate-400">
                Block Banned Cards, cap Restricted, block Banned Pairs.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-white/[0.08] bg-[#131822] p-2.5 text-[11px]">
            <input
              type="checkbox"
              checked={blueprint.constraints.strictTraitLinkLock}
              onChange={(e) => onUpdateConstraints({ strictTraitLinkLock: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-blue-500"
            />
            <span>
              <strong className="flex items-center gap-1 font-medium text-white">
                <Lock className="h-3 w-3 text-amber-300" />
                <span>Strict Trait / Link Lock</span>
              </strong>
              <span className="text-slate-400">
                Limit pool to Trait Focus and valid Link partners.
              </span>
            </span>
          </label>
        </div>
      </div>

      <div className="space-y-3 lg:col-span-6">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-white">Target 6-Axis Radar Sliders</h3>
          <button
            type="button"
            onClick={() =>
              onUpdateBlueprint({ targetHexagon: getStrategyTargetHexagon(activeStrategy) })
            }
            className="whitespace-nowrap text-[11px] font-medium text-blue-400 hover:text-blue-300"
          >
            Reset to strategy defaults
          </button>
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-white/[0.08] bg-[#131822] p-3">
          {HEXAGON_AXIS_META.map((ax) => (
            <div key={ax.key} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-300">{ax.shortLabel}</span>
                <span className="font-mono tabular-nums text-amber-300">
                  {blueprint.targetHexagon[ax.key]}
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={95}
                step={5}
                aria-label={`${ax.label} target weight`}
                value={blueprint.targetHexagon[ax.key]}
                onChange={(e) =>
                  onUpdateBlueprint({
                    targetHexagon: {
                      ...blueprint.targetHexagon,
                      [ax.key]: Number(e.target.value),
                    },
                  })
                }
                className="w-full accent-amber-400"
              />
            </div>
          ))}
        </div>

        <p className="text-[11px] leading-relaxed text-slate-400">
          Sliders feed deck scoring directly with zero hidden strategy blending. Picking a different Build Deck Strategy reloads its preset into these sliders.
        </p>
      </div>
    </div>
  );
}
