# Synergy & Effect Style Assignment Mechanism

This document explains how **Compiled Card Effects** receive their deterministic `synergy` profile (`requires` / `enables`) and `effectStyles` tags during offline compilation, and how runtime deck-building features consume those fields without ever parsing raw card prose.

---

## 1. End-to-End Pipeline

Card prose is compiled offline once per unique `cardNo` by `scripts/compile_effects.ts` (`compileCardEffect`) into set-prefixed **Effect Shards** (`data/effects/<SET>.json`). Runtime modules read `card.compiledEffect` directly.

```mermaid
flowchart TD
    Raw["data/collections/*.json<br/>Raw card effect prose + metadata"]
    CFG["CFG Lexer, Parser & CST Lowering<br/>lib/cfg-parser.ts"]
    AST["Structured AST + Innate Keywords<br/>KeywordAbility[], AbilityAst[]"]

    SYN["extractSynergyProfile()<br/>lib/effect-parser/synergy.ts"]
    STY["extractEffectStyles()<br/>lib/effect-parser/styles.ts"]
    PRE["extractEffectPrerequisites()<br/>lib/effect-parser/prerequisites.ts"]

    COMP["CompiledCardEffect (schemaVersion: 2)<br/>data/effects/&lt;SET&gt;.json"]

    SIG["card-signals.ts<br/>detectEffectStyles() & scoreSingleCardSignals()"]
    REC["candidate-ranking.ts<br/>Strategy Fit, Prerequisite Penalties & Enabler Boosts"]
    GRAPH["synergy-graph.ts & playbook.ts<br/>Synergy Graph Edges & Mechanic Chains"]

    Raw --> CFG --> AST
    AST --> SYN --> COMP
    AST --> STY --> COMP
    AST --> PRE --> COMP
    COMP --> SIG
    COMP --> REC
    COMP --> GRAPH
```

### Design Boundaries: Synergy vs. Effect Style vs. Prerequisite

| Concept | Field on `CompiledCardEffect` | Question It Answers | Consumer |
| :--- | :--- | :--- | :--- |
| **Synergy Profile** (`SynergyNodeKey`) | `synergy.enables[]` / `synergy.requires[]` | *"Does card A create a board/trash/resource/damage state that unlocks card B's payoff?"* | **Synergy Graph** edges, **Deck Playbook** chains, **Candidate Ranking** enabler boosts & density-gate discounts |
| **Effect Style** (`EffectStyleTag`) | `effectStyles[]` | *"What tactical role category (0–6 tags) does this card's own text perform?"* | `detectEffectStyles()`, **Strategy Blueprint** filter (`+18` fit per matched style), deck tactical breakdowns |
| **Effect Prerequisite** (`EffectPrerequisite`) | `prerequisites[]` | *"How many copies (`4` or `8`) of a supporting trait, color, type, name, or Link partner does this deck need?"* | Deck validation warnings, `-70` / `-30` unmet prerequisite penalties, `+30` / `+50` partner boosts |

---

## 2. How `extractSynergyProfile` Assigns `enables` & `requires`

`extractSynergyProfile` walks **only structured AST fields** on each `AbilityAst`—it never scans `.raw` or `card.effect` strings.

### AST Traversal & Safety Guards

```mermaid
flowchart LR
    AB["AbilityAst"] --> COND["ab.condition<br/>IF_CONDITION.condition<br/>GRANT_CLAUSE.clause.condition"]
    AB --> COST["EFFECT_CLAUSE.cost<br/>CUSTOM_HOOK.cost<br/>GRANT_CLAUSE.clause.cost"]
    AB --> TRIG["EFFECT_CLAUSE.timings & triggerEvent<br/>GRANT_CLAUSE.clause.timings & triggerEvent"]
    AB --> SCALE["CONTINUOUS_MODIFIER modifier.perTarget / scaleBy<br/>Step scaleBy & COST_REDUCTION.perTarget"]
    AB --> STEPS["Flattened EffectStep[]<br/>+ Selector filters (target, defenderFilter, ...)"]

    COND -->|"includeNegated = false<br/>(skip NOT branches)"| REQ["synergy.requires"]
    TRIG --> REQ
    SCALE --> REQ
    COST -->|"exileFromTrashCount"| REQ
    COST -->|"discardCount"| ENB["synergy.enables"]
    STEPS -->|"Producer actions & Support"| ENB
    STEPS -->|"Payoff actions & Enemy filters"| REQ
```

Four structural guards prevent false-positive synergy edges:

