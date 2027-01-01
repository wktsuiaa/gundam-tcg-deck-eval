// Dumps deck-evaluation output for all available Starter Decks, curated Official Reference Decks, and a generated deck, for before/after diffs.
// Usage: JITI_ALIAS="{\"@\":\"$PWD\"}" npx jiti scripts/eval_snapshot.ts > out.json
import fs from 'node:fs';
import path from 'node:path';
import type { DeckAnalysis, GundamCardPrint } from '@/types/gundam';
import type { CompiledCardEffect, EffectShardFile } from '@/lib/effect-parser';
import {
  analyzeDeck,
  buildOfficialReferenceDeckFromCatalog,
  buildStarterDeckFromCatalog,
  DEFAULT_BLUEPRINT,
  generateStrategyDeck,
  OFFICIAL_REFERENCE_DECKS,
  resolveCardMap,
  STARTER_PRESETS,
} from '@/lib/deck-engine';

const CURATED_REFERENCE_DECK_IDS = [
  'deck-008', // GD01 Blue/White
  'deck-013', // GD02 Green/Red
  'deck-015', // GD02 Blue/Red
  'deck-019', // GD03 Blue/Green
  'deck-028', // ST09xGD04 Purple/Red
  'deck-031', // GD04 Purple/White
  'deck-049', // GD06 Green/White
  'deck-050', // GD06 Red/White
] as const;

function toSnapshotEntry(a: DeckAnalysis) {
  return {
    hexagon: a.hexagon,
    pacing: a.pacing,
    styles: a.styles,
    tacticalProfile: a.tacticalProfile.map((m) => [m.tag, m.matchPct]),
    health: { dead: a.health.deadCardCount, shaky: a.health.shakyCardCount },
    strengths: a.strengths,
    weaknesses: a.weaknesses,
    matchups: a.matchups.map((m) => [m.opponentName, m.difficultyScore, m.verdict]),
  };
}

const dataDir = path.join(process.cwd(), 'data');
const effects = new Map<string, CompiledCardEffect>();
const effectsDir = path.join(dataDir, 'effects');
for (const f of fs.readdirSync(effectsDir).filter((x) => x.endsWith('.json')).sort()) {
  const shard = JSON.parse(fs.readFileSync(path.join(effectsDir, f), 'utf8')) as EffectShardFile;
  for (const [no, eff] of Object.entries(shard.effects ?? {})) effects.set(no, eff);
}
const cards: GundamCardPrint[] = [];
const colDir = path.join(dataDir, 'collections');
for (const f of fs.readdirSync(colDir).filter((x) => x.endsWith('.json')).sort()) {
  const raw = JSON.parse(fs.readFileSync(path.join(colDir, f), 'utf8'));
  for (const c of raw.cards ?? []) cards.push({ ...c, compiledEffect: effects.get(c.cardNo) });
}
const { byPrintId, byCardNo } = resolveCardMap(cards);

const out: Record<string, unknown> = {};
for (const p of STARTER_PRESETS) {
  const deck = buildStarterDeckFromCatalog(p.code, cards);
  const a = analyzeDeck(deck, byPrintId, byCardNo);
  out[p.code] = toSnapshotEntry(a);
}

const standardOfficialProposedById = new Map(
  OFFICIAL_REFERENCE_DECKS.filter(
    (d) => d.format === 'standard' && d.category === 'official-proposed'
  ).map((d) => [d.id, d])
);
const referenceDecks: Record<string, ReturnType<typeof toSnapshotEntry>> = {};
for (const id of CURATED_REFERENCE_DECK_IDS) {
  const ref = standardOfficialProposedById.get(id);
  if (!ref) {
    throw new Error(`Missing curated standard official-proposed deck: ${id}`);
  }
  const deck = buildOfficialReferenceDeckFromCatalog(ref.id, cards);
  if (!deck) {
    throw new Error(`Failed to hydrate Official Reference Deck: ${ref.id}`);
  }
  const a = analyzeDeck(deck, byPrintId, byCardNo);
  referenceDecks[ref.id] = toSnapshotEntry(a);
}
out.referenceDecks = referenceDecks;

const gen = generateStrategyDeck(cards, DEFAULT_BLUEPRINT);
out.generated = { cards: gen.mainDeck.map((e) => `${e.cardNo}x${e.qty}`).sort() };
console.log(JSON.stringify(out, null, 1));
