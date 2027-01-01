import type {
  CardColor,
  DeckEntry,
  GundamCardPrint,
  GundamPackage,
  OfficialDeckCardEntry,
  OfficialDecksPayload,
  OfficialReferenceDeck,
  SavedDeck,
} from '@/types/gundam';
import packagesData from '@/data/packages.json';
import officialDecksData from '@/data/decks.json';
import { resolveCardMap } from './deck-validation';
import { MAIN_DECK_TYPES } from './shared';
import { DEFAULT_BLUEPRINT } from './strategy-meta';

/** Strict `<number> <card number>` export only (Q4) */
export function exportDeckToText(
  deck: SavedDeck,
  _byPrintId?: Map<string, GundamCardPrint>,
  _byCardNo?: Map<string, GundamCardPrint>
): string {
  const lines: string[] = [];
  for (const entry of deck.mainDeck) {
    if (entry.qty > 0) lines.push(`${entry.qty} ${entry.cardNo}`);
  }
  for (const entry of deck.resourceDeck) {
    if (entry.qty > 0) lines.push(`${entry.qty} ${entry.cardNo}`);
  }
  return lines.join('\n');
}

/** Strict `<number> <card number>` import parser only (Q4) */
export function parseDeckFromText(
  rawText: string,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>
): { mainDeck: DeckEntry[]; resourceDeck: DeckEntry[]; unmatched: string[] } {
  const mainMap = new Map<string, DeckEntry>();
  const resMap = new Map<string, DeckEntry>();
  const unmatched: string[] = [];

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Accept strictly `<integer> <cardNo>` with no comments, `4x`, or card names
    const match = line.match(/^(\d+)\s+([A-Za-z0-9_-]+)$/);
    if (!match) {
      unmatched.push(line);
      continue;
    }

    const qty = parseInt(match[1], 10);
    const idToken = match[2];
    if (!Number.isInteger(qty) || qty <= 0) {
      unmatched.push(line);
      continue;
    }

    const card = byPrintId.get(idToken) ?? byCardNo.get(idToken.toUpperCase());
    if (!card) {
      unmatched.push(line);
      continue;
    }

    const targetMap = card.type === 'RESOURCE' ? resMap : mainMap;
    const prev = targetMap.get(card.cardNo);
    targetMap.set(card.cardNo, {
      cardNo: card.cardNo,
      printId: prev?.printId ?? card.printId,
      qty: (prev?.qty ?? 0) + qty,
    });
  }

  return {
    mainDeck: [...mainMap.values()],
    resourceDeck: [...resMap.values()],
    unmatched,
  };
}

export function encodeDeckShareParam(deck: SavedDeck): string {
  const compact = {
    n: deck.name,
    m: deck.mainDeck.map((e) => [e.cardNo, e.qty]),
    r: deck.resourceDeck.map((e) => [e.cardNo, e.qty]),
  };
  const json = JSON.stringify(compact);
  if (typeof window !== 'undefined') {
    return btoa(unescape(encodeURIComponent(json)));
  }
  return Buffer.from(json, 'utf-8').toString('base64');
}

export function decodeDeckShareParam(
  encoded: string,
  byCardNo: Map<string, GundamCardPrint>
): SavedDeck | null {
  try {
    const json =
      typeof window !== 'undefined'
        ? decodeURIComponent(escape(atob(encoded)))
        : Buffer.from(encoded, 'base64').toString('utf-8');
    const parsed = JSON.parse(json);
    if (!parsed || !Array.isArray(parsed.m)) return null;
    const mainDeck: DeckEntry[] = [];
    for (const [cardNo, qty] of parsed.m) {
      const c = byCardNo.get(cardNo);
      if (c && Number(qty) > 0) {
        mainDeck.push({ cardNo: c.cardNo, printId: c.printId, qty: Number(qty) });
      }
    }
    const resourceDeck: DeckEntry[] = [];
    if (Array.isArray(parsed.r)) {
      for (const [cardNo, qty] of parsed.r) {
        const c = byCardNo.get(cardNo);
        if (c && Number(qty) > 0) {
          resourceDeck.push({ cardNo: c.cardNo, printId: c.printId, qty: Number(qty) });
        }
      }
    }
    return {
      id: `shared-${Date.now()}`,
      name: String(parsed.n || 'Shared Gundam Deck'),
      updatedAt: new Date().toISOString(),
      mainDeck,
      resourceDeck,
    };
  } catch {
    return null;
  }
}

