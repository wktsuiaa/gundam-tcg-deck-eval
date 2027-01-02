# Card Effect Parsing, Trigger Resolution, and Link Modeling

This guide explains how raw Gundam Card Game prose flows from `data/collections/*.json` through the offline compiler (`lib/effect-parser.ts` → `data/effects/*.json`) and into deck analysis (`lib/deck-engine.ts`) and live match execution (`lib/sandbox-engine.ts`), using the domain terms in [`GLOSSARY.md`](../GLOSSARY.md).

---

## 1. End-to-End Pipeline

```text
data/collections/*.json (raw prints: 26 files, 2,258 prints / 1,318 canonical cards)
  │  never modified at runtime
  ▼
scripts/compile_effects.ts  ──►  compileCardEffect(canonicalPrint)
  │                                  │
  │   1. normalizeCardEffectLines    │  removes reminder text, groups ■ modals with modalGroup, merges Development N lines
  │   2. Chevrotain Lexer & CFG      │  phrase-level CST (grammar-phrases.ts + grammar.ts), 0 errors / 1,318 cards
  │   3. fail-closed CST Lowering    │  lowers CST directly into AbilityAst[] without prose regexes:
  │        • KeywordAbility[]        │    innate <Blocker>, <Breach X>, <Repair X>, ...
  │        • CONTINUOUS_MODIFIER     │    248 atomic Layer 2/3/4 static buffs, cost reductions, keyword/trait grants, prohibitions
  │        • REPLACEMENT_EFFECT      │    3 would ... instead event interceptors with interceptedTarget & structured outcome
  │        • EFFECT_CLAUSE           │    1,147 clauses with timings, ActivationCost, condition, triggerEvent, linkRequirement, steps
  │        • CUSTOM_HOOK             │    1 versioned 1-of registry entry (ST01-015#2)
  ▼
data/effects/<SET>.json (28 Effect Shards, schemaVersion: 3, 1,318 cards, 0 DIAGNOSTICs)
  │  validated by docs/schemas/effect-shard.schema.json (__tests__/data-schemas.test.ts)
  ▼
lib/gundam-db.ts  ──►  hydrates card.compiledEffect onto every print by cardNo (validates schemaVersion === 3)
  │
  ├──► lib/deck-engine/*        (composite Effect Prerequisites, 22 Effect Styles, Synergy Graph)
  ├──► lib/chain-verifier/*     (4-layer effective state, replacement effects, atomic CHOOSE_TARGETS, official FAQ rulings)
  └──► lib/sandbox-engine/*     (Trigger dispatch, Layer-3 HP/cost reductions, Layer-4 prohibitions)
```

Runtime modules (`lib/deck-engine/*`, `lib/sandbox-engine/*`, `lib/chain-verifier/*`) **never** inspect `raw` or match card prose with regexes; they read structured AST fields exclusively (`raw` is kept solely for human debugging and `oncePerTurn` keying).

**Diagnostics.** Every line the Chevrotain CST cannot lex, parse, or lower becomes an explicit `DIAGNOSTIC` ability (`LEX_ERROR`, `PARSE_ERROR`, `NO_LOWERING`, `UNPARSED_RESIDUAL`) instead of being dropped or guessed at. The committed shards contain `0` diagnostics; `__tests__/cfg-parser.test.ts`, `__tests__/effect-parser.test.ts`, and `__tests__/corpus-invariants.test.ts` fail if any appear.

---

## 2. Anatomy of an Effect Clause

Every parsed line lowers through the Chevrotain phrase CST into a discriminated `AbilityAst` (`CONTINUOUS_MODIFIER`, `REPLACEMENT_EFFECT`, `EFFECT_CLAUSE`, `CUSTOM_HOOK`, or `DIAGNOSTIC`, alongside innate `KeywordAbility[]`). An `EFFECT_CLAUSE` separates six distinct layers so **Trigger Events** and **Guard Conditions** are never conflated:

