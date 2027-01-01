'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, ShieldAlert, Shuffle, TrendingUp } from 'lucide-react';
import type {
  DeckAnalysis,
  GundamCardPrint,
  OpeningHandQuality,
  TurnOrderSetting,
} from '@/types/gundam';
import {
  META_ARCHETYPES,
  computeTurnWinChances,
  gradeSimulatedHand,
} from '@/lib/deck-engine';
import { CardArtwork } from '@/components/CardArtwork';
import { DeckChainPreviewPanel } from '@/components/DeckChainPreviewPanel';

interface DeckPlaybookTabProps {
  analysis: DeckAnalysis;
  deckPool50: GundamCardPrint[];
  deckUniqueCards: GundamCardPrint[];
  onInspectCard: (cardNo: string, printId?: string) => void;
}

export function DeckPlaybookTab({
  analysis,
  deckPool50,
  deckUniqueCards,
  onInspectCard,
}: DeckPlaybookTabProps) {
  const [winTurnOrder, setWinTurnOrder] = useState<TurnOrderSetting>('first');
  const [winOpponentIdx, setWinOpponentIdx] = useState<number>(0);
  const [winHandQuality, setWinHandQuality] = useState<OpeningHandQuality>('average');
  const [simHandIndices, setSimHandIndices] = useState<number[]>([]);
  const [simDeckOrder, setSimDeckOrder] = useState<GundamCardPrint[]>([]);
  const [mulliganUsed, setMulliganUsed] = useState(false);

  const drawNewOpeningHand = () => {
    if (deckPool50.length < 5) return;
    const shuffled = [...deckPool50];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setSimDeckOrder(shuffled);
    setSimHandIndices([0, 1, 2, 3, 4]);
    setMulliganUsed(false);
  };

  const triggerMulligan = () => {
    if (simDeckOrder.length < 5 || mulliganUsed) return;
    const reshuffled = [...simDeckOrder];
    for (let i = reshuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [reshuffled[i], reshuffled[j]] = [reshuffled[j], reshuffled[i]];
    }
    setSimDeckOrder(reshuffled);
    setSimHandIndices([0, 1, 2, 3, 4]);
    setMulliganUsed(true);
  };

  const drawNextCard = () => {
    if (simHandIndices.length >= simDeckOrder.length) return;
    setSimHandIndices((prev) => [...prev, prev.length]);
  };

  const simulatedHandCards = useMemo(
    () => simHandIndices.map((idx) => simDeckOrder[idx]).filter(Boolean),
    [simHandIndices, simDeckOrder]
  );

  const simVerdict = useMemo(() => {
    if (simulatedHandCards.length === 0) return null;
    return gradeSimulatedHand(simulatedHandCards.slice(0, 5), analysis.pacing, deckPool50);
  }, [analysis.pacing, simulatedHandCards, deckPool50]);

  const turnWinChances = useMemo(() => {
    const opp = META_ARCHETYPES[winOpponentIdx] ?? META_ARCHETYPES[0];
    return computeTurnWinChances(analysis, deckPool50, winTurnOrder, opp, winHandQuality);
  }, [analysis, deckPool50, winTurnOrder, winOpponentIdx, winHandQuality]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#131822] p-5 lg:col-span-8">
          <h3 className="font-display text-xl font-bold text-white">
            Primary Win Objective &amp; Largest-Advantage Engine
          </h3>
          <p className="text-sm leading-relaxed text-slate-100">
            {analysis.playbook.primaryObjective}
          </p>
          <p className="text-xs leading-relaxed text-slate-400">
            Advantage Mechanism: {analysis.playbook.advantageMechanism}
          </p>
        </div>

        <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#131822] p-5 lg:col-span-4">
          <h4 className="font-display text-base font-bold text-white">5-Card Opening Hand Odds</h4>
          <div className="space-y-2 font-mono text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="font-sans text-slate-300">≥1 Early Unit (Cost ≤ 2)</span>
              <span className="font-semibold text-emerald-400">
                {analysis.playbook.odds.earlyPlayablePct}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-300">≥1 Card &amp; Resource Flow</span>
              <span className="font-semibold text-blue-300">
                {analysis.playbook.odds.drawEnginePct}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-300">Natural Link Pair in Opener</span>
              <span className="font-semibold text-amber-300">
                {analysis.playbook.odds.linkPairPct}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Turn-by-Turn Winning Chance % */}
      <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-blue-400" />
            <div>
              <h4 className="font-display text-lg font-bold text-white">
                Turn-by-Turn Winning Chance % by Setting
              </h4>
              <p className="text-xs text-slate-400">
                Adjust Turn Order, Opponent Archetype, and Opening Hand State for Turn 1 to Turn 6+.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={winTurnOrder}
              onChange={(e) => setWinTurnOrder(e.target.value as TurnOrderSetting)}
              aria-label="Turn order setting"
              className="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-slate-200"
            >
              <option value="first">Going 1st</option>
              <option value="second">Going 2nd (+1 EX Res)</option>
            </select>
            <select
              value={winOpponentIdx}
              onChange={(e) => setWinOpponentIdx(Number(e.target.value))}
              aria-label="Opponent matchup setting"
              className="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-slate-200"
            >
              {META_ARCHETYPES.map((arch, idx) => (
                <option key={arch.name} value={idx}>
                  vs {arch.name}
                </option>
              ))}
            </select>
            <select
              value={winHandQuality}
              onChange={(e) => setWinHandQuality(e.target.value as OpeningHandQuality)}
              aria-label="Opening hand quality setting"
              className="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-slate-200"
            >
              <option value="optimal">Optimal Opener</option>
              <option value="average">Average Opener</option>
              <option value="mulliganed">Post-Mulligan</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {turnWinChances.map((pt) => {
            const colorClass =
              pt.winChancePct >= 56
                ? 'border-emerald-500/30 text-emerald-400'
                : pt.winChancePct <= 44
                ? 'border-red-500/30 text-red-400'
                : 'border-amber-500/30 text-amber-300';
            const barBg =
              pt.winChancePct >= 56
                ? 'bg-emerald-500'
                : pt.winChancePct <= 44
                ? 'bg-red-500'
                : 'bg-amber-400';
            return (
              <div
                key={pt.turnNumber}
                className={`space-y-2 rounded-lg border bg-[#0B0E14] p-3 ${colorClass}`}
              >
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="font-semibold text-slate-300">{pt.turnLabel}</span>
                  <span className="text-sm font-bold tabular-nums">{pt.winChancePct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div className={`h-full ${barBg}`} style={{ width: `${pt.winChancePct}%` }} />
                </div>
                <div className="space-y-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                  <div>Curve Hit: {pt.curveHitPct}%</div>
                  <div>Link Ready: {pt.linkReadyPct}%</div>
                  <div>Tempo: {pt.tempoDelta >= 0 ? `+${pt.tempoDelta}` : pt.tempoDelta}</div>
                </div>
                <p className="font-sans text-[11px] leading-snug text-slate-300">{pt.note}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Turn 1-6+ Best/Worst Actions */}
      <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5">
        <h4 className="font-display text-lg font-bold text-white">
          Turn 1–6+ Best Action &amp; Worst Action Guide
        </h4>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {analysis.playbook.turnInsights.map((turn) => (
            <div
              key={turn.turnNumber}
              className="flex flex-col justify-between space-y-3 rounded-lg border border-white/[0.07] bg-[#0B0E14] p-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                  <span className="font-display text-sm font-bold text-white">{turn.turnLabel}</span>
                  <span className="font-mono text-[11px] text-blue-300">{turn.levelWindow}</span>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Best Action</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-200">{turn.bestAction}</p>
                </div>
                <div className="space-y-1 border-t border-white/[0.05] pt-2">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-red-400">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Worst Action (Avoid)</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-400">{turn.worstAction}</p>
                </div>
              </div>
              {turn.bestCards.length > 0 && (
                <div className="flex gap-2 border-t border-white/[0.06] pt-2.5">
                  {turn.bestCards.map((c, idx) => (
                    <button
                      key={`${c.printId}-${idx}`}
                      type="button"
                      onClick={() => onInspectCard(c.cardNo, c.printId)}
                      className="w-12 shrink-0 text-left"
                      title={c.name}
                    >
                      <div className="aspect-[5/7] overflow-hidden rounded border border-white/10">
                        <CardArtwork card={c} className="h-full w-full" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Best vs Worst Opening Hand */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[
          {
            title: 'Best Starting Hand Scenario',
            badge: 'Ideal 5 Cards',
            scenario: analysis.playbook.bestStartingHand,
            border: 'border-emerald-500/25',
            accent: 'text-emerald-300',
            badgeColor: 'text-emerald-400',
          },
          {
            title: 'Worst Starting Hand Scenario',
            badge: 'Auto-Mulligan',
            scenario: analysis.playbook.worstStartingHand,
            border: 'border-red-500/25',
            accent: 'text-red-300',
            badgeColor: 'text-red-400',
          },
        ].map((box) => (
          <div
            key={box.title}
            className={`space-y-3 rounded-xl border bg-[#131822] p-5 ${box.border}`}
          >
            <div className="flex items-center justify-between">
              <h4 className={`font-display text-lg font-bold ${box.accent}`}>{box.title}</h4>
              <span className={`font-mono text-xs ${box.badgeColor}`}>{box.badge}</span>
            </div>
            <p className="text-xs text-slate-300">{box.scenario.explanation}</p>
            <div className="grid grid-cols-5 gap-2 pt-1">
              {box.scenario.cards.map((c, idx) => (
                <button
                  key={`${c.printId}-${idx}`}
                  type="button"
                  onClick={() => onInspectCard(c.cardNo, c.printId)}
                  className="text-left"
                >
                  <div className="aspect-[5/7] overflow-hidden rounded border border-white/10">
                    <CardArtwork card={c} className="h-full w-full" />
                  </div>
                  <div className="mt-1 truncate text-[10px] text-slate-200">{c.name}</div>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Mulligan Rules + Live Test Hand Simulator */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5 lg:col-span-5">
          <h4 className="font-display text-lg font-bold text-white">Mulligan Criteria</h4>
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              When to Keep
            </div>
            <ul className="space-y-1.5 text-xs leading-relaxed text-slate-200">
              {analysis.playbook.mulliganCriteria.keepRules.map((r, i) => (
                <li key={i}>• {r}</li>
              ))}
            </ul>
          </div>
          <div className="space-y-2 border-t border-white/[0.06] pt-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-red-400">
              When to Mulligan
            </div>
            <ul className="space-y-1.5 text-xs leading-relaxed text-slate-200">
              {analysis.playbook.mulliganCriteria.redrawRules.map((r, i) => (
                <li key={i}>• {r}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-display text-lg font-bold text-white">
              Test Hand &amp; Mulligan Simulator
            </h4>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={drawNewOpeningHand}
                disabled={deckPool50.length < 5}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-40 whitespace-nowrap"
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span>Draw 5-Card Hand</span>
              </button>
              <button
                type="button"
                onClick={triggerMulligan}
                disabled={simulatedHandCards.length === 0 || mulliganUsed}
                className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40 whitespace-nowrap"
              >
                {mulliganUsed ? 'Mulligan Used' : 'Mulligan (1x)'}
              </button>
              <button
                type="button"
                onClick={drawNextCard}
                disabled={
                  simulatedHandCards.length === 0 || simulatedHandCards.length >= deckPool50.length
                }
                className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40 whitespace-nowrap"
              >
                +1 Draw
              </button>
            </div>
          </div>

          {simulatedHandCards.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 py-10 text-center text-xs text-slate-400">
              {deckPool50.length < 5
                ? 'Add at least 5 cards to your Main Deck to test opening hands.'
                : 'Click "Draw 5-Card Hand" to test your opening curve and Mulligan verdict.'}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-5 gap-2.5 sm:grid-cols-6">
                {simulatedHandCards.map((c, idx) => (
                  <button
                    key={`${c.printId}-${idx}`}
                    type="button"
                    onClick={() => onInspectCard(c.cardNo, c.printId)}
                    className="text-left"
                  >
                    <div className="aspect-[5/7] overflow-hidden rounded border border-white/10">
                      <CardArtwork card={c} className="h-full w-full" />
                    </div>
                    <div className="mt-1 truncate text-[10px] text-slate-200">{c.name}</div>
                  </button>
                ))}
              </div>
              {simVerdict && (
                <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-[#0B0E14] p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">
                      Hand Verdict:{' '}
                      <span
                        className={
                          simVerdict.status === 'Keep'
                            ? 'text-emerald-400'
                            : simVerdict.status === 'Borderline'
                            ? 'text-amber-300'
                            : 'text-red-400'
                        }
                      >
                        {simVerdict.status}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">
                      Score {simVerdict.score}/100
                    </span>
                  </div>
                  <ul className="space-y-0.5 text-slate-300">
                    {simVerdict.reasons.map((r, i) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Playbook Combos */}
      <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5">
        <h4 className="font-display text-lg font-bold text-white">
          Detected Playbook Combos ({analysis.playbook.combos.length})
        </h4>
        {analysis.playbook.combos.length === 0 ? (
          <p className="text-xs text-slate-400">
            Add matching Pilot + Link Units or synergistic cards to surface combos.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {analysis.playbook.combos.map((combo, idx) => (
              <div
                key={idx}
                className="flex items-start gap-3 rounded-lg border border-white/[0.07] bg-[#0B0E14] p-3.5"
              >
                <div className="flex shrink-0 -space-x-3">
                  {combo.cards.slice(0, 3).map((c, ci) => (
                    <button
                      key={`${c.printId}-${ci}`}
                      type="button"
                      onClick={() => onInspectCard(c.cardNo, c.printId)}
                      className="h-16 w-12 overflow-hidden rounded border border-white/20 shadow-md transition-transform hover:z-10 hover:scale-105"
                    >
                      <CardArtwork card={c} className="h-full w-full" />
                    </button>
                  ))}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[11px] text-amber-300">{combo.category}</div>
                  <div className="text-sm font-semibold text-white">{combo.title}</div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">{combo.description}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <DeckChainPreviewPanel deckUniqueCards={deckUniqueCards} />
    </div>
  );
}
