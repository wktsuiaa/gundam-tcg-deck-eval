import fs from 'node:fs/promises';
import path from 'node:path';
import type { CatalogPayload } from '@/types/gundam';
import { EFFECT_SCHEMA_VERSION } from '@/lib/effect-parser';
import { DATA_DIR, DB_FILE, getDb, isDataDirectoryWritable, type SqliteDatabase } from './connection';
import { buildCatalogPayloadFromShards, getLatestShardMtimeMs, readCompiledEffectsFromShards, readSplitJsonCatalog } from './shards';
import { readCatalogFromSqlite, readEffectSchemaVersionFromSqlite, writeCatalogToSqlite } from './sqlite-catalog';

export async function ensureHydratedCatalogFromDb(
  dbPath = DB_FILE,
  options?: { db?: SqliteDatabase; dataDir?: string }
): Promise<CatalogPayload> {
  const dataDir = options?.dataDir ?? DATA_DIR;
  if (!options?.db) {
    const targetDir = path.dirname(dbPath);
    if (!isDataDirectoryWritable(targetDir)) {
      return buildCatalogPayloadFromShards(dataDir);
    }
  }

  try {
    const db = options?.db ?? getDb(dbPath);
    let dbMtime = 0;
    try {
      const st = await fs.stat(dbPath);
      dbMtime = st.mtimeMs;
    } catch {
      dbMtime = 0;
    }

    const shardMtime = await getLatestShardMtimeMs(dataDir);
    const effectsCountRow = db.prepare('SELECT COUNT(*) as cnt FROM card_effects').get() as { cnt: number } | null | undefined;
    const cachedSchemaVersion = readEffectSchemaVersionFromSqlite(db);
    const existing = readCatalogFromSqlite(db);

    if (
      existing &&
      existing.cards.length > 0 &&
      (effectsCountRow?.cnt ?? 0) > 0 &&
      cachedSchemaVersion === EFFECT_SCHEMA_VERSION &&
      dbMtime >= shardMtime
    ) {
      return existing;
    }

    const [split, effectsByCardNo] = await Promise.all([
      readSplitJsonCatalog(dataDir),
      readCompiledEffectsFromShards(dataDir),
    ]);
    if (split.cards.length > 0) {
      writeCatalogToSqlite(
        db,
        split.packages,
        split.cards,
        split.syncedAt,
        split.source,
        split.rules,
        effectsByCardNo
      );
    }

    return (
      readCatalogFromSqlite(db) ?? {
        syncedAt: split.syncedAt,
        source: split.source,
        totalPrints: split.cards.length,
        packages: split.packages,
        cards: split.cards.map((c) => {
          const compiledEffect = effectsByCardNo.get(c.cardNo);
          return compiledEffect ? { ...c, compiledEffect } : c;
        }),
        rules: split.rules,
      }
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes('schemaVersion')) {
      throw err;
    }
    console.warn('SQLite unavailable or read-only, serving catalog directly from JSON shards:', err);
    return buildCatalogPayloadFromShards(dataDir);
  }
}
