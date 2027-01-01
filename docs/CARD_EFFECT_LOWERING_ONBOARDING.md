# New-Joiner Guide: Gundam Card Game & Card Effect Lowering (`schemaVersion: 2` → `3`)

Welcome to **Gundam Deck Atlas**! This guide is written for engineers joining the project with **zero prior knowledge of the Gundam Card Game (GCG)** and **zero prior context on this codebase**.

By the end of this document, you will understand:

- How the **Gundam Card Game** works at the tabletop level (card types, board zones, costs vs. levels, Pilot pairing, and no-stack trigger rules).
- How this repository turns raw English card text into pre-compiled, type-safe JSON (**Compiled Card Effects**) offline so the app never runs brittle text regexes at runtime.
- Why our `schemaVersion: 2` compiler still hid **8 families of silent semantic bugs** despite reporting `0` syntax errors across `1,300` cards.
- Exactly what changes in **`schemaVersion: 3`** (`ADR-0007`)—and how our three-layer automated test gate guarantees that card meaning is never silently lost again.

---

## 1. The 60-Second Big Picture

**Gundam Deck Atlas** helps players browse `1,318` unique Gundam cards (`2,258` total prints including alternate art), generate competitive 50-card decks around a **Strategy Blueprint**, inspect card relationships in a **Synergy Graph**, verify legal multi-card **Playbook Combos**, and playtest decks in a 2-player **Match Sandbox**.

To make all of those features fast, deterministic, and trustworthy, **runtime code never parses English card text**. Instead, an offline compiler translates English sentences into structured JSON (**Effect Shards**) ahead of time:

```mermaid
flowchart LR
  Official["Official GCG Catalog & FAQs (data/collections/*.json, data/rules.json)"]
  Compiler["Offline CST Compiler (scripts/compile_effects.ts)"]
  Shards["Pre-Compiled Effect Shards (data/effects/*.json, schemaVersion: 3)"]
  Hydrate["Catalog Loader & Versioned SQLite Cache (lib/gundam-db/)"]
  DeckEngine["Deck Builder, Scoring & Synergy Graph (lib/deck-engine/)"]
  Verifier["Rules & Playbook Combo Verifier (lib/chain-verifier/)"]
  Sandbox["Interactive Match Sandbox (lib/sandbox-engine/)"]

  Official --> Compiler
  Compiler --> Shards
  Shards --> Hydrate
  Hydrate --> DeckEngine
  Hydrate --> Verifier
  Hydrate --> Sandbox
```

- **Offline build step (`npm run compile:effects`)**: Reads raw card prose, parses it with a formal grammar (Chevrotain), and writes typed JSON trees (**Compiled Card Effects**) into `data/effects/<SET>.json`.
- **Runtime invariant (`ADR-0001`, `ADR-0006`, `ADR-0007`)**: Deck scoring, deck generation, the **Synergy Graph**, **Playbook Combos**, and the **Match Sandbox** read `card.compiledEffect` exclusively—never raw English strings.

---

## 2. Gundam Card Game Crash Course (Zero Game Knowledge Required)

You do not need to memorize a rulebook to work on this codebase. Every mechanic our compiler models maps back to five core tabletop concepts.

### 2.1 Card Types & Token Types

A tournament deck has a **50-card Main Deck** (up to 2 colors, max 4 copies per card number) and a separate **10-card Resource Deck**.

| Card / Object Kind | Where It Starts | What It Does on the Tabletop | Crucial Rule Edge Case |
| --- | --- | --- | --- |
| **`UNIT`** | Main Deck | Mecha deployed to the Battle Area with Attack Power (`AP`) and Hit Points (`HP`). Attacks enemy shields/bases or rested enemy Units. | Cannot attack the enemy player on the turn it is deployed unless an effect grants rush behavior. |
| **`PILOT`** | Main Deck | Character played onto a friendly `UNIT` in the Battle Area (**Pairing**, max 1 Pilot per Unit), adding printed `+AP/+HP` and unlocking pair/link abilities. | A `PILOT` cannot sit in the Battle Area alone; it needs a `UNIT` to pair onto. |
| **`COMMAND`** | Main Deck | One-shot spell played for `【Main】` (your turn) or `【Action】` (combat / end-of-turn window), then placed into the Trash. | Modal Commands (`■`) let you choose **1** bulleted option when played. |
| **`Command Pilot`** | Main Deck (`COMMAND`) | A `COMMAND` card whose text includes `【Pilot】[Name]`, letting the player either cast it as a spell **or** pair it onto a `UNIT` as a Pilot. | **Zone-dependent identity**: It is a **`COMMAND`** in the Deck, Hand, and Trash (so `"search for a Pilot card"` **cannot** pick it!), and counts as a **`PILOT`** only while paired in the Battle Area. |
| **`BASE`** | Main Deck | Defensive structure (max 1 in your Base slot) that absorbs attacks protecting your Shields and often holds passive or `【Activate･Main】` abilities. | Deploying a new Base replaces your existing Base. |
| **`RESOURCE` / `EX Resource`** | Resource Deck / Token | Generates energy. Each turn you place 1 Resource. **Total Resources** set your player **`Lv.`**; **resting** active Resources pays a card's **`Cost`**. | **`Lv.` vs. `Cost`**: Checking `Lv. 4` does **not** spend resources; paying `Cost 3` rests 3 active Resources (or exiles temporary `EX Resource` tokens). |
| **Unit Token** | Created by effects | Temporary mecha placed directly into the Battle Area with inline stats/traits/keywords like `[Fatum-00]((ZAFT)･AP2･HP2･<Blocker>)`. | Ceases to exist if moved out of the Battle Area. |

