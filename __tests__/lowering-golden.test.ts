import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GundamCardPrint } from '@/types/gundam';
import { compileCardEffect, type CompiledCardEffect } from '@/lib/effect-parser';

interface GoldenCardEntry {
  cardNo: string;
  family: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  rationale: string;
  expected: CompiledCardEffect;
}

interface GoldenFixtureFile {
  schemaVersion: number;
  cards: GoldenCardEntry[];
}

function loadCanonicalCorpus(): Map<string, GundamCardPrint> {
  const dir = path.join(process.cwd(), 'data', 'collections');
  const byCardNo = new Map<string, GundamCardPrint>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
      cards?: GundamCardPrint[];
    };
    for (const card of raw.cards ?? []) {
      const prev = byCardNo.get(card.cardNo);
      if (!prev || (prev.isParallel && !card.isParallel)) {
        byCardNo.set(card.cardNo, card);
      }
    }
  }
  return byCardNo;
}

describe('ADR-0007 Gate 3a: Golden CompiledCardEffect Fixture Suite (48 Cards Across All 8 Mismatch Families)', () => {
  const corpus = loadCanonicalCorpus();
  const fixture = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'lowering-golden', 'golden-cards.json'), 'utf8')
  ) as GoldenFixtureFile;

  it('locks >= 45 unique canonical cards spanning all 8 semantic mismatch families at schemaVersion 3', () => {
    expect(fixture.schemaVersion).toBe(3);
    expect(fixture.cards.length).toBeGreaterThanOrEqual(45);

    const seen = new Set<string>();
    const familiesCovered = new Set<number>();
    for (const entry of fixture.cards) {
      expect(seen.has(entry.cardNo), `Duplicate golden card ${entry.cardNo}`).toBe(false);
      seen.add(entry.cardNo);
      familiesCovered.add(entry.family);
      expect(corpus.has(entry.cardNo), `Unknown corpus card ${entry.cardNo}`).toBe(true);
    }

    expect([...familiesCovered].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  for (const entry of fixture.cards) {
    it(`[Family ${entry.family}] ${entry.cardNo} (${entry.expected.name}): ${entry.rationale}`, () => {
      const card = corpus.get(entry.cardNo);
      expect(card, `Missing card ${entry.cardNo} in data/collections`).toBeDefined();
      expect(compileCardEffect(card!)).toEqual(entry.expected);
    });
  }
});
