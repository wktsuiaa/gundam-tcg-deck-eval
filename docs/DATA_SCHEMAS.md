# Data JSON Schemas Reference

Technical specification for every JSON artifact generated and committed under `data/`. Each schema below is backed by a machine-readable **JSON Schema (Draft 2020-12)** contract under `docs/schemas/` and verified in CI against all real files on disk via `__tests__/data-schemas.test.ts`.

## Artifact Inventory & Pipeline Flow

| File / Directory | Producer | Runtime Consumer | JSON Schema |
| :--- | :--- | :--- | :--- |
| `data/packages.json` | `scripts/sync_catalog.py` | `lib/gundam-db.ts` (`readSplitJsonCatalog`) | [`docs/schemas/packages.schema.json`](./schemas/packages.schema.json) |
| `data/collections/<code>.json` | `scripts/sync_catalog.py` + `scripts/sync_rules.py` | `lib/gundam-db.ts`, `scripts/compile_effects.ts` | [`docs/schemas/collection-shard.schema.json`](./schemas/collection-shard.schema.json) |
| `data/rules.json` | `scripts/sync_rules.py` | `lib/gundam-db.ts` | [`docs/schemas/rules.schema.json`](./schemas/rules.schema.json) |
| `data/decks.json` | `scripts/sync_decks.py` | `lib/deck-engine/deck-io.ts` | [`docs/schemas/decks.schema.json`](./schemas/decks.schema.json) |
| `data/effects/<SET>.json` (**Effect Shards**) | `scripts/compile_effects.ts` (`npm run compile:effects`) | `lib/gundam-db.ts` → `lib/deck-engine.ts`, `lib/sandbox-engine.ts` | [`docs/schemas/effect-shard.schema.json`](./schemas/effect-shard.schema.json) |

All shard filenames are sanitized (`[A-Za-z0-9_-]+`) and path-confined to their respective directories.

---

## 1. Packages Index (`data/packages.json`)

An ordered JSON array of `GundamPackage` records (`26` products as of the latest sync).

| Field | Type | Nullable | Description & Constraints |
| :--- | :--- | :--- | :--- |
| `id` | `string` | No | Numeric upstream package ID (`^[0-9]+$`), e.g. `"619101"`. |
| `name` | `string` | No | Official display title, e.g. `"Newtype Rising [GD01]"`. |
| `code` | `string` | No | Bracketed set code (`"GD01"`, `"ST09"`, `"EB01"`, `"SC01"`) or numeric `id` fallback (`"619701"`, `"619901"`). |
| `category` | `string` | No | Enum: `"Booster Pack"`, `"Starter Deck"`, `"Special / Extra Set"`, `"Promotion"`, `"Basic Cards"`, `"Other Product"`. |
| `cardCount` | `integer` | No | Number of unique `printId` entries belonging to this package (`>= 0`). |

---

## 2. Collection Shards (`data/collections/<code>.json`)

Raw per-package card catalog shards (`26` files, `2,206` total print records across shards; multi-package promos/reprints appear in each package shard they belong to and are deduplicated by `printId` at SQLite/catalog load time).

### Top-Level Object

| Field | Type | Description |
| :--- | :--- | :--- |
| `syncedAt` | `string` | UTC ISO-8601 timestamp (`YYYY-MM-DDTHH:MM:SSZ`) from `sync_catalog.py`. |
| `source` | `string` | Upstream catalog URL (`https://www.gundam-gcg.com/asia-en/cards/`). |
| `package` | `GundamPackage` | Package metadata matching `data/packages.json`. |
| `cards` | `RawCardPrint[]` | Sorted list of card prints in this package. |

### `RawCardPrint` Record

Note: `lib/gundam-db.ts` hydrates an optional runtime-only `compiledEffect` property from `data/effects/` onto `GundamCardPrint`; `compiledEffect` is **never** written into `data/collections/*.json`.