### 2.2 Board Zones

```mermaid
flowchart TD
  subgraph PlayerBoard["One Player's Tabletop Zones"]
    Deck["Deck (50 Main Deck cards, hidden order)"]
    Hand["Hand (private cards ready to play)"]
    Res["Resource Area (sets Player Lv. + rests to pay Cost)"]
    Shields["Shield Area (6 face-down life cards; top broken on hit)"]
    BaseSlot["Base Slot (0 or 1 active Base guarding Shields)"]
    Battle["Battle Area (Units, optionally Paired with 1 Pilot each)"]
    Trash["Trash (public discard pile)"]
    Exile["Exiled (removed from game permanently)"]
  end

  Deck -->|"Draw / Look at top N"| Hand
  Hand -->|"Meet Lv. + Pay Cost"| Battle
  Battle -->|"Destroyed (HP <= 0 or effect)"| Trash
  Trash -->|"Development N / Trash cost"| Exile
  BaseSlot --- Shields
```

### 2.3 How Card Text Is Structured

Almost every Gundam card ability follows a consistent visual template:

- **Bracketed Timing Header (`【...】`)**: Tells *when* the ability activates:
  - One-shot triggers: `【Deploy】` (enters Battle Area), `【Attack】` (declares attack), `【Destroyed】` (dies), `【When Paired】` / `【When Linked】` (a Pilot pairs onto the Unit), `【Burst】` (revealed when a Shield breaks).
  - Activated abilities: `【Main】`, `【Action】`, `【Activate･Main】`, `【Activate･Action】`.
  - Passive scopes: `【During Pair】`, `【During Link】`.
- **Pairing vs. Link Requirement (`[Link]`)**:
  - **Pairing** means attaching *any* Pilot to a Unit (satisfies `【When Paired】` / `【During Pair】`, optionally filtered by a **Pair Filter** such as `【When Paired･(Coordinator) Pilot】`).
  - **Linking** is a stricter match: every Unit has a printed `[Link]` box (for example `[Amuro Ray]` or `(White Base Team) Trait`). Pairing a Pilot that matches that **Link Requirement** unlocks `【When Linked】` / `【During Link】` abilities **and** lets the Unit attack on the turn it was deployed!
- **Angle-Bracketed Keyword Abilities (`<...>`)**: Built-in combat rules with fixed engine meaning:
  - `<Blocker>` (redirect an attack to this Unit), `<Breach X>` (deal `X` damage to enemy Shield/Base when destroying a Unit in battle), `<Repair X>` (heal `X` HP at end of turn), `<Support X>` (rest to give another Unit `+X AP`), `<First Strike>` (deal battle damage first), `<High-Maneuver>` (unblockable), `<Suppression>` (break 2 Shields at once).
- **No Response Stack (Crucial Rules Difference from Magic: The Gathering)**:
  - Players **cannot** interrupt an effect mid-resolution with instants.
  - When multiple **Effect Clauses** trigger at once, **Turn Player** resolves theirs first, then **Non-Turn Player**, opening depth-first child frames if a resolving step triggers something new (`ADR-0004`). Interactive `【Action】` cards only happen inside dedicated **Action Steps** (combat block step and end of turn).

---

## 3. How Offline Card Effect `Lowering` Works

Instead of scattering hundreds of `if (/deal (\d+) damage/i.test(card.effect))` checks across the UI, deck builder, and game simulator, we run a single **offline compiler pipeline**:

