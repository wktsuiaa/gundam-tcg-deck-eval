'use client';

import React, { useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import type { GundamCardPrint, SavedDeck } from '@/types/gundam';
import {
  encodeDeckShareParam,
  exportDeckToText,
  parseDeckFromText,
} from '@/lib/deck-engine';
import { CardArtwork } from '@/components/CardArtwork';

interface DeckImportModalProps {
  activeDeck: SavedDeck;
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
  onSaveDeck: (deck: SavedDeck) => void;
  onClose: () => void;
}

export function DeckImportModal({
  activeDeck,
  byPrintId,
  byCardNo,
  onSaveDeck,
  onClose,
}: DeckImportModalProps) {
  const [importMode, setImportMode] = useState<'strict' | 'exburst'>('strict');
  const [importText, setImportText] = useState('');
  const [exburstUrl, setExburstUrl] = useState('');
  const [exburstLoading, setExburstLoading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const handleStrictImportSubmit = () => {
    const parsed = parseDeckFromText(importText, byPrintId, byCardNo);
    if (parsed.mainDeck.length === 0 && parsed.resourceDeck.length === 0) {
      setImportError(
        'Strict format required: "<number> <cardNo>" only (e.g. "4 GD01-001"). Comments, "4x", or trailing card names are rejected.'
      );
      return;
    }
    onSaveDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString(),
      mainDeck: parsed.mainDeck,
      resourceDeck:
        parsed.resourceDeck.length > 0 ? parsed.resourceDeck : activeDeck.resourceDeck,
    });
    if (parsed.unmatched.length > 0) {
      setImportError(
        `Imported valid lines, but rejected ${parsed.unmatched.length} non-strict or unknown line(s): ${parsed.unmatched
          .slice(0, 3)
          .join(' | ')}`
      );
    } else {
      onClose();
    }
  };

  const handleExBurstImportSubmit = async () => {
    if (!exburstUrl.trim()) return;
    setExburstLoading(true);
    setImportError(null);
    try {
      const res = await fetch('/api/exburst/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: exburstUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setImportError(data.error || 'Failed to fetch ExBurst deck.');
        return;
      }
      const parsed = parseDeckFromText(data.strictText || '', byPrintId, byCardNo);
      if (parsed.mainDeck.length === 0 && parsed.resourceDeck.length === 0) {
        setImportError(
          'ExBurst deck resolved zero matching cards. Copy the strict list from ExBurst and paste in Strict Text mode.'
        );
        return;
      }
      onSaveDeck({
        ...activeDeck,
        name: data.deckTitle ? String(data.deckTitle).slice(0, 48) : activeDeck.name,
        updatedAt: new Date().toISOString(),
        mainDeck: parsed.mainDeck,
        resourceDeck:
          parsed.resourceDeck.length > 0 ? parsed.resourceDeck : activeDeck.resourceDeck,
      });
      onClose();
    } catch {
      setImportError('Network error fetching ExBurst deck. Try pasting the strict decklist directly.');
    } finally {
      setExburstLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg space-y-4 rounded-xl border border-white/10 bg-[#131822] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xl font-bold text-white">Import Decklist</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0E14] p-1">
          <button
            type="button"
            onClick={() => {
              setImportMode('strict');
              setImportError(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
              importMode === 'strict' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            Strict &lt;qty&gt; &lt;cardNo&gt; Text
          </button>
          <button
            type="button"
            onClick={() => {
              setImportMode('exburst');
              setImportError(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
              importMode === 'exburst' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            ExBurst Deck URL
          </button>
        </div>

        {importMode === 'strict' ? (
          <>
            <p className="text-xs text-slate-400">
              Strict format only: each line must be{' '}
              <code className="font-mono text-slate-200">&lt;number&gt; &lt;cardNo&gt;</code> (e.g.{' '}
              <code className="font-mono text-slate-200">4 GD01-001</code>). No card names,{' '}
              <code>4x</code>, or comments.
            </p>
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={9}
              placeholder={'4 GD01-001\n4 GD01-088\n10 R-001'}
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] p-3 font-mono text-xs text-white focus:border-blue-500 focus:outline-none"
            />
            {importError && <div className="text-xs text-amber-300">{importError}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleStrictImportSubmit}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
              >
                Import Strict List
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-xs text-slate-400">
              Paste a public{' '}
              <code className="font-mono text-slate-200">https://exburst.dev/gundam/deck/...</code>{' '}
              URL to fetch and convert its decklist directly into your active deck.
            </p>
            <input
              type="url"
              value={exburstUrl}
              onChange={(e) => setExburstUrl(e.target.value)}
              placeholder="https://exburst.dev/gundam/deck/12345"
              className="w-full rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2.5 font-mono text-xs text-white focus:border-blue-500 focus:outline-none"
            />
            {importError && <div className="text-xs text-amber-300">{importError}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExBurstImportSubmit}
                disabled={exburstLoading || !exburstUrl.trim()}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {exburstLoading ? 'Importing from ExBurst...' : 'Fetch ExBurst Deck'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface DeckExportModalProps {
  activeDeck: SavedDeck;
  byPrintId: Map<string, GundamCardPrint>;
  byCardNo: Map<string, GundamCardPrint>;
  onClose: () => void;
}

export function DeckExportModal({
  activeDeck,
  byPrintId,
  byCardNo,
  onClose,
}: DeckExportModalProps) {
  const [copiedMode, setCopiedMode] = useState<'text' | 'url' | 'exburst' | null>(null);

  const handleCopyText = async () => {
    const txt = exportDeckToText(activeDeck, byPrintId, byCardNo);
    await navigator.clipboard.writeText(txt);
    setCopiedMode('text');
    setTimeout(() => setCopiedMode(null), 1800);
  };

  const handleCopyForExBurst = async () => {
    const txt = exportDeckToText(activeDeck, byPrintId, byCardNo);
    await navigator.clipboard.writeText(txt);
    setCopiedMode('exburst');
    setTimeout(() => setCopiedMode(null), 2400);
  };

  const handleCopyShareUrl = async () => {
    const encoded = encodeDeckShareParam(activeDeck);
    const url = `${window.location.origin}${window.location.pathname}?deck=${encodeURIComponent(
      encoded
    )}`;
    await navigator.clipboard.writeText(url);
    setCopiedMode('url');
    setTimeout(() => setCopiedMode(null), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-xl border border-white/10 bg-[#131822] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xl font-bold text-white">
            Strict Export &amp; ExBurst — {activeDeck.name}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleCopyText}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            {copiedMode === 'text' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>
              {copiedMode === 'text' ? 'Copied Strict List' : 'Copy Strict <qty> <cardNo>'}
            </span>
          </button>

          <a
            href="https://exburst.dev/gundam/deckbuilder"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              void handleCopyForExBurst();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
          >
            {copiedMode === 'exburst' ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <ExternalLink className="h-3.5 w-3.5" />
            )}
            <span>
              {copiedMode === 'exburst'
                ? 'Copied! Opening ExBurst...'
                : 'Copy Strict List & Open ExBurst'}
            </span>
          </a>

          <button
            type="button"
            onClick={handleCopyShareUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            {copiedMode === 'url' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedMode === 'url' ? 'Share URL Copied' : 'Copy Shareable URL'}</span>
          </button>
        </div>

        <pre className="max-h-48 overflow-y-auto rounded-lg border border-white/10 bg-[#0B0E14] p-3 font-mono text-xs text-slate-200">
          {exportDeckToText(activeDeck, byPrintId, byCardNo)}
        </pre>

        <div>
          <div className="mb-2 text-xs font-medium text-slate-400">Visual Deck Layout</div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
            {activeDeck.mainDeck.map((entry) => {
              const card = byPrintId.get(entry.printId) ?? byCardNo.get(entry.cardNo);
              if (!card) return null;
              return (
                <div key={card.cardNo} className="relative">
                  <div className="aspect-[5/7] overflow-hidden rounded border border-white/10">
                    <CardArtwork card={card} className="h-full w-full" />
                  </div>
                  <span className="absolute bottom-1 right-1 rounded bg-black/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    ×{entry.qty}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
