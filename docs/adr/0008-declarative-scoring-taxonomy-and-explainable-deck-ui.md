# 0008. Declarative Scoring Rulebook, System-Computed Effect Styles, Goalpost Hexagon, 3-Tier Card Synergy, and Player-First UI

Status: accepted (extends ADR-0007 derived-field seam, supersedes ADR-0005 vocabulary and Attack / Ping axis)

## Context

An audit of `lib/effect-parser/styles.ts`, `lib/effect-parser/prerequisites.ts`, `lib/effect-parser/synergy.ts`, `lib/deck-engine/card-signals.ts`, `lib/deck-engine/hexagon.ts`, `lib/deck-engine/strategy-meta.ts`, `lib/deck-engine/candidate-ranking.ts`, `lib/deck-engine/selection-rationale.ts`, and the three deck-building UI surfaces (`StrategyGeneratorPanel.tsx`, `DeckWorkspace.tsx`, `CardDetailDrawer.tsx`) exposed five compounding transparency and accuracy flaws:

1. **Drifting rulebooks**: Scoring logic and UI descriptions lived in five separate files that contradicted each other (for example, `strategy-meta.ts` described `Attack / Ping` as covering AP boosts while `styles.ts` ignored positive `MODIFY_AP`, and `computeHexagonAndBreakdowns` discarded single-card `liquidity`, `synergy`, and `control` scores).
2. **Coarse, wrong-side `Effect Styles` and missing tags**: Across the `1,087` main-deck canonical cards, `137` functional cards had `effectStyles: []` (such as `EB01-013 Red Gundam(0085)` and `GD01-016 Jegan`), `Board / Deploy` mixed defensive walls with token swarms, and `44` self-cost or self-harm cards received enemy-facing labels (`GD05-052 Sazabi` and `GD01-005 Unicorn Gundam (Unicorn Mode)` labeled `Removal / Disrupt`; `GD02-058 Ryusei-Go` labeled `Attack / Ping`).
3. **Flat single-field prerequisites with binary cliffs**: Across `1,087` main-deck cards, `291` require two or more attributes on the same teammate (`38` require three or more, such as `GD01-045 Duel Gundam (Assault Shroud)` needing a `(ZAFT)` `UNIT` at `Lv. <= 4` and `GD01-069 Strike Rouge` needing a `White` `UNIT` with `<Blocker>`). Flat separate-field checks and binary `minCopies: 4 | 8` cutoffs produced false positives on mix-and-match or high-level decks and jumped discontinuously from `0%` to `100%`.
4. **Twin Hexagon corners, hidden slider mixing, and conflicting inputs**: `Aggro / Pressure` and the old `Attack / Ping` axis overlapped across combat stats and keywords, `<Support>` incorrectly credited `Card Liquidity`, `Control / Disruption` double-counted removal steps, `blendTargetHexagon` silently mixed `35%` hidden strategy weights into user sliders, and manual `Pacing` and `Effect Style` pickers conflicted with **Build Deck Strategy**.
5. **Flat synergy keys and engineer-heavy UI**: Flat `SynergyNodeKey` edges missed **Command Pilot** `【Main】` versus `【Action】` timing precision (`GD05-044 Gundam Rose` versus `GD06-066 Shadow Gundam`), missed `(Special Move)` and `Self-Sacrifice` fodder engines, drew false edges from enemy removal spells to friendly `【Destroyed】` Units, credited `cost -N` cards as `AP_THRESHOLD_5` enablers, and buried card health and teamwork behind multi-step wizards and repeated text lists.

## Decision

1. **One Single Declarative Rulebook.** Replace scattered heuristics with a two-layer declarative rule registry: AST-level rule tables in `lib/effect-parser/` for pre-compiled `effectStyles`, composite `prerequisites`, and 3-Tier **Card Synergy** primitives; and deck-engine rule tables in `lib/deck-engine/` for Hexagon axes, **Build Deck Strategy**, **Deck Tactical Profile**, and **Deck Coherence**. Every rule pairs `{ id, label, summary, predicate, weight/threshold }` and emits on-demand `RuleHit[]` traces for the UI while keeping pre-compiled **Effect Shard** JSON files compact (no explanatory prose stored in shards).

