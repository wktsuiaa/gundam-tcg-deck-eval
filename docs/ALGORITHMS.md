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
- **Effect Prerequisite Enforcement (`extractEffectPrerequisites`)**:
  - `4` copies minimum for single-target / pair prerequisites (e.g., `(MF) Unit`, `Purple Pilot`, `(ZAFT) Link Unit`).
  - `8` copies minimum for density, deck search (`LOOK_TOP (Trait)`), Trash recursion (`DEPLOY_FROM_TRASH` / `ADD_FROM_TRASH_TO_HAND`), Trash-count (`TRASH_COUNT_AT_LEAST`), or mill-scaling effects (`GD04-116`).
  - Against a populated deck (`currentEntries.length > 0`), unmet `primaryClause` prerequisites apply a `-70` fit penalty (`-30` for secondary bonuses like `GD05-121` or `GD04-114`) with an explicit `Requires (...)` reason, while Enablers that satisfy a chosen card's missing **Effect Prerequisite** gain up to `+30` coherence. Against an empty deck (`[]`), Trait prerequisites check eligibility within `focusPool` (if `traitFocus` is set) or the constrained pool.

## 4. Constraint Filtering, Banlist Rules & 3-Pass Strategy Generation (`generateStrategyDeck`)

1. `filterPoolByConstraints` filters unique base prints by official **Banned Card** status (unless `ignoreBanList` is enabled), `allowedPackageCodes`, `maxCost`, `maxLv`, `rarityCap`, target `colors`, and `strictTraitLinkLock` (which restricts to any selected `traitFocus` via OR logic + their Link partners, or Link-capable Unit/Pilot pairs if no trait is chosen).
2. `evaluateConstraintFeasibility` sums `getEffectiveMaxCopies` (capping **Restricted Cards** such as `ST02-016` at 2 copies) to verify that at least 50 Main Deck card slots are reachable.
3. If `colors` is empty (**Any — Auto Best 2**), all 10 two-color combinations (`Blue`, `Green`, `Red`, `Purple`, `White`) are scored on their top 25 recommended cards, and the highest-scoring legal pair is selected.
4. **3-Pass Sequential Selection** prevents empty-deck scoring from importing dead-brick Commands and enforces **Banned Pair** exclusions dynamically (including both explicit pairs and any two distinct Lv.2 / Cost 1 / 2 AP / 2 HP vanilla Units):
   - **Pass 1 (Units)**: Ranks against the pool & `traitFocus` and fills Cost ≤ 2 early Units + curve Units while skipping `primaryClause`-blocked Units and locking out conflicting **Banned Pair** partners once a member is chosen.
   - **Pass 2 (Pilots & Bases)**: Re-scores candidates via `getRecommendedCardsForStrategy` against chosen Units, prioritizing Pilots that `[Link]` (`+35` per matched Unit) or unlock a chosen Unit's **Effect Prerequisite** (`+50`), while respecting Restricted caps and Pilot pair bans.
   - **Pass 3 (Commands & Fill)**: Re-scores remaining candidates against chosen Units + Pilots + Bases, selecting legal Commands (`unmetPrimary === false`) up to target Command count, filling remaining slots cleanly, and falling back to gated cards only if the constrained pool cannot reach 50 cards otherwise.

## 5. Hypergeometric Odds & Turn-by-Turn Win Chance (`computeTurnWinChances`)

- Opening hand probabilities use exact combinatorics (`hypergeometricAtLeast(50, S, 5, 1)`).
- For Turns `t = 1..6`:
  - `cardsSeen = 5 + (turnOrder === 'second' ? 1 : 0) + (t - 1)`.
  - `effectiveLv = turnOrder === 'second' && t <= 4 ? t + 1 : t`.
  - Combines **Matchup Edge** (`evaluateMatchupBetween`), **Opening Hand State offset** (`optimal +11`, `average 0`, `mulliganed -9`), **Curve Hit %**, **Link-Pair Readiness %**, and **Pacing Tempo Delta** clamped to `[14%, 90%]`.

## 6. Match Sandbox Best-Move Advisor (`evaluateSandboxBestMoves`)

Enumerates all legal `MAIN` phase actions for the active side (`DEPLOY_UNIT`, `PAIR_PILOT`, `DEPLOY_BASE`, `PLAY_COMMAND`, `ATTACK_SHIELD`, `ATTACK_UNIT`, `PASS_TURN`), simulates tactical value (lethal shield detection, `[Link]` immediate-attack haste, `<Blocker>` walls, favorable trades preserving `<First Strike>`, and Command removal targeting the opponent's highest-AP Unit), and ranks the Top 3 moves with Win-Chance delta (`winDeltaPct`).