| Field | Type | Nullable | Empirical Notes / Constraints |
| :--- | :--- | :--- | :--- |
| `printId` | `string` | No | Unique print identifier, e.g. `"ST09-001"` or `"ST09-001_p1"`. |
| `cardNo` | `string` | No | Base card number shared across parallel/reprint variants, e.g. `"ST09-001"`. |
| `name` | `string` | No | Card display name. |
| `rarity` | `string` | No | One of `C`, `C+`, `C++`, `U`, `U+`, `R`, `R+`, `LR`, `LR+`, `LR++`, `P`, `P+`, `LKC+`, `LKU+`, `LKR+`. |
| `blockIcon` | `string` | No | Block rotation icon string (e.g. `"1"`). |
| `lv` | `integer \| null` | **Yes** | `null` on Resources, EX Bases, EX Resources, and Tokens (`275` prints). |
| `cost` | `integer \| null` | **Yes** | `null` on Resources, EX Bases, EX Resources, and Tokens (`275` prints). |
| `color` | `string` | No | Enum: `"Blue"`, `"Green"`, `"Red"`, `"Purple"`, `"White"`, `"Colorless"`. |
| `type` | `string` | No | Enum: `"UNIT"`, `"PILOT"`, `"COMMAND"`, `"BASE"`, `"RESOURCE"`, `"EX BASE"`, `"EX RESOURCE"`, `"UNIT TOKEN"`, `"UNIT・TOKEN"`. |
| `effect` | `string` | No | Raw multi-line card prose (or `"-"` / `""` when vanilla). |
| `zones` | `string[]` | No | Deployment zones (`["Space", "Earth"]`, `[]` when `"-"`). |
| `traits` | `string[]` | No | Extracted parenthesized traits, e.g. `["ZAFT", "Minerva Squad"]`. |
| `link` | `string` | No | Raw `[Link]` requirement string, or `""` when none. |
| `apRaw` / `hpRaw` | `string` | No | Raw display string (`"3"`, `"+2"`, `"-"`) preserving `+` sign on Pilots. |
| `ap` / `hp` | `integer \| null` | **Yes** | Parsed integer value, or `null` when `"-"` (`594` `ap` nulls, `432` `hp` nulls). |
| `sourceTitle` | `string` | No | Series title, or `""` when `"-"` (ignored by deck-scoring algorithms). |
| `whereToGet` | `string` | No | Product acquisition label. |
| `imagePath` | `string` | No | Relative upstream artwork path, e.g. `"jp/images/cards/card/ST09-001.webp"`. |
| `isParallel` | `boolean` | No | `true` when `"_" in printId` or `"+" in rarity`. |
| `faqs` | `CardFaq[]` | No | Array of `{ q: string, a: string }` Q&A pairs (merged from detail page + `rules.json`). |
| `packageIds` / `packageNames` / `packageCodes` | `string[]` | No | Parallel arrays listing every package containing this `printId`. |

---

## 3. Official Rules & FAQs (`data/rules.json`)

Single document synced by `scripts/sync_rules.py` containing official deck-construction rules, turn structure, rulebook PDFs, general FAQs (`119` entries), and per-card FAQs (`334` `cardNo` keys).

| Field | Type | Description |
| :--- | :--- | :--- |
| `syncedAt` | `string` | UTC ISO-8601 timestamp. |
| `source` / `faqSource` | `string` | Upstream rules & FAQ index URLs. |
| `deckConstruction` | `object` | `{ mainDeckSize, resourceDeckSize, maxColors, maxCopiesPerCardNo, allowedMainTypes, allowedResourceTypes, startingHandSize, startingShieldCount, turnPhases: { phase, summary }[] }`. |
| `documents` | `RuleDocument[]` | `{ title, url }[]` pointing to official PDF playsheets & comprehensive rules. |
| `sections` | `RuleSection[]` | `{ id, title, category, summary, sourceUrl }[]`. |
| `generalFaqs` | `CardFaq[]` | `{ q, a }[]` for non-card-specific rules rulings. |
| `cardFaqs` | `Record<string, CardFaq[]>` | Map from `cardNo` → `{ q, a }[]`. |
| `banList` | `BanListRules` | Official Banned Cards (`0` copies), Restricted Cards (`maxCopies`), explicit Banned Pairs, and dynamic Banned Pair groups synced from the official Banned/Restricted notice. |