2. **Clean-Slate 22 System-Computed Effect Styles (6 Folders) and Composite Probabilistic Prerequisites.**
   - Remove the old 6 **Effect Style** names cleanly with no legacy auto-mapping (saved decks keep all cards and simply clear old style selections). Make **Effect Styles** 100% system-computed and remove them from the Deck Generator input form. Keep Card Type (`UNIT`, `PILOT`, `COMMAND`, **Command Pilot**, `BASE`) orthogonal to **Effect Styles**.
   - Classify cards into 22 fine-grained **Effect Styles** across 6 folders (plain-stat cards display `"Stats only"`):
     - **Offense & Combat**: `Direct Damage`, `AP Boost`, `Combat Keywords`, `Combat Mobility`
     - **Enemy Removal & Control (enemy targets only)**: `Enemy Destroy`, `Bounce & Deck`, `Rest & Disrupt`, `AP Shrink`
     - **Defense & Board**: `Blocker & Ready`, `Repair & Heal`, `Damage Shield`, `Token & Deploy`
     - **Cards, Trash & Resources**: `Card Draw`, `Deck Search`, `Trash Payoff`, `Ramp & Cost`
     - **Pairing & Links**: `Pair Utility`, `Link Payoff`
     - **Setup & Self-Cost**: `Trash Fuel`, `Death Trigger`, `Self-Damage`, `Self-Sacrifice`
   - Enforce seven corpus-verified sorting rules:
     1. Gate `Direct Damage`, `Enemy Destroy`, `Bounce & Deck`, `Rest & Disrupt`, and `AP Shrink` strictly on non-friendly targets (`owner !== 'SELF'`).
     2. Gate `Damage Shield` strictly on protective rules; self-downsides (`CANT_ATTACK`, `CANT_CHOOSE_ENEMY_PLAYER`, `DEPLOYED_RESTED`, such as `ST01-009 Zowort` and `GD02-018 Taurus`) never earn `Damage Shield`.
     3. Route `SET_ACTIVE` only for friendly targets: `<Blocker>` or same-clause `CANT_ATTACK` untaps (`GD01-069 Strike Rouge`) map to `Blocker & Ready`; attacker untaps (`GD02-069 Zeta Gundam`) map to `Combat Mobility`; untapping an opponent's Unit (`EB01-005 Zeta Gundam Ⅲ P2 Type`) maps to neither.
     4. Route mass `"all Units"` damage sweepers (`GD01-024 Wing Gundam Zero`) to `Direct Damage` only, reserving `Self-Damage` for effects that explicitly target friendly Units or reward being damaged.
     5. Route `LOOK_TOP` by picked destination: hand or deck rearrangement maps to `Deck Search`, Battle Area deployment (`GD01-045 Duel Gundam (Assault Shroud)`) maps to `Token & Deploy`, and pairing onto a Unit maps to `Pair Utility`.
     6. Trigger `Token & Deploy` for `DEPLOY_TOKEN` only when the token is deployed for `owner === 'SELF'` (ignoring opponent-gifted tokens such as `GD06-115 Teaching New Techniques`).
     7. Preserve a `【Burst】` indicator on Burst-only abilities (such as `GD03-048 GFreD`) alongside their real **Effect Style**.
   - Replace flat 5-kind `EffectPrerequisite` cutoffs with **one combined composite teammate filter** per ability (evaluating Trait, Card Type, Color, Name, Level, and **Keyword Ability** together on the same teammate) plus hard mechanical engine checks (such as `Deploy from Trash` for `GD03-062 GX-Bit`). Score each restricted ability inside a 50-card deck using hypergeometric hit probability (top `N` cards for `LOOK_TOP` tutors, 9 cards seen by Turn 4 for board/engine requirements):
     - **Dead (`0%`, 0 matches)**: contributes `0` locked-effect points and surfaces a red warning.
     - **Shaky (`1–49%`)**: contributes partial reliability-scaled credit and surfaces an amber warning.
     - **Reliable (`50%+`)**: contributes full credit.
     Always display both the traffic-light status and the exact percentage plus match count (for example, `Shaky · 44% (8 matches)`). Match-time conditions (hand size, Shield count, turn ownership) remain plain info notes and never mark a card Dead.

