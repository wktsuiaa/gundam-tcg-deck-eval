import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EFFECT_SCHEMA_VERSION_META_KEY,
  ensureHydratedCatalogFromDb,
  getDb,
  readCompiledEffectsFromShards,
  readSplitJsonCatalog,
  resolveSafeCollectionPath,
  type SqliteDatabase,
} from '@/lib/gundam-db';

describe('Split Collection Shards & SQLite DB Hydration', () => {
  it('loads all packages and deduplicated cards from data/collections/*.json into SQLite', async () => {
    const split = await readSplitJsonCatalog();

    expect(split.packages.length).toBeGreaterThanOrEqual(20);
    expect(split.cards.length).toBeGreaterThan(1500);

    // Ensure printIds are deduplicated across shards
    const ids = new Set(split.cards.map((c) => c.printId));
    expect(ids.size).toBe(split.cards.length);

    // Ensure hydration returns a populated CatalogPayload with synced RulesPayload
    const db = getDb();
    expect(db).toBeTruthy();

    const catalog = await ensureHydratedCatalogFromDb();
    expect(catalog.totalPrints).toBe(split.cards.length);
    expect(catalog.packages.length).toBe(split.packages.length);
    expect(catalog.rules?.deckConstruction.mainDeckSize).toBe(50);
    expect(catalog.rules?.deckConstruction.resourceDeckSize).toBe(10);
    expect(catalog.cards.every((c) => Boolean(c.compiledEffect))).toBe(true);
  });

  it('sanitizes collection shard paths safely inside data/collections/', () => {
    const safe = resolveSafeCollectionPath('../../etc/passwd');
    expect(path.dirname(safe).endsWith(`${path.sep}data${path.sep}collections`)).toBe(true);
    expect(path.basename(safe)).toBe('______etc_passwd.json');
  });

  it('falls back to split JSON shards when the SQLite path is read-only or unwritable', async () => {
    const split = await readSplitJsonCatalog();
    // Point dbPath inside an existing regular file so directory creation / SQLite open fails like a read-only FS
    const unwritableDbPath = path.resolve(process.cwd(), 'package.json', 'gundam.db');
    const catalog = await ensureHydratedCatalogFromDb(unwritableDbPath);

    expect(catalog.totalPrints).toBe(split.cards.length);
    expect(catalog.packages.length).toBe(split.packages.length);
    expect(catalog.rules?.deckConstruction.mainDeckSize).toBe(50);
    expect(catalog.cards.every((c) => Boolean(c.compiledEffect))).toBe(true);
  });

  it('throws on Effect Shards with wrong schemaVersion', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gundam-v2-shard-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'effects'), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, 'effects', 'ST01.json'),
        JSON.stringify({ schemaVersion: 2, setPrefix: 'ST01', cardCount: 0, effects: {} }),
        'utf8'
      );
      await expect(readCompiledEffectsFromShards(tmpDir)).rejects.toThrow(/schemaVersion/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('invalidates cached SQLite rows when effectSchemaVersion is stale or missing and reuses cache once current', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gundam-sqlite-ver-'));
    const tmpDbPath = path.join(tmpDir, 'gundam.db');
    try {
      await fs.writeFile(tmpDbPath, '', 'utf8');
      const future = new Date(Date.now() + 60_000);
      await fs.utimes(tmpDbPath, future, future);

      const createStub = (initialVersion: string | null) => {
        const meta = new Map<string, string>();
        if (initialVersion !== null) meta.set(EFFECT_SCHEMA_VERSION_META_KEY, initialVersion);
        let writeCount = 0;
        const db: SqliteDatabase = {
          pragma: () => {},
          exec: () => {},
          transaction: (fn) => {
            return ((...args: never[]) => {
              writeCount += 1;
              return fn(...args);
            }) as typeof fn;
          },
          prepare: (sql) => {
            if (sql.includes('SELECT COUNT(*) as cnt FROM card_effects')) {
              return { get: () => ({ cnt: 1 }), all: () => [], run: () => ({ changes: 0 }) };
            }
            if (sql.includes('SELECT COUNT(*) as cnt FROM cards')) {
              return { get: () => ({ cnt: 1 }), all: () => [], run: () => ({ changes: 0 }) };
            }
            if (sql.includes('SELECT value FROM catalog_meta WHERE key = ?')) {
              return {
                get: (key: unknown) => {
                  const val = meta.get(String(key));
                  return val !== undefined ? { value: val } : null;
                },
                all: () => [],
                run: () => ({ changes: 0 }),
              };
            }
            if (sql.includes('INSERT INTO catalog_meta')) {
              return {
                get: () => null,
                all: () => [],
                run: (key: unknown, value: unknown) => {
                  meta.set(String(key), String(value));
                  return { changes: 1 };
                },
              };
            }
            if (sql.includes('SELECT * FROM cards')) {
              return {
                get: () => null,
                all: () => [
                  {
                    print_id: 'ST01-001',
                    card_no: 'ST01-001',
                    name: 'Cached Card',
                    rarity: 'C',
                    block_icon: '1',
                    lv: 1,
                    cost: 1,
                    color: 'Blue',
                    type: 'UNIT',
                    effect: '',
                    zones_json: '[]',
                    traits_json: '[]',
                    link: '',
                    ap_raw: '2',
                    hp_raw: '2',
                    ap: 2,
                    hp: 2,
                    source_title: '',
                    where_to_get: '',
                    image_path: '',
                    is_parallel: 0,
                    faqs_json: '[]',
                  },
                ],
                run: () => ({ changes: 0 }),
              };
            }
            if (sql.includes('SELECT key, value FROM catalog_meta')) {
              return {
                get: () => null,
                all: () => [...meta.entries()].map(([key, value]) => ({ key, value })),
                run: () => ({ changes: 0 }),
              };
            }
            return { get: () => null, all: () => [], run: () => ({ changes: 0 }) };
          },
        };
        return { db, meta, getWriteCount: () => writeCount };
      };

      const stale = createStub('2');
      await ensureHydratedCatalogFromDb(tmpDbPath, { db: stale.db });
      expect(stale.getWriteCount()).toBe(1);
      expect(stale.meta.get(EFFECT_SCHEMA_VERSION_META_KEY)).toBe('3');
      await ensureHydratedCatalogFromDb(tmpDbPath, { db: stale.db });
      expect(stale.getWriteCount()).toBe(1);

      const missing = createStub(null);
      await ensureHydratedCatalogFromDb(tmpDbPath, { db: missing.db });
      expect(missing.getWriteCount()).toBe(1);
      expect(missing.meta.get(EFFECT_SCHEMA_VERSION_META_KEY)).toBe('3');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