1. **Negated Condition Exclusion (`NOT`)**: `collectNestedConditions(cond, out, false)` stops whenever it encounters `cond.kind === 'NOT'`. Cards checking the *absence* of a state (for example, `"If no Resources were set as active by an effect"`) never receive a `requires` dependency on that state.
2. **Owner Scope Guard (`owner !== 'ENEMY'`)**: Trash-count conditions (`TRASH_COUNT_AT_LEAST`), trash scaling (`ScaleMetric.metric === 'TRASH_COUNT'`), Trash exile steps (`EXILE`), `DISCARD` steps (`targetOwner` and `target.owner`), and `RESOURCE_COUNT` checks ignore `'ENEMY'`-owned counts so opponent-disruption cards do not ask for self-mill or self-discard.
3. **Zero-Cap Resource Guard (`max !== 0`)**: `RESOURCE_COUNT` checks with `max: 0` (such as *"While you have 0 EX Resources"*) are skipped instead of emitting `requires: ['RESOURCE_RAMP']`.
4. **Effect Damage Source Guard (`damageSource !== 'ENEMY'`)**: `WHEN_RECEIVE_DAMAGE` with `damageType: 'EFFECT'` only emits `requires: ['SELF_DAMAGE']` when `damageSource !== 'ENEMY'`, separating self-damage IBO triggers from anti-burn enemy-effect-damage triggers.

---

## 3. Canonical `SynergyNodeKey` Channels

Each of the nine `SynergyNodeKey` values acts as a bipartite bridge: any deck containing at least one card with `K` in `enables` and another distinct card with `K` in `requires` forms a directional `Enabler ──[Label]──▶ Payoff` edge in the **Synergy Graph** and **Deck Playbook**.

```mermaid
flowchart LR
    subgraph Enablers["Produces State (synergy.enables)"]
        E_DFT["DEPLOY_FROM_TRASH step"]
        E_TCF["DISCARD (self) / MILL /<br/>LOOK_TOP(trashRest) / cost.discardCount"]
        E_AP5["MODIFY_AP (+delta, SELF) /<br/>&lt;Support&gt; keyword"]
        E_DMG["DEAL_DAMAGE (owner: ENEMY)"]
        E_RST["REST (owner: ENEMY)"]
        E_LV["ADD_RESOURCE (ex: false)"]
        E_RAMP["ADD_RESOURCE (ex: true)"]
        E_APR["MODIFY_AP (-delta, non-SELF)"]
        E_SDM["DEAL_DAMAGE (owner: SELF)"]
    end

    subgraph Keys["SynergyNodeKey"]
        K1(["DEPLOY_FROM_TRASH"])
        K2(["TRASH_COUNT_FUEL"])
        K3(["AP_THRESHOLD_5"])
        K4(["DAMAGED_ENEMY_TARGET"])
        K5(["RESTED_ENEMY_TARGET"])
        K6(["PLAYER_LV_UP"])
        K7(["RESOURCE_RAMP"])
        K8(["AP_REDUCTION"])
        K9(["SELF_DAMAGE"])
    end

    subgraph Payoffs["Consumes State (synergy.requires)"]
        R_DFT["DEPLOYED_FROM_ZONE: 'trash'"]
        R_TCF["TRASH_COUNT_AT_LEAST (self) /<br/>cost.exileFromTrashCount / scaleBy TRASH_COUNT /<br/>DEPLOY_FROM_TRASH / PAIR_SELF_FROM_TRASH /<br/>EXILE (zone: TRASH, self)"]
        R_AP5["SELF_AP_AT_LEAST (minAp >= 5)"]
        R_DMG["Enemy selector state: 'DAMAGED'"]
        R_RST["Enemy selector state: 'RESTED' /<br/>scaleBy RESTED_ENEMY_UNIT_COUNT"]
        R_LV["PLAYER_LV_AT_LEAST /<br/>RESOURCE_COUNT (!ex, self, max != 0)"]
        R_RAMP["RESOURCE_COUNT (ex, self, max != 0) /<br/>EX_RESOURCE_USED_TO_PLAY /<br/>WHEN_*_EX_RESOURCE timings"]
        R_APR["Enemy selector apMax / apMaxRef /<br/>WHEN_AP_REDUCED timing"]
        R_SDM["SELF_STATE.damaged /<br/>WHEN_RECEIVE_DAMAGE (EFFECT, source != ENEMY)"]
    end

    E_DFT --> K1 --> R_DFT
    E_TCF --> K2 --> R_TCF
    E_AP5 --> K3 --> R_AP5
    E_DMG --> K4 --> R_DMG
    E_RST --> K5 --> R_RST
    E_LV --> K6 --> R_LV
    E_RAMP --> K7 --> R_RAMP
    E_APR --> K8 --> R_APR
    E_SDM --> K9 --> R_SDM
```

### Key Modeling Decisions