export function createBlankCustomDeck(index = 1): SavedDeck {
  return {
    id: `custom-${Date.now()}-${index}`,
    name: index === 1 ? 'Custom Deck' : `Custom Deck ${index}`,
    updatedAt: new Date().toISOString(),
    mainDeck: [],
    resourceDeck: [],
    strategyBlueprint: DEFAULT_BLUEPRINT,
  };
}

export interface StarterPresetMeta {
  code: string;
  name: string;
  colors: CardColor[];
  subtitle: string;
}

const CATALOG_PACKAGES = packagesData as GundamPackage[];
const OFFICIAL_DECKS_PAYLOAD = officialDecksData as OfficialDecksPayload;

/**
 * Official Reference Decks synced from the official Gundam Card Game website (`data/decks.json`).
 * Strictly reference presets / test fixtures — never mixed into competitive `META_ARCHETYPES`.
 */
export const OFFICIAL_REFERENCE_DECKS: OfficialReferenceDeck[] = OFFICIAL_DECKS_PAYLOAD.decks;

// shortcut: curated metadata covers ST01-ST14 only, so uncurated ST15+ packages without a synced official starter list start with empty colors; upgrade by inferring colors from package cards or syncing official starter lists when new sets release.
const STARTER_PRESET_CURATED_META: Record<string, { colors: CardColor[]; subtitle: string }> = {
  ST01: { colors: ['Blue', 'White'], subtitle: 'White Base Repair & Link Control' },
  ST02: { colors: ['Green', 'Blue'], subtitle: 'Operation Meteor Ramp & Tempo' },
  ST03: { colors: ['Red', 'Green'], subtitle: 'Zeon Aggro & Early Breach' },
  ST04: { colors: ['White', 'Red'], subtitle: 'ZAFT / Archangel Link Midrange' },
  ST05: { colors: ['Purple', 'White'], subtitle: 'Tekkadan Disruption & Recursion' },
  ST06: { colors: ['Red', 'Green'], subtitle: 'Clan Link Tempo' },
  ST07: { colors: ['Purple', 'Green'], subtitle: 'Celestial Being GN Drive Midrange' },
  ST08: { colors: ['Red', 'Blue'], subtitle: 'Mafty & Federation High-Mobility Tempo' },
  ST09: { colors: ['Purple', 'White'], subtitle: 'Minerva Squad & Orb Link Midrange' },
  ST10: { colors: ['Blue', 'White'], subtitle: 'G Generation Cross-Era Tactical Synergy' },
  ST11: { colors: ['Blue', 'Purple'], subtitle: 'Marine Amphibious Pressure & Control' },
  ST12: { colors: ['Red', 'Purple'], subtitle: 'White Fang & Banshee Aggressive Disruption' },
  ST13: { colors: ['Green', 'Red'], subtitle: 'Neo Zeon & Academy Link Barrage' },
  ST14: { colors: ['White', 'Green'], subtitle: 'Titans & Unicorn Heavy Attrition' },
};

const STARTER_CODE_RE = /^ST(\d+)$/;

function formatStarterPresetName(pkg: GundamPackage): string {
  const suffix = `[${pkg.code}]`;
  const trimmed = pkg.name.endsWith(suffix)
    ? pkg.name.slice(0, -suffix.length).trim()
    : pkg.name.trim();
  return `${pkg.code} ${trimmed}`;
}