---

## 4. Compiled Effect Shards (`data/effects/<SET>.json`)

Pre-compiled, deterministic **Effect Shards** (`28` files, `1,290` unique `cardNo` entries, `0` diagnostics, `0` banned residual fields) produced by `scripts/compile_effects.ts` from canonical non-parallel card prints via the Chevrotain phrase-level CFG + pure CST lowering pipeline (`lib/cfg-parser.ts`).

For a complete human-readable guide covering every field, enum value, JSON Schema keyword, and worked card walkthrough in `docs/schemas/effect-shard.schema.json`, see [Human Guide to Card Effect JSON](./CARD_EFFECT_JSON_GUIDE.md).

Shards omit volatile timestamps so repeated compiler runs are byte-for-byte idempotent.

### Top-Level Object (`EffectShardFile`)

| Field | Type | Description |
| :--- | :--- | :--- |
| `schemaVersion` | `3` (const) | Schema format version (`3`). |
| `setPrefix` | `string` | `cardNo` prefix (`GD01`..`GD06`, `ST01`..`ST14`, `EB01`, `EXB`, `EXBP`, `EXR`, `EXRP`, `R`, `RP`, `T`, or `MISC`). |
| `cardCount` | `integer` | Exact count of keys in `effects` (`cardCount === Object.keys(effects).length`). |
| `effects` | `Record<string, CompiledCardEffect>` | Map keyed and sorted by `cardNo`. |

### `CompiledCardEffect` Record

| Field | Type | Description |
| :--- | :--- | :--- |
| `cardNo` | `string` | Canonical card number matching its parent key. |
| `sourcePrintId` | `string` | Canonical `printId` chosen for compilation (`!isParallel` preferred, lowest `printId` tiebreak). |
| `name` | `string` | Card name. |
| `type` | `string` | Card type (`UNIT`, `PILOT`, `COMMAND`, `BASE`, etc.). |
| `color` | `CardColor` | `Blue \| Green \| Red \| Purple \| White \| Colorless`. |
| `keywords` | `KeywordAbility[]` | Innate **Keyword Abilities** outside timing headers: `{ name: KeywordName, value: integer \| null }`. |
| `abilities` | `AbilityAst[]` | Ordered AST nodes discriminated by `kind`: `EFFECT_CLAUSE`, `REPLACEMENT_EFFECT`, `CONTINUOUS_MODIFIER`, `CUSTOM_HOOK`, or `DIAGNOSTIC`. (`clauses` was removed in `schemaVersion: 2`.) |
| `synergy` | `CardSynergyProfile` | `{ requires: SynergyNodeKey[], enables: SynergyNodeKey[] }` across 15 Tier 1 (hard engine / exact-timing paired Command Pilot) and Tier 2 (verified setup-to-payoff) channels. |
| `prerequisites` | `EffectPrerequisite[]` | Prose-free discriminated union (`TEAMMATE_FILTER` composite filter with `drawWindow`/`minHits`, `LINK`, or hard `ENGINE` requirement) evaluated via 50-card hypergeometric odds. |
| `effectStyles` | `EffectStyleTag[]` | Pre-compiled system-computed **Effect Styles** (22 styles across 6 folders separating Payoffs from Setup/Self-Cost per `ADR-0008`). |

### `AbilityAst` Variants (`schemaVersion: 3`)