```mermaid
flowchart TD
  Raw["1. Raw Card Prose (card.effect in data/collections/*.json)"]
  Norm["2. Structural Normalizer (lib/cfg-parser/normalize.ts)"]
  Cst["3. Chevrotain Lexer + Phrase CFG (tokens.ts, grammar.ts)"]
  Lower["4. Fail-Closed CST Lowering (lift.ts, lower-*.ts)"]
  Derive["5. Derived Profiles (prerequisites.ts, synergy.ts, styles.ts)"]
  Shard["6. Effect Shard JSON (data/effects/<SET>.json, schemaVersion: 3)"]

  Raw -->|"Strip reminder text, normalize glyphs, group ■ modals & Development N"| Norm
  Norm -->|"Tokenize & build Concrete Syntax Tree (CST)"| Cst
  Cst -->|"Translate CST into typed AbilityAst[]; emit DIAGNOSTIC if unmatched"| Lower
  Lower -->|"Compute Effect Prerequisites, Card Synergy & Effect Styles"| Derive
  Derive -->|"Validate against effect-shard.schema.json"| Shard
```

### The 5 Top-Level `AbilityAst` Kinds

Every clause on a card compiles into one of five discriminated union variants in `CompiledCardEffect.abilities`:

| `AbilityAst.kind` | Tabletop Meaning | Example Card Text | How Runtime Engines Use It |
| --- | --- | --- | --- |
| **`EFFECT_CLAUSE`** | Triggered or activated ability with timing, optional cost, **Guard Condition**, **Trigger Event**, and ordered `steps` | `【Deploy】Choose 1 enemy Unit with 3 or less HP. Destroy it.` | Executed step-by-step in `chain-verifier` & `sandbox-engine`; scored by `deck-engine`. |
| **`CONTINUOUS_MODIFIER`** | Passive rule active while in scope (`BATTLE_AREA`, `HAND`, `TRASH`) at **Layer 2** (keywords/traits), **Layer 3** (AP/HP/Cost), or **Layer 4** (`"can't"` prohibitions) | `While you have 4 or more cards in your trash, this card in your hand gets cost -1.` | Evaluated continuously in strict Layer `1 → 2 → 3 → 4` order (`Layer 4` `"can't"` always beats `"can"`). |
| **`REPLACEMENT_EFFECT`** | Pre-commit `"would ... instead"` event interceptor (`maxPerEventInstance: 1`) | `When one of your Units would be rested by a friendly (League Militaire) Unit's effect, you may rest this Base instead.` | Intercepts damage, destruction, resting, or zone moves *before* state changes commit. |
| **`CUSTOM_HOOK`** | Versioned escape hatch for a true 1-of card (`ST01-015#2` *White Base*) whose prose is unique | `Deploy 1 [Gundam] (0 Units), [Guncannon] (1 Unit), or [Guntank] (2+ Units) token.` | Stores explicit typed `steps` in `CUSTOM_HOOK_REGISTRY`; CI fails if unregistered. |
| **`DIAGNOSTIC`** | Explicit compiler failure marker (`LEX_ERROR`, `PARSE_ERROR`, `NO_LOWERING`, `UNPARSED_RESIDUAL`) | *(Any new card phrasing the grammar or lowerer cannot fully translate)* | **CI fails if count > 0** across committed **Effect Shards**—preventing silent drops. |

---

## 4. Why We Needed `schemaVersion: 3`: The 8 Silent Mismatch Families

In `schemaVersion: 2`, all `1,300` cards compiled with **`0` `DIAGNOSTIC` errors**. On the surface, coverage looked like `100%`.

However, auditing every compiled shard against raw card text and all `437` official card FAQs ([semantic-lowering-audit.md](research/semantic-lowering-audit.md)) uncovered a critical flaw: **syntax parsing succeeded, but helper functions inside Lowering silently returned empty arrays `[]`, default triggers, or overwritten targets whenever a phrase took an unexpected shape.**

