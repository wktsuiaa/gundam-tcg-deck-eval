# 0009. Package-Coherent Top 3 Candidate Deck Generation, Locked Seed Cards, and Lv.-Scaled Draw/Search Reliability

Status: accepted (extends ADR-0008 prerequisite evaluation, scoring transparency, and Quick Build UI contracts)

## Context

`lib/deck-engine/strategy-deck.ts` currently builds a single 50-card deck using a three-pass greedy loop (all Units against an empty deck, then Pilots/Bases, then Commands/fallback) and `components/DeckWorkspace.tsx` immediately overwrites the active deck on click. That baseline has five structural gaps:

1. **No package anchoring or candidate diversity**: Pass 1 scores Units against an empty deck (`currentEntries = []`), mixing unrelated Trait and engine fragments into one list and offering no alternative builds for the same **Strategy Blueprint**.
2. **Broken structural invariants and flat copy counts**: Pass 2 can draft unlinked pure `PILOT` cards (**Orphan Pilots**) to fill `targetPilots`, the final fallback can insert cards with `Dead (0%)` primary **Effect Prerequisites**, and copy limits are hardcoded to 3-of Units/Commands and 2-of Bases rather than 4-of core staples and 2–3-of situational tech.
3. **Fixed Turn 4 prerequisite window ignoring card Level and Draw/Search filtering**: `ADR-0008` evaluated every non-`DECK` **Effect Prerequisite** at a fixed Turn 4 (`9 cards seen`) window. In real play, Lv. 1–3 Pilots and **Command Pilots** (`28%` of pure Pilots and `66%` of Command Pilots) come online by Turn 3 (`8 cards`), Lv. 5–7 bosses cannot deploy until Turns 5–7 (`10–12 cards`), and early draw/filter cards such as `GD01-118 Overflowing Affection` (`Draw 2, discard 1`) and `GD05-111 Airframe Seizure` (`Discard 1, draw 2`) plus target-matching `Deck Search` (`LOOK_TOP`) genuinely dig deeper into the deck to stabilize 2–3 copy combo partners.
4. **No Locked Seed Card support**: Players cannot pin favorite cards or partial brews into a **Strategy Blueprint** and have the generator build a legal, coherent shell around them.
5. **Destructive one-click overwrite**: Clicking Generate immediately replaces `activeDeck.mainDeck` before the player can compare candidates, inspect full deck analytics (`Card Grid`, `Deck Story`, `Synergy Graph`, `Radar & Curves`, `Matchups`, `Playbook`), or compare against the open deck.

## Decision

1. **Core-Package Discovery and Honest Top 3 Diversity.**
   - Generate up to **3** distinct **Candidate Decks** per **Strategy Blueprint** by discovering candidate **Core Packages** in the constrained pool—spanning **Trait** clusters, **Link Requirement** pair clusters, and non-Link mechanical engines (such as `Trash / Sacrifice`, `Self-Damage`, `Direct Damage`, `Blocker / Control`, `Ramp`, or low-cost `Rush` swarms) so strategies that do not rely on Links are never forced into Link-only shells.
   - When `colors` is empty (`Auto Best 2`), evaluate all **10 two-color pairs** and all **5 mono-color pools** (respecting any colors auto-anchored by **Locked Seed Cards**), allowing tight single-color packages to compete without weak splashes and encouraging Top 3 candidates to span distinct `(Color Set, Core Package)` identities.
   - Enforce meaningful diversity across the returned Top 3: any two returned **Candidate Decks** must differ by at least **16 card slots out of 50** (`<= 68%` slot overlap). When narrow **Generation Constraints** or heavy **Locked Seed Cards** prevent forming 3 genuinely distinct coherent builds, return **1 or 2** candidates honestly with an explanatory note rather than padding with near-clones.

