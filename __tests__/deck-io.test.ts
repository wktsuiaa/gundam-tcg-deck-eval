import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  GundamCardPrint,
  GundamPackage,
  OfficialDecksPayload,
  OfficialReferenceDeck,
} from '@/types/gundam';
import {
  META_ARCHETYPES,
  OFFICIAL_REFERENCE_DECKS,
  STARTER_PRESETS,
  buildOfficialReferenceDeckFromCatalog,
  buildStarterDeckFromCatalog,
  deriveStarterPresetsFromPackages,
  getOfficialReferenceDeckById,
  resolveCardMap,
} from '@/lib/deck-engine';

function loadFullCatalog(): GundamCardPrint[] {
  const dir = path.join(process.cwd(), 'data/collections');
  const cards: GundamCardPrint[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8')) as {
      cards: GundamCardPrint[];
    };
    cards.push(...raw.cards);
  }
  return cards;
}

function loadCollectionShard(code: string): GundamCardPrint[] {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), `data/collections/${code}.json`), 'utf-8')
  ) as { cards: GundamCardPrint[] };
  return raw.cards;
}

function loadOfficialDecksJson(): OfficialDecksPayload {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data/decks.json'), 'utf-8')
  ) as OfficialDecksPayload;
}

function sumQty(entries: { qty: number }[]): number {
  return entries.reduce((sum, entry) => sum + entry.qty, 0);
}

describe('STARTER_PRESETS & dynamic ST* derivation', () => {
  it('covers all curated ST01–ST14 Starter Decks in ascending numeric order with accurate names and colors', () => {
    const expectedCuratedCodes = Array.from(
      { length: 14 },
      (_, i) => `ST${String(i + 1).padStart(2, '0')}`
    );
    const actualCodes = STARTER_PRESETS.map((p) => p.code);

    for (const code of expectedCuratedCodes) {
      expect(actualCodes, `Missing starter preset ${code}`).toContain(code);
    }

    const numericCodes = actualCodes.map((code) => {
      expect(code).toMatch(/^ST\d+$/);
      return Number(code.slice(2));
    });
    for (let i = 1; i < numericCodes.length; i += 1) {
      expect(numericCodes[i]).toBeGreaterThan(numericCodes[i - 1]);
    }

    const byCode = new Map(STARTER_PRESETS.map((p) => [p.code, p]));
    expect(byCode.get('ST01')?.name).toBe('ST01 Heroic Beginnings');
    expect(byCode.get('ST06')?.name).toBe('ST06 Clan Unity');
    expect(byCode.get('ST06')?.colors).toEqual(['Red', 'Green']);
    expect(byCode.get('ST09')?.name).toBe('ST09 Destiny Ignition');
    expect(byCode.get('ST09')?.colors).toEqual(['Purple', 'White']);
    expect(byCode.get('ST14')?.name).toBe('ST14 Heavy Dominion');
    expect(byCode.get('ST14')?.colors).toEqual(['White', 'Green']);

    for (const code of expectedCuratedCodes) {
      const preset = byCode.get(code)!;
      expect(preset.name.startsWith(`${code} `)).toBe(true);
      expect(preset.colors).toHaveLength(2);
      expect(preset.subtitle.trim().length).toBeGreaterThan(0);
    }

    for (const preset of STARTER_PRESETS) {
      expect(preset.name.trim().length).toBeGreaterThan(0);
      expect(preset.subtitle.trim().length).toBeGreaterThan(0);
    }
  });

  it('derives future ST15+ presets dynamically in numeric order with sensible fallback metadata', () => {
    const packages: GundamPackage[] = [
      { id: '619101', name: 'Newtype Rising [GD01]', code: 'GD01', category: 'Booster Pack', cardCount: 179 },
      { id: '619015', name: 'Orbital Vanguard [ST15]', code: 'ST15', category: 'Starter Deck', cardCount: 32 },
      { id: '619002', name: 'Wings of Advance [ST02]', code: 'ST02', category: 'Starter Deck', cardCount: 34 },
      { id: '619016', name: 'Colony Drop [ST16]', code: 'ST16', category: 'Starter Deck', cardCount: 32 },
    ];
    const mockOfficialDecks: OfficialReferenceDeck[] = [
      {
        id: 'deck-999',
        slug: 'deck-999',
        title: 'ST15 Orbital Vanguard Starter',
        publishedAt: '2027-01-01',
        format: 'standard',
        category: 'starter',
        setCode: 'ST15',
        summary: 'Sample future starter deck.',
        colors: ['Blue', 'Red'],
        sourceUrl: 'https://www.gundam-gcg.com/en/decks/deck-999.php',
        mainDeck: [],
        resourceDeck: [],
      },
    ];

    const derived = deriveStarterPresetsFromPackages(packages, mockOfficialDecks);
    expect(derived.map((p) => p.code)).toEqual(['ST02', 'ST15', 'ST16']);
    expect(derived[1]).toEqual({
      code: 'ST15',
      name: 'ST15 Orbital Vanguard',
      colors: ['Blue', 'Red'],
      subtitle: 'ST15 Orbital Vanguard Starter',
    });
    expect(derived[2]).toEqual({
      code: 'ST16',
      name: 'ST16 Colony Drop',
      colors: [],
      subtitle: 'Starter Deck Preset',
    });
  });
});