| # | Mismatch Family Found in `v2` | Real Card Example & Bug in `v2` | How `schemaVersion: 3` Fixes It |
| --- | --- | --- | --- |
| **1** | **Silent Clause & Sentence Drops** (`15` empty clauses, `6` empty sub-branches) | `ST08-001` (*Ξ Gundam*): `"Choose 1 enemy Unit with the highest Lv. Deal 3 damage to it."` — `Lv.` ate the period, merging sentences and returning `steps: []`! | Normalizer separates `Lv.` from sentence periods; **fail-closed Lowering** emits `DIAGNOSTIC` whenever any sentence/branch produces `[]`. |
| **2** | **Quantifier & Dual-Target Drops** (`6` dropped Target As, `9` broken `Development N`, `9` filter `count: 'ALL'` leaks) | `EB01-072` (*Yuu Kajima*): `"Choose 1 active friendly Unit with <Blocker> and 1 enemy Unit... Rest them."` — Target A vanished; `Development 3` exiled `1` card instead of `3`. | Explicit `CHOOSE_TARGETS` binds multiple targets (`t1`, `t2`); `DEVELOPMENT_EXILE(N)` keeps `N`; filter-role selectors strip `count`. |
| **3** | **Corrupted Modifiers, Filters & Triggers** (`13` `cost -N` → `AP+N`, `29` dropped `(Trait)`s, `10` wrong `WHEN_ATTACKED` defaults) | `GD01-070` (*Gundam Aerial*): `"gets cost -1"` in hand compiled as Battle-Area **`AP +1`** (and falsely claimed to enable `AP >= 5` combos!). | Hand/trash `"gets [Lv. -X and] cost -Y"` lowers to `COST_REDUCTION`; default `WHEN_ATTACKED` / empty `SELF_STATE` fallbacks are banned; lexical conservation checks every `(Trait)`. |
| **4** | **Cross-Sentence Pronoun & `If you do` Leaks** (`10` leaked trailing sentences, friendly-fire pronoun hijacks) | `GD04-115` (*Backup*): `"Choose 1 of your Units. When it deals battle damage to an enemy Unit..., destroy that enemy Unit."` — `"that enemy Unit"` resolved to **your own Unit**! `GD02-021` drew a card even when declining `"You may discard 1. If you do..."`. | Deterministic `bindId` / `targetRef` target bindings + `TARGET_STATE` replace `state.chosenTarget` guessing; `IF_PREVIOUS_SUCCEEDED` wraps all remaining post-`"If you do"` sentences. |
| **5** | **Incomplete `LOOK_TOP` & Zone Actions** (`12` scry cards scored as tutors, `6` plural bounces shuffled into deck) | `EB01-041`: `"Return them to their owners' hands"` lowered as **`RETURN_TO_DECK: SHUFFLE`**! `11` pure top-deck scry cards scored as card-advantage tutors. | `LOOK_TOP` records `pickedDestination` (`HAND`/`TOP`/`DEPLOY`/`PAIR`/`NONE`) and `lookOptional` vs `pickOptional`; plural bounce → `BOUNCE`; `PAIR_CARD` records `fromZone`. |
| **6** | **Tokens, Compound Modifiers & Scaling** (`7` dropped token `<Keyword>`s, `7` dropped 2nd continuous modifiers, `FREEZE` conflation) | `GD01-066` (*Justice Gundam*) token lost `<Blocker>`; `GD01-081` (`AP+1 and <Blocker>`) lost `<Blocker>`; `GD02-004` Start-Phase freeze blocked effect untaps via `CANT_SET_ACTIVE`. | `DEPLOY_TOKEN` adds `keywords`, `tokenOptions`, `cloneTarget`; compound continuous clauses emit 1 `ContinuousModifierAst` per atomic modifier; Start-Phase untap skip → `FREEZE`; `ScaleMetric` adds `SELF_AP` + `divisor`. |
| **7** | **Misclassified `EffectPrerequisite`s** (`24` Link-only cards & `52` Pilots treated as unplayable without extra trait density) | `PILOT` cards and `【When Linked】` bonus traits were flagged `primaryClause: true`, penalizing valid decks. | `extractEffectPrerequisites` sets `primaryClause: false` on Link-gated clauses, `PILOT` cards, and passive-discount-only Units, and extracts discard/cost/pilotFilter/tutor requirements. |
| **8** | **Official FAQ Semantic Gaps** (`5` ungrouped `■` modals, **Command Pilot** paired execution, `ReplacementEffect` targets) | `GD05-035` (`Activate 【Main】 on the card paired with this Unit`) collapsed into Burst self-cast; `GD05-124` *White Ark* forgot *which* Unit's rest it intercepts. | `modalGroup` links `■` branches; `ACTIVATE_PAIRED_EFFECT` separates paired **Command Pilot** execution; `ReplacementEffectAst` adds `interceptedTarget`; **Command Pilot** zone rules locked in `GLOSSARY.md`. |

---

## 5. Deep Dive: Key `schemaVersion: 3` Architectural Changes

### 5.1 Explicit Target Bindings (`bindId` / `targetRef`), `CHOOSE_TARGETS`, and `If you do` Scope