1. **Timing (`timings`) & `triggerEvent` (When does it fire?)**:
   - **Bracketed timings**: `【Deploy】`, `【Attack】`, `【Destroyed】`, `【When Paired】`, `【When Linked】`, `【During Pair】`, `【During Link】`, `【Burst】`, `【Activate･Main】`, `【Activate･Action】`, `【Main】`, `【Action】`.
   - **Turn-phase & play headers**: `At the end of your turn,` → `END_OF_TURN`; `At the start of your opponent's turn,` → `START_OF_OPPONENT_TURN`; `When playing this card from your hand,` → `WHEN_PLAYING`.
   - **Inline reactive Trigger Events (`lift.ts`)**: When a clause has no explicit action timing header (or only `【Once per Turn】`) and leads with `When ...` or `Whenever ...` (optionally preceded by a turn guard like `During your turn,`), CST **Lowering** promotes `timings` from `CONTINUOUS` to the specific reactive timing (`WHEN_ATTACKED`, `WHEN_DESTROY_BY_BATTLE`, `WHEN_DEAL_DAMAGE`, `WHEN_RECOVER_HP`, `WHEN_UNIT_DEPLOYED`, `WHEN_BLOCKED`, `WHEN_SUPPORT`, `WHEN_SET_ACTIVE`, etc.) and populates `triggerEvent` (`actor`, `targetKind`, `damageType`, `whileAttacking`).
   - **Modal option propagation (`modalGroup`)**: Cards with `【Action】When playing this card, choose 1 of the following effects and activate it:` followed by `■` bullet lines (e.g., `GD05-102`, `GD06-114`, `ST12-015`) inherit the active header timing (`ACTION`, `MAIN`, etc.) and share a deterministic `modalGroup` ID (e.g., `"modal-1"`) across each mutually exclusive branch.
2. **Frequency (`oncePerTurn`)**: Set when `【Once per Turn】` is present.
3. **Link Requirement (`linkRequirement`)**: Attached whenever a clause includes `WHEN_LINKED` or `DURING_LINK` (including nested `GRANT_CLAUSE` abilities):
   - On a **Unit** (`role: "UNIT_REQUIRES_PILOT"`): extracts `[Pilot Name]` entries into `names` and `(Trait) Trait` entries into `traits` from `card.link`.
   - On a **Pilot** (`role: "PILOT_MATCHING_UNIT"`): records the Pilot's effective names (including card-level `NAME_ALIAS` modifiers) in `names` and the Pilot's traits in `traits` for matching against Unit `[Link]` conditions.
   - `extractEffectPrerequisites` also emits a non-blocking `LINK` prerequisite (`drawWindow: 9`, `minHits: 1`, `primaryClause: false`) so deck evaluation surfaces **Link Requirement** partner odds without marking the card unplayable.
4. **Activation Cost (`cost`)**: Text before the full-width colon `：` (resources, self-rest, `restTarget`, `destroyTarget`, `discardCount` + `discardFilter`, deck-bottom return, trash exile with optional `exileFilter`).
5. **Guard Condition (`condition`)**: Evaluated **only** when the clause fires or during continuous state checks—never used to infer when a trigger happens:
   - Leading turn guards (`During your turn,` → `IS_YOUR_TURN`, `During your opponent's turn,` → `IS_OPPONENT_TURN`) are parsed as `TurnGuard` CST nodes before trigger lifting and preserved in `condition` (or composed with `ALL_OF` if an `If ...` clause follows).
   - Compound `and` / `or` / negative conditions lower recursively into `ALL_OF`, `ANY_OF`, and `NOT`, and cross-sentence target checks lower into `TARGET_STATE { targetRef }`.
6. **Resolution Steps (`steps`)**: Ordered `EffectStep` instructions with:
   - Clause-local target bindings (`CHOOSE_TARGETS` assigning `bindId: "t1"` / `"t2"`, referenced by downstream `targetRef` and `{ targetRef }` relative bounds).
   - Dynamic scaling via `ScaleMetric` (e.g., `HAND_COUNT`, `TRASH_COUNT`, `SELF_DAMAGE`, `SELF_AP` + `divisor`, `DRAWN_COUNT`).
   - Expressive `TargetSelector` fields (`cardTypes`, `anyNames`, `anyOf`, `hpMin` + `hpMax`, `hpRank`, `lvRank`, `linked`, `paired`, `state`, `traits`, `color`, `notColor`, `token`, `excludeToken`, `excludeKeyword`, `perPlayer`), with `count === undefined` enforced on all filter-role positions.
   - Control flow (`IF_CONDITION`, `IF_PREVIOUS_SUCCEEDED`, `GRANT_CLAUSE`) and card identity modifiers (`CONTINUOUS_MODIFIER` `GRANT_PILOT_MODE` for `【Pilot】[Name]` and `NAME_ALIAS`).
   - Any clause fragment that fails CST parsing or **Lowering** surfaces immediately as a `DIAGNOSTIC` ability instead of silent partial output.

