'use client';

import React from 'react';
import { FileText, Plus, Trash2, Upload } from 'lucide-react';
import type { SavedDeck } from '@/types/gundam';
import { OFFICIAL_REFERENCE_DECKS, STARTER_PRESETS } from '@/lib/deck-engine';

const STANDARD_OFFICIAL_REF_DECKS = OFFICIAL_REFERENCE_DECKS.filter((d) => d.format === 'standard');
const MULTIPLAYER_OFFICIAL_REF_DECKS = OFFICIAL_REFERENCE_DECKS.filter(
  (d) => d.format !== 'standard'
);

export function OfficialReferenceDeckSelect({
  onSelect,
  className,
}: {
  onSelect: (deckId: string) => void;
  className: string;
}) {
  return (
    <select
      value=""
      onChange={(e) => {
        if (e.target.value) onSelect(e.target.value);
      }}
      aria-label="Load official reference deck"
      className={className}
    >
      <option value="">Official Reference Decks...</option>
      <optgroup label="Standard — Official Reference Decks">
        {STANDARD_OFFICIAL_REF_DECKS.map((d) => (
          <option key={d.id} value={d.id}>
            {d.title} ({d.colors.join('/')})
          </option>
        ))}
      </optgroup>
      <optgroup label="Multiplayer — Official Reference Decks">
        {MULTIPLAYER_OFFICIAL_REF_DECKS.map((d) => (
          <option key={d.id} value={d.id}>
            [{d.format === 'battle-royale' ? 'Battle Royale' : 'Team Battle'}] {d.title}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

interface DeckManagementBarProps {
  decks: SavedDeck[];
  activeDeck: SavedDeck;
  onSelectDeck: (id: string) => void;
  onRenameDeck: (name: string) => void;
  onCreateNewBlank: () => void;
  onCloneStarter: (code: string) => void;
  onLoadOfficialReferenceDeck: (deckId: string) => void;
  onOpenImport: () => void;
  onOpenExport: () => void;
  onDeleteDeck: () => void;
}

export function DeckManagementBar({
  decks,
  activeDeck,
  onSelectDeck,
  onRenameDeck,
  onCreateNewBlank,
  onCloneStarter,
  onLoadOfficialReferenceDeck,
  onOpenImport,
  onOpenExport,
  onDeleteDeck,
}: DeckManagementBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#131822] p-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <select
          value={activeDeck.id}
          onChange={(e) => onSelectDeck(e.target.value)}
          aria-label="Select deck"
          className="rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs font-medium text-white focus:border-blue-500 focus:outline-none"
        >
          {decks.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={activeDeck.name}
          onChange={(e) => onRenameDeck(e.target.value)}
          aria-label="Deck name"
          className="w-48 rounded-lg border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs font-medium text-white focus:border-blue-500 focus:outline-none"
        />

        <button
          type="button"
          onClick={onCreateNewBlank}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Custom Deck</span>
        </button>

        <select
          value=""
          onChange={(e) => {
            if (e.target.value) onCloneStarter(e.target.value);
          }}
          aria-label="Load starter deck preset"
          className="rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-2 text-xs text-slate-300"
        >
          <option value="">Starter Presets...</option>
          {STARTER_PRESETS.map((st) => (
            <option key={st.code} value={st.code}>
              {st.name}
            </option>
          ))}
        </select>

        <OfficialReferenceDeckSelect
          onSelect={onLoadOfficialReferenceDeck}
          className="max-w-[230px] rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 py-2 text-xs text-slate-300"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>Import / ExBurst</span>
        </button>
        <button
          type="button"
          onClick={onOpenExport}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          <FileText className="h-3.5 w-3.5" />
          <span>Export / ExBurst</span>
        </button>
        {decks.length > 1 && (
          <button
            type="button"
            onClick={onDeleteDeck}
            className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs font-medium text-red-300 hover:bg-red-500/20"
            aria-label="Delete deck"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