In `schemaVersion: 2`, the parser kept a single mutable variable (`state.chosenTarget`), and `chain-verifier` tried to guess whether two steps referred to the same Unit by hashing their filter properties (`selectorCacheKey`). Both broke whenever a card chose **two** targets or referred back to an earlier noun phrase.

In `schemaVersion: 3`:

- **Clause-local bindings**: Any target-selecting phrase assigns a deterministic `bindId` (such as `"t1"`, `"t2"`), and later pronouns (`"it"`, `"them"`, `"that enemy Unit"`, `"whose Lv. is equal to or lower than that Unit"`, `"If it has <Repair>"`) reference `targetRef: "t1"` (or `TARGET_STATE { targetRef: "t1", keyword: "Repair" }`).
- **Atomic `CHOOSE_TARGETS` pre-step**: Standalone `Choose A` and dual `Choose A and B` sentences emit `{ action: 'CHOOSE_TARGETS', targets: [selA, selB], optional?: boolean }`. Per official FAQs (`EB01-072` Q21, `GD01-103` Q60, `GD03-056` Q117), **all** mandatory targets in `CHOOSE_TARGETS` must legally exist before the card or ability can resolve.
- **Full-tail `IF_PREVIOUS_SUCCEEDED`**: Multi-sentence `"If you do, A. Then, B."` clauses (`GD02-021`, `ST10-008`) nest **both** `A` and `B` inside `IF_PREVIOUS_SUCCEEDED.thenSteps`, so declining an optional cost never triggers downstream draws or forced discards.

```mermaid
sequenceDiagram
  participant Prose as Card Prose (EB01-072 / GD02-021)
  participant Lower as Schema v3 Lowerer
  participant Verifier as Chain Verifier (Runtime)

  Note over Prose,Verifier: Dual-Target Atomic Gate (EB01-072)
  Prose->>Lower: "Choose 1 active friendly <Blocker> Unit and 1 Lv<=4 enemy Unit. Rest them."
  Lower->>Verifier: Step 1: CHOOSE_TARGETS [t1 (SELF, ACTIVE, Blocker), t2 (ENEMY, lvMax:4)]
  Lower->>Verifier: Step 2: REST (targetRef: t1) + Step 3: REST (targetRef: t2)
  Verifier->>Verifier: Verify BOTH t1 and t2 exist before committing either REST

  Note over Prose,Verifier: Multi-Sentence "If you do" Gate (GD02-021)
  Prose->>Lower: "You may discard 1 green (EF) Unit. If you do, place 1 EX Resource. Then, if Lv.7+, draw 1."
  Lower->>Verifier: Step 1: DISCARD (optional: true, green EF UNIT)
  Lower->>Verifier: Step 2: IF_PREVIOUS_SUCCEEDED -> [ADD_RESOURCE(ex), IF_CONDITION(Lv>=7 -> DRAW 1)]
  Verifier->>Verifier: Player declines discard -> entire thenSteps skipped (0 EX Resource, 0 Draw)
```

### 5.2 Disjunctive Selectors, Quantifiers, and Filter-Role Purity

`TargetSelector` is used in two distinct ways across the AST: **selecting** N cards to affect, or **filtering** whether a card matches a condition/prohibition. `schemaVersion: 3` keeps one ergonomic `TargetSelector` type while making both roles unambiguous:

| Selector Capability | `schemaVersion: 2` Limitation | `schemaVersion: 3` Contract | Example Card |
| --- | --- | --- | --- |
| **Multi-type search (`cardTypes`)** | `"Unit card/Pilot card"` widened to `cardType: 'CARD'`, illegally matching Commands / **Command Pilots** in Deck/Trash. | `cardTypes: ['UNIT', 'PILOT']` — matches Units and true Pilots only, never **Command Pilots** in Deck/Trash (`GD01-109` FAQ Q62). | `GD01-109`, `GD04-024`, `GD04-049` (`['UNIT', 'BASE']`) |
| **Multi-name match (`anyNames`)** | Stored only the first quoted string, dropping the second name. | `anyNames: ['Gundam Lfrith', 'Gundnode']`. | `GD05-026`, `GD05-088` |
| **Heterogeneous `"or"` (`anyOf`)** | Merged branches into an impossible `AND` selector matching 0 cards. | `anyOf: [branchSelectorA, branchSelectorB]`. | `GD02-088` (*Flit Asuno*), `GD06-018` |
| **Negative / state checks** | Dropped `"undamaged"` and `"without <Breach>"`. | `state: 'UNDAMAGED'` and `excludeKeyword: 'Breach'`. | `GD04-091`, `GD05-112` |
| **Multiplayer quantifiers (`perPlayer`)** | `"All enemy players each choose 1..."` lost per-player scaling or hit friendly Units. | `perPlayer: 'EACH_PLAYER' \| 'EACH_ENEMY_PLAYER'`, `chosenBy: 'ENEMY'`. | `EB01-009`, `EB01-059`, `GD05-049` |
| **Filter-role purity (`count: undefined`)** | `"can't receive battle damage from enemy Units"` set `sourceFilter.count = 'ALL'` from the plural noun `"Units"`. | Any selector in predicate position (`sourceFilter`, `attackerFilter`, `defenderFilter`, `actorFilter`, `targetFilter`, `pilotFilter`) strips `count` (`undefined`). | `EB01-079`, `GD02-040`, `ST11-014` |