export function deriveStarterPresetsFromPackages(
  packages: GundamPackage[],
  officialDecks: OfficialReferenceDeck[] = OFFICIAL_REFERENCE_DECKS
): StarterPresetMeta[] {
  return packages
    .filter((pkg) => pkg.category === 'Starter Deck' && STARTER_CODE_RE.test(pkg.code))
    .sort((a, b) => Number(a.code.slice(2)) - Number(b.code.slice(2)))
    .map((pkg) => {
      const curated = STARTER_PRESET_CURATED_META[pkg.code];
      if (curated) {
        return {
          code: pkg.code,
          name: formatStarterPresetName(pkg),
          colors: [...curated.colors],
          subtitle: curated.subtitle,
        };
      }
      const officialStarter = officialDecks.find(
        (d) => d.category === 'starter' && d.setCode === pkg.code
      );
      return {
        code: pkg.code,
        name: formatStarterPresetName(pkg),
        colors: officialStarter ? [...officialStarter.colors] : [],
        subtitle: officialStarter?.title || 'Starter Deck Preset',
      };
    });
}

export const STARTER_PRESETS: StarterPresetMeta[] = deriveStarterPresetsFromPackages(
  CATALOG_PACKAGES,
  OFFICIAL_REFERENCE_DECKS
);

function pickResourceCard(
  allCards: GundamCardPrint[],
  preferredPackageCode?: string
): GundamCardPrint | undefined {
  const resources = allCards.filter((c) => c.type === 'RESOURCE');
  if (resources.length === 0) return undefined;
  if (preferredPackageCode) {
    const prefix = `${preferredPackageCode}-`;
    const inPackage = resources.filter(
      (c) => c.packageCodes.includes(preferredPackageCode) || c.cardNo.startsWith(prefix)
    );
    const preferred = inPackage.find((c) => !c.isParallel) ?? inPackage[0];
    if (preferred) return preferred;
  }
  return resources.find((c) => !c.isParallel) ?? resources[0];
}

function resolveResourceDeckEntries(
  officialResources: OfficialDeckCardEntry[],
  allCards: GundamCardPrint[],
  cardByNo: Map<string, GundamCardPrint>,
  preferredPackageCode?: string
): DeckEntry[] {
  if (officialResources.length > 0) {
    const resolved: DeckEntry[] = [];
    let allMatched = true;
    for (const entry of officialResources) {
      const card = cardByNo.get(entry.cardNo);
      if (!card || entry.qty <= 0) {
        allMatched = false;
        break;
      }
      resolved.push({ cardNo: card.cardNo, printId: card.printId, qty: entry.qty });
    }
    if (allMatched && resolved.length > 0) return resolved;
  }
  const fallbackResource = pickResourceCard(allCards, preferredPackageCode);
  return fallbackResource
    ? [{ cardNo: fallbackResource.cardNo, printId: fallbackResource.printId, qty: 10 }]
    : [];
}