---

## 3. Worked Examples (Raw Prose → Compiled AST → Runtime Trigger)

### Example 1: Reactive Self-Defense Trigger (`GD06-001` — *Gundam GP01Fb*)

- **Raw Effect**:
  - Clause 1: `【Once per Turn】When this Unit is attacked, draw 1.`
  - Clause 2: `【During Pair】This Unit gains<High-Maneuver>.`
- **Parsing Flow**:
  1. Clause 1 parses `【Once per Turn】` (`oncePerTurn: true`), sees no bracketed action timing, and lowers the leading `When this Unit is attacked,` trigger phrase in the CST.
  2. `"When this Unit is attacked"` yields `timings: ["WHEN_ATTACKED"]` and `triggerEvent: { kind: "WHEN_ATTACKED", actor: "SELF", raw: "When this Unit is attacked ," }`, while `"draw 1."` lowers into `{ action: "DRAW", count: 1 }`.
- **Runtime Trigger (`lib/sandbox-engine.ts`)**:
  - In `ATTACK_UNIT`, or in `ATTACK_SHIELD` after a defender with `<Blocker>` intercepts, the engine invokes `resolveClausesForTiming(next, oppSide, defender.card, 'WHEN_ATTACKED', defender)` (and for `defender.pairedPilot`).
  - `resolveClause` checks `oncePerTurn` against `defender.triggeredClauseTurns[clauseKey] === state.turn`; if unused this turn, it records the current turn and draws 1 card. Attacks in subsequent turns re-trigger; a second attack in the same turn does not.

---

### Example 2: Separated Turn Guard + Battle-Destroy Trigger + Two-Step Deploy (`GD06-002` — *Infinite Justice Gundam*)

- **Raw Effect**:
  - Clause 1: `【Once per Turn】During your turn, when this Unit destroys an enemy card with battle damage, choose 1 of your (Orb) Units. It recovers 3 HP.`
  - Clause 2: `【Deploy】You may choose 3 Unit cards from your trash. Exile them from the game. If you do, choose 1 active enemy Unit. Return it to its owner's hand.`
- **Parsing Flow**:
  1. Clause 1 parses `【Once per Turn】`, extracts the leading turn guard `"During your turn,"` (`condition: { kind: "IS_YOUR_TURN" }`), and lowers `"when this Unit destroys an enemy card with battle damage, ..."` into the reactive trigger event.
  2. Result: `timings: ["WHEN_DESTROY_BY_BATTLE"]`, `triggerEvent: { kind: "WHEN_DESTROY_BY_BATTLE", actor: "SELF", targetKind: "ANY_ENEMY_CARD", damageType: "BATTLE" }`, `condition: { kind: "IS_YOUR_TURN" }`, `steps: [{ action: "CHOOSE_TARGETS", targets: [{ owner: "SELF", cardType: "UNIT", count: 1, trait: "Orb", bindId: "t1" }] }, { action: "RECOVER_HP", amount: 3, target: { owner: "SELF", cardType: "UNIT", count: 1, trait: "Orb", targetRef: "t1" } }]`.
  3. Clause 2 lowers `"Exile them from the game."` and `"If you do, choose 1 active enemy Unit. Return it to its owner's hand."` into an `EXILE` (`zone: "TRASH"`, `count: 3`) step followed by an `IF_PREVIOUS_SUCCEEDED` step wrapping `CHOOSE_TARGETS` (`bindId: "t2"`) and `BOUNCE` (`owner: "ENEMY"`, `state: "ACTIVE"`, `count: 1`, `targetRef: "t2"`).