### 5.3 Deck Inspection (`LOOK_TOP`), Zone-Explicit Actions, `FREEZE`, and `■` Modals

Official rulings draw sharp lines between looking at the top of your deck to **tutor** a card into your hand versus **arranging** the top of your deck (scrying), and between skipping the Start-Phase untap versus prohibiting effect untaps:

```mermaid
flowchart TD
  Look["LOOK_TOP Step (count: N, deckOwner: SELF | ALL_PLAYERS)"]
  Prefix["1. Look Prefix: Mandatory by default (lookOptional: false per 20 official FAQs; true only for 'You may look')"]
  Pick{"2. Does the effect pick a card?"}
  ToHand["pickedDestination: 'HAND' (True Tutor -> counts as Draw / Recursion)"]
  ToBoard["pickedDestination: 'DEPLOY' | 'PAIR' (Board / Link cheat)"]
  ToTop["pickedDestination: 'TOP' (Deck arrangement / scry -> NOT card draw)"]
  NoPick["pickedDestination: 'NONE' (Pure scry-1 -> remainderPosition: TOP | BOTTOM | TOP_OR_BOTTOM | TOP_OR_TRASH | TRASH)"]

  Look --> Prefix --> Pick
  Pick -->|"Add to hand (pickOptional: true/false)"| ToHand
  Pick -->|"Deploy / Pair directly"| ToBoard
  Pick -->|"Reveal & return to top (EB01-067)"| ToTop
  Pick -->|"No card selected"| NoPick
```

Additional action-level separations in `schemaVersion: 3`:

- **`FREEZE` vs. `CANT_SET_ACTIVE`**: `"It won't be set as active during the start phase of your opponent's next turn"` (`GD02-004`, `ST08-009`) lowers to `FREEZE` (skipping *only* the Start-Phase untap so untap spells still work, matching 6 official FAQs). `"Can't be set as active"` (`GD06-037`, `T-014`) stays `CANT_SET_ACTIVE` (blocking effect untaps too).
- **`PAIR_CARD { fromZone: 'HAND' | 'TRASH' | 'DECK' }`**: Replaces `PAIR_FROM_HAND` so pairing a Pilot from Deck (`GD06-042`) or Trash (`GD01-023`, `GD04-021`) carries its true origin zone.
- **`ACTIVATE_PAIRED_EFFECT { timing: 'MAIN' | 'ACTION', target }`**: Models Units that fire the spell half of an already-paired **Command Pilot** in place (`GD05-035`, `GD06-066`) without confusing it with a Shield `【Burst】` self-activation (`ACTIVATE_MAIN_EFFECT`).
- **`DEPLOY_FROM_TRASH { free: false }`**: Properly lowers `"Choose 1 ... Unit card from your trash. Pay its cost to deploy it"` (`GD02-096`, `GD04-050`) instead of dropping the deployment.
- **Modal `■` Grouping (`modalGroup`)**: Bulleted `■` options under `"Choose 1 of the following effects"` (`GD05-102`, `ST12-015`) receive a shared `modalGroup` ID (e.g. `"modal-1"`), allowing `chain-verifier` to check target legality for **1 chosen branch** rather than demanding targets for all branches at once.

### 5.4 Tokens, Atomic 4-Layer Continuous Modifiers, Scaling, and Replacement Targets