2. **Iterative Live-Deck Assembly, Hard Structural Invariants, and Full-Activation Weighting.**
   - Assemble each candidate iteratively instead of using blind empty-deck passes:
     1. Place all **Locked Seed Cards** verbatim first.
     2. Seed the candidate's **Core Package** (linked `UNIT` + `PILOT`/`Command Pilot` pairs across all Levels `Lv. 1–6`, or mechanical enabler-payoff mini-engines) so early combo pieces draft with their partners rather than being rejected prematurely.
     3. Iteratively fill remaining slots by re-scoring eligible cards against the live partial deck after each pick/pair batch, followed by a post-assembly repair pass.
   - Enforce these invariants (unless explicitly overridden by a player's **Locked Seed Card** or an impossible narrow constrained pool):
     - **Hard invariant — Zero Orphan Pilots**: Never add a pure `PILOT` card that matches zero **Link Requirements** on Units in the deck. If a pool lacks linked Pilots to reach a strategy's `pilots` target ratio, fill remaining slots with matching **Command Pilots** or on-strategy Units/Commands rather than creating an **Orphan Pilot**. **Command Pilots** remain valid both as Link/Pair partners (including exact `【Main】` vs. `【Action】` paired-command re-fire timing) and as playable Commands without ever counting as **Orphan Pilots**.
     - **Hard invariant — Zero Dead Primary Prerequisites**: Never add a card with a `Dead (0%)` `primaryClause: true` **Effect Prerequisite**.
     - **Non-Link and Unpaired Link Unit handling**: Cards with no `Link Requirement` are never penalized and compete equally on strategy fit, curve, **Effect Styles**, Traits, and engine synergy. Units with a printed `card.link` (`primaryClause: false`) strongly prefer pairing with matching Pilots or **Command Pilots**, but are not hard-banned when their raw stats, curve, or unconditional abilities remain best-in-slot.
     - **Partially-effective cards (`primaryClause: false`) vs. Full-Kit Priority**: Cards whose unconditional body/keyword/ability works while a secondary bonus clause is inactive remain legal candidates, scored on their working half with `0` strategy credit for dead secondary **Effect Styles** and a mild secondary penalty (`-30`). Cards that are (or become within the Core Package) 100% fully effective receive full `1.0×` effect points, active **Card Synergy** bonuses, and an explicit full-activation priority so fully-active options cleanly outrank partially-active peers.
     - **Role-aware copy counts**: Favor `4`-ofs for Core Package staples, Link pairs, and Turn 1–2 curve plays, and `2–3`-ofs for high-Lv finishers, `BASE` cards, and situational `COMMAND`s (always clamped by `maxCopiesPerCard` and **Restricted Card** limits).

3. **Lv.-Scaled Turn 3–7 Prerequisite Window and Bounded Draw/Filter/Search Boost.**
   - Extend `evaluatePrerequisiteOdds` in `lib/effect-parser/prerequisite-odds.ts` so the generator, Hexagon radar, **Selection Rationale**, and `CardDetailDrawer` continue sharing one rulebook (`ADR-0008`):
     - **Lv.-scaled base window** (for non-`DECK` prerequisites): `playTurn = clamp(ownerCard.lv ?? 4, 3, 7)` and `baseWindow = 5 + playTurn` (`Turn 3 = 8` cards for Lv. 1–3, `Turn 4 = 9` for Lv. 4, `Turn 5 = 10` for Lv. 5, `Turn 6 = 11` for Lv. 6, `Turn 7 = 12` for Lv. 7+). Turn 3 is the floor because Lv. 1–3 Pilots and **Command Pilots** deploy by Turn 3 while keeping a 4-of named partner `Reliable` (`51.4% >= 50%`).
     - **Bounded Draw / Filter / Search boost**: For non-`DECK` prerequisites, sum expected extra cards seen from deck cards playable at `lv <= playTurn` (excluding Burst-only or Dead-gated draws) using their compiled AST `DRAW` count (including early looters such as `GD01-118 Overflowing Affection` and `GD05-111 Airframe Seizure`, which dig `2` cards deep even while discarding `1`) and target-matching `LOOK_TOP` `Deck Search` count:
       $$\text{boost} = \min\Big(4,\ \text{round}\big(\sum \text{qty} \times \text{cardsDug} \times 0.25\big)\Big)$$
       producing `effectiveWindow = baseWindow + boost` (with `0.25` reflecting the ~25% share of a 50-card deck naturally seen by Turns 3–7).
     - **Hard guardrails**: Blind top-deck flips (`zone === 'DECK'`, `LOOK_TOP N`) remain strictly at `N` (never boosted by turn number or Draw/Search), and `matchCount === 0` always stays `Dead (0%)`.
     - **Transparent UI display**: Surface the exact window formula in card inspection and formula views (for example, `Turn 6 (11 base + 2 Draw/Search = 13 cards)`).

4. **Deterministic Declarative Ranking (`CANDIDATE_RANKING_RULES`).**
   - Rank assembled candidates deterministically using one declarative 4-pillar rule table (`0–100`) derived strictly from `analyzeDeck` and `buildDeckSynergyGraph` outputs (visible under the existing `"See exact formula"` toggle):
     - **35% Strategy & Target Radar Alignment**: Selected **Build Deck Strategy** match % plus closeness to the 6 `targetHexagon` slider values.
     - **35% Deck Coherence & Health**: Link coverage (guarded by `linkUnitsQty > 0` so intentional non-Link decks are graded on Trait density, engine **Card Synergy**, and flaw cleanliness instead of being penalized for `0%` Link coverage), Tier 1/2 **Card Synergy** density, top **Trait** share, and deductions for any remaining flaws, `Dead`, or `Shaky` cards.
     - **20% Curve & Early Playability**: Turn 1–2 early play odds, type-ratio balance, and low top-end brick risk.
     - **10% Trait Focus & Seed Support**: Share of **Trait Focus** cards and prerequisite/Link support for **Locked Seed Cards** (redistributed proportionally into **Deck Coherence** when neither is set).

5. **Locked Seed Card Persistence, Color Auto-Anchoring, and Fail-Closed Pool Feasibility.**
   - Store optional `lockedSeeds?: DeckEntry[]` on `StrategyBlueprint` (defaulting to `[]` inside `normalizeBlueprint` for full backward compatibility with saved `localStorage` decks; up to 50 total seed slots).
   - Treat each **Locked Seed Card** as an **exact copy count** (`1..effectiveMaxCopies`, editable per seed chip).
   - Auto-anchor `colors` from colored **Locked Seed Cards** whenever `colors` is `Auto Best 2` or 1-color (up to the 2-color cap).
   - Fail `evaluateConstraintFeasibility` closed with explicit per-seed conflict messages whenever locked seeds violate **Deck Legality** (>2 colors, **Banned Card**, **Restricted Card** cap, **Banned Pair**, >50 total copies) or active **Generation Constraints** (set pool, cost/Lv. cap, rarity cap, strict trait/link lock) rather than silently dropping seeds or loosening constraints.
   - Provide two ergonomic UI entry points: an inline **Locked Seed Cards** search picker + copy chips inside `StrategyGeneratorPanel.tsx`, and a one-click **Pin as Seed** toggle on cards in the open deck (`Card Grid` and `CardDetailDrawer.tsx`) plus **"Pin current deck"** / **"Clear seeds"** shortcuts for partial brews.

6. **Non-Destructive Live Workspace Preview and Commit Flow.**
   - Clicking Generate populates the reserved `top3-candidate-picker` slot in `StrategyGeneratorPanel.tsx` with side-by-side **Candidate Deck** cards (package identity, colors, **Deck Tactical Profile** match %, 3–4 ace `<CardArtwork>` thumbnails, overall score, health/Link summary, and diff summary against the open deck) **without** overwriting `activeDeck`.
   - Clicking any candidate card (or switching a 4-way pill bar: `Current Deck` | `#1` | `#2` | `#3`) switches the entire `DeckWorkspace.tsx` surface (`DeckSummaryStrip`, `Card Grid`, `Deck Story`, `Synergy Graph`, `6-Axis Radar & Curves`, `Matchups`, `Playbook`, and `CardDetailDrawer`) into read-only live preview of that **Candidate Deck** with a sticky preview banner (`Apply to Current Deck`, `Save as New Deck`, `Back to Current Deck`) and a faint dashed Current Deck overlay on `HexagonRadar` when the open deck has cards.

## Considered Options

- **Always force 3 candidates regardless of pool size**: Rejected because tightly constrained pools (for example, single-set + Strict Trait Lock + locked seeds) would produce near-duplicate padding decks; returning 1–3 honest distinct candidates preserves trust.
- **Keep fixed Turn 4 (`9`-card) window or flat `+0.5` Draw bonus**: Rejected because fixed Turn 4 under-credits Lv. 5–7 bosses (`10–12` natural draws) while ignoring Turn 3 Lv. 1–3 Pilots/Command Pilots, and a flat `+0.5` bonus failed to distinguish `Draw 1` cantrips from Turn 1–2 `Draw 2, discard 1` filters (`GD01-118`, `GD05-111`).
- **Minimum-copy vs. exact-copy Locked Seed Cards**: Rejected minimum-copy semantics so players pinning a 2-of tech card or 3-of finisher get predictable slot counts instead of the generator silently inflating pinned cards to 4 copies.
- **Dedicated stripped-down candidate preview modal**: Rejected in favor of reusing the full `DeckWorkspace` in non-destructive live preview mode so players can inspect `Card Grid`, `Deck Story`, `Synergy Graph`, `Radar & Curves`, `Matchups`, and `Playbook` identically across all 3 candidates and their current deck.

## Consequences

- Updating `evaluatePrerequisiteOdds` with the Lv.-scaled Turn 3–7 base window and bounded `+4` Draw/Filter/Search boost will shift prerequisite percentages and Formula C2 scores on high-Lv and high-draw decks; implementation must re-baseline `scripts/eval_snapshot.ts` and verify that trap decks (`Broken Duel Gundam`, zero-support payoffs) still fail cleanly.
- `StrategyBlueprint.lockedSeeds` is optional and normalized to `[]`, requiring zero destructive migration for existing `localStorage` saved decks.
- Implementation proceeds in two sequential `wayfinder:task` tickets: (1) engine prerequisite odds, **Locked Seed Card** persistence & **Pool Feasibility**, iterative Core-Package Top 3 generation, `CANDIDATE_RANKING_RULES`, tests, and snapshot re-baseline; and (2) **Locked Seed Card** UI, Top 3 comparison cards, and non-destructive live `DeckWorkspace` preview + verification.
