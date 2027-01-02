'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, X } from 'lucide-react';
import type {
  CatalogPayload,
  GundamCardGroup,
  GundamCardPrint,
  SavedDeck,
} from '@/types/gundam';
import { groupPrintsByCardNo } from '@/lib/gundam-keywords';
import {
  OFFICIAL_BAN_LIST,
  createBlankCustomDeck,
  decodeDeckShareParam,
  findBannedPairConflicts,
  getCardRestrictionStatus,
  getEffectiveMaxCopies,
  normalizeBlueprint,
  resolveCardMap,
  toggleLockedSeed,
} from '@/lib/deck-engine';
import { CatalogWorkspace } from '@/components/CatalogWorkspace';
import { DeckWorkspace } from '@/components/DeckWorkspace';
import { MatchSandbox } from '@/components/MatchSandbox';
import { CardDetailDrawer } from '@/components/CardDetailDrawer';

interface GundamAtlasAppProps {
  initialCatalog: CatalogPayload;
}

const LS_DECKS_KEY = 'gundam_atlas_decks_v1';
const LS_ACTIVE_DECK_KEY = 'gundam_atlas_active_deck_v1';

export function GundamAtlasApp({ initialCatalog }: GundamAtlasAppProps) {
  const catalog = initialCatalog;
  const [activeTab, setActiveTab] = useState<'catalog' | 'deck' | 'sandbox'>('catalog');
  const [decks, setDecks] = useState<SavedDeck[]>([]);
  const [activeDeckId, setActiveDeckId] = useState<string>('');
  const [hydrated, setHydrated] = useState(false);

  // Card Inspector state
  const [inspected, setInspected] = useState<{
    cardNo: string;
    printId?: string;
    previewDeck?: SavedDeck;
  } | null>(null);

  // Inline action notice
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [catalogJump, setCatalogJump] = useState<{ query: string; nonce: number }>({
    query: '',
    nonce: 0,
  });

  const handleSearchCatalog = (query: string) => {
    setCatalogJump((prev) => ({ query, nonce: prev.nonce + 1 }));
    setActiveTab('catalog');
  };

  const { byPrintId, byCardNo } = useMemo(() => resolveCardMap(catalog.cards), [catalog.cards]);

  const cardGroupsByNo = useMemo(() => {
    const groups = groupPrintsByCardNo(catalog.cards);
    const map = new Map<string, GundamCardGroup>();
    for (const g of groups) map.set(g.cardNo, g);
    return map;
  }, [catalog.cards]);

  // Hydrate localStorage (start from blank Custom Deck instead of ST01) + check ?deck= share parameter
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const rawDecks = localStorage.getItem(LS_DECKS_KEY);
        let loadedDecks: SavedDeck[] = rawDecks ? JSON.parse(rawDecks) : [];

        if (loadedDecks.length === 0) {
          loadedDecks = [createBlankCustomDeck(1)];
        }

        const params = new URLSearchParams(window.location.search);
        const sharedParam = params.get('deck');
        let targetDeckId = localStorage.getItem(LS_ACTIVE_DECK_KEY) || loadedDecks[0]?.id || '';

        if (sharedParam && catalog.cards.length > 0) {
          const sharedDeck = decodeDeckShareParam(sharedParam, byCardNo);
          if (sharedDeck) {
            loadedDecks = [sharedDeck, ...loadedDecks];
            targetDeckId = sharedDeck.id;
            setActiveTab('deck');
          }
        }

        setDecks(loadedDecks);
        setActiveDeckId(targetDeckId);
      } catch {
        // ignore storage errors
      } finally {
        setHydrated(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [catalog.cards, byCardNo]);

  // Persist decks
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(LS_DECKS_KEY, JSON.stringify(decks));
      if (activeDeckId) localStorage.setItem(LS_ACTIVE_DECK_KEY, activeDeckId);
    } catch {
      // ignore
    }
  }, [decks, activeDeckId, hydrated]);

  const activeDeck = decks.find((d) => d.id === activeDeckId) ?? decks[0];
  const banList = catalog.rules?.banList ?? OFFICIAL_BAN_LIST;

  const handleAddToActiveDeck = (card: GundamCardPrint) => {
    if (!activeDeck) return;
    const isResource = card.type === 'RESOURCE';
    const ignoreBanList = Boolean(activeDeck.strategyBlueprint?.constraints?.ignoreBanList);
    const maxCopy = isResource
      ? 10
      : getEffectiveMaxCopies(card, 4, banList, ignoreBanList);

    if (!isResource && !ignoreBanList) {
      const status = getCardRestrictionStatus(card, banList);
      if (status.status === 'BANNED') {
        setSyncNotice(`${card.cardNo} (${card.name}) is Banned under official rules (enable Casual Mode in Deck Builder to override).`);
        return;
      }
      const selectedNos = new Set(activeDeck.mainDeck.filter((e) => e.qty > 0).map((e) => e.cardNo));
      if (!selectedNos.has(card.cardNo)) {
        const conflicts = findBannedPairConflicts(card, selectedNos, byCardNo, banList);
        if (conflicts.length > 0) {
          setSyncNotice(
            `Banned Pair: ${card.cardNo} (${card.name}) cannot be paired with ${conflicts[0].cardNo} (${conflicts[0].name}) in "${activeDeck.name}".`
          );
          return;
        }
      }
    }

    const targetList = isResource ? [...activeDeck.resourceDeck] : [...activeDeck.mainDeck];
    const idx = targetList.findIndex((e) => e.cardNo === card.cardNo);

    if (idx === -1) {
      targetList.push({ cardNo: card.cardNo, printId: card.printId, qty: 1 });
    } else if (targetList[idx].qty < maxCopy) {
      targetList[idx] = { ...targetList[idx], qty: targetList[idx].qty + 1 };
    } else {
      setSyncNotice(`${card.cardNo} (${card.name}) is already at ${maxCopy} copies in ${activeDeck.name}.`);
      return;
    }

    const updated: SavedDeck = {
      ...activeDeck,
      updatedAt: new Date().toISOString(),
      mainDeck: isResource ? activeDeck.mainDeck : targetList,
      resourceDeck: isResource ? targetList : activeDeck.resourceDeck,
    };
    setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    setSyncNotice(`Added 1× ${card.name} to "${activeDeck.name}".`);
  };

  const handleSaveDeck = (updated: SavedDeck) => {
    setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  };

  const handleCreateDeck = (newDeck: SavedDeck) => {
    setDecks((prev) => [newDeck, ...prev]);
    setActiveDeckId(newDeck.id);
  };

  const handleAdjustActiveDeckCard = (card: GundamCardPrint, delta: number) => {
    if (!activeDeck) return;
    const isResource = card.type === 'RESOURCE';
    const listKey = isResource ? 'resourceDeck' : 'mainDeck';
    const existing = activeDeck[listKey].find((e) => e.printId === card.printId || e.cardNo === card.cardNo);
    const maxCap = isResource ? 10 : 4;
    const nextQty = Math.max(0, Math.min(maxCap, (existing?.qty ?? 0) + delta));
    const nextList =
      nextQty === 0
        ? activeDeck[listKey].filter((e) => e.cardNo !== card.cardNo)
        : existing
        ? activeDeck[listKey].map((e) =>
            e.cardNo === card.cardNo && e.printId === existing.printId
              ? { ...e, qty: nextQty }
              : e
          )
        : [...activeDeck[listKey], { cardNo: card.cardNo, printId: card.printId, qty: nextQty }];
    handleSaveDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString(),
      [listKey]: nextList,
    });
  };

  const handleTogglePinSeed = (card: GundamCardPrint, defaultQty: number) => {
    if (!activeDeck) return;
    const blueprint = normalizeBlueprint(activeDeck.strategyBlueprint);
    const alreadyPinned = (blueprint.lockedSeeds ?? []).some((s) => s.cardNo === card.cardNo);
    const nextSeeds = toggleLockedSeed(blueprint.lockedSeeds, card, defaultQty);
    handleSaveDeck({
      ...activeDeck,
      updatedAt: new Date().toISOString(),
      strategyBlueprint: { ...blueprint, lockedSeeds: nextSeeds },
    });
    const pinnedQty = Math.max(1, Math.min(4, Math.floor(defaultQty)));
    setSyncNotice(
      alreadyPinned
        ? `Unpinned ${card.name} from Locked Seed Cards.`
        : `Pinned ${card.name} (×${pinnedQty}) as a Locked Seed Card.`
    );
  };

  const handleDeleteDeck = (id: string) => {
    setDecks((prev) => {
      const remaining = prev.filter((d) => d.id !== id);
      if (activeDeckId === id) {
        setActiveDeckId(remaining[0]?.id ?? '');
      }
      return remaining;
    });
  };

  const inspectedGroup = inspected ? cardGroupsByNo.get(inspected.cardNo) : undefined;
  const inspectedIsPreview = Boolean(inspected?.previewDeck);
  const inspectedLockedSeedQty = inspected
    ? (normalizeBlueprint(activeDeck?.strategyBlueprint).lockedSeeds ?? []).find(
        (s) => s.cardNo === inspected.cardNo
      )?.qty ?? 0
    : 0;

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0E14]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Single text wordmark */}
          <Link
            href="/"
            className="font-display text-xl font-bold tracking-wide text-white whitespace-nowrap shrink-0"
          >
            Gundam Card Atlas
          </Link>

          {/* Zone 2: 3 Top-Level Workspaces */}
          <nav className="flex items-center gap-7 text-sm font-medium">
            {[
              { id: 'catalog', label: 'Catalog' },
              { id: 'deck', label: 'Deck Builder' },
              { id: 'sandbox', label: 'Match Sandbox' },
            ].map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id as typeof activeTab)}
                  className={`relative py-1 transition-colors whitespace-nowrap shrink-0 ${
                    active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{item.label}</span>
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-blue-500" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2 border-b border-white/[0.06] pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-wide text-white sm:text-3xl">
              {activeTab === 'catalog'
                ? 'Official English Card Catalog'
                : activeTab === 'deck'
                ? 'Strategy Deck Builder & Tactical Analyzer'
                : '2-Deck Match Sandbox & Best-Move Advisor'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
              {catalog.totalPrints} official prints · {catalog.packages.length} Asia-English products · Updated{' '}
              {catalog.syncedAt.slice(0, 10)}
            </p>
          </div>
          {syncNotice && (
            <div className="flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs text-blue-200">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-blue-400" />
              <span>{syncNotice}</span>
              <button
                type="button"
                onClick={() => setSyncNotice(null)}
                className="ml-1 text-blue-300 hover:text-white"
                aria-label="Dismiss message"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {activeTab === 'catalog' && (
          <CatalogWorkspace
            key={catalogJump.nonce}
            cards={catalog.cards}
            packages={catalog.packages}
            onInspectCard={(cardNo, printId) => setInspected({ cardNo, printId })}
            onAddToDeck={activeDeck ? handleAddToActiveDeck : undefined}
            activeDeckName={activeDeck?.name}
            initialSearch={catalogJump.query}
          />
        )}

        {activeTab === 'deck' && (
          <DeckWorkspace
            allCards={catalog.cards}
            packages={catalog.packages}
            rules={catalog.rules}
            decks={decks}
            activeDeckId={activeDeck?.id ?? ''}
            onSelectDeck={setActiveDeckId}
            onSaveDeck={handleSaveDeck}
            onCreateDeck={handleCreateDeck}
            onDeleteDeck={handleDeleteDeck}
            onInspectCard={(cardNo, printId, previewDeck) =>
              setInspected({ cardNo, printId, previewDeck })
            }
            onSearchCatalog={handleSearchCatalog}
          />
        )}

        {activeTab === 'sandbox' && (
          <MatchSandbox
            allCards={catalog.cards}
            savedDecks={decks}
            onInspectCard={(cardNo, printId) => setInspected({ cardNo, printId })}
          />
        )}
      </main>

      {/* Card Detail Drawer */}
      {inspectedGroup && (
        <CardDetailDrawer
          key={inspectedGroup.cardNo}
          group={inspectedGroup}
          initialPrintId={inspected?.printId}
          allCards={catalog.cards}
          banList={banList}
          activeDeck={inspected?.previewDeck ?? activeDeck}
          isPreviewDeck={inspectedIsPreview}
          lockedSeedQty={inspectedLockedSeedQty}
          byPrintId={byPrintId}
          byCardNo={byCardNo}
          onAddToDeck={!inspectedIsPreview && activeDeck ? handleAddToActiveDeck : undefined}
          onAdjustDeckQty={!inspectedIsPreview && activeDeck ? handleAdjustActiveDeckCard : undefined}
          onTogglePinSeed={!inspectedIsPreview && activeDeck ? handleTogglePinSeed : undefined}
          activeDeckName={inspected?.previewDeck?.name ?? activeDeck?.name}
          onSelectCardNo={(cardNo) =>
            setInspected((prev) => ({ cardNo, previewDeck: prev?.previewDeck }))
          }
          onSearchCatalog={(q) => {
            setInspected(null);
            handleSearchCatalog(q);
          }}
          onClose={() => setInspected(null)}
        />
      )}
    </div>
  );
}