- **Rich `DEPLOY_TOKEN` specs**: Adds `keywords?: KeywordAbility[]` (keeping `<Blocker>`, `<Breach>`, `<First Strike>`, `<High-Maneuver>` on tokens), `tokenOptions?: TokenSpec[]` (preserving `"deploy Token A or Token B"` choices on `GD06-105`, `GD06-109`, `ST04-012`), and `cloneTarget?: TargetSelector` (`GD06-021` `"Deploy 1 rested Unit token of the same kind"`).
- **One `ContinuousModifierAst` per atomic layer**: Continuous modifiers evaluate in a strict 4-layer pipeline (`ADR-0004`):
  1. **Layer 1**: Printed base stats + paired Pilot stats
  2. **Layer 2**: Keyword & Trait grants (`GRANT_KEYWORD`, `GRANT_TRAIT`, `CAN_ATTACK_DEPLOY_TURN`)
  3. **Layer 3**: Stat & Cost math (`MODIFY_STAT` AP/HP, `COST_REDUCTION` in `HAND`/`TRASH`)
  4. **Layer 4**: `"Can't"` prohibitions (`PROHIBITION` — always wins over Layers 1–3)
  When a single sentence grants `AP+1 and <Blocker>` (`GD01-081`) or `AP+1 and HP+1` (`GD01-076`), `schemaVersion: 3` emits **separate `ContinuousModifierAst` nodes** so each modifier sits cleanly in its exact layer, and `getAbilitySteps` preserves every `additionalRules` entry and `COST_REDUCTION.target`.
- **`ScaleMetric` divisors & types**: Adds `metric: 'SELF_AP'` + `divisor?: number` (`GD03-033` *Providence Gundam*: `"Deal 1 damage to it for each 4 AP this Unit has"` → `floor(AP / 4)`) and `cardTypes` on `TRASH_COUNT` (`GD03-089`, `GD04-075`).
- **`ReplacementEffectAst.interceptedTarget`**: Separates `subject` (the permanent providing the replacement, e.g. *White Ark* `GD05-124`) from `interceptedTarget` (the `1 friendly Unit` or `friendly Base` whose rest/damage is being replaced).

### 5.5 Versioned SQLite Cache Invalidation & `EffectPrerequisite` Seam

- **SQLite `schemaVersion` guard (`lib/gundam-db/`)**: Locally, `data/gundam.db` caches hydrated catalog rows for fast startup. Previously it checked only file `mtimeMs`, which could serve stale `schemaVersion: 2` rows after switching git branches. In `schemaVersion: 3`, both `readCompiledEffectsFromShards` and SQLite validate `schemaVersion === 3` and rebuild automatically on mismatch.
- **`EffectPrerequisite` playability rules (`lib/effect-parser/prerequisites.ts`)**:
  - `primaryClause: false` when an ability is gated by `【When Linked】`/`【During Link】` (the Unit still has printed body stats), when the card is a `PILOT` (playable onto any Unit for stats), or when a Unit's only ability is a passive hand/trash `COST_REDUCTION` (`GD01-016` *Jegan*, `GD01-070` *Gundam Aerial*).
  - `primaryClause: true` only when a card has **no** unconditional baseline utility without deck support (for example, a Command that requires a `(MF)` Unit target to resolve at all).
  - Declarative scoring tables for **Effect Style** (`lib/effect-parser/styles.ts`) and **Card Synergy** (`lib/effect-parser/synergy.ts`) remain pre-compiled on `CompiledCardEffect` and are specified in `ADR-0008`.

---

## 6. Three-Layer Automated Safety Net (How CI Catches Bugs)

To make sure future card sets (`GD07+`, `ST15+`) can never reintroduce silent semantic drops, `npm test` enforces three stacked verification gates across all `28` `schemaVersion: 3` **Effect Shards** (`1,318` canonical cards; `1,399` ability nodes: `1,147` `EFFECT_CLAUSE`, `248` `CONTINUOUS_MODIFIER`, `3` `REPLACEMENT_EFFECT`, `1` `CUSTOM_HOOK`, `0` `DIAGNOSTIC`):

```mermaid
flowchart LR
  Gate1["Gate 1: Fail-Closed Lowering (0 silent [] / default WHEN_ATTACKED / empty SELF_STATE -> emits DIAGNOSTIC)"]
  Gate2["Gate 2: Corpus Conservation Invariants (All 1,318 cards checked for Trait, Quoted Name, Keyword, Modal & Dev N survival)"]
  Gate3["Gate 3: 48 Golden Cards & 8 Official FAQ Ruling Classes (Exact CompiledCardEffect AST + Chain Verifier traces)"]

  Gate1 --> Gate2 --> Gate3
```