- **Runtime Trigger (`lib/sandbox-engine.ts`)**:
  - When this Unit destroys an enemy Unit (in `ATTACK_UNIT` or against a `<Blocker>`), an enemy Base, or an enemy Shield via battle damage in `ATTACK_SHIELD` / `ATTACK_UNIT`, the sandbox dispatches `WHEN_DESTROY_BY_BATTLE` with `destroyedByBattle = true` and `destroyTargetKind = 'UNIT' | 'BASE' | 'SHIELD'`.
  - `resolveClausesForTiming` verifies `triggerEvent.damageType !== 'EFFECT'` and matches `targetKind` (`ANY_ENEMY_CARD` accepts all three).
  - `resolveClause` evaluates `IS_YOUR_TURN` (`state.activeSide === side`): it heals the most damaged friendly `(Orb)` Unit by 3 HP on the owner's turn (once per turn), and **does not fire** if the Unit kills an attacker while defending on the opponent's turn.
  - Clause 2 (`EXILE` + `IF_PREVIOUS_SUCCEEDED`) is recognized as a valid typed AST; because interactive multi-trash exile selection is outside the sandbox simulator scope, `applyEffectStep` fails closed by logging `"Manual resolution required: EXILE (...)"` and `"Manual resolution required: IF_PREVIOUS_SUCCEEDED (...)"`.

---

### Example 3: Continuous Scaling Buff + Compound `ALL_OF` Attack Guard (`GD06-003` — *GQuuuuuuX (Omega Psycommu Released)*)

- **Raw Effect**:
  - Clause 1: `Increase this Unit's AP by an amount equal to the number of cards in your hand.`
  - Clause 2: `【Attack】If another friendly (Alphacide) Unit is in play and you have 5 or less cards in your hand, draw 1.`
- **Parsing Flow**:
  1. Clause 1 has no `until the end of this turn` suffix and no trigger header, so it lowers to a Layer-3 `CONTINUOUS_MODIFIER` (`activeIn: "BATTLE_AREA"`, `duration: "CONTINUOUS"`) with `modifier: { type: "MODIFY_STAT", stat: "AP", delta: 1, scaleBy: { metric: "HAND_COUNT", owner: "SELF" }, target: { owner: "SELF", self: true, cardType: "UNIT" } }`.
  2. Clause 2 lowers `condition` into `ALL_OF` containing:
     - `BOARD_CARD_COUNT`: `{ owner: "SELF", cardType: "UNIT", min: 1, other: true, traits: ["Alphacide"] }`
     - `HAND_COUNT`: `{ owner: "SELF", max: 5 }`
- **Runtime Interpretation (`lib/sandbox-engine.ts`)**:
  - `effectiveAp(unit, state, side)` sums static `CONTINUOUS_MODIFIER` / `CONTINUOUS` `MODIFY_AP` abilities dynamically via `continuousApBuff`, evaluating `evaluateScaleMetric({ metric: 'HAND_COUNT', owner: 'SELF' })` every time AP is read (combat, lethal advisor checks, `apMax` selectors) without double-counting into `unit.apBuff`.
  - On `ATTACK_SHIELD` or `ATTACK_UNIT`, `ATTACK` evaluates both `ALL_OF` branches (`other: true` excludes the attacker itself from `(Alphacide)` count, and `hand.length <= 5`), drawing 1 only when both hold.

---

### Example 4: Exact HP Bound Selector (`GD06-009` — *GM Custom*)

- **Raw Effect**: `【Deploy】You may choose 1 enemy Unit with 1 HP. Return it to its owner's hand.`
- **Parsing Flow**:
  - `lowerTargetSelector` reads `with <N> HP` (distinct from `with N or less HP` / `or more HP`) from the CST selector noun phrase and emits an optional `CHOOSE_TARGETS` (`optional: true`, `hpMin: 1`, `hpMax: 1`, `bindId: "t1"`) followed by `BOUNCE` referencing `targetRef: "t1"`.
- **Runtime Execution (`lib/sandbox-engine.ts`)**:
  - `matchesUnitSelector` computes current remaining HP (`effectiveRemainingHp(u, state, side)`) and enforces `effectiveHp >= hpMin` and `effectiveHp <= hpMax`, so undamaged 1-HP Units and higher-HP Units chipped down to exactly 1 remaining HP are valid bounce targets, while 2+ remaining HP Units are rejected.

---