- **`EFFECT_CLAUSE`**: `{ kind, clauseIndex, raw, timings, oncePerTurn, triggerEvent?, pairFilter?, linkRequirement?, cost?, condition?, steps, modalGroup? }`
  - `raw` is strictly for human inspection/debugging and `oncePerTurn` keying — runtime, synergy, and deck logic never inspect `raw`.
  - `timings` spans the 34 trigger/state timings; `linkRequirement` attaches on every `WHEN_LINKED` / `DURING_LINK` clause (including nested `GRANT_CLAUSE` abilities).
  - `condition` uses structured `EffectCondition` variants (`ALL_OF`, `ANY_OF`, `NOT`, `TRASH_COUNT_AT_LEAST`, `SELF_STATE`, `TARGET_STATE`, `BOARD_CARD_COUNT`, etc.; `RAW_CONDITION` is removed).
  - `steps` uses strongly typed `EffectStep` variants (including `CHOOSE_TARGETS`, `PAIR_CARD`, `ACTIVATE_PAIRED_EFFECT`, `CAN_ATTACK_DEPLOY_TURN`, `LOOK_TOP` with `pickedDestination`/`lookOptional`/`pickOptional`/`deckOwner`, and `DEPLOY_TOKEN` with `keywords`/`tokenOptions`/`cloneTarget`; `REVEAL_TOP` and `PAIR_FROM_HAND` were removed in `schemaVersion: 3`).
- **`REPLACEMENT_EFFECT`**: `{ kind, clauseIndex, raw, scope, intercepts, subject, interceptedTarget?, sourceFilter?, pairFilter?, oncePerTurn?, condition?, optional, duration?, steps?, outcome, maxPerEventInstance: 1 }`
  - Structured `outcome` (`{ kind: 'PREVENT_DAMAGE' | 'REST_OTHER' | 'PREVENT_DESTROY' | 'PREVENT_MOVE', damageType?, target?, steps? }`; `replacementSummary` removed).
- **`CONTINUOUS_MODIFIER`**: `{ kind, clauseIndex, raw, layer: 2 | 3 | 4, activeIn, requiresPair?, requiresLink?, pairFilter?, oncePerTurn?, condition?, duration?, modifier }`
  - Typed `modifier` discriminated by `type`: `MODIFY_STAT`, `COST_REDUCTION`, `GRANT_KEYWORD`, `GRANT_TRAIT`, `NAME_ALIAS`, `GRANT_PILOT_MODE`, `PROHIBITION`, `ALLOW_ATTACK_ACTIVE`, `CAN_ATTACK_DEPLOY_TURN`, `FREEZE_AURA`, `RESTRICTION`, `REDIRECT_ATTACK_TARGET`.
- **`CUSTOM_HOOK`**: `{ kind, clauseIndex, hookId, version, raw, timings, cost?, steps, prerequisites }` for versioned 1-of exceptions in `CUSTOM_HOOK_REGISTRY` (e.g., `ST01-015#2`).
- **`DIAGNOSTIC`**: Explicit `LEX_ERROR` / `PARSE_ERROR` / `NO_LOWERING` / `UNPARSED_RESIDUAL` marker (`0` across committed shards).

---

## 5. Official Reference Decks (`data/decks.json`)

Deterministic static index of official prebuilt and proposed decklists scraped offline by `scripts/sync_decks.py` from `https://www.gundam-gcg.com/en/decks/` and enriched against local `data/collections/*.json` (`58` extracted lists from `53` official deck pages as of the latest sync: `6` `starter` and `52` `official-proposed`; `43` `standard`, `14` `team-battle`, and `1` `battle-royale`).

These entries are **reference builds only**: they remain separate from competitive matchup archetypes (`META_ARCHETYPES`) and are not required to pass current tournament **Deck Legality** (**Banned Card**, **Restricted Card**, or **Banned Pair** rules), because older or multiplayer official lists may include rotated or restricted cards.

### Top-Level Object

| Field | Type | Description |
| :--- | :--- | :--- |
| `syncedAt` | `string` | UTC ISO-8601 timestamp (`YYYY-MM-DDTHH:MM:SSZ`) from `sync_decks.py`. |
| `source` | `string` | Upstream official decks index URL (`https://www.gundam-gcg.com/en/decks/`). |
| `decks` | `OfficialDeck[]` | Deterministic list of extracted decks sorted by numeric deck ID ascending, then sub-deck index ascending (`minItems: 1`). |