- **Gate 1 — Fail-Closed Lowering (`lib/cfg-parser/`, `__tests__/cfg-parser.test.ts`)**: Every lowering helper must account for its tokens or return an explicit `DIAGNOSTIC` (`NO_LOWERING` / `UNPARSED_RESIDUAL`). Committed **Effect Shards** require `0` `DIAGNOSTIC` nodes.
- **Gate 2 — Corpus-Wide Lexical Conservation (`__tests__/corpus-invariants.test.ts`, `__tests__/effect-parser.test.ts`, `__tests__/data-schemas.test.ts`)**: Across all `1,318` canonical cards:
  - `0` `DIAGNOSTIC`s, `0` empty `EFFECT_CLAUSE.steps`, `0` empty `IF_*.thenSteps`, `0` empty `GRANT_CLAUSE.clause.steps`, and `0` empty `{ kind: 'SELF_STATE' }` guards.
  - Every `(Trait)` token, `"Quoted"` card name, and ability-body `<Keyword>` in normalized prose must appear inside a non-`raw` structured AST property on that ability (with innate `【Activate･Main】<Support N>` verified in `keywords`).
  - Every `■` modal card has `modalGroup` populated; every `Development N` card has `DEVELOPMENT_EXILE { count: N }` and exile `count === N`; every filter-role selector has `count === undefined`; and `0` unallowlisted zero-occurrence schema variants exist in `docs/schemas/effect-shard.schema.json`.
- **Gate 3 — Golden Card & Official FAQ Ruling Suites (`__tests__/lowering-golden.test.ts`, `__tests__/faq-ruling-classes.test.ts`, `__tests__/rulings-engine.test.ts`)**: Locks exact `CompiledCardEffect` output for `48` representative cards (`data/lowering-golden/golden-cards.json`) spanning all `8` mismatch families and executes all `8` official FAQ ruling classes from `data/rules.json` through `lib/chain-verifier.ts`.

---

## 7. New-Joiner Codebase Map & Commands

| File / Directory | Role in the Pipeline |
| --- | --- |
| [`GLOSSARY.md`](../GLOSSARY.md) | Canonical domain vocabulary (read first—never use `_Avoid_` terms in code or UI). |
| [`docs/adr/0007-schema-v3-semantic-lowering-contracts.md`](adr/0007-schema-v3-semantic-lowering-contracts.md) | Architectural Decision Record locking the `schemaVersion: 3` contracts summarized here. |
| [`docs/research/semantic-lowering-audit.md`](research/semantic-lowering-audit.md) | Primary-source audit cataloging every `schemaVersion: 2` mismatch across the `1,300`-card baseline and `437` FAQs. |
| `data/collections/*.json` & `data/rules.json` | Raw scraped official cards (`26` files, `2,258` prints / `1,318` canonical cards) and FAQs (read-only inputs; never hand-edit). |
| `lib/cfg-parser/` | Text normalizer (`normalize.ts`), Chevrotain lexer/CFG (`tokens.ts`, `grammar*.ts`), and CST-to-AST **Lowering** (`lift*.ts`, `lower-*.ts`). |
| `lib/effect-parser/` | `CompiledCardEffect` types (`types.ts`), `extractEffectPrerequisites`, `extractSynergyProfile`, and `extractEffectStyles`. |
| `docs/schemas/effect-shard.schema.json` & [`docs/CARD_EFFECT_JSON_GUIDE.md`](CARD_EFFECT_JSON_GUIDE.md) | Strict JSON Schema (`additionalProperties: false`) and human reference guide; `__tests__/data-schemas.test.ts` enforces 100% parity between them. |
| `data/effects/*.json` | Pre-compiled `schemaVersion: 3` **Effect Shards** (`28` shards, `1,318` cards) generated via `npm run compile:effects`. |
| `data/lowering-golden/golden-cards.json` & `__tests__/corpus-invariants.test.ts` / `__tests__/lowering-golden.test.ts` / `__tests__/faq-ruling-classes.test.ts` | Gate 2 corpus-wide conservation invariants, `48`-card exact AST golden suite, and all `8` official FAQ ruling class scenarios in `lib/chain-verifier.ts`. |
| `lib/gundam-db/` | Hydrates `card.compiledEffect` from JSON shards and manages the version-checked local SQLite cache (`data/gundam.db`). |
| `lib/chain-verifier/`, `lib/sandbox-engine/`, `lib/deck-engine/` | Runtime consumers reading `card.compiledEffect` exclusively. |

### Everyday Developer Commands

```bash
# Recompile all 28 Effect Shards after changing lib/cfg-parser/ or lib/effect-parser/
npm run compile:effects

# Run the full Vitest suite (schema checks, parser invariants, golden fixtures, rulings, deck engine)
npm test

# Typecheck and lint before every commit
npx tsc --noEmit
npx eslint .
```
