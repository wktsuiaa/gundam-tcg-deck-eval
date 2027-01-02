import type {
  CandidateDeckResult,
  DeckEntry,
  GundamCardPrint,
  SavedDeck,
  StrategyBlueprint,
} from '@/types/gundam';
import { countDifferingDeckSlots } from './candidate-scoring';
import { MAIN_DECK_TYPES } from './shared';
import { normalizeLockedSeeds } from './strategy-meta';

export interface CandidateDiffSummary {
  currentCount: number;
  candidateCount: number;
  differingSlots: number;
  addedCopies: number;
  removedCopies: number;
  sharedCopies: number;
  label: string;
  detail: string;
}

function aggregateByCardNo(entries: readonly DeckEntry[]): { map: Map<string, number>; total: number } {
  const map = new Map<string, number>();
  let total = 0;
  for (const entry of entries) {
    if (entry.qty <= 0) continue;
    map.set(entry.cardNo, (map.get(entry.cardNo) ?? 0) + entry.qty);
    total += entry.qty;
  }
  return { map, total };
}

/** Computes slot-level diff metrics comparing a Candidate Deck against the open Current Deck. */
export function computeCandidateDiffSummary(
  candidateMainDeck: readonly DeckEntry[],
  currentMainDeck: readonly DeckEntry[]
): CandidateDiffSummary {
  const cand = aggregateByCardNo(candidateMainDeck);
  const curr = aggregateByCardNo(currentMainDeck);
  let sharedCopies = 0;
  for (const [cardNo, candQty] of cand.map) {
    sharedCopies += Math.min(candQty, curr.map.get(cardNo) ?? 0);
  }
  const addedCopies = cand.total - sharedCopies;
  const removedCopies = curr.total - sharedCopies;
  const differingSlots = countDifferingDeckSlots(candidateMainDeck, currentMainDeck);

  let label: string;
  let detail: string;
  if (curr.total === 0) {
    label = 'New 50-card build';
    detail = `+${cand.total} copies`;
  } else if (differingSlots === 0) {
    label = 'Identical to Current Deck';
    detail = '0 changes';
  } else {
    label = `${differingSlots} slots vs. Current`;
    detail = `+${addedCopies} / −${removedCopies} copies · ${sharedCopies} shared`;
  }

  return {
    currentCount: curr.total,
    candidateCount: cand.total,
    differingSlots,
    addedCopies,
    removedCopies,
    sharedCopies,
    label,
    detail,
  };
}

function cloneEntries(entries: readonly DeckEntry[]): DeckEntry[] {
  return entries.map((e) => ({ cardNo: e.cardNo, printId: e.printId, qty: e.qty }));
}

function buildCommittedBlueprint(
  blueprint: StrategyBlueprint,
  candidate: CandidateDeckResult
): StrategyBlueprint {
  return {
    ...blueprint,
    colors: blueprint.colors.length === 0 ? [...candidate.colors] : [...blueprint.colors],
    styles: [...blueprint.styles],
    traitFocus: [...blueprint.traitFocus],
    lockedSeeds: normalizeLockedSeeds(blueprint.lockedSeeds),
    targetHexagon: { ...blueprint.targetHexagon },
    constraints: {
      ...blueprint.constraints,
      allowedPackageCodes: [...blueprint.constraints.allowedPackageCodes],
    },
  };
}

/** Builds a synthetic read-only SavedDeck for non-destructive live DeckWorkspace preview. */
export function buildCandidatePreviewDeck(
  candidate: CandidateDeckResult,
  blueprint: StrategyBlueprint
): SavedDeck {
  return {
    id: `preview:${candidate.id}`,
    name: `#${candidate.rank} · ${candidate.packageLabel}`,
    updatedAt: '',
    mainDeck: cloneEntries(candidate.mainDeck),
    resourceDeck: cloneEntries(candidate.resourceDeck),
    strategyBlueprint: {
      ...blueprint,
      colors: [...candidate.colors],
      styles: [...blueprint.styles],
      traitFocus: [...blueprint.traitFocus],
      lockedSeeds: normalizeLockedSeeds(blueprint.lockedSeeds),
      targetHexagon: { ...blueprint.targetHexagon },
      constraints: {
        ...blueprint.constraints,
        allowedPackageCodes: [...blueprint.constraints.allowedPackageCodes],
      },
    },
  };
}

/** Returns a new SavedDeck with candidate cards applied without mutating activeDeck. */
export function applyCandidateToDeck(
  activeDeck: SavedDeck,
  candidate: CandidateDeckResult,
  blueprint: StrategyBlueprint,
  nowIso: string = new Date().toISOString()
): SavedDeck {
  const colorLabel = candidate.colors.join('/') || 'Custom';
  return {
    ...activeDeck,
    name: activeDeck.name.startsWith('Custom Deck')
      ? `${colorLabel} ${candidate.packageLabel}`
      : activeDeck.name,
    updatedAt: nowIso,
    mainDeck: cloneEntries(candidate.mainDeck),
    resourceDeck: cloneEntries(candidate.resourceDeck),
    strategyBlueprint: buildCommittedBlueprint(blueprint, candidate),
  };
}

/** Creates a brand-new SavedDeck from a previewed Candidate Deck. */
export function createSavedDeckFromCandidate(
  candidate: CandidateDeckResult,
  blueprint: StrategyBlueprint,
  existingDeckCount: number,
  nowIso: string = new Date().toISOString(),
  id: string = `custom-${Date.now()}-${existingDeckCount + 1}`
): SavedDeck {
  const colorLabel = candidate.colors.join('/') || 'Custom';
  return {
    id,
    name: `${colorLabel} ${candidate.packageLabel}`,
    updatedAt: nowIso,
    mainDeck: cloneEntries(candidate.mainDeck),
    resourceDeck: cloneEntries(candidate.resourceDeck),
    strategyBlueprint: buildCommittedBlueprint(blueprint, candidate),
  };
}

/** Toggles a Main Deck card inside Locked Seed Cards without mutating the input list. */
export function toggleLockedSeed(
  seeds: readonly DeckEntry[] | undefined,
  card: GundamCardPrint,
  defaultQty = 1
): DeckEntry[] {
  const normalized = normalizeLockedSeeds(seeds ? [...seeds] : []);
  if (normalized.some((s) => s.cardNo === card.cardNo)) {
    return normalized.filter((s) => s.cardNo !== card.cardNo);
  }
  if (!MAIN_DECK_TYPES.has(card.type)) {
    return normalized;
  }
  const qty = Math.max(1, Math.min(4, Math.floor(defaultQty)));
  return [...normalized, { cardNo: card.cardNo, printId: card.printId, qty }];
}

/** Updates the exact copy count of a Locked Seed Card (removes it when nextQty <= 0). */
export function updateLockedSeedQty(
  seeds: readonly DeckEntry[] | undefined,
  cardNo: string,
  nextQty: number
): DeckEntry[] {
  const normalized = normalizeLockedSeeds(seeds ? [...seeds] : []);
  const clampedQty = Math.min(4, Math.floor(nextQty));
  if (clampedQty <= 0) {
    return normalized.filter((s) => s.cardNo !== cardNo);
  }
  return normalized.map((s) => (s.cardNo === cardNo ? { ...s, qty: clampedQty } : s));
}

/** Pins the open Main Deck's exact copy counts as Locked Seed Cards. */
export function pinDeckAsLockedSeeds(mainDeck: readonly DeckEntry[]): DeckEntry[] {
  return normalizeLockedSeeds([...mainDeck]);
}