describe('buildStarterDeckFromCatalog', () => {
  const fullCatalog = loadFullCatalog();
  const decksPayload = loadOfficialDecksJson();
  const { byPrintId } = resolveCardMap(fullCatalog);

  it('uses exact official starter decklists from data/decks.json for ST01–ST04 and canonical ST09', () => {
    const expectedOfficialBySet: Record<string, string> = {
      ST01: 'deck-004',
      ST02: 'deck-005',
      ST03: 'deck-006',
      ST04: 'deck-007',
      ST09: 'deck-026',
    };

    for (const [setCode, expectedDeckId] of Object.entries(expectedOfficialBySet)) {
      const official = decksPayload.decks.find((d) => d.id === expectedDeckId);
      expect(official).toBeDefined();

      const built = buildStarterDeckFromCatalog(setCode, fullCatalog);
      expect(built.name).toContain(setCode);
      expect(sumQty(built.mainDeck)).toBe(50);
      expect(sumQty(built.resourceDeck)).toBe(10);
      expect(built.mainDeck.map((e) => ({ cardNo: e.cardNo, qty: e.qty }))).toEqual(
        official!.mainDeck
      );

      for (const entry of built.mainDeck) {
        const print = byPrintId.get(entry.printId);
        expect(print).toBeDefined();
        expect(print!.isParallel).toBe(false);
      }
    }
  });

  it('falls back cleanly to a 50-card package heuristic for ST05–ST08 and ST10–ST14 including package reprints', () => {
    const heuristicSets = ['ST05', 'ST06', 'ST07', 'ST08', 'ST10', 'ST11', 'ST12', 'ST13', 'ST14'];

    for (const setCode of heuristicSets) {
      const built = buildStarterDeckFromCatalog(setCode, fullCatalog);
      expect(sumQty(built.mainDeck)).toBe(50);
      expect(sumQty(built.resourceDeck)).toBe(10);

      const colors = new Set<string>();
      for (const entry of built.mainDeck) {
        expect(entry.qty).toBeGreaterThanOrEqual(1);
        expect(entry.qty).toBeLessThanOrEqual(4);
        const print = byPrintId.get(entry.printId);
        expect(print).toBeDefined();
        expect(
          print!.cardNo.startsWith(`${setCode}-`) || print!.packageCodes.includes(setCode)
        ).toBe(true);
        const hasNonParallelInPackage = fullCatalog.some(
          (c) =>
            c.cardNo === entry.cardNo &&
            !c.isParallel &&
            (c.cardNo.startsWith(`${setCode}-`) || c.packageCodes.includes(setCode))
        );
        if (hasNonParallelInPackage) {
          expect(print!.isParallel).toBe(false);
        }
        if (print!.color !== 'Colorless') colors.add(print!.color);
      }
      expect(colors.size).toBeLessThanOrEqual(2);
    }

    // ST05–ST08 each contain 1 package reprint card (e.g., ST01-014_p4 in ST05) included via packageCodes
    const st05 = buildStarterDeckFromCatalog('ST05', fullCatalog);
    expect(st05.mainDeck.some((e) => e.cardNo === 'ST01-014')).toBe(true);
    expect(
      st05.mainDeck.every((e) => {
        const card = byPrintId.get(e.printId)!;
        return card.cardNo.startsWith('ST05-') || card.packageCodes.includes('ST05');
      })
    ).toBe(true);
  });

  it('prefers a RESOURCE card from the starter package when present (ST09, ST10) and falls back cleanly', () => {
    const st09 = buildStarterDeckFromCatalog('ST09', fullCatalog);
    const st09Res = byPrintId.get(st09.resourceDeck[0].printId);
    expect(st09Res?.type).toBe('RESOURCE');
    expect(
      st09Res?.packageCodes.includes('ST09') || st09Res?.cardNo.startsWith('ST09-')
    ).toBe(true);

    const st10 = buildStarterDeckFromCatalog('ST10', fullCatalog);
    const st10Res = byPrintId.get(st10.resourceDeck[0].printId);
    expect(st10Res?.type).toBe('RESOURCE');
    expect(
      st10Res?.packageCodes.includes('ST10') || st10Res?.cardNo.startsWith('ST10-')
    ).toBe(true);
  });

  it('handles single-shard subsets gracefully (ST01, ST05, ST09)', () => {
    const st01Only = loadCollectionShard('ST01');
    const builtSt01 = buildStarterDeckFromCatalog('ST01', st01Only);
    expect(sumQty(builtSt01.mainDeck)).toBe(50);
    expect(builtSt01.resourceDeck).toEqual([]);

    const st05Only = loadCollectionShard('ST05');
    const builtSt05 = buildStarterDeckFromCatalog('ST05', st05Only);
    expect(sumQty(builtSt05.mainDeck)).toBe(50);
    expect(builtSt05.resourceDeck).toEqual([]);

    const st09Only = loadCollectionShard('ST09');
    const builtSt09 = buildStarterDeckFromCatalog('ST09', st09Only);
    expect(builtSt09.mainDeck.length).toBeGreaterThan(0);
    const st09OnlyById = new Map(st09Only.map((c) => [c.printId, c]));
    const st09Colors = new Set(
      builtSt09.mainDeck
        .map((e) => st09OnlyById.get(e.printId)?.color)
        .filter((c): c is NonNullable<typeof c> => Boolean(c) && c !== 'Colorless')
    );
    expect(st09Colors.size).toBeLessThanOrEqual(2);
    expect(sumQty(builtSt09.resourceDeck)).toBe(10);
  });
});