### Example 5: Structured Link Requirements & Command Pilots (`ST09-003`, `GD01-088`, `EB01-076`)

| Card | Raw `[Link]` / Pilot Declaration | Compiled `linkRequirement`, Modifier & Prerequisites | Runtime & Deck Builder Behavior |
| :--- | :--- | :--- | :--- |
| **`ST09-003`** (*Saviour Gundam*) | `card.link = "[Athrun Zala]"` | `WHEN_LINKED` clause carries `linkRequirement: { role: "UNIT_REQUIRES_PILOT", names: ["Athrun Zala"], traits: [], raw: "[Athrun Zala]" }`; `prerequisites` adds `{ kind: "LINK", cardType: "PILOT", names: ["Athrun Zala"], drawWindow: 9, minHits: 1, primaryClause: false }`. | Fires `WHEN_LINKED` only when paired with a Pilot or **Command Pilot** matching `Athrun Zala` (including alias matches). |
| **`GD01-088`** (*Banagher Links*) | Pilot (`Civilian`, `Newtype`), `【When Linked】Draw 1.` | `WHEN_LINKED` clause carries `linkRequirement: { role: "PILOT_MATCHING_UNIT", names: ["Banagher Links"], traits: ["Civilian", "Newtype"], raw: "[Banagher Links]" }`; `prerequisites` adds `{ kind: "LINK", cardType: "UNIT", names: ["Banagher Links"], traits: ["Civilian", "Newtype"], drawWindow: 9, minHits: 1, primaryClause: false }`. | `matchesEffectPrerequisite` scans Units whose `card.link` matches `Banagher Links` or `(Civilian)`/`(Newtype)` traits. |
| **`EB01-076`** (*Gerbera Straight*) | Command (`G Generation`) with `【Pilot】[Lowe Guele]` | Clause 2 compiles to `{ kind: "CONTINUOUS_MODIFIER", layer: 2, activeIn: "HAND", modifier: { type: "GRANT_PILOT_MODE", pilotName: "Lowe Guele" } }` (without overriding `primaryClause: true` on Clause 1). | Remains a `COMMAND` in Deck, Hand, and Trash (`matchesCardTypeInZone`); counts as a `PILOT` only while paired in the Battle Area (`extractPilotNamesForLink` returns `["Lowe Guele"]`). |

---

## 4. Fail-Closed Contracts Across Layers

- **Schema, Corpus Conservation & Golden Gates (`npm test` + `npm run compile:effects -- --check`)**:
  - `docs/schemas/effect-shard.schema.json` strictly checks every shard (`schemaVersion: 3`, `additionalProperties: false`, `oneOf` exclusivity) and stays in 100% parity with `docs/CARD_EFFECT_JSON_GUIDE.md` (`__tests__/data-schemas.test.ts`).
  - `__tests__/corpus-invariants.test.ts` and `__tests__/effect-parser.test.ts` assert across all `1,318` canonical cards: `0` `DIAGNOSTIC`s, `0` empty `steps`/`thenSteps`/`GRANT_CLAUSE` branches, `0` empty `{ kind: 'SELF_STATE' }` guards, `100%` lexical conservation of `(Trait)`, `"Quoted"` card names, and ability-body `<Keyword>` tokens into non-`raw` AST fields, `100%` `modalGroup` and `DEVELOPMENT_EXILE(N)` conservation, `count === undefined` on all filter-role selectors, and `0` unallowlisted zero-occurrence schema variants.
  - `__tests__/lowering-golden.test.ts` (`48` cards in `data/lowering-golden/golden-cards.json`) and `__tests__/faq-ruling-classes.test.ts` / `__tests__/rulings-engine.test.ts` lock exact `CompiledCardEffect` output across all `8` mismatch families and all `8` official FAQ ruling classes in `lib/chain-verifier.ts`.
- **Sandbox Execution (`lib/sandbox-engine.ts`)**:
  - Unsimulated AST steps (e.g., `EXILE`, `IF_PREVIOUS_SUCCEEDED`, `REDIRECT_ATTACK_TARGET`, `FORCE_BATTLE_DAMAGE_STEP`) or unsimulated `Condition` kinds **never crash or guess**—they emit `"Manual resolution required: ..."` entries directly in the match action log.