### `OfficialDeck` Record

| Field | Type | Required | Description & Constraints |
| :--- | :--- | :--- | :--- |
| `id` | `string` | Yes | Unique lowercase slug identifier (`^[a-z0-9]+(?:-[a-z0-9]+)*$`), e.g. `"deck-004"` or `"deck-041-1"`. |
| `slug` | `string` | Yes | Unique URL/preset slug matching `id`. |
| `title` | `string` | Yes | Display title of the deck (or sub-deck title for multi-list pages). |
| `publishedAt` | `string` | Yes | Publication date normalized to ISO `YYYY-MM-DD`. |
| `format` | `DeckFormat` | Yes | Enum: `"standard"`, `"team-battle"`, or `"battle-royale"`. |
| `category` | `DeckCategory` | Yes | Enum: `"starter"` or `"official-proposed"`. |
| `setCode` | `string` | No | Optional primary set/product code (`^[A-Z]+\d+$`), e.g. `"ST01"`, `"ST09"`, `"GD06"`. Omitted when no set code applies. |
| `summary` | `string` | Yes | Non-empty overview text from the index lead (falling back to the detail page `#keyCard` summary or deck title). |
| `colors` | `DeckColor[]` | Yes | Sorted unique non-`Colorless` Main Deck colors (`minItems: 1`), enum: `"Blue"`, `"Green"`, `"Red"`, `"Purple"`, `"White"`. |
| `sourceUrl` | `string` | Yes | Direct `https://` URL to the official deck detail page. |
| `mainDeck` | `DeckCardEntry[]` | Yes | Non-empty list of `{ cardNo, qty }` entries sorted by canonical `cardNo`. Every `format: "standard"` deck totals exactly `50` copies. |
| `resourceDeck` | `DeckCardEntry[]` | Yes | Sorted list of `{ cardNo, qty }` `RESOURCE` card entries (may be `[]` when the upstream decklist omits resources). |

### `DeckCardEntry` Record

| Field | Type | Description & Constraints |
| :--- | :--- | :--- |
| `cardNo` | `string` | Canonical base card number (parallel `_p*` suffixes stripped) matching a card in `data/collections/*.json`. |
| `qty` | `integer` | Positive copy count (`>= 1`). Duplicate `cardNo` rows on a source page are summed into a single entry. |

### Format, Category & Multi-List 2v2 Team Battle Handling

- **Format classification**:
  - `"battle-royale"` when `"battle royale"` appears in the deck title (e.g., `deck-034`).
  - `"team-battle"` when `"team battle"` appears in the deck title (e.g., `deck-022`–`deck-025`) or when a single page publishes multiple teammate lists.
  - `"standard"` otherwise.
- **Category classification**:
  - `"starter"` when `format === "standard"` and 100% of `mainDeck` card numbers belong to a single `ST*` Starter Deck package (currently `ST01`–`ST04` and both `ST09` starter configurations); `setCode` is set to that `ST*` package code.
  - `"official-proposed"` for all other official website lists; `setCode` is extracted from a leading title code (`ST*`, `GD*`, `EB*`, `SC*`) when present and omitted otherwise.
- **Multi-list 2v2 Team Battle pages**:
  - Official 2v2 Team Battle articles that contain two `<ul class="useCardsList">` blocks on one page (such as `deck-035.php` and `deck-041.php`–`deck-044.php`) are split into separate `OfficialDeck` entries with deterministic suffixed IDs and slugs (`deck-041-1`, `deck-041-2`, etc.), `format: "team-battle"`, and the exact parent `sourceUrl`.
  - Sub-deck titles are extracted from parenthetical `<h3>` list headings (e.g., `List of Used Cards (Blue-White Strike Freedom)`) when present, or by splitting a combined `"A and B"` page title across the lists (e.g., `deck-035.php`), falling back to `<title> (Deck N)`.