- **Trash Fuel vs. Trash-to-Hand Recovery**: `DEPLOY_FROM_TRASH`, `PAIR_SELF_FROM_TRASH`, trash `EXILE` (`owner !== 'ENEMY'`), `cost.exileFromTrashCount`, and `scaleBy: TRASH_COUNT` all emit `requires: ['TRASH_COUNT_FUEL']`. By contrast, `ADD_FROM_TRASH_TO_HAND` is intentionally **excluded** from `requires: ['TRASH_COUNT_FUEL']` because normal combat attrition naturally populates the trash for single-card recursion without requiring self-mill support.
- **Cost Reduction Is Not Resource Ramp**: `COST_REDUCTION` lowers a single card's or group's play cost without generating persistent or EX Resources, so it maps to the `'Resource / Ramp'` **Effect Style** without emitting `enables: ['RESOURCE_RAMP']`.
- **Resource Refresh Belongs in Effect Style**: `SET_ACTIVE` targeting `RESOURCE` or `EX_RESOURCE` activates spent Resources for extra actions within the turn rather than enabling a cross-card `TURN_HISTORY` payoff, so it classifies as `'Resource / Ramp'` in `effectStyles` and `hasRamp` rather than maintaining a separate `SynergyNodeKey`.

---

## 4. How `extractEffectStyles` Assigns `effectStyles`

`extractEffectStyles` (`lib/effect-parser/styles.ts`) derives `EffectStyleTag[]` deterministically during `compileCardEffect` and shares one canonical step/keyword mapping with `lib/deck-engine/card-signals.ts`:

```mermaid
flowchart TD
    P["Parsed Card AST<br/>(keywords[] + abilities[])"]
    KW["Innate keywords[]"]
    TM["Ability timings[]"]
    ST["Flattened EffectStep[]<br/>(via flattenEffectSteps)"]

    P --> KW
    P --> TM
    P --> ST

    KW -->|"Breach, First Strike, High-Maneuver, Suppression"| S_ATK["Attack / Ping"]
    KW -->|"Support"| S_LNK["Link / Synergy"]
    KW -->|"Blocker, Repair"| S_BRD["Board / Deploy"]

    TM -->|"WHEN_PAIRED, WHEN_LINKED,<br/>DURING_PAIR, DURING_LINK"| S_LNK

    ST -->|"DEAL_DAMAGE"| S_ATK
    ST -->|"DEPLOY_TOKEN, DAMAGE_PROOF, RECOVER_HP,<br/>RESTRICTION (SELF), REDIRECT (non-forced)"| S_BRD
    ST -->|"DESTROY, BOUNCE, REST, FREEZE, MODIFY_AP (< 0),<br/>RESTRICTION (ENEMY), MUST_ATTACK_TARGET"| S_REM["Removal / Disrupt"]
    ST -->|"DRAW, LOOK_TOP, REVEAL_TOP,<br/>ADD_FROM_TRASH_TO_HAND, DEPLOY_FROM_TRASH"| S_DRW["Draw / Recursion"]
    ST -->|"ADD_RESOURCE, COST_REDUCTION,<br/>SET_ACTIVE (RESOURCE / EX_RESOURCE)"| S_RMP["Resource / Ramp"]
    ST -->|"PAIR_SELF_FROM_TRASH, PAIR_FROM_HAND,<br/>GRANT_KEYWORD (via keyword map)"| S_LNK
```

Note that `SET_ACTIVE` checks `step.target.cardType`: refreshing a `RESOURCE` or `EX_RESOURCE` adds `'Resource / Ramp'`, whereas untapping a `UNIT` remains unmapped so ready/rest-stand combat tricks are not labeled as ramp.

---

## 5. Runtime Integration & Regeneration Workflow

1. **Pre-compiled Reads**: `detectEffectStyles(card)` in `lib/deck-engine/card-signals.ts` returns `[...card.compiledEffect.effectStyles]` directly (with an AST fallback only for synthetic test fixtures constructed without pre-compiled shards).
2. **Synergy Graph & Playbook**:
   - `lib/deck-engine/synergy-graph-meta.ts` (`SYNERGY_EDGE_LABELS`) and `lib/deck-engine/playbook.ts` (`SYNERGY_LABELS`) translate each `SynergyNodeKey` into human-readable edge labels and combo descriptions.
   - `lib/deck-engine/synergy-graph.ts` draws mechanic edges whenever card `A.enables` intersects card `B.requires`.
3. **Regeneration & CI Checks**:
   - After modifying `lib/effect-parser/synergy.ts`, `lib/effect-parser/styles.ts`, or CFG lowering rules, regenerate shards with:
     ```bash
     npm run compile:effects
     ```
   - Verify shard parity, schema conformance (`docs/schemas/effect-shard.schema.json`), and guide documentation sync with:
     ```bash
     npm run compile:effects -- --check
     npm test
     ```
