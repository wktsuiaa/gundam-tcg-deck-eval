# Gundam Deck Atlas

Deck construction, tactical profiling, and matchup evaluation for the Gundam Card Game.

## Language

**Strategy Blueprint**:
The player's deck-building preferences and restrictions—target colors, **Trait Focus**, **Build Deck Strategy**, **Generation Constraints**, optional **Locked Seed Cards**, and 6-axis Hexagon weights—used to score recommendations and generate **Candidate Decks** (while pacing and **Effect Styles** are system-computed).
_Avoid_: Filter preset, generator config

**Locked Seed Card**:
A player-pinned Main Deck card with an exact copy count inside a **Strategy Blueprint** that deck generation must include verbatim and build around, auto-anchoring colors and validated fail-closed against **Pool Feasibility** and **Deck Legality**.
_Avoid_: Must-include, pinned staple, forced slot

**Candidate Deck**:
One of up to three distinct, legal 50-card Main Decks generated around different core packages for a **Strategy Blueprint**, ranked deterministically for side-by-side comparison and non-destructive preview before applying or saving.
_Avoid_: Draft deck, recommendation variant, generated preset

**Build Deck Strategy**:
The single primary tactical identity chosen by the player to guide how a generated deck wins (one of Rush / Aggro, Midrange / Value, Control / Attrition, Ramp / Big Unit, Link / Synergy Combo, Burn / Ping, or Trash / Sacrifice).
_Avoid_: Tactical style, archetype tag (when referring to the player's generator selection rather than post-build deck analysis)

**Deck Tactical Profile**:
The one to three ranked tactical identities (with transparent match percentages) and auto-computed pacing tier inferred from an assembled deck's Hexagon radar, **Effect Styles**, and curve.
_Avoid_: Build Deck Strategy, Tactical Style

**Effect Style**:
A system-computed card-effect category (22 fine-grained styles across 6 folders separating Payoffs from Setup/Self-Cost mechanics) derived offline onto each **Compiled Card Effect** to describe cards, summarize decks, and drive transparent scoring rather than acting as a manual generator input.
_Avoid_: Keyword filter, mechanic tag, effect type

**Generation Constraint**:
A hard rule limiting which cards are eligible for recommendations and deck generation, such as allowed sets, copy limits, cost or level caps, rarity caps, or strict trait/link locking.
_Avoid_: Soft preference, recommendation weight

**Pool Feasibility**:
Whether the eligible card pool remaining after applying all **Generation Constraints** and **Locked Seed Cards** can legally form a 50-card Main Deck under the configured copy limit and **Deck Legality** rules.
_Avoid_: Deck legality

**Deck Legality**:
Whether an assembled deck satisfies all official tournament construction rules—deck sizes, color limit, copy limits, and the **Banned Card**, **Restricted Card**, and **Banned Pair** rules.
_Avoid_: Pool Feasibility

**Banned Card**:
A card designated as prohibited for tournament play, allowing zero copies across a deck.
_Avoid_: Excluded card, blocked card

**Restricted Card**:
A card capped below the standard four-copy limit by official tournament rules (for example, maximum two copies per deck).
_Avoid_: Limited card, semi-limited card

**Banned Pair**:
Two cards—either an explicit pair or any two distinct cards from a designated group—that are legal individually but prohibited from appearing together in the same deck.
_Avoid_: Conflict pair, mutual exclusion

**Trait Focus**:
An optional multi-select set of card traits (matched with OR logic) used to anchor coherence scoring and strict trait/link locking during recommendations and deck generation.
_Avoid_: Series filter, Faction lock

**Effect Clause**:
A single triggered or activated ability unit on a card, scoped by a timing header or **Trigger Event** and composed of an optional **Link Requirement**, **Guard Condition**, activation cost, target selector, and ordered resolution steps (including conditional *"instead"* upgrades).
_Avoid_: Effect line, card rule, effect tag

**Replacement Effect**:
A rule on a card that intercepts a specific game event before it resolves and substitutes a structured alternative outcome (for example, preventing damage or resting another permanent *"instead"*), applying at most once per event instance.
_Avoid_: Interrupt trigger, prevent step, continuous redirect

**Continuous Modifier**:
A passive, state-evaluated rule active while its source remains in scope and its **Guard Condition** holds—such as stat adjustments, keyword or trait grants, cost reductions, or `"can't"` prohibitions with structured source filters.
_Avoid_: Static trigger, continuous clause, passive step

**Trigger Event**:
The explicit gameplay occurrence inside an **Effect Clause** (such as being attacked, destroying an enemy card with battle damage, or recovering HP) that fires the clause when that event happens, distinct from passive state prerequisites.
_Avoid_: Inline when condition, continuous trigger, raw condition

**Guard Condition**:
The state prerequisite checked before an **Effect Clause** or conditional sub-step resolves (such as turn ownership, friendly Trait presence, hand size, or Trash count), evaluated independently of what **Trigger Event** fires the clause.
_Avoid_: Trigger text, raw condition, inline prefix

**Link Requirement**:
The explicit Pilot-to-Unit pairing criteria attached to a Link-gated **Effect Clause**, identifying the Pilot names or Traits a Unit requires or that a Pilot satisfies when linked.
_Avoid_: Link label, raw link text, pair filter

**Pair Filter**:
A Pilot trait, color, or level restriction on a pair-gated **Effect Clause** specifying which Pilots activate that clause when paired with a Unit.
_Avoid_: Link Requirement, pair condition

**Command Pilot**:
A Command card carrying a Pilot mode declaration that remains a Command in the Deck, Hand, and Trash, and counts as a Pilot only while paired with a Unit in the Battle Area to grant stats and satisfy **Link Requirements**.
_Avoid_: Hybrid command, pilot command card

**Keyword Ability**:
A standardized, angle-bracketed gameplay rule on a card (such as `<Blocker>`, `<Breach X>`, or `<Repair X>`) that carries fixed engine semantics independent of prose effect clauses.
_Avoid_: Effect Style, mechanic tag

**Effect Prerequisite**:
A composite teammate filter (checking Trait, Card Type, Color, Name, Level, and **Keyword Ability** together on the same teammate) or required mechanical engine inside an **Effect Clause**, evaluated probabilistically in a deck as Dead (`0%`), Shaky (`1–49%`), or Reliable (`50%+`).
_Avoid_: Generation Constraint, Trait Focus

**Compiled Card Effect**:
The pre-compiled, deterministic record for a unique card number containing its **Keyword Abilities**, lowered ability nodes, **Effect Prerequisites**, **Effect Styles**, and synergy profile derived offline solely from structured syntax **Lowering**.
_Avoid_: Effect cache, parsed effect JSON, runtime IR

**Effect Shard**:
A set-prefix JSON file grouping **Compiled Card Effects** by card number prefix so reprints across multiple packages are stored once.
_Avoid_: Effect dump, effect collection, parsed shard

**Action Step**:
A rule-defined combat or end-of-turn window during which players may activate `【Action】` abilities or `<Blocker>` one at a time without forming a response stack.
_Avoid_: Response window, stack phase, priority pass

**Chain Witness**:
The explicit player choices, target selections, and top-of-deck card assumptions supplied to verify whether a multi-card play line is legally executable without nondeterministic branching.
_Avoid_: Replay log, mock RNG, symbolic branch

**Chain Preview**:
A non-destructive dry-run resolution trace of a pending move or multi-card play line showing cost checks, pre-commit **Replacement Effects**, Turn Player-first **Effect Clauses**, **Action Steps**, and required **Chain Witness** assumptions.
_Avoid_: Stack preview, response queue, live simulation

**Firepower / Ping Axis**:
The Hexagon axis (alongside Early Speed, Defense / Survival, Card & Resource Flow, Synergy / Teamwork, and Control / Disruption) scoring direct effect damage, AP boosts, combat **Keyword Abilities**, attack triggers, and heavy-AP hitters independently of early-turn curve speed.
_Avoid_: Tempo, Attack / Ping Axis (superseded), Aggro (early-turn speed is scored separately on Early Speed)

**Lowering**:
The offline pass that parses normalized card prose with a context-free grammar into a concrete syntax tree and lowers every branch directly into typed ability nodes stored in a **Compiled Card Effect**, retaining raw line text for human debugging only.
_Avoid_: Regex fallback, text parsing at runtime

**Lowering Diagnostic**:
An explicit `DIAGNOSTIC` ability node recording a line that **Lowering** could not lex, parse, or fully resolve (`LEX_ERROR`, `PARSE_ERROR`, `NO_LOWERING`, `UNPARSED_RESIDUAL`), so gaps are visible in data and tests instead of silently dropped.
_Avoid_: Parse warning, error log

**Custom Hook**:
A versioned, named escape-hatch ability registered for a rare one-of card whose rule falls outside the core **Lowering** grammar, keeping bespoke card semantics explicit rather than misparsed or recorded as a **Lowering Diagnostic**.
_Avoid_: Hardcoded card check, raw fallback

**Card Synergy**:
A rule-verified gameplay interaction between specific cards ranked into three tiers: Tier 1 direct **Link Requirements**, exact-timing paired **Command Pilot** loops, hard engine triggers, and multi-attribute **Effect Prerequisites**; Tier 2 verified Setup-to-Payoff chains and broad Trait support; and Tier 3 passive shared Traits.
_Avoid_: Coherence, generic stat score

**Deck Coherence**:
How tightly a Main Deck converges around shared **Trait Focus** clusters, live **Link Requirement** pairs, satisfied **Effect Prerequisites**, and its **Build Deck Strategy**, rather than mixing unrelated card packages.
_Avoid_: Tag coherence, generic synergy

**Playbook Combo**:
A verified multi-card interaction inside an assembled Main Deck surfaced as an actionable play line—such as a **Link Requirement** pair that triggers Link-gated abilities or a compatible enabler-to-payoff **Effect Clause** sequence.
_Avoid_: Raw bucket match, unverified pair

**Synergy Graph**:
An interactive relationship map of a Main Deck's unique cards showing **Link Requirement** pairings, **Trait Focus** targets, and mechanical **Effect Clause** or **Keyword Ability** interactions alongside structural deck flaws.
_Avoid_: Combo web, card network, link graph

**Synergy Pod**:
A connected group of Main Deck cards in a **Synergy Graph** arranged left-to-right by functional pairing—such as Pilots beside their matching **Link Requirement** Units, mechanical enabler-to-payoff chains, or Base defense shells—while unconnected cards sit in a separate Standalone group.
_Avoid_: Swimlane, Lv column

**Selection Rationale**:
A live-computed explanation (presented as the `Deck Story` view alongside the decklist) showing each card's role, **Effect Styles**, live deck reliability (`Dead` / `Shaky` / `Reliable`), and Tier 1 / Tier 2 **Card Synergy** partners.
_Avoid_: Selection session, card justification log

**Orphan Pilot**:
A `PILOT` card in a Main Deck that satisfies no **Link Requirement** on any `UNIT` in that deck, distinct from a **Command Pilot** which remains playable as a Command.
_Avoid_: Dead pilot, unlinked command

**Unpaired Link Unit**:
A `UNIT` in a Main Deck carrying a **Link Requirement** with no matching Pilot or **Command Pilot** in that deck.
_Avoid_: Orphan unit, unlinked body

**Isolated Tech Card**:
A Main Deck card with zero active mechanical, **Link Requirement**, or **Effect Prerequisite** edges connecting it to other cards in the deck.
_Avoid_: Dead slot, synergy-less card

**Unsupported High-Level Payoff**:
A high-level or high-cost Main Deck card (`Lv. 5+` or `Cost 4+`) whose **Effect Prerequisites** or synergy requirements lack deck support, or that sits in a deck with insufficient early-game enablers (`Cost <= 2` plays or Resource acceleration).
_Avoid_: Brick card, top-end trap

**Official Reference Deck**:
A static, schema-validated sample or prebuilt deck synced offline from the official Gundam Card Game website into `data/decks.json` and exposed as an optional loadable preset and regression fixture. Strictly separate from competitive meta matchups, it is not required to satisfy current tournament **Deck Legality**.
_Avoid_: Meta archetype, Golden deck, Tournament list