function capCardsToTwoColors(
  cards: GundamCardPrint[],
  preferredColors: CardColor[]
): GundamCardPrint[] {
  const colorCounts = new Map<CardColor, number>();
  for (const card of cards) {
    if (card.color === 'Colorless') continue;
    colorCounts.set(card.color, (colorCounts.get(card.color) ?? 0) + 1);
  }
  if (colorCounts.size <= 2) return cards;

  const preferredTwo = preferredColors.filter((c) => c !== 'Colorless' && colorCounts.has(c)).slice(0, 2);
  const allowed =
    preferredTwo.length === 2
      ? new Set<CardColor>(preferredTwo)
      : new Set<CardColor>(
          [...colorCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(([color]) => color)
        );
  return cards.filter((c) => c.color === 'Colorless' || allowed.has(c.color));
}

export function buildStarterDeckFromCatalog(
  presetCode: string,
  allCards: GundamCardPrint[]
): SavedDeck {
  const preset = STARTER_PRESETS.find((p) => p.code === presetCode) ?? STARTER_PRESETS[0];
  const { byCardNo: cardByNo } = resolveCardMap(allCards);

  const officialStarter = OFFICIAL_REFERENCE_DECKS.find(
    (d) => d.category === 'starter' && d.setCode === preset.code
  );
  if (officialStarter && officialStarter.mainDeck.length > 0) {
    const exactMain: DeckEntry[] = [];
    let allResolved = true;
    for (const entry of officialStarter.mainDeck) {
      const card = cardByNo.get(entry.cardNo);
      if (!card || !MAIN_DECK_TYPES.has(card.type) || entry.qty <= 0) {
        allResolved = false;
        break;
      }
      exactMain.push({ cardNo: card.cardNo, printId: card.printId, qty: entry.qty });
    }
    if (allResolved) {
      return {
        id: `starter-${preset.code}-${Date.now()}`,
        name: preset.name,
        updatedAt: new Date().toISOString(),
        mainDeck: exactMain,
        resourceDeck: resolveResourceDeckEntries(
          officialStarter.resourceDeck,
          allCards,
          cardByNo,
          preset.code
        ),
      };
    }
  }

  const prefix = `${preset.code}-`;
  const { byCardNo: candidateByNo } = resolveCardMap(
    allCards.filter(
      (card) =>
        MAIN_DECK_TYPES.has(card.type) &&
        (card.cardNo.startsWith(prefix) || card.packageCodes.includes(preset.code))
    )
  );
  const stCards = capCardsToTwoColors([...candidateByNo.values()], preset.colors);

  // shortcut: rarity-weighted copy counts (LR=2, R=3, others=4) with round-robin top-up approximate unshipped starter decklists rather than exact retail ratios; upgrade when official starter decklists for ST05-ST08 and ST10-ST14+ are published and synced into data/decks.json.
  const mainDeck: DeckEntry[] = [];
  let total = 0;

  for (const c of stCards) {
    if (total >= 50) break;
    const qty = c.rarity === 'LR' ? 2 : c.rarity === 'R' ? 3 : 4;
    const add = Math.min(qty, 50 - total);
    if (add > 0) {
      mainDeck.push({ cardNo: c.cardNo, printId: c.printId, qty: add });
      total += add;
    }
  }
  let idx = 0;
  while (total < 50 && mainDeck.length > 0 && idx < mainDeck.length * 4) {
    const entry = mainDeck[idx % mainDeck.length];
    if (entry.qty < 4) {
      entry.qty += 1;
      total += 1;
    }
    idx += 1;
  }

  return {
    id: `starter-${preset.code}-${Date.now()}`,
    name: preset.name,
    updatedAt: new Date().toISOString(),
    mainDeck,
    resourceDeck: resolveResourceDeckEntries([], allCards, cardByNo, preset.code),
  };
}

export function getOfficialReferenceDeckById(deckId: string): OfficialReferenceDeck | undefined {
  return OFFICIAL_REFERENCE_DECKS.find((d) => d.id === deckId);
}

export function buildOfficialReferenceDeckFromCatalog(
  deckId: string,
  allCards: GundamCardPrint[]
): SavedDeck | null {
  const refDeck = getOfficialReferenceDeckById(deckId);
  if (!refDeck) return null;

  const { byCardNo: cardByNo } = resolveCardMap(allCards);
  const mainDeck: DeckEntry[] = [];
  for (const entry of refDeck.mainDeck) {
    const card = cardByNo.get(entry.cardNo);
    if (card && entry.qty > 0) {
      mainDeck.push({ cardNo: card.cardNo, printId: card.printId, qty: entry.qty });
    }
  }

  const summarySuffix = refDeck.summary ? ` ${refDeck.summary}` : '';
  return {
    id: `official-ref-${refDeck.id}-${Date.now()}`,
    name: `[Official Ref] ${refDeck.title}`,
    updatedAt: new Date().toISOString(),
    mainDeck,
    resourceDeck: resolveResourceDeckEntries(
      refDeck.resourceDeck,
      allCards,
      cardByNo,
      refDeck.setCode
    ),
    notes: `Official Reference Deck (${refDeck.format}, ${refDeck.publishedAt}).${summarySuffix} Source: ${refDeck.sourceUrl}`,
  };
}