3. **Non-Overlapping 6-Axis Hexagon (Axis Set 2) and Goalpost Formula C2.**
   - Replace the overlapping `Aggro / Pressure` + `Attack / Ping` pair with six non-overlapping axes:
     - `Early Speed` (Turn 1–2 curve, opening-hand odds, `Combat Mobility`, `Token & Deploy`)
     - `Firepower / Ping` (`Direct Damage`, `AP Boost`, all four combat keywords, attack triggers, heavy AP)
     - `Defense / Survival` (high HP, `BASE` cards, `Blocker & Ready`, `Repair & Heal`, `Damage Shield`)
     - `Card & Resource Flow` (`Card Draw`, `Deck Search`, `Trash Payoff`, `Ramp & Cost`)
     - `Synergy / Teamwork` (Pilot–Unit Links, `Link Payoff`, `Pair Utility`, shared Traits, Setup combos)
     - `Control / Disruption` (`Enemy Destroy`, `Bounce & Deck`, `Rest & Disrupt`, `AP Shrink`, `COMMAND` cards)
   - Remove `<Support>` credit from Card Liquidity and eliminate `Control / Disruption` double-counting.
   - Replace naive 50-card averaging and opaque multipliers with **Formula C2** against published per-axis full-strength targets: sum reliability-scaled card points (so Dead abilities contribute `0`) plus explicit named Team Bonuses (Turn 1–2 hypergeometric deployment odds on `Early Speed`; Link coverage and top Trait share on `Synergy / Teamwork`), compute `pct = (totalPoints / axisTarget) * 100`, map linearly for `pct <= 80`, and apply `80 + 20 * (1 - exp(-(pct - 80) / 35))` above `80` (clamped to `100`) so normal scores stay calculator-exact while specialist decks separate cleanly in `80–95` instead of clipping flat to `100`.

4. **3-Tier Rule-Verified Card Synergy, 7 Unified Strategies, Auto-Computed Pacing, and Honest Sliders.**
   - Replace the flat 9-key `SynergyNodeKey` model with **3-Tier Rule-Verified Card Synergy**:
     - **Tier 1 (Direct Links and Hard Engines)**: Pilot–Unit Links (checking exact `【Main】` versus `【Action】` timing on paired **Command Pilot** re-fire Units such as `GD05-044 Gundam Rose` versus `GD06-066 Shadow Gundam`), hard engine triggers (`(Special Move)` Commands to `GD05-068 Shining Gundam (Super Mode)` / `GD06-071 Shining Gundam (Meikyo Shisui)` / `GD05-097 Domon Kasshu`, `Self-Damage` to `Barbatos`, `Deploy from Trash` to `GX-Bit`), and multi-attribute composite teammate filters.
     - **Tier 2 (Verified Setup to Payoff and Broad Trait Support)**: `Self-Sacrifice` (`GD05-049 Sazabi`, `GD05-052 Sazabi`) with `Death Trigger` (`GD05-053 Quess's Jagd Doga`) or `Token` fodder, `Trash Fuel` with `Trash Payoff`, enemy-state setups (`Rest`, `Direct Damage`, `AP Shrink`) to matching finishers, `AP Boost` to `AP 5+` payoffs (only when printed `AP < 5`), friendly `BASE` support (`GD05-128 Gundam Fight`, `GD05-129 Axis`), and broad single-trait pools (such as `(MF)` Units — kept out of Tier 1 to avoid arrow flooding). Emit zero edges from enemy removal to friendly `【Destroyed】` Units and zero `AP_THRESHOLD_5` enabler edges from `cost -N` cards.
     - **Tier 3 (Passive Shared Trait)**: Cards sharing a printed Trait without direct ability interaction, kept separate and hidden by default on the **Synergy Graph**.
   - Unify **Build Deck Strategy** and **Deck Tactical Profile** in one rulebook across **7 strategies**—adding **`Trash / Sacrifice`** alongside `Rush / Aggro`, `Burn / Ping`, `Control / Attrition`, `Ramp / Big Unit`, `Link / Synergy Combo`, and `Midrange / Value`. Score finished decks with transparent `0–100%` match percentages instead of brittle keyword counts (`breachCount >= 6`, `repairCount >= 6`).
   - Remove **Pacing** as a manual Deck Generator input and auto-compute it (`Fast / Early Rush`, `Midrange`, `Late-Game Control`, `Ramp / Late Boss`) from curve and `Early Speed`. Eliminate hidden `65/35` `blendTargetHexagon` blending by loading each strategy's preset directly into the 6 sliders (with a `"Reset to strategy defaults"` action), and rename the workspace label from `"Tactical Style"` to **Deck Tactical Profile**.