describe('OFFICIAL_REFERENCE_DECKS & buildOfficialReferenceDeckFromCatalog', () => {
  const fullCatalog = loadFullCatalog();
  const decksPayload = loadOfficialDecksJson();
  const { byPrintId } = resolveCardMap(fullCatalog);

  it('exposes all ingested official reference decks (>= 58) and looks up by ID cleanly', () => {
    expect(OFFICIAL_REFERENCE_DECKS.length).toBeGreaterThanOrEqual(58);
    expect(OFFICIAL_REFERENCE_DECKS.length).toBe(decksPayload.decks.length);

    expect(getOfficialReferenceDeckById('deck-001')?.title).toBe('Blue/White Midrange Deck');
    expect(getOfficialReferenceDeckById('deck-041-1')?.format).toBe('team-battle');
    expect(getOfficialReferenceDeckById('deck-does-not-exist')).toBeUndefined();
  });

  it('hydrates all ingested official reference decks cleanly and returns null for unknown IDs', () => {
    expect(buildOfficialReferenceDeckFromCatalog('unknown-deck-id', fullCatalog)).toBeNull();

    for (const refDeck of OFFICIAL_REFERENCE_DECKS) {
      const hydrated = buildOfficialReferenceDeckFromCatalog(refDeck.id, fullCatalog);
      expect(hydrated).not.toBeNull();
      const expectedMainCount = sumQty(refDeck.mainDeck);
      expect(expectedMainCount).toBeGreaterThan(0);
      expect(sumQty(hydrated!.mainDeck)).toBe(expectedMainCount);
      if (refDeck.format === 'standard') {
        expect(sumQty(hydrated!.mainDeck)).toBe(50);
      }
      expect(sumQty(hydrated!.resourceDeck)).toBe(10);
      expect(hydrated!.mainDeck.map((e) => ({ cardNo: e.cardNo, qty: e.qty }))).toEqual(
        refDeck.mainDeck
      );
      expect(hydrated!.name).toContain('Official Ref');
      expect(hydrated!.notes).toContain('Official Reference Deck');

      for (const entry of hydrated!.mainDeck) {
        const print = byPrintId.get(entry.printId);
        expect(print).toBeDefined();
        expect(print!.isParallel).toBe(false);
      }
      const resPrint = byPrintId.get(hydrated!.resourceDeck[0].printId);
      expect(resPrint?.type).toBe('RESOURCE');
    }
  });

  it('keeps Official Reference Decks strictly separate from META_ARCHETYPES', () => {
    const officialTitles = new Set(OFFICIAL_REFERENCE_DECKS.map((d) => d.title));
    const officialIds = new Set(OFFICIAL_REFERENCE_DECKS.map((d) => d.id));
    expect(META_ARCHETYPES.length).toBe(6);
    for (const archetype of META_ARCHETYPES) {
      expect(officialTitles.has(archetype.name)).toBe(false);
      expect(officialIds.has(archetype.name)).toBe(false);
    }
  });
});
