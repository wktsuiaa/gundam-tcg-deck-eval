# Calculations & Algorithms

## 1. 6-Axis Hexagon Scoring (`computeHexagonAndBreakdowns`)

Every deck is evaluated across six normalized `0–100` Axis Set 2 corners (`HEXAGON_AXIS_META`) driven by the declarative `CARD_AXIS_RULES` table (`evaluateCardAxisSignals`) and **Formula C2**:

- **Early Speed** (target `94`): Turn 1–2 curve density, opening-hand and Turn 2 double-drop hypergeometric odds (named Team Bonuses), `Combat Mobility`, and `Token & Deploy`.
- **Firepower / Ping** (target `112`): `Direct Damage`, `AP Boost`, `Combat Keywords` (`<Breach>`, `<First Strike>`, `<High-Maneuver>`, `<Suppression>`), `【Attack】` triggers, and high-AP hitters.
- **Defense / Survival** (target `92`): High-HP bodies, `BASE` cards, `Blocker & Ready`, `Repair & Heal`, and `Damage Shield`.
- **Card & Resource Flow** (target `66`): `Card Draw`, `Deck Search`, `Trash Payoff`, and `Ramp & Cost`. `<Support>` contributes zero flow credit.
- **Synergy / Teamwork** (target `164`): Pilot–Unit Links, `Link Payoff`, `Pair Utility`, Setup/Self-Cost engines, plus named Team Bonuses for Link coverage, top Trait share, and Tier 1 / Tier 2 verified **Card Synergy** edges.
- **Control / Disruption** (target `64`): Enemy-facing `Enemy Destroy`, `Bounce & Deck`, `Rest & Disrupt`, `AP Shrink`, and `COMMAND` flexibility without double-counting removal or counting `Direct Damage` / self-cost cards.

For each card, effect-locked rules are scaled by live 50-card prerequisite reliability (`computeCardEffectReliability`; `Dead 0%` contributes `0` locked-effect points). **Formula C2** maps `pct = (totalPoints / axisTarget) * 100` linearly for `0–80`, and applies `80 + 20 * (1 - exp(-(pct - 80) / 35))` above `80` (clamped to `100`). Every `AxisBreakdown` exposes `rawPoints`, `cardPoints`, `teamBonusPoints`, `targetPoints`, `linearPct`, `teamBonuses`, `topContributors`, and on-demand `ruleHits`.

## 2. Effect Style Detection (`detectEffectStyles` & 22 System-Computed Styles)

