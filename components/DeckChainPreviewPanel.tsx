'use client';

import React, { useMemo, useState } from 'react';
import { GitBranch } from 'lucide-react';
import type { GundamCardPrint } from '@/types/gundam';
import { buildDeckChainPreviews, verifyCustomDeckChain } from '@/lib/chain-verifier';

interface DeckChainPreviewPanelProps {
  deckUniqueCards: GundamCardPrint[];
}

export function DeckChainPreviewPanel({ deckUniqueCards }: DeckChainPreviewPanelProps) {
  const [chainGoingSecond, setChainGoingSecond] = useState(false);
  const [selectedChainId, setSelectedChainId] = useState<string | null>(null);
  const [customChainCardA, setCustomChainCardA] = useState<string>('');
  const [customChainCardB, setCustomChainCardB] = useState<string>('');

  const deckChainPreviews = useMemo(
    () => buildDeckChainPreviews(deckUniqueCards, 6),
    [deckUniqueCards]
  );

  const customChainResult = useMemo(() => {
    if (!customChainCardA) return null;
    const cardA = deckUniqueCards.find((c) => c.cardNo === customChainCardA);
    if (!cardA) return null;
    const cardB = customChainCardB
      ? deckUniqueCards.find((c) => c.cardNo === customChainCardB) ?? null
      : null;
    return {
      cardA,
      cardB,
      ...verifyCustomDeckChain(cardA, cardB, chainGoingSecond),
    };
  }, [customChainCardA, customChainCardB, deckUniqueCards, chainGoingSecond]);

  const chosen =
    deckChainPreviews.find((c) => c.id === selectedChainId) ?? deckChainPreviews[0];
  const chosenResult = chosen
    ? chainGoingSecond
      ? chosen.secondPlayerResult
      : chosen.firstPlayerResult
    : null;

  return (
    <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#131822] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-blue-400" />
          <div>
            <h4 className="font-display text-base font-bold text-white">
              Chain Preview (Rules Verifier)
            </h4>
            <p className="text-[11px] text-slate-400">
              Checks Lv., Cost, EX Resource, [Link] timing, and triggered resolution lines from this deck.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setChainGoingSecond(false)}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              !chainGoingSecond ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            Going 1st
          </button>
          <button
            type="button"
            onClick={() => setChainGoingSecond(true)}
            className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
              chainGoingSecond ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            Going 2nd (+1 EX)
          </button>
        </div>
      </div>

      {deckChainPreviews.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 py-5 text-center text-xs text-slate-400">
          Add Units with matching Pilots, Command Pilots, or enabler-to-payoff cards to preview verified chains.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-5">
            {deckChainPreviews.map((chain, idx) => {
              const res = chainGoingSecond ? chain.secondPlayerResult : chain.firstPlayerResult;
              const active = chosen?.id === chain.id;
              return (
                <button
                  key={chain.id}
                  type="button"
                  onClick={() => setSelectedChainId(chain.id)}
                  className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                    active
                      ? 'border-blue-500/60 bg-blue-500/10'
                      : 'border-white/[0.07] bg-[#0B0E14] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-white">
                      {idx + 1}. {chain.title}
                    </span>
                    <span
                      className={`shrink-0 font-mono text-[10px] font-semibold ${
                        res.legal ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {res.legal ? `Turn ${chain.minTurn} Legal` : res.reason}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>{chain.category}</span>
                    <span>{chain.cards.map((c) => c.cardNo).join(' + ')}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {chosen && chosenResult && (
            <div className="space-y-3 rounded-lg border border-white/[0.07] bg-[#0B0E14] p-3.5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">{chosen.title}</span>
                <span className="font-mono text-[11px] text-slate-300">
                  Earliest Full Line: Turn {chosen.minTurn}
                  {chainGoingSecond ? ' (uses EX Resource)' : ''}
                </span>
              </div>
              {!chosenResult.legal && (
                <div className="rounded border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
                  {chosenResult.reason}: {chosenResult.detail}
                </div>
              )}
              <div className="space-y-1.5 text-[11px]">
                {chosenResult.trace.map((step, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 rounded border border-white/[0.05] bg-[#131822] px-2.5 py-1.5 text-slate-200"
                  >
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-blue-300">
                      {step.kind}
                    </span>
                    <span>{step.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {deckUniqueCards.length > 0 && (
        <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-slate-300">Test Custom 2-Card Line:</span>
            <select
              value={customChainCardA}
              onChange={(e) => setCustomChainCardA(e.target.value)}
              aria-label="Custom chain first card"
              className="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-white"
            >
              <option value="">Select Card 1...</option>
              {deckUniqueCards.map((c) => (
                <option key={c.cardNo} value={c.cardNo}>
                  {c.cardNo} · {c.name} ({c.type})
                </option>
              ))}
            </select>
            <span className="text-slate-500">→</span>
            <select
              value={customChainCardB}
              onChange={(e) => setCustomChainCardB(e.target.value)}
              aria-label="Custom chain second card"
              className="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-white"
            >
              <option value="">None (1-Card Play)</option>
              {deckUniqueCards.map((c) => (
                <option key={c.cardNo} value={c.cardNo}>
                  {c.cardNo} · {c.name} ({c.type})
                </option>
              ))}
            </select>
          </div>

          {customChainResult && (
            <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#0B0E14] p-3 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-medium text-white">
                  {customChainResult.cardA.name}
                  {customChainResult.cardB ? ` + ${customChainResult.cardB.name}` : ''} (Turn{' '}
                  {customChainResult.turn})
                </span>
                <span
                  className={`font-mono font-semibold ${
                    customChainResult.result.legal ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {customChainResult.result.legal
                    ? 'Verified Legal'
                    : customChainResult.result.reason}
                </span>
              </div>
              {!customChainResult.result.legal && (
                <div className="text-red-200">{customChainResult.result.detail}</div>
              )}
              {customChainResult.result.trace.map((step, i) => (
                <div key={i} className="flex items-start gap-2 text-slate-300">
                  <span className="shrink-0 font-mono text-[10px] text-blue-300">{step.kind}</span>
                  <span>{step.detail}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