5. **Player-First Layout A UI.**
   - **Quick Build (`StrategyGeneratorPanel.tsx`)**: Replace the multi-step wizard with a single-screen 2-click Quick Build card (Colors + optional Trait + 7 **Build Deck Strategies** -> Generate button with a reserved slot for the upcoming Top 3 candidate deck picker), collapsing Constraints and the honest 6 Radar Sliders into one `"Advanced Tuning"` drawer.
   - **Deck Workspace (`DeckWorkspace.tsx`)**: Add a 1-Glance Summary Strip showing auto-computed Pacing, clickable **Deck Tactical Profile** `%` badges, a clickable Health filter pill (`Dead` / `Shaky`), core stats (`Main 50/50 · Resource 10/10 · Avg Cost · Avg Lv. · Link Rate`), and clickable **Effect Style** highlight chips. Render real `<CardArtwork>` 5:7 thumbnails with on-card status and Link pills across a **`Card Grid` | `Deck Story` (`Selection Rationale`) | `Synergy Graph`** view switch. Pair an interactive 6-Corner Radar (plain-English corner stories and clickable top contributors) with a Deck Statistics & Curves panel (Type Split plus Cost and Level curves), controlled by **one quiet `"See exact formula"` toggle** (OFF by default).
   - **Deck-Aware Card Inspector (`CardDetailDrawer.tsx` + `GundamAtlasApp.tsx`)**: Pass active deck context so clicking any card shows *(1) What this card does* (Payoffs vs. Setup chips, restriction note, Compatible Link Partners including **Command Pilots**) and *(2) How it fits your open deck* (live Dead / Shaky / Reliable hit odds with fix tips, Tier 1 and Tier 2 teammates already in the deck, and 6-bar strengths).

## Considered Options

- **Group Effect Styles by Card Type × Role or Game Zone**: Rejected after corpus experiments across all `1,087` main-deck cards. Card Type × Role duplicated Removal/Utility across four folders and blurred specific mechanics (`GD05-052 Sazabi` collapsed to `Unit: Value / Ramp`); Game Zone grouped friendly `AP Boost` with enemy `AP Shrink` and left a `25.5%` catch-all plus a 2-card ghost tag. Gameplay Function with a Setup/Self-Cost folder produced 22 balanced tags (`1.0%–11.4%`) and zero wrong-side labels.
- **Keep 6 Effect Styles, legacy mapping, or manual generator Effect Style / Pacing inputs**: Rejected to eliminate conflicting inputs (such as `Early Rush` + `Control / Attrition`), remove mixed buckets (`Board / Deploy`), and start from a clean schema.
- **Flat separate-field prerequisites with binary `4 | 8` cutoffs**: Rejected because `291` cards require composite multi-attribute filters on the same teammate and binary cutoffs falsely passed `GD01-045 Duel Gundam` (Lv.5+ `(ZAFT)` only) and `GD01-069 Strike Rouge` (White Pilots + Blue `<Blocker>`s).
- **Axis Set 1 (current 6 names sharpened) and Axis Set 3 (Unified Offense + dedicated Ramp & Top-End)**: Rejected after calibrating 16 real 50-card decks (including `ST01`–`ST06`, `Red/White MF`, `Purple Sazabi`, non-`<Breach>` Rush, and non-`<Repair>` Control). Set 1 retained `Aggro`/`Attack` tension; Set 3 left Ramp near `0–10` on 5 of 14 decks and correlated Ramp with Defense (`r = 0.62`). Axis Set 2 minimized twin-corner overlap with zero dead corners.
- **Formula A (plain 50-card average) and Formula B (hard 100-cap division)**: Rejected Formula A because it crushed focused 18-card Draw (`15/100`) and 22-card Control (`13/100`) decks; preferred Formula C2 over Formula B so specialist decks distinguish cleanly in `80–95` while `0–80` remains exact linear division.
- **Flat 13-key synergy list**: Rejected because it mixed Tier 1 direct engines with broad trait pools (`100` noisy `(MF)` edges) and missed exact `【Main】` versus `【Action】` paired **Command Pilot** timing.
- **Layout B (guided 3-step wizard + duplicate Rationale list + 18+ inline `"Show math"` buttons)**: Rejected after interactive prototype comparison (`4–5` clicks to build and `1+` scroll to spot Dead cards versus Layout A's `2–3` clicks, `0` scrolls, and `1` quiet formula toggle).

## Consequences

- Existing saved decks retain all cards while `normalizeBlueprint` clears legacy `effectStyles`, `pacing`, and renamed `targetHexagon` keys cleanly.
- `scripts/eval_snapshot.ts` will be re-baselined when the new Axis Set 2 + Formula C2 engine lands, keeping archetype ordering verified across `ST01`–`ST06`, `Red/White MF`, `Purple Sazabi`, non-`<Breach>` Rush, non-`<Repair>` Control, and `Broken Duel Gundam` trap decks.
- Implementation proceeds in three sequential `wayfinder:task` tickets downstream of `schemaVersion: 3` Lowering (`#13`, `#14`): AST-layer rules and shard regeneration, deck-engine rule tables and snapshot re-baseline, and Layout A UI.
- Open downstream design tickets consume these contracts cleanly without duplicating scope: **Synergy Graph** non-overlapping layout tuning, Top 3 package-coherent generation with Seed-Card Locking, and rules-verified **Playbook Combos**.