Card effect text is lowered offline (see [architecture](architecture.md#effect-lowering-pipeline)) into typed abilities and pre-classified into `compiledEffect.effectStyles` via the 22 declarative `EFFECT_STYLE_RULES` across 6 folders (`Offense & Combat`, `Enemy Removal & Control`, `Defense & Board`, `Cards, Trash & Resources`, `Pairing & Links`, `Setup & Self-Cost`). `detectEffectStyles` reads `card.compiledEffect.effectStyles` directly (falling back to `extractEffectStyles` only for custom in-memory cards). **Effect Styles** are 100% system-computed and are no longer selected manually in `StrategyBlueprint`.

## 2b. Unified 7 Build Deck Strategies, Auto-Computed Pacing & Honest Sliders

`TACTICAL_STYLE_META` holds one unified rulebook for all seven **Build Deck Strategies**: `Rush / Aggro`, `Midrange / Value`, `Control / Attrition`, `Ramp / Big Unit`, `Link / Synergy Combo`, `Burn / Ping`, and `Trash / Sacrifice`.

- Each strategy declares an exact 6-axis `targetHexagon` preset (loaded directly into the UI sliders with a reset action; hidden `65/35` `blendTargetHexagon` blending is removed), `favoredEffectStyles`, `deckRatioTargets`, recommendation `cardFitRules`, and weighted `deckProfileRules` (summing to 100).
- `classifyPacingAndStyle` evaluates declarative `PACING_RULES` (`Fast / Early Rush`, `Midrange`, `Late-Game Control`, `Ramp / Late Boss`) and scores all seven strategies from `0–100%` without brittle keyword counts, returning 1–3 ranked identities in `tacticalProfile`.
- Saved blueprints are upgraded cleanly by `normalizeBlueprint`, which drops legacy `effectStyles`, `pacing`, and renamed `targetHexagon` keys (`aggro`, `attack`, `tempo`, `liquidity`) without auto-mapping while preserving all saved deck cards.

## 3. Trait Coherence, Effect Prerequisites & Knowledge Map Enablers (Series & FAQs Excluded)

In `getRecommendedCardsForStrategy`:
- **Strict Scope**: Card **Series (`sourceTitle`)** and **Official Card FAQs (`faqs`)** are intentionally **excluded** from all recommendation, coherence, and constraint calculations. FAQs are stored purely for display in `CardDetailDrawer` and `RulesModal`.
- **Trait Coherence**: Awards `+56` coherence to `UNIT` / `PILOT` / `BASE` cards (and `+32` to `COMMAND` cards, keeping generic staples competitive) when matching any selected `traitFocus` (OR logic), up to `+28` proportional to shared Trait frequency with cards already in the deck (`sharedTraitHits × 4`), and `+20` when a card's effect tutors/buffs a Trait cluster present in the deck.
- **Pilot–Unit Linkage Coherence**: Awards `+36` (`+6` per additional matching partner up to `+18`) when a Pilot links with Units already in the deck (or `+34` for a Link Unit matching Pilots in the deck).
- **Effect Prerequisite Enforcement (`extractEffectPrerequisites` & `evaluatePrerequisiteOdds`)**:
  - Non-`DECK` **Effect Prerequisites** scale their base draw window by owner Level (`playTurn = clamp(ownerCard.lv ?? 4, 3, 7)`, `baseWindow = 5 + playTurn`, `8–12` cards) plus a bounded Draw/Filter/Search boost `min(4, round(sum(qty * cardsDug * 0.25)))` from deck cards playable at `lv <= playTurn` (excluding Burst-only and Dead-gated draws) using compiled AST `DRAW` counts and target-matching `LOOK_TOP` `Deck Search` counts. Blind top-deck flips (`zone === 'DECK'`) stay strictly at `N`, and `0` matches always stays `Dead (0%)`.
  - Against a populated deck (`currentEntries.length > 0`), unmet `primaryClause: true` prerequisites apply a `-70` fit penalty; dead secondary (`primaryClause: false`) prerequisites apply a `-30` penalty and zero strategy credit for dead secondary **Effect Styles** while scoring the card's unconditional half. Fully active cards receive full `1.0×` effect points and full-kit priority.

## 4. Constraint Filtering, Locked Seed Cards, Banlist Rules & Core-Package Top 3 Generation (`generateTopStrategyDecks`)

1. `filterPoolByConstraints` filters unique base prints by official **Banned Card** status (unless `ignoreBanList` is enabled), `allowedPackageCodes`, `maxCost`, `maxLv`, `rarityCap`, target `colors` (auto-anchored from colored **Locked Seed Cards** when `colors` is empty or 1-color up to 2 colors), and `strictTraitLinkLock`.
2. `evaluateConstraintFeasibility` validates **Locked Seed Cards** fail-closed against **Deck Legality** (`> 2` colors, **Banned Card**, **Restricted Card** caps, **Banned Pair** conflicts, `> 50` copies) and active **Generation Constraints** with explicit per-seed conflict messages, counting locked seeds at their exact locked quantities.
3. In **Any — Auto Best 2** (`colors: []`), `discoverCandidatePackages` evaluates all **10 two-color pairs** and all **5 mono-color pools** (respecting seed-anchored colors), discovering **Core Packages** across **Link Requirement** pair clusters (`Lv. 1–6` pure Pilots and exact-timing **Command Pilots**), **Trait** clusters, non-Link mechanical engines (`Trash / Sacrifice`, `Self-Damage`, `Direct Damage`, `Blocker / Control`, `Ramp`, `Rush`), and seed-anchored shells.
4. **Iterative Live-Deck Assembly & Repair (`assembleCandidateDeck`)**: places **Locked Seed Cards** verbatim first, seeds Core Package pairs/mini-engines, iteratively fills remaining slots by re-scoring eligible cards against the live partial deck with role-aware copy counts (`4`-of staples/Link/enablers, `2–3`-of finishers/Bases/tech), and runs a post-assembly repair pass enforcing zero **Orphan Pilots** and zero `Dead (0%)` `primaryClause: true` **Effect Prerequisites**.
5. **Deterministic Declarative Ranking (`CANDIDATE_RANKING_RULES`) & Diversity**: scores assembled candidates `0–100` across `35%` Strategy & Target Radar Alignment, `35%` **Deck Coherence** & Health (guarded by `linkUnitsQty > 0` so intentional non-Link decks are not penalized for `0%` Link coverage), `20%` Curve & Early Playability, and `10%` **Trait Focus** & Seed Support (redistributed into **Deck Coherence** when neither is set), returning **1–3** deterministic **Candidate Decks** differing by at least **16 of 50 slots** (`<= 68%` overlap) with an honest note when constrained pools yield fewer than 3 distinct builds. `generateStrategyDeck` remains backward-compatible by returning Candidate `#1`.

## 5. Hypergeometric Odds & Turn-by-Turn Win Chance (`computeTurnWinChances`)

- Opening hand probabilities use exact combinatorics (`hypergeometricAtLeast(50, S, 5, 1)`).
- For Turns `t = 1..6`:
  - `cardsSeen = 5 + (turnOrder === 'second' ? 1 : 0) + (t - 1)`.
  - `effectiveLv = turnOrder === 'second' && t <= 4 ? t + 1 : t`.
  - Combines **Matchup Edge** (`evaluateMatchupBetween`), **Opening Hand State offset** (`optimal +11`, `average 0`, `mulliganed -9`), **Curve Hit %**, **Link-Pair Readiness %**, and **Pacing Tempo Delta** clamped to `[14%, 90%]`.

## 6. Match Sandbox Best-Move Advisor (`evaluateSandboxBestMoves`)

Enumerates all legal `MAIN` phase actions for the active side (`DEPLOY_UNIT`, `PAIR_PILOT`, `DEPLOY_BASE`, `PLAY_COMMAND`, `ATTACK_SHIELD`, `ATTACK_UNIT`, `PASS_TURN`), simulates tactical value (lethal shield detection, `[Link]` immediate-attack haste, `<Blocker>` walls, favorable trades preserving `<First Strike>`, and Command removal targeting the opponent's highest-AP Unit), and ranks the Top 3 moves with Win-Chance delta (`winDeltaPct`).
