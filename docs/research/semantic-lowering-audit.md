# Semantic Lowering Audit Across Effect Shards and Official Card FAQs

## 1. Executive Summary and Primary-Source Baseline

This report documents a systematic primary-source audit of offline card prose **Lowering** (`lib/cfg-parser/*.ts`), **Compiled Card Effect** derivation (`lib/effect-parser/*.ts`), committed **Effect Shards** (`data/effects/*.json`), canonical card catalog prints (`data/collections/*.json`), and official rulings (`data/rules.json`) for Issue [#5](https://github.com/wktsuiaa/gundam-tcg-deck-eval/issues/5) under the Wayfinder map [#4](https://github.com/wktsuiaa/gundam-tcg-deck-eval/issues/4).

### Corpus Baseline

| Primary Source | Scope Audited | Exact Count |
| --- | --- | --- |
| `data/collections/*.json` | Collection files | `26` files |
| `data/collections/*.json` | Total card prints / non-parallel prints | `2,220` prints / `1,288` non-parallel prints |
| `data/collections/*.json` → `scripts/compile_effects.ts` | Canonical unique `cardNo` records (`1,124` with prose, `176` vanilla) | `1,300` canonical cards |
| `data/effects/*.json` | `schemaVersion: 2` **Effect Shards** | `28` shards (`1,300` **Compiled Card Effects**) |
| `CompiledCardEffect.abilities` | Lowered ability nodes (`1,152` `EFFECT_CLAUSE`, `236` `CONTINUOUS_MODIFIER`, `3` `REPLACEMENT_EFFECT`, `1` `CUSTOM_HOOK`, `0` `DIAGNOSTIC`) | `1,392` ability nodes |
| `data/rules.json` | Card-specific FAQ cards / individual card Q&A rulings / general FAQs | `334` cards / `437` card Q&As / `119` general FAQs |

Although all `28` **Effect Shards** pass compilation with **`0` syntax Lowering Diagnostics** (`DIAGNOSTIC`), phrase-level token scanning in `lib/cfg-parser/` silently drops, truncates, or inverts card semantics whenever a syntactic unit falls through a helper branch without emitting an AST node or raising a diagnostic.

### Quantified Semantic Mismatch Summary

| Mismatch Family | Quantified Corpus Footprint | Representative `cardNo` Examples | Primary Source Root Causes |
| --- | --- | --- | --- |
| **1. Silent Clause, Branch, and Sentence Drops** | `15` empty `EFFECT_CLAUSE`s (`steps: []`), `4` empty `IF_*` `thenSteps`, `2` empty `GRANT_CLAUSE`s, `20` silently dropped sentences, `5` `"Pay its cost to deploy"` truncations, `3` compound-verb truncations | `EB01-017`, `EB01-023`, `GD03-019`, `GD04-002`, `GD04-050`, `GD05-002`, `GD05-103`, `GD06-038`, `GD06-115`, `ST08-009` | `tokens.ts:34`, `grammar-phrases.ts:124-207`, `lower-steps-basic.ts:99-116,382-395`, `lower-steps-actions.ts:361,379,432` |
| **2. Quantifier and Target-Count Mismatches** | `6` dual-target `Choose A and B` drops, `7` `Development 2/3` exile count resets (`count: 1`), `17` `"each"` clauses (`5` broken multiplayer/self-hit), `2` damage-number count hijacks, `9` plural `count: 'ALL'` leaks | `EB01-010`, `EB01-072`, `EB01-074`, `GD01-103`, `GD04-039`, `GD04-071`, `GD05-049`, `GD06-049`, `ST08-013`, `ST10-008` | `normalize.ts:90-95`, `lower-selectors.ts:126-180`, `lower-steps-basic.ts:82-152`, `lower-steps-actions.ts:170-233` |
| **3. Dropped or Corrupted Filters, Costs, Triggers, and Guards** | `13` hand/trash `cost -N` lowered as `AP+N`, `29` clauses with dropped `(Trait)`s, `19` `ContinuousModifier` `"it"` → `owner: 'ANY'`, `10` triggers defaulted to `WHEN_ATTACKED`, `9` shadowed empty `SELF_STATE` guards, `5` dropped `"Quoted"` names, `5` dropped discard filters, `4` Pilot/Unit type inversions | `GD01-016`, `GD01-023`, `GD01-063`, `GD02-011`, `GD02-047`, `GD03-071`, `GD03-110`, `GD04-004`, `GD04-075`, `GD05-050`, `GD06-039`, `GD06-086`, `ST08-001` | `lift.ts:58-61,216-227`, `lift-modifiers.ts:359-459`, `lower-selectors.ts:24-262`, `lower-conditions.ts:199-269`, `lower-triggers.ts:116-258` |
| **4. Cross-Sentence Anaphora and Control-Flow Loss** | `10` `IF_PREVIOUS_SUCCEEDED` trailing-sentence leaks, `2` friendly-to-enemy `that Unit` hijacks, `2` `If it has <Kw>` → `SELF_STATE` inversions, `3` non-`Choose` antecedent losses (`Penelope`, `SUMO Gold Type`), `1` cloned-action `IF_CONDITION` (`Awakened Potential`), `1` missing `negated: true` (`Gaia Gundam`) | `GD01-003`, `GD02-021`, `GD03-118`, `GD04-039`, `GD04-115`, `GD05-034`, `GD05-036`, `GD06-065`, `GD06-121`, `ST08-006`, `ST10-008` | `lower-sentences.ts:261-355`, `lower-sentence-helpers.ts:27-74`, `lower-steps-actions.ts:47-68,198-205` |
| **5. Incomplete `LOOK_TOP` / `REVEAL_TOP` and Zone Outcomes** | `12` scry/arrangement clauses collapsed to bare `LOOK_TOP`, `6` plural bounces mis-lowered as `RETURN_TO_DECK: SHUFFLE`, `4` conditional `LOOK_TOP`s missing `optional: true`, `3` deck/trash pairs mis-lowered as `PAIR_FROM_HAND`, `2` dropped multiplayer `LOOK_TOP`s, `1` milled-card add lowered as `DRAW(1)` | `EB01-023`, `EB01-041`, `EB01-067`, `EB01-078`, `GD01-048`, `GD02-088`, `GD03-077`, `GD04-026`, `GD05-052`, `GD06-042`, `ST12-012` | `lower-looktop.ts:27-125`, `lower-steps-actions.ts:207-227,258-267,307-359,421-430` |
| **6. Dynamic Tokens, Modifiers, Prohibitions, and Scaling** | `7` token clauses dropping `<Keyword>`s, `3` `"or"` token choices dropping option B, `7` `ContinuousModifier`s dropping 2nd stat/keyword, `13` clauses missing `ScaleMetric`, `5` `FREEZE` clauses lowered as `CANT_SET_ACTIVE`, `4` rush Units lowered as `rule: 'RESTRICTION'`, `2` token prohibitions dropping `additionalRules` | `GD01-066`, `GD01-076`, `GD01-081`, `GD02-004`, `GD03-033`, `GD04-034`, `GD05-006`, `GD05-030`, `GD06-105`, `ST04-012`, `ST10-001`, `T-014` | `abilities.ts:278-380`, `lift-modifiers.ts:426-482`, `lower-steps-basic.ts:244-380`, `lower-steps-actions.ts:70-156,381-405`, `lower-triggers.ts:33-92` |
| **7. Misclassified `EffectStyle`, `EffectPrerequisite`, and `SynergyNodeKey`** | `137` functional cards (`12.2%`) with `effectStyles: []` (`131` cards with unmapped `AP+`), `26` self-cost cards tagged `Removal / Disrupt`, `14` self/corrupted-target damage cards tagged `Attack / Ping`, `24` Link-only cards & `52` Pilots with `primaryClause: true`, `12` `cost -N` cards tagged `enables: ['AP_THRESHOLD_5']` | `EB01-022`, `EB01-034`, `GD01-016`, `GD01-070`, `GD02-069`, `GD03-071`, `GD04-075`, `GD04-129`, `GD05-004`, `GD05-030`, `ST05-013`, `ST08-001` | `styles.ts:17-57`, `prerequisites.ts:179-332`, `synergy.ts:145-225`, `deck-engine/card-signals.ts:86-105` |
| **8. Official FAQ (`data/rules.json`) Semantic Gaps** | `8` systematic ruling gap classes spanning `60+` of the `437` card-specific rulings (`5` ungrouped modal cards, `6` Start-Phase freeze cards, `10+` exact-count / mandatory-dual-target / partial-execution rulings, `8` paired **Command Pilot** rulings, `3` **Replacement Effect** rulings) | `GD01-003`, `GD02-002`, `GD02-004`, `GD02-021`, `GD03-079`, `GD03-085`, `GD05-035`, `GD05-102`, `GD05-124`, `GD06-018`, `ST12-015`, `ST13-009` | `types.ts:222-331`, `ast.ts:38-76`, `normalize.ts:85-103`, `chain-verifier/`, `sandbox-engine.ts` |

### Zero-Occurrence Schema Dead Zones in Committed Effect Shards

Cross-tabulating `lib/effect-parser/types.ts` and `lib/cfg-parser/ast.ts` against all `28` committed **Effect Shards** shows seven modeled schema constructs with **`0` occurrences** across all `1,300` cards:

1. `EffectStep` `{ action: 'FREEZE' }` (`0` occurrences) — shadowed by `RESTRICTION: CANT_SET_ACTIVE` in `lib/cfg-parser/lower-steps-basic.ts:357`.
2. `EffectStep` `{ action: 'REVEAL_TOP' }` (`0` occurrences) — no card uses standalone `Reveal the top N`; conditional top-deck reveals use `Look at`.
3. `EffectStep` `{ action: 'MODIFY_HP' }` inside `EffectClause.steps` (`0` clause occurrences; `1` `CONTINUOUS_MODIFIER` on `GD01-006`) — compound `AP+1 and HP+1` modifiers drop `HP+1` in `lib/cfg-parser/lift-modifiers.ts:426`.
4. `EffectCondition` `{ kind: 'DEVELOPMENT_EXILE' }` (`0` occurrences) — dead-coded because `normalizeCardEffectText` (`lib/cfg-parser/normalize.ts:90-95`) strips `"activate the following effect:"` before `hasDevPrologue()` (`lib/cfg-parser/grammar-phrases.ts:232-246`) runs.
5. `EffectCondition` `{ kind: 'ANY_OF' }` (`0` occurrences) — `lowerConditionTokens` (`lib/cfg-parser/lower-conditions.ts:299-315`) splits `"and"` into `ALL_OF` but never splits `"or"` into `ANY_OF`.
6. `EffectClauseAst.modalGroup` (`0` occurrences) — declared in `lib/cfg-parser/ast.ts:57` and returned in `lowerSentenceNodes` signature (`lib/cfg-parser/lower-sentences.ts:36`), but never populated by `normalize.ts` or `lift.ts`.
7. `EffectStep` `DISCARD.target` and `ACTIVATE_MAIN_EFFECT.target` (`0` occurrences) — declared in `lib/effect-parser/types.ts:240,251`, never populated in `lib/cfg-parser/lower-steps-actions.ts:287-305,448-451`.

---

## 2. Family 1: Silent Clause, Branch, and Sentence Drops

Because `lowerBasicSentenceTokens` (`lib/cfg-parser/lower-steps-basic.ts:394`) and `lowerTailFallbackSteps` (`lib/cfg-parser/lower-steps-stats.ts:189`) return `[]` instead of emitting a **Lowering Diagnostic** when no verb/stat pattern matches, unrecognized sentences vanish without failing CI.

### 2.1 Fifteen `EFFECT_CLAUSE` Nodes With `steps: []`

All `15` empty **Effect Clauses** in `data/effects/*.json` group into five concrete parser/lowerer defects:

1. **`LvPrefix` (`/\bLv\./i`) consuming sentence-ending periods (`2` empty clauses + `1` empty `IF_PREVIOUS_SUCCEEDED`)**:
   - **Source**: `lib/cfg-parser/tokens.ts:34` (`LvPrefix = /\bLv\./i`) and `lib/cfg-parser/lower-steps-basic.ts:99-152`.
   - **Mechanism**: When a `Choose` sentence ends with `"with the highest Lv."` or `"with the lowest Lv."`, `LvPrefix` consumes the trailing period inside `"Lv."`. Chevrotain therefore merges the next sentence into the `Choose` sentence; `lowerBasicSentenceTokens` passes the combined tokens to `lowerTargetSelector` and returns `[]`.
   - **Affected cards**:
     - `GD06-038` (`Gundam Kimaris Vidar`) and `ST08-001` (`Ξ Gundam`, Clause 1): `"【When Paired】Choose 1 enemy Unit with the highest Lv. Deal 3 damage to it."` → `steps: []` (`DEAL_DAMAGE(3)` completely lost).
     - `GD05-002` (`Strike Freedom Gundam`, Clause 1 — counted in `STEP_EMPTY_THEN` below): `"If you do, choose 1 enemy Unit with the lowest Lv. Return it to the bottom of its owner's deck."` → `IF_PREVIOUS_SUCCEEDED.thenSteps: []`.

2. **Attack-target attraction and conditional attack restrictions routed to `EFFECT_CLAUSE` instead of `CONTINUOUS_MODIFIER` (`7` empty clauses)**:
   - **Source**: `lib/cfg-parser/grammar-phrases.ts:124-207` (`isContinuousClause`) and `lib/cfg-parser/lower-steps-basic.ts:244-306`.
   - **Mechanism**: Clauses containing `when attacking` (`KwWhen` at `grammar-phrases.ts:158`), `during a turn when` (`KwDuring`), or `【Attack】` (`isActiveOrTriggerTimingTag`) fail `isContinuousClause()` and route to `liftEffectClause`, where `lowerBasicSentenceTokens` only handles `VChange`, `same player`, `can't`, or `active enemy unit` inside `attack target` sentences — not `"choose ... if possible when attacking"`, `"must choose ... when attacking"`, `"can only attack during..."`, or `"It may attack on the turn it is deployed"`.
   - **Affected cards**: `GD01-066` (`Justice Gundam`#1), `GD03-019` (`Gundam AGE-2 Normal`), `GD03-025` (`Gundam Sandrock Custom`), `GD03-081` (`AEU Enact Demonstration Color`), `GD04-107` (`Destined Battle`#1), `GD05-086` (`Kayra Su`#1), `GD06-019` (`Turn X`#0).

3. **Non-imperative multi-player or pronoun subjects (`3` empty clauses)**:
   - **Source**: `lib/cfg-parser/lower-steps-actions.ts:270,287,307`.
   - **Affected cards**:
     - `EB01-017` (`Haro`): `"【Destroyed】If this Unit is destroyed with battle damage, you and the player who destroyed this Unit draw 1."` → `steps: []` (`VDraw` requires `firstTok === VDraw` or `all players draw` / `each player draws`).
     - `EB01-023` (`Le Cygne (EX)`): `"【Attack】All players each look at the top card of their deck..."` → `steps: []` (`VLook` requires `firstTok === VLook`).
     - `GD05-046` (`Abyss Gundam (MA Mode)`): `"【When Paired･(Phantom Pain) Pilot】Choose 1 enemy player with 4 or more cards in their hand. They discard 1."` → `steps: []` (also drops `HAND_COUNT >= 4` on the chosen enemy player, and `VDiscard` only checks `firstTok === VDiscard`, `all enemy players each discard`, or `your opponent discards`).

4. **Paired-Pilot `WHEN_PLAYING` cost reduction (`2` empty clauses)**:
   - **Source**: `lib/cfg-parser/lower-steps-stats.ts:56-190`.
   - **Mechanism**: `"it gets cost -1"` uses `VGets` without a `StatModTok` (`AP`/`HP`) and does not match `"reduce the cost"` / `"cost is reduced"` at `lower-steps-stats.ts:145`.
   - **Affected cards**: `GD06-086` (`Mashymre Cello`#0) and `GD06-100` (`Corin Nander`#0).

5. **Whitespace-split apostrophe in catalog prose (`1` empty clause)**:
   - **Source**: `lib/cfg-parser/tokens.ts:46` (`KwWont = /\bwon't\b/i`) and `lib/cfg-parser/normalize.ts:61-67`.
   - **Affected card**: `ST08-009` (`Jegan Ground Type-A (Man Hunter)`): `"It won' t be set as active during the start phase of your opponent' s next turn."` → `steps: []` because `"won' t"` tokenizes as `"won'"` + `"t"`.

### 2.2 Empty Conditional / Granted Step Arrays (`6` Clauses) and Dropped Sub-Sentences

- **Empty `thenSteps: []` (`4` clauses)**:
  - `EB01-025` (`Tallgeese Ⅱ`#0): `"If you do, All players place 1 EX Resource."` → `thenSteps: []` (`VPlace` at `lower-steps-actions.ts:361` requires `firstTok === VPlace`).
  - `EB01-078` (`Premium Unit Assembly`): `"All players each look at the top card of their deck. If it is a Unit card, they may reveal it..."` → Sentence 1 drops (`[]`), Sentence 2 lowers `"If it is a Unit card"` as empty `{ kind: 'SELF_STATE' }` with `thenSteps: []`, Sentence 3 drops (`[]`).
  - `GD05-002` (`Strike Freedom Gundam`#1): `LvPrefix` period-consumption bug above.
  - `GD05-089` (`Master Asia`#0): `"If there are 3 or more (MF) cards in your trash, you may deploy it as an (AP3･HP3) Unit instead."` → `thenSteps: []` (`VDeploy` at `lower-steps-actions.ts:379` only handles `this card`, `token`, `from your trash`, `from your hand`, or `top of your deck`).
- **Empty `GRANT_CLAUSE.clause.steps: []` (`2` clauses)**:
  - `GD04-002` (`Penelope (Flight Form)`#1): `"【Deploy】During this turn, when one of your (Earth Federation) Units destroys an enemy Unit with battle damage, choose 1 enemy Unit with 5 or less HP. Rest it."` → `lower-sentences.ts:136-142` only attaches follow-up sentences starting with `set`, `it`, `they`, `destroy it`, or `deal`, NOT `rest`! Consequently `GRANT_CLAUSE.clause.steps` is `[]` (from `"choose 1 enemy Unit..."` alone), AND `"Rest it"` leaks out as a top-level `【Deploy】` step resting **`SELF_UNIT_TARGET`** (`Penelope` itself)!
  - `GD04-035` (`Ξ Gundam`#0): `"When it destroys an enemy Unit with battle damage during this turn, if you have 3 or less cards in your hand, draw 1."` → `whenTriggerSentence` (`lower-sentences.ts:225`) passes `"if you have 3 or less cards in your hand, draw 1"` to `lowerBasicSentenceTokens` (which has no `If` handler, unlike `lowerSentenceNodes`), returning `steps: []`.
- **Non-empty clauses that silently drop a constituent sentence or verb (`13` clauses)**:
  - `"Pay its cost to deploy it"` (`5` cards: `GD02-096`, `GD02-110`, `GD03-051`, `GD03-130`, `GD04-050`): `lowerVerbActionSentence` (`lower-steps-actions.ts:432-436`) matches `firstTok === VPay` and emits `{ action: 'PAY_RESOURCE', amount: 1 }`, silently dropping `DEPLOY_FROM_TRASH (free: false)` and the entire preceding `Choose 1 ... Unit card from your trash` target selector!
  - Compound stat + HP recovery (`2` cards: `GD05-103` `Not with Scattershot!`, `ST10-013` `Tactical Training`): `"It recovers 1/2 HP and gets AP+2 during this turn."` → `tryLowerStatOrGrantSteps` (`lower-steps-basic.ts:383`) runs before `lowerVerbActionSentence` (`VRecovers` at `lower-steps-actions.ts:234`), emitting `[MODIFY_AP]` and dropping `RECOVER_HP`.
  - Missing `VAdd` in `Choose ... and <verb>` (`1` card: `GD03-064` `Defurse`): `"You may choose 1 (X-Rounder) card from your trash and add it to your hand. If you do, discard 1."` → `andVerbIdx` (`lower-steps-basic.ts:102-116`) omits `VAdd`, so `ADD_FROM_TRASH_TO_HAND` vanishes and only `IF_PREVIOUS_SUCCEEDED -> DISCARD(1)` remains.
  - Dropped opponent/secondary sentences (`5` cards):
    - `EB01-062` (`Jona Basta`#1): `"Choose 1 enemy player. They may draw 1. If they draw with this effect, draw 1."` → `"They may draw 1"` drops (`[]`), and `"If they draw..."` fails `lowerIfPreviousSucceeded` (`lower-sentence-helpers.ts:40` checks `['if', 'you', 'draw']`, not `['if', 'they', 'draw']`) and emits an unconditional `DRAW(1)`.
    - `GD05-034` (`Gaia Gundam`): `"that enemy player may discard 1."` drops (`[]`), leaving only `IF_PREVIOUS_SUCCEEDED` (which also omits `negated: true`).
    - `GD05-026` (`Gundam Aerial Rebuild`): `"All enemy Units whose Lv. is equal to or lower than that number are deployed rested."` drops (`[]`), leaving only `COUNT_UNITS`.
    - `GD06-115` (`Teaching New Techniques`): `"The destroyed Unit's owner deploys 1 [Nu Gundam]((Londo Bell)･AP3･HP3･<First Strike>) Unit token."` drops (`[]`) because `firstTok` is `"The"` rather than `VDeploy`.

---

## 3. Family 2: Quantifier and Target-Count Mismatches

### 3.1 Dual-Target `"Choose A and B"` Dropping Target A (`6` Cards)

- **Source**: `lib/cfg-parser/lower-steps-basic.ts:141-148` and `lib/cfg-parser/lower-steps-actions.ts:172-233`.
- **Mechanism**: When a `Choose` sentence joins two noun phrases with `"and"`, `lowerBasicSentenceTokens` sets `state.chosenTargets = [selA, selB]` and `state.chosenTarget = selB`. Only `DEAL_DAMAGE` (`lower-steps-actions.ts:172-183`) and `FORCE_BATTLE_DAMAGE_STEP` (`lower-steps-basic.ts:164`) read `state.chosenTargets`; `VRest`, `VExile`, `VDestroy`, `VReturn`, and `VSet` call `resolveSubjectTokens`, which reads `state.chosenTarget` (`selB`) and silently discards `selA`.
- **Affected cards (`6`)**:
  - `EB01-072` (`Yuu Kajima`#1): `"Choose 1 active friendly Unit with <Blocker> and 1 enemy Unit that is Lv.4 or lower. Rest them."` → rests only the enemy Unit; drops resting the friendly `<Blocker>` Unit (contradicting FAQ `EB01-072` Q21).
  - `EB01-085` (`Kudelia Aina Bernstein & Isaribi`#1): `"you may choose 1 active friendly blue (G Generation) Unit and 1 enemy Unit. Rest them."` → drops resting the friendly `Blue` `(G Generation)` Unit (and drops both **Effect Prerequisites**).
  - `GD01-103` (`The Stubborn Cog`#0): `"Choose 1 active friendly (Earth Federation) Unit and 1 active enemy Unit. Rest them."` → drops resting the friendly `(Earth Federation)` Unit (contradicting FAQ `GD01-103` Q60).
  - `GD03-121` (`Unheralded Attack`#0): `"Choose 1 friendly Base and 1 enemy Unit with 3 or less HP. Rest them."` → drops resting the friendly Base (contradicting FAQ `GD03-121` Q142).
  - `GD04-015` (`Gun EZ`): `"Choose 1 of your active (League Militaire) Units and 1 enemy Unit that is Lv.3 or lower. Rest them."` → drops resting the friendly `(League Militaire)` Unit (contradicting FAQ `GD04-015` Q148).
  - `GD04-071` (`Graham's Union Flag Custom Ⅱ (GN Flag)`#1): `"Choose 1 (Superpower Bloc) card and 1 (UN) card from your trash. Exile them from the game."` → exiles only `1 (UN) card` instead of `2` cards (`1 (Superpower Bloc)` + `1 (UN)`).

### 3.2 `【...・Development N】` Exile Count Hardcoded to `1` (`7` of `9` Cards; `9` Missing `DEVELOPMENT_EXILE`)

- **Source**: `lib/cfg-parser/normalize.ts:90-95`, `lib/cfg-parser/grammar-phrases.ts:232-246`, `lib/cfg-parser/lift.ts:185-187`, and `lib/cfg-parser/lower-selectors.ts:133-135`.
- **Mechanism**: `normalizeCardEffectText` strips `"activate the following effect:"` from `Development N` modal headers and concatenates `"You may exile the specified number of (G Generation) cards in your trash from the game. If you do, <option>"`. Because `"activate"` was stripped, `hasDevPrologue()` returns `false`, `meta.devCost` (`1`, `2`, or `3`) is discarded, and `lowerTargetSelector` maps `"specified number of"` to `sel.count = 1`.
- **Affected cards**:
  - Exact count mismatch (`Development 2` / `Development 3` lowered as `count: 1`): `EB01-010` (`Development 3`), `EB01-025` (`Development 2`), `EB01-027` (`Development 2`), `EB01-060` (`Development 3`), `ST10-002` (`Development 2`), `ST10-007` (`Development 2`), `ST10-008` (`Development 2`).
  - Missing `DEVELOPMENT_EXILE` condition (which `card-signals.ts:17` checks for density gating): all `9` cards above plus `EB01-008` and `EB01-047` (`Development 1`).

### 3.3 `"each"` / `"every"` Quantifier Mismatches (`7` Cards) and Damage-Amount Count Hijacking (`2` Cards)

- **Multiplayer `"each"` quantifier corruption (`6` cards)**:
  - `EB01-009` (`Gundam Full Armor (Thunderbolt) (EX)`): `"All enemy players each choose 1 of their active Units. Rest them."` → Sentence 1 drops; `"Rest them"` lowers as `REST { owner: 'ANY', count: 1 }` (drops `ENEMY`, `ACTIVE`, `chosenBy: 'ENEMY'`, and `countRef: 'ENEMY_PLAYERS'`).
  - `EB01-059` (`Psycho Zaku`): `"All players each choose 1 of their Resources. Set them as active."` → `SET_ACTIVE { owner: 'ANY', count: 1 }` (drops `cardType: 'RESOURCE'` and `ALL_PLAYERS` — also causing `styles.ts:42` and `card-signals.ts:98` to miss `Resource / Ramp`).
  - `EB01-074` (`Eternal Road`#1) and `GD05-049` (`Sazabi`#0): `"Choose 1 [friendly Unit]. Rest/Destroy it. If you do, all enemy players each choose 1 of their [active/non-battling] Units. Rest/Destroy them."` → Because `"all enemy players each choose..."` does not start with `VChoose`, `state.chosenTarget` stays bound to the friendly Unit from sentence 1, so `IF_PREVIOUS_SUCCEEDED` rests/destroys **your own Unit a second time** instead of each enemy player's Unit!
  - `EB01-023` and `EB01-078`: `"All players each look at the top card..."` → dropped (`steps: []` / empty `IF_CONDITION`).
- **`"every"` quantifier missed (`1` card)**:
  - `GD06-049` (`Gundam GP02A`#0): `"destroy every enemy player's Base."` → `DESTROY { owner: 'ENEMY', cardType: 'BASE', count: 1 }` (`lower-selectors.ts:126` checks `'all'` and `'belonging to each enemy player'`, not `'every'`).
- **Damage-amount hijacked as `TargetSelector.count` (`2` cards)**:
  - **Source**: `lib/cfg-parser/lower-steps-actions.ts:170-171` (`const toIdx = findWordSeq(toks, ['to']); const targetToks = toIdx >= 0 ? toks.slice(toIdx + 1) : toks.slice(1);`) and `lib/cfg-parser/lower-selectors.ts:164`.
  - `GD04-039` (`Rozen Zulu`#1): `"Choose 1 enemy Unit. Deal 1 damage to it. If it has <Repair>, deal 3 damage instead."` → `"deal 3 damage instead"` lacks `"to"`, so `lowerTargetSelector(["3", "damage", "instead"])` emits `target: { owner: 'ANY', count: 3 }`!
  - `ST08-013` (`Lady Luck`#1): `"Choose 1 enemy Unit. Deal 1 damage to it. If a friendly (Mafty) Link Unit is in play, deal 2 damage instead."` → `target: { owner: 'ANY', count: 2 }`!
- **Plural `count: 'ALL'` on filter-role `TargetSelector`s (`9` clauses)**:
  - `EB01-079`, `GD02-040`, `GD02-105`, `GD03-115` (x2), `GD04-119`, `ST03-014`, `ST06-013` (`DAMAGE_PROOF.sourceFilter`), and `ST11-014` (`REDIRECT_ATTACK_TARGET.attackerFilter`) reuse `TargetSelector` as a predicate over attacking/damaging enemy Units; `lower-selectors.ts:178` populates `count: 'ALL'` from the plural noun `"enemy Units"`, conflating set-membership predicates with mass-target selection.

---

## 4. Family 3: Dropped or Corrupted Selector, Cost, Trigger, and Guard Condition Filters

### 4.1 Hand/Trash `cost -N` and `Lv. -N` Lowered as Battle-Area `AP +N` (`13` Cards) + `2` Cost-Reduction Bugs

- **Source**: `lib/cfg-parser/lift-modifiers.ts:359-382` vs `lib/cfg-parser/lift-modifiers.ts:426-459`.
- **Mechanism**: `liftContinuousModifier` only enters its `COST_REDUCTION` branch when `mainToks` contains `"cost"` **and** `VReduce` / `"less"` / `"reduced"`. Every card phrased as `"this card in your hand/trash gets [Lv. -X and] cost -Y"` uses `VGets` (`"gets"`) with `NumberTok("-Y")`, falling through to the `MODIFY_STAT` branch (`line 427`), where `isHp` is `false` (defaulting `stat` to `'AP'`), `isReduce` is `false` (`Math.abs(-Y)` = `+Y`), and `activeIn` is hardcoded to `'BATTLE_AREA'`.
- **All `13` affected cards**:
  - Hand `cost -N`: `GD01-016` (`Jegan`), `GD01-070` (`Gundam Aerial`), `GD03-014` (`Hizack Custom`), `GD03-030` (`Gundam Kyrios (Tail Unit Flight Mode)`), `GD03-082` (`Union Flag`), `GD04-039` (`Rozen Zulu`#0), `GD05-008` (`Dijeh`), `GD05-041` (`Gaia Gundam (MA Mode)` — which also drops `"During a turn where your opponent has discarded..."` and flips `target.owner` to `'ENEMY'`).
  - Trash `cost -N`: `GD03-058` (`Farsia`).
  - Hand/Trash `Lv. -N and cost -N`: `GD05-004` (`Akatsuki (Oowashi)`#0 — also drops `for each of your (Orb) Units`), `GD05-037` (`Destroy Gundam`#0), `GD06-050` (`Legend Gundam`#0), `ST08-001` (`Ξ Gundam`#0 — also drops `for each enemy Unit`).
- **Additional cost-reduction lowering bugs (`2` cards)**:
  - `GD04-075` (`GN-X`): `"Reduce the cost of this card in your hand by an amount equal to the number of (UN)/(Superpower Bloc) Command cards in your trash."` → `lift-modifiers.ts:364` (`hasAnyWord(mainToks, ['trash']) ? 'TRASH' : 'HAND'`) sets `activeIn: 'TRASH'` instead of `'HAND'`, sets `modifier.target` to `{ cardType: 'COMMAND', zone: 'TRASH' }`, and drops `cardType: 'COMMAND'` from `perTarget`.
  - `GD03-085` (`Christina Mackenzie`#1): `"play this card as if it has 0 cost."` → `lower-steps-stats.ts:140-143` sets both `exactCost: 0` **and** `exactLv: 0`, directly violating official FAQ `GD03-085` (`"Is Lv. also reduced by this card's effect? No, it is not."`).

### 4.2 Twenty-Nine Clauses With Dropped `(Trait)` Filters and Five Clauses With Dropped `"Quoted"` Name Filters

Stripping `.raw` debug strings recursively across all `1,392` ability nodes exposes **`29` clauses** where `(Trait)` tokens in card prose are completely absent from structured AST fields:

- **Trigger actor/target filters never extracted (`9` clauses)**:
  - `WHEN_RECEIVE_DAMAGE` (`lower-triggers.ts:170-184` never populates `actorFilter` or `targetFilter`): `GD03-053` (`Tekkadan`/`Teiwaz`), `GD03-129` (`Tekkadan`/`Teiwaz`), `GD04-018` (`Academy` + `other: true`).
  - `WHEN_UNIT_PAIRED` (`lower-triggers.ts:194` requires adjacent `['pair', 'a', 'pilot']` and drops `actorFilter`): `GD04-004` (`(Cyber-Newtype)` Pilot + `Blue` Unit — also defaults trigger to `WHEN_ATTACKED`).
  - `WHEN_ACTIVATE_COMMAND` (`lower-triggers.ts:223` requires adjacent `['activate', 'a']` + `['command']`, missing `"Command's"`): `GD05-068`, `GD06-071` (`Special Move` — also default to `WHEN_ATTACKED`).
  - Other unmatched `When` triggers defaulting to `WHEN_ATTACKED` (`3` clauses): `GD01-046` (`ZAFT`), `GD04-042` (`Cyber-Newtype`), `GD06-033` (`AEUG`).
- **Discard step / activation cost filters dropped (`3` trait clauses + `2` non-trait discard clauses = `5` total)**:
  - `ActivationCost` (`lift.ts:64-65`): `GD01-023` drops `(Zeon)/(Neo Zeon) Unit` on `Discard 1 (Zeon)/(Neo Zeon) Unit card` (and also drops `(Newtype)` Lv.3 Pilot in body).
  - `DISCARD` step (`lower-steps-actions.ts:287-305` never populates `DISCARD.target`): `GD02-021` drops `Green` `(Earth Federation)` `UNIT`; `ST10-014` drops `(G Generation)` `UNIT`; `GD02-003` drops `UNIT`; `GD02-125` drops `Red`.
- **Dual-choose, `"Pay its cost"`, scry, scaling, replacement, and empty clauses (`17` remaining trait-drop clauses)**:
  - Dual-choose `selA` dropped (`4`): `EB01-085` (`G Generation` + `Blue`), `GD01-103` (`Earth Federation`), `GD04-015` (`League Militaire`), `GD04-071` (`Superpower Bloc`).
  - `"Pay its cost to deploy it"` (`2` with traits, `5` total): `GD03-130` (`Vagan`), `GD04-050` (`Minerva Squad`) — plus `GD02-096` (`Vagan` only preserved in `linkRequirement`, dropped from trash target).
  - Scaling metrics dropped (`4`): `GD04-034` (`CB` rested Units), `GD05-004` (`Orb` Units), `GD05-006` (`Calamity War` Unit tokens), `GD06-084` (`Neo Zeon`/`Long-Range Weapon` Units).
  - Replacement source filter dropped (`1`): `GD05-124` (`White Ark` drops `"with a friendly (League Militaire) Unit's effect"` in `lift.ts:122-130`).
  - Zone/verb drops (`6`): `EB01-067` (`G Generation`), `GD01-066`#1 (`Triple Ship Alliance`), `GD03-025` (`Maganac Corps`), `GD03-064` (`X-Rounder`), `GD03-081` (`Superpower Bloc`/`UN`), `GD05-052` (`Neo Zeon`).

- **Five clauses with dropped `"Quoted"` card-name filters**:
  1. `GD03-020` (`Zaku Ⅱ FZ`) & `GD05-110` (`Darkness Finger`): `parseBoardFilterCondition` extracts `nameContains: "Ad Balloon"` / `"Master Gundam"`, and then `lower-conditions.ts:259-266` **overwrites the parsed `BOARD_CARD_COUNT` object with `{ kind: 'UNIT_COUNT_AT_LEAST', owner: 'SELF', count: 1 }`**, discarding `nameContains` (the exact same `UNIT_COUNT_AT_LEAST` overwrite also discards `other: true` on `GD01-001` `"If you have 2 or more other Units in play"`!).
  2. `GD05-026` (`Gundam Aerial Rebuild`) & `GD05-088` (`Prospera Mercury`): `"Gundam Lfrith"/"Gundnode"` — `lower-selectors.ts:274-281` only stores `quotes[0]` (`"Gundam Lfrith"`), dropping `"Gundnode"` (and `isThisUnit` also sets `self: true` because `"plus this Unit"` / `"This Unit and all your Units"` appears in the same phrase!).
  3. `ST02-016` (`Corsica Base`): `"a card with 'Corsica Base' in its card name is in your trash"` — `parseTrashAtLeast` (`lower-condition-filters.ts:26-36`) requires `NumberTok + 'or' + ('more'|'less')`, returning `undefined` on singular `"a card ... in your trash"` so the `"instead"` upgrade loses its trash requirement completely.

### 4.3 Dead-Code Shadowing in `Guard Condition` and `Trigger Event` Lowerers (`19` Clauses)

1. **`lowerSingleCondition` dead-code shadowing (`9` empty `{ kind: 'SELF_STATE' }` conditions)**:
   - **Source**: `lib/cfg-parser/lower-conditions.ts:199-213` vs `lines 224-247`.
   - **Mechanism**: Line 199 matches any condition starting with `'this'` or `'it'` containing `'is'` and `'unit'` (without `'in play'`) and returns `{ kind: 'SELF_STATE', color?, traits?, linked? }`. This intercepts `"this Unit is attacking..."` (shadowing `line 224`, which only worked when phrasing was `"you are attacking"`) and `"this Unit is battling..."` (rendering `lines 232-247` **100% dead code**!).
   - **All `9` affected cards**: `EB01-037` (battling `<Blocker>`), `EB01-078` (`"If it is a Unit card"`), `GD01-050` (attacking enemy Unit), `GD01-063` (battling `Lv.2 or lower`), `GD02-045` (attacking enemy Unit), `GD03-037` (battling `【Destroyed】` Unit), `GD06-037` (battling `damaged` enemy Unit), `ST08-004` (attacking enemy Unit), `ST08-006` (attacking enemy player).
2. **`lowerTriggerEventFromTokens` dead-code shadowing & `WHEN_ATTACKED` default (`10` clauses + `GD06-086`)**:
   - **Source**: `lib/cfg-parser/lower-triggers.ts:116` (`let kind: TriggerEvent['kind'] = 'WHEN_ATTACKED'`) and `line 197` vs `line 236`.
   - **`GD06-086` (`Mashymre Cello`)**: `"When playing this card from your hand and pairing it with a Unit with the [Mashymre Cello] link condition..."` — `line 197` (`hasAnyWord(activeToks, ['link', 'links'])`) intercepts `"link condition"` before `line 236` (`['playing', 'this', 'card']`), misclassifying the trigger as `WHEN_UNIT_LINKED` and making `line 243` (`findWordSeq(pairingToks, ['link', 'condition'])`) **100% dead code**!
   - **`10` unmatched `When` triggers defaulting to `WHEN_ATTACKED` (`actor: 'SELF'`)**: `GD01-046` (using `<Support>`), `GD03-001` (`When this effect destroys an enemy Unit`), `GD03-002` (`When one of your other Units with <Repair> attacks`), `GD03-098` (`When this rested Unit is set as active by an effect`), `GD04-004` (`When you pair a (Cyber-Newtype) Pilot with one of your blue Units`), `GD04-042` (`When damage from one of your Units paired with a (Cyber-Newtype) Pilot destroys an enemy shield area card`), `GD04-066`, `GD05-068`, `GD06-071` (`When you activate a [...] Command's 【Main】/【Action】`), and `GD06-033` (`When your (AEUG) cards deal damage to enemy Units`).

### 4.4 Selector `cardType`, `owner`, `Lv.`, `AP/HP`, `state`, and `ActivationCost` Corruptions

- **Pilot-vs-Unit and Resource-vs-Command `cardType` inversions (`4` cards)** (`lib/cfg-parser/lower-selectors.ts:65-123`):
  - `GD03-110` (`Eliminate Target`): `"Choose 1 Pilot paired with an enemy Unit that is Lv.5 or lower. Destroy it."` → `hasWordSeq(rawToks, ['paired', 'with'])` (`line 102`) sets `cardType: 'UNIT'` before `['pilot']` (`line 116`), destroying the enemy Unit instead of its paired Pilot.
  - `GD04-001` (`Gundam`): `"return a blue Pilot paired with this Unit to its owner's hand."` → `isThisUnit` (`line 66`) matches `"this Unit"`, setting `self: true, cardType: 'UNIT'` instead of `cardType: 'PILOT'`.
  - `GD05-050` (`Gundam Exia Repair`): `"an enemy Unit that is Lv.4 or lower that has no paired Pilot"` → `line 100` checks `['with', 'no', 'paired', 'pilot']` (missing `'has'`), so `line 116` sets `cardType: 'PILOT'` and drops `paired: 'NONE'`.
  - `GD04-021` (`Gundam Lfrith Thorn`): `"play and activate a (Dawn of Fold) Command card using an EX Resource"` → `line 95` (`['ex', 'resource']`) runs before `['command']`, setting `targetFilter.cardType = 'EX_RESOURCE'`.
- **Disjunctive `Unit/Base` collapsed to `BASE` (`2` cards)**: `GD04-049` (`"1 enemy Unit/Base"`) and `GD06-018` (`"1 of your (Neo Zeon)/(Long-Range Weapon) Units or 1 of your (Neo Zeon) Bases"`) both lower to `cardType: 'BASE'` (`lower-selectors.ts:106-115` checks plural `['units', '/']` but not singular `['unit', '/']` or `"Units or ... Bases"`).
- **Owner and target inversions (`22` cards)**:
  - `19` `CONTINUOUS_MODIFIER`s (`EB01-064`, `GD01-054`, `GD01-063`, `GD01-087`, `GD01-089`, `GD01-091`, `GD01-092`, `GD01-096`, `GD02-076`, `GD03-061`, `GD03-088`, `GD05-087`, `GD05-095`, `GD06-037`, `GD06-081`, `GD06-083`, `GD06-091`, `ST05-001`, `ST05-002`) phrase their body as `"it gains/gets/can't..."`; `lift-modifiers.ts:392,443,290` calls `lowerTargetSelector(["it"])` instead of `SELF_UNIT_TARGET`, emitting `target: { owner: 'ANY', count: 1 }`!
  - `GD02-011` (`Moebius (Peacemaker Team)`): `"Choose 1 enemy Base/enemy Shield this Unit is battling. Deal 6 damage to it."` → `isThisUnit` (`lower-selectors.ts:66`) matches `"this Unit"`, dealing `6` damage to `SELF` (`UNIT`) instead of the enemy Base/Shield!
  - `GD02-047` (`Gaza C`): `"Destroy this and choose 1 enemy Unit that is Lv.5 or lower. Deal 1 damage to it."` → `VDestroy` consumes the entire first sentence (`owner: 'ENEMY'` wins over `'this'` in `lowerBoardOwner` at `lower-selectors.ts:25`!), destroying the Lv.5 enemy Unit and then dealing `1` damage to `SELF`!
  - `GD03-071` (`Z Gundam (Biosensor)`): `"Choose 1 enemy Unit. For each (AEUG) Unit card in your trash, it gets AP-1 during this turn."` → `subjToks` before `gets` (`lower-steps-stats.ts:64`) is `"For each (AEUG) Unit card in your trash, it"`, overriding `state.chosenTarget` with `{ owner: 'SELF', cardType: 'UNIT', trait: 'AEUG', zone: 'TRASH' }` and dropping `scaleBy`!
- **Dropped `Lv.`, `AP`, `state`, and `ActivationCost` constraints**:
  - `GD06-098` (`Duo Maxwell`): `"enemy Units whose Lv. are equal to or lower than this Unit"` drops `lvMaxRef: 'SELF_LV'` (`lower-selectors.ts:209` checks `'is'`, not `'are'`).
  - `GD03-002` & `GD05-036`: `"whose Lv. is equal to or lower than that Unit"` drops `lvMaxRef` (`lower-selectors.ts:209-217` only checks `this unit`, `it`, `that number`, or `the unit rested with this ability`).
  - `GD06-092` (`Neo Lorrnoke`): `"whose AP is equal to or less than this Unit"` drops `apMaxRef: 'SELF_AP'` (`lower-selectors.ts:245` omits `'is'`).
  - `GD04-126` (`Izuma Colony`): `"When this Base receives battle damage from an enemy Unit with 3 or less AP, deal 1 damage to that Unit."` drops `apMax: 3` on the attacker (`lower-triggers.ts:170-184` omits `actorFilter`) and lowers `"that Unit"` as `{ owner: 'ANY', cardType: 'UNIT', count: 1 }`.
  - `GD04-088` (`Tokwan`) & `GD03-124` (`Ribo Colony`): `WHEN_BLOCKED` (`lower-triggers.ts:207`) drops `"by an enemy Unit that is Lv.4 or lower"`, and `WHEN_UNIT_PAIRED` (`line 194`) drops `"Pilot that is Lv.3 or lower"`.
  - `GD03-113` (`Human Karma`): `"choose 1 enemy Unit whose Lv. is equal to or lower than the Unit rested with this ability"` leaks `state: 'RESTED'` onto the enemy Unit (`lower-selectors.ts:183`).
  - `GD04-091` (`Deux Murasame`): `"Choose 1 undamaged enemy Unit"` drops `"undamaged"` (`TargetSelector.state` lacks `'UNDAMAGED'`).
  - `GD05-112` (`Hoka Kyoten Juzetsujin`): `"Choose 1 of your (MF) Units without <Breach>"` drops `"without <Breach>"` (`TargetSelector` lacks `excludeKeyword`).
  - `GD01-065` (`Freedom Gundam`#0): `"When you pair a Pilot with this Unit or one of your white Units"` drops `color: 'White'` (`lower-triggers.ts:194`).
  - `GD06-039` (`Neo Core Fighter`): `"Destroy 2 of your (Gundam Team) Units with unique card names that are Lv.3 and this Unit："` → `lowerCostNode` (`lift.ts:58-61`) matches `['this', 'unit']` first and emits `{ destroySelf: true }`, dropping `destroyTarget` (`2` Lv.3 `(Gundam Team)` Units with unique names)!
  - `GD04-067` (`∀ Gundam`): `<Support>` inside `"this Unit gets AP+1 and all <Repair>/.../<Support>/... on that Unit card"` triggers `lift.ts:216-227` (`!hasAnyWord(['gains','has','with'])`), injecting a bogus `restSelf: true` cost and adding innate `<Support>` to `keywords` (`abilities.ts:198-206`).

---

## 5. Family 4: Cross-Sentence Anaphora and Multi-Sentence Control-Flow Loss

1. **Substring `"that Unit"` / `"that enemy Unit"` hijacking enemy targets back to friendly `chosenTarget` (`2` cards)**:
   - **Source**: `lib/cfg-parser/lower-steps-actions.ts:55-61` (`if (hasWordSeq(toks, ['that', 'unit']) || hasWordSeq(toks, ['that', 'enemy', 'unit'])) return state.chosenTarget ?? lowerTargetSelector(toks)`).
   - `GD04-115` (`Backup`#1): `"Choose 1 of your Units. When it deals battle damage to an enemy Unit that is Lv.5 or lower during this turn, destroy that enemy Unit."` → `subState` inherits `state.chosenTarget` (`1 of your Units`), so `"destroy that enemy Unit"` resolves to `{ owner: 'SELF', cardType: 'UNIT', count: 1 }` — **destroying your own chosen Unit**!
   - `GD05-036` (`Haow Gundam`): `"You may choose 1 of your other active (MF) Units. Rest it. If you do, deal 2 damage to all enemy Units whose Lv. is equal to or lower than that Unit."` → Because `"all enemy Units ... than that Unit"` contains `"that Unit"`, `resolveSubjectTokens` replaces the entire mass-enemy selector with `state.chosenTarget` — **dealing `2` damage to your own rested `(MF)` Unit**!

2. **Non-`Choose` antecedents failing to bind `state.chosenTarget` (`4` cards)**:
   - `ST08-006` (`Penelope`): `"reveal 1 (Earth Federation) Unit card from your hand. Return it to the bottom of your deck. If you do, draw 2."` → `REVEAL_FROM_HAND` does not set `state.chosenTarget`, so `"Return it..."` resolves `"it"` to `SELF_UNIT_TARGET`, **returning `Penelope` itself from the Battle Area to the deck bottom** instead of the revealed hand card!
   - `GD06-065` (`SUMO Gold Type`): `"Set all your (Dianna Counter)/(Militia) Units with <Blocker> as active. They can't attack during this turn."` → `VSet` (`lower-steps-actions.ts:202`) only sets `state.chosenTarget` when `target.self` is `true`, so `"They"` falls back to `SELF_UNIT_TARGET`, restricting only `SUMO Gold Type` instead of all `<Blocker>` Units set active!
   - `GD01-023` (`Char's Gelgoog`) & `GD02-071` / `GD04-070`: `VPair` (`lower-steps-actions.ts:429`) ignores `state.chosenTarget` on `"Pair it with this Unit"` (`GD01-023`) and merges Pilot filter + `this Unit` into a single `target` without `pilotFilter` (`GD02-071`, `GD04-070`).

3. **`"Choose 1 enemy Unit ... If it has <Keyword>, ... instead"` resolving `"it"` to `SELF_STATE` (`2` cards)**:
   - `GD04-039` (`Rozen Zulu`#1) and `GD06-121` (`Crybaby Poe`#0): `lowerSingleCondition` (`lower-conditions.ts:190`) lowers `"If it has <Repair>/<High-Maneuver>"` as `{ kind: 'SELF_STATE', keyword: ... }` (checking the source card instead of `state.chosenTarget`), and `GD06-121`'s `"AP-6 instead"` loses `duration: 'THIS_BATTLE'` and sets `target: { owner: 'ANY', count: 1 }` (`lowerTailFallbackSteps` vs `tryLowerStatOrGrantSteps` at `lower-steps-stats.ts:64` where `subjToks = [firstTok] = ["AP-6"]` overrides `state.chosenTarget`!).

4. **`IF_PREVIOUS_SUCCEEDED` failing to wrap multi-sentence `"If you do, A. B."` continuations (`10` clauses) + `3` filter/negation bugs**:
   - **Source**: `lib/cfg-parser/lower-sentences.ts:261-280` and `lib/cfg-parser/lower-sentence-helpers.ts:27-74`.
   - **Trailing sibling leak (`10` cards)**: `lowerIfPreviousSucceeded` only lowers `cleanBody` (the remainder of the `"If you do, ..."` sentence itself). Subsequent sentences execute unconditionally at top level even when the player declines or fails the `"If you do"` gate:
     - `GD02-021` (`Gundam AGE-1 Normal`): `"You may discard 1 green (Earth Federation) Unit card. If you do, place 1 EX Resource. Then, if you are Lv.7 or higher, draw 1."` → `IF_CONDITION(PLAYER_LV_AT_LEAST 7) -> DRAW(1)` sits outside `IF_PREVIOUS_SUCCEEDED`, **directly contradicting official FAQ `GD02-021` Q73** (`"can I draw a card with this effect without discarding...? No, you cannot."`).
     - `GD02-058`, `GD04-074`, `ST10-008`: `"You may [deal 1 damage / pay ① / exile 2]. If you do, draw [1/N]. Then, discard [1/N]."` → `DISCARD` sits outside `IF_PREVIOUS_SUCCEEDED`, forcing a discard even when you decline the optional cost!
     - `GD01-003` (`First Strike` grant), `GD02-069` (`CANT_CHOOSE_ENEMY_PLAYER`), `GD04-071` (`CANT_ATTACK`), `GD05-052` (milled card add), `GD05-057` (`CANT_CHOOSE_ENEMY_PLAYER`), `GD05-059` (`<High-Maneuver>` grant): second post-`"If you do"` sentence leaks outside `thenSteps`.
   - **Missing `negated: true` (`1` card)**: `GD05-034` (`Gaia Gundam`): `"If they don't discard with this effect..."` matches `isPrevTrigger` (`lower-sentence-helpers.ts:52`) while `negated` (`lines 34-36`) only checks `you didn't` / `you don't` / `it is not` — omitting `they don't`!
   - **Incomplete `IF_PREVIOUS_SUCCEEDED.filter` (`2` cards)**: `GD06-023` (`"If you increase a Link Unit's AP"`) drops `linked: true`; `GD05-097` (`"If you discard a (Special Move) Command card"`) drops `cardType: 'COMMAND'`.
   - **Unmatched `"If this effect rested 3 or more Units"` (`1` card)**: `EB01-003` (`Narrative Gundam A-Packs (EX)`) misses `isPrevTrigger` and `lowerConditionTokens`, turning conditional `draw 1` into an unconditional `DRAW(1)` (`lower-sentences.ts:351`).

5. **`IF_CONDITION` with standalone `Choose` cloning the previous step's action (`1` card)**:
   - `GD03-118` (`Awakened Potential`#1): `"Choose 1 rested enemy Unit that is Lv.4 or lower. Return it to its owner's hand. Then, if there are 2 or more cards with 'Awakened Potential' in their card name in your trash, you may choose 1 friendly Unit. It gains <Blocker> during this turn."` → In `lower-sentences.ts:326-330`, because `"you may choose 1 friendly Unit"` yields `thenSteps = []` with `state.chosenTarget` set, `lastAction` (`BOUNCE`) is cloned onto `state.chosenTarget` (`thenSteps: [BOUNCE friendly Unit]`), while `"It gains <Blocker>"` is emitted unconditionally outside `IF_CONDITION` — violating FAQ `GD03-118` Q141!

---

## 6. Family 5: Incomplete `LOOK_TOP` / `REVEAL_TOP` and Zone-Manipulation Outcomes

Across all `43` deck-inspection clauses (`42` `LOOK_TOP` AST nodes + `2` dropped multiplayer `Look at` clauses; `0` `REVEAL_TOP` nodes):

1. **Multiplayer `Look at` completely dropped (`2` cards)**: `EB01-023` (`steps: []`) and `EB01-078` (`steps: [IF_CONDITION(SELF_STATE) -> []]`).
2. **Twelve top-deck scry / arrangement clauses collapsed into bare `LOOK_TOP` (`12` cards)**:
   - `EB01-067` (`Asuna Elmarit`#1): `"Look at the top 3 cards of your deck. You may reveal 1 (G Generation) Unit card among them and return it to the top of your deck. Return the remaining cards randomly to the bottom of your deck."` → `consumeLookTopFollowUps` (`lib/cfg-parser/lower-looktop.ts:46-64`) only handles `reveal ... among them` when followed by `add it/them to your hand`, so Sentence 2 is **not** consumed as a `LOOK_TOP` filter (dropping `(G Generation)` `UNIT`, `revealSearch`, `optional`, and top-of-deck placement) and instead gets eaten by Sentence 2's `"return it to the top"` before Sentence 3 overwrites `remainderPosition` to `'BOTTOM'`!
   - `GD04-026` (`Garma's Dopp`): `"Look at the top card of your deck. Return it to the top of your deck or place it into your trash."` → `lower-looktop.ts:113` (`topIdx < trashIdx`) sets `remainderPosition: 'TOP'` and drops the `"or place it into your trash"` choice (`TOP_OR_TRASH` does not exist in `LOOK_TOP.remainderPosition`).
   - `GD02-104` (`Look 3, return 1 to top, remaining to bottom`), `GD03-097` & `ST09-010` (`Look 2, return 1 to top, remaining to trash`), `ST12-012` (`Ple-Twelve` — `Look 2, return 1 to top, remaining to trash; if <=3 Shields, add to hand instead`), `ST02-015` (`Look 2, 1 to top and 1 to bottom`), and `5` scry-1 cards (`GD01-039`, `GD02-025`, `GD05-029`, `ST06-010`, `ST13-004`) all emit `LOOK_TOP` without distinguishing card-selection-to-top from card-selection-to-hand — causing `styles.ts:33` and `card-signals.ts:88` to classify `11` pure scry/mill-arrangement cards as `'Draw / Recursion'` tutors (`+34` Liquidity).
3. **Missing `optional: true` on conditional `Look at top card` reveals (`4` cards)**:
   - `GD01-048`, `GD04-090`, `GD05-090`, and `ST06-009` (`"Look at the top card of your deck. If it is a (Trait) card, you may reveal it and add it to your hand."`) omit `optional: true` because `lower-looktop.ts:27-44` forgets `if (hasWordSeq(nToks, ['you', 'may'])) lookStep.optional = true` (which `line 58` includes for `"among them"`).
4. **Disjunctive `LOOK_TOP` search filters corrupted or widened (`5` cards)**:
   - `GD02-088` (`Flit Asuno`#1): `"reveal 1 green (Earth Federation) Unit card/1 card with 'AGE Device' in its card name among them"` → collapsed into a single conjunctive `TargetSelector` (`{ cardType: 'CARD', color: 'Green', trait: 'Earth Federation', nameContains: 'AGE Device' }`) that matches **zero cards in the game**!
   - `GD01-109`, `GD04-024`, `ST06-012`, `ST07-014`: `"Unit card/Pilot card"` or `"Unit card/Command card"` widens to `cardType: 'CARD'` (`lower-selectors.ts:106-112`), allowing Base/Command/Pilot mismatches that directly violate FAQ `GD01-109` Q62 (`"Can this effect choose a Command card with an (Operation Meteor) or (G Team) 【Pilot】 effect? No, it cannot."`).
5. **Zone-action misclassifications (`10` cards)**:
   - **Plural bounce lowered as `RETURN_TO_DECK: { position: 'SHUFFLE' }` (`6` cards)**: `EB01-041`, `EB01-081`, `EB01-082`, `EB01-090`, `GD03-077`, `GD04-117` all say `"Return them to their owners' hands."` Because `lower-steps-actions.ts:211` checks singular `["owner's", 'hand']` and `['your', 'hand']` only, all `6` lower as `RETURN_TO_DECK` (`SHUFFLE`) instead of `BOUNCE`!
   - **Pairing from Deck or Trash lowered as `PAIR_FROM_HAND` (`3` cards)**: `GD06-042` (`lower-looktop.ts:92` emits `PAIR_FROM_HAND` with `pilotFilter.zone = 'DECK'`), `GD01-023` (from Trash), and `GD04-021` (from Trash).
   - **Adding milled card from Trash lowered as `DRAW(1)` (`1` card)**: `GD05-052` (`Sazabi`): `"Add 1 (Neo Zeon) Unit card you placed from your deck with this effect to your hand."` → `lower-steps-actions.ts:264` emits `DRAW(1)` and drops `(Neo Zeon)` + `UNIT`.

---

## 7. Family 6: Dynamic / Conditional Tokens, Continuous Modifiers, Prohibitions, and Scaling Metrics

1. **Token deployments (`DEPLOY_TOKEN`) (`10` clauses across `9` cards)**:
   - **Dropped `<Keyword>` abilities on tokens (`7` clauses on `6` cards)**: `parseTokenParenSpecs` (`lib/cfg-parser/lower-steps-actions.ts:97-98`) explicitly skips `<Keyword>` tags (`// Token keyword tags like <High-Maneuver> / <Breach 3> live outside trait list`), and `DEPLOY_TOKEN` (`lib/effect-parser/types.ts:261`) has no `keywords?: KeywordAbility[]` field. Affected cards: `GD01-066` (`[Fatum-00]` drops `<Blocker>`), `GD05-126` (`[Gundnode]` drops `<Breach 1>`), `GD06-070` (`[Gozzo]` drops `<Blocker>`), `GD06-105` (`[Gundam Calibarn]` drops `<High-Maneuver>` & `[Gundam Aerial Rebuild]` drops `<Breach 3>`), `GD06-115` (`[Nu Gundam]` drops `<First Strike>`), `ST04-012` (`[Aile Strike Gundam]`, `[Sword Strike Gundam]`, and `[Launcher Strike Gundam]` all drop `<Blocker>`). Note: `styles.ts` and `card-signals.ts` also miss `<Blocker>` / `<Breach>` / `<High-Maneuver>` / `<First Strike>` granted via token bodies!
   - **Dropped `"or"` modal token alternatives (`3` cards)**: `lowerVerbActionSentence` (`lower-steps-actions.ts:401-403`: `if (orIdx > 0) return [lowerSingleTokenDeploy(toks.slice(0, orIdx))]`) silently discards the second token choice on `GD06-105` (`[Gundam Aerial Rebuild]`), `GD06-109` (`[Turn X (Legs)]`), and `ST04-012`#1 (`[Launcher Strike Gundam]`).
   - **Clone token (`1` card)**: `GD06-021` (`Turn X (Top)`): `"Choose 1 of your Unit tokens. Deploy 1 rested Unit token of the same kind."` → `DEPLOY_TOKEN { count: 1, rested: true }` (drops `state.chosenTarget` reference and `"same kind"` copy flag).

2. **Multi-effect **Continuous Modifiers** and `getAbilitySteps` bridge losses (`14` cards)**:
   - **Dropped second stat or keyword on `CONTINUOUS_MODIFIER` (`7` cards)**: `liftContinuousModifier` (`lib/cfg-parser/lift-modifiers.ts:426-459`) emits only a single `modifier` object (`mainToks.find(t => t.tokenType === StatModTok)`):
     - `AP+1 and HP+1` (`HP+1` dropped): `GD01-076` (`Michaelis`), `GD05-091` (`Gyunei Guss`), `ST02-010` (`Heero Yuy`).
     - `AP+X and <Keyword>` (`<Keyword>` dropped): `GD01-081` (`M1 Astray`, drops `<Blocker>`), `GD03-013` (`Messala`, drops `<Repair 1>`), `GD03-088` (`Asemu Asuno`, drops `<Breach 1>`), `GD05-007` (`Methuss`, drops `<Repair 1>`).
   - **Dropped `PROHIBITION.additionalRules` in `getAbilitySteps` (`2` token cards)**: `T-014` (`CANT_SET_ACTIVE` + `CANT_BE_PAIRED`) and `T-029` (`CANT_BE_PAIRED` + `CANT_ATTACK`) populate `additionalRules` on `ContinuousModifierAst`, which `getAbilitySteps` (`lib/cfg-parser/abilities.ts:304-348`) ignores.
   - **Dropped `COST_REDUCTION.target` in `getAbilitySteps` (`1` card)**: `abilities.ts:278-287` omits `m.target` on `GD04-075`.
   - **Pseudo-rush Units lowered as untyped `rule: 'RESTRICTION'` on `ENEMY` (`4` cards)**: `GD05-030` (`Michaelis`), `GD05-048` (`Gundam Kyrios (Flight Mode)`), `GD05-078` (`Gundam Deathscythe Hell (EW)`), and `GD06-058` (`Blast Impulse Gundam`) (`"On the turn this Unit is deployed, it may choose a rested enemy Unit as its attack target and attack it."`) fall through `lift-modifiers.ts:461-481` to `rule: 'RESTRICTION'` (`target: { owner: 'ENEMY', state: 'RESTED' }`), cast via `as` in `abilities.ts:364`.

3. **Missing or Incomplete `ScaleMetric` Derivations (`9` clauses)**:
   - `lowerScaleMetric` (`lib/cfg-parser/lower-triggers.ts:33-92`) is only called when `['equal', 'to']` is present (`lift-modifiers.ts:390,433`, `lower-steps-actions.ts:167,271,288`), missing `"for each"` and `"the same number of"`:
     - `GD03-033` (`Providence Gundam`#1): `"Deal 1 damage to it for each 4 AP this Unit has"` → `amount: 1`, no `scaleBy` (see FAQ `GD03-033` Q106: `9 AP` deals `floor(9/4) = 2` damage).
     - `GD03-071` (`Z Gundam (Biosensor)`): `"For each (AEUG) Unit card in your trash, it gets AP-1"` → no `scaleBy` (and target hijacked).
     - `GD04-034` (`Gundam Kyrios`): `"gets AP+2 for each of your rested (CB) Units"` → `delta: 2`, no `scaleBy`.
     - `GD05-004` & `ST08-001`: `"gets Lv. -1 and cost -1 for each..."` → no `perTarget` scaling.
     - `GD05-006` (`Hashmal`#1) & `GD06-084` (`Elpeo Ple`#1): `"gains the same number of <Repair 1> / <Breach 1> as the number of ... in play"` → `value: 1`, no `scaleBy`.
     - `ST10-008` (`Gundam Barbatos 1st Form`): `"discard the same number of cards you drew with this effect"` → `count: 1`, no `scaleBy` (`DRAWN_COUNT` in `lower-triggers.ts:48` is dead code because `lower-steps-actions.ts:288` gates `lowerScaleMetric` on `['equal', 'to']`).
   - Dropped `cardType` inside `TRASH_COUNT` (`2` cards): `GD03-089` (`Bernard Wiseman` drops `Pilot cards/Command cards`) and `GD04-075` (`GN-X` drops `Command cards`) because `lower-triggers.ts:53-63` never extracts `cardType`.

4. **`FREEZE` Conflated With `CANT_SET_ACTIVE` (`5` Cards + `ST08-009`) and `ST10-001` `CANT_CHOOSE_SAME_PLAYER` Dead Code**:
   - `EB01-001`, `GD02-004`, `GD04-102`, `GD05-073`, and `GD06-067` all say `"It won't be set as active during the start phase of your opponent's next turn."` In `lib/cfg-parser/lower-steps-basic.ts:309,357`, `"won't"` shares the same branch as `"can't"` and emits `{ action: 'RESTRICTION', rule: 'CANT_SET_ACTIVE', duration: 'NEXT_TURN' }` instead of `{ action: 'FREEZE' }` (contrast `ST14-001`, which uses `FREEZE_AURA` in `lift-modifiers.ts:273`).
   - `ST10-001` (`Zeta Gundam (EX)`): `"It can't choose the same enemy player or enemy team as its attack target during this turn."` → `lower-steps-basic.ts:255` checks `['same', 'player']` instead of `['same', 'enemy', 'player']`, rendering `CANT_CHOOSE_SAME_PLAYER` **100% dead code** and mis-lowering `ST10-001` as `CANT_CHOOSE_TARGET` on `SELF`!

---

## 8. Family 7: Misclassified `EffectStyle`, `EffectPrerequisite`, and `SynergyNodeKey` Derivations

### 8.1 `EffectStyle` Gaps and Target-Owner Misclassifications (`lib/effect-parser/styles.ts`)

1. **`137` functional cards (`12.2%` of `1,124` non-vanilla cards) compile with `effectStyles: []`**:
   - `effectStyleOfStep` (`lib/effect-parser/styles.ts:17-57`) returns `undefined` for **`22` step actions / polarities**:
     - `MODIFY_AP` (`delta > 0`): `131` cards total (`43` pure `MODIFY_AP`, `17` Pilot `BURST` + `MODIFY_AP`, `12` Base `DEPLOY` + `MODIFY_AP` = **`72` cards** left with `effectStyles: []` — including the `13` mis-lowered `cost -N` cards).
     - `ALLOW_ATTACK_ACTIVE`: `29` cards (`17` left with `effectStyles: []`, e.g. `EB01-031`, `GD01-042`, `GD03-105`).
     - `SET_ACTIVE` on Units (combat untap / pseudo-vigilance): `33` cards (`13` left with `effectStyles: []`, e.g. `EB01-084`, `GD01-069`, `GD01-121`, `ST04-015`).
     - `DISCARD` (`28` cards, including enemy hand disruption `GD05-046` / `GD01-074`), `EXILE` (`24` cards, including enemy trash hate `ST13-009`, `ST14-003`), `MILL` (`12` cards, e.g. `GD02-127`), `CANT_ATTACK` (`11` cards), `RETURN_TO_DECK` (`10` cards — including the `6` plural-bounce cards `EB01-041`, `EB01-081`, `EB01-082`, `EB01-090`, `GD03-077`, `GD04-117` and bottom-deck removal `ST11-001`), `DEPLOY_FROM_HAND` (`7` cards, e.g. `GD01-028`, `GD01-125`, `GD06-039`), `DEPLOY_FROM_TOP_DECK` (`4` cards), `FORCE_BATTLE_DAMAGE_STEP` (`4` cards), `REDIRECT_BATTLE_DAMAGE` (`3` cards), `MODIFY_HP` (`1` card: `GD01-006`), `GRANT_TRAIT` (`1` card: `GD04-033`), `MODIFY_DAMAGE_DEALT` (`1` card: `GD06-033`), plus `11` cards with `EMPTY_STEPS`.
2. **Self-cost / self-harm steps misclassified as `'Attack / Ping'` (`14` cards) or `'Removal / Disrupt'` (`30` cards)**:
   - `styles.ts:19-27` (and `card-signals.ts:100-104`) never inspect `step.target.owner`:
     - **`14` cards tagged `'Attack / Ping'` without any enemy damage or attack keyword**: `12` genuine self-damage cards (`GD02-058`, `GD02-068`, `GD03-067`, `GD04-056`, `GD04-129 Willgem`, `GD05-051`, `GD05-096`, `GD06-095`, `ST05-001`, `ST05-003`, `ST05-013`, plus `GD02-047`) and `2` target-corrupted cards (`GD02-011`, `GD05-036`).
     - **`26` self-target cards + `4` rush cards = `30` cards falsely tagged `'Removal / Disrupt'`**: cards that rest, bounce, or destroy **only friendly permanents** as an activation enabler (`EB01-022`, `GD01-005`, `GD02-003`, `GD02-069`, `GD03-078`, `GD03-079`, `GD03-129`, `GD05-052`, `GD05-057`, `GD05-059`, `GD05-124`, `GD06-004`, `GD06-023`, `ST13-014`, etc.) plus the `4` rush Units (`GD05-030`, `GD05-048`, `GD05-078`, `GD06-058`) whose corrupted `RESTRICTION` target has `owner: 'ENEMY'`.
3. **Pure scry `LOOK_TOP` cards tagged `'Draw / Recursion'` (`11` cards)**: `GD01-039`, `GD02-025`, `GD02-104`, `GD03-097`, `GD04-026`, `GD05-029`, `ST02-015`, `ST06-010`, `ST09-010`, `ST12-012`, `ST13-004`.

### 8.2 `EffectPrerequisite` Misclassifications (`lib/effect-parser/prerequisites.ts`)

1. **`24` Link-gated cards receive `primaryClause: true` on non-`LINK` prerequisites**: `prerequisites.ts:319` (`const isPrimary = p.kind === 'LINK' ? false : isPrimaryBase`) checks `p.kind === 'LINK'` rather than whether the enclosing clause is gated by `WHEN_LINKED` / `DURING_LINK` (`requiresLink`). Consequently, `24` cards (`EB01-034`, `EB01-065`, `GD02-088`, `GD02-092`, `GD02-098`, `GD03-024`, `GD03-080`, `GD03-088`, `GD03-091`, `GD03-099`, etc.) treat optional Link-bonus traits/colors as hard `primaryClause: true` deck gates, violating `ADR-0002` Decision #2.
2. **`52` `PILOT` cards receive `primaryClause: true` prerequisites**: Because `prerequisites.ts:316-317` only exempts cards with innate `KeywordAbility` (`hasInnateKeyword`), `52` Pilots (`EB01-061`, `GD01-092`, `GD02-086`, `GD02-097`, etc.) are flagged as lacking primary support even when they pair onto Units for printed `+AP/+HP` stats and **Link Requirements**.
3. **Passive hand-discount and defensive **Guard Conditions** marked `primaryClause: true`**: Vanilla-playable Units whose only text is a conditional hand discount (`GD01-016 Jegan`, `GD01-070 Gundam Aerial`, `GD03-014`, `GD03-030`, `GD03-082`, `GD05-008`) receive `primaryClause: true` (`minCopies: 4` or `8`), while `GD03-071` (`Z Gundam (Biosensor)`) gets a bogus `primaryClause: true` `Requires (AEUG) UNIT target` from an enemy `AP-1` debuff and `GD04-075` (`GN-X`) gets a duplicate `Requires (UN) COMMAND target` alongside its `minCopies: 8` scaling prerequisite.
4. **Omitted prerequisites (`34+` cards)**: All `29` dropped-`(Trait)` clauses, `4` card-type `LOOK_TOP` tutors (`GD04-105`, `GD05-025`, `ST13-005`, `ST13-011` — `prerequisites.ts:238` ignores `step.target.cardType` and `nameContains`), and `PAIR_FROM_HAND.pilotFilter` (`GD06-042` — `prerequisites.ts:247` checks `step.target` but not `step.pilotFilter`). In addition, `prerequisites.ts:320` omits `anyTraits` from its map key, colliding distinct multi-trait prerequisites that share `traits[0]`.

### 8.3 `SynergyNodeKey` Misclassifications (`lib/effect-parser/synergy.ts`)

1. **`12` hand/trash cost-reduction Units falsely emit `enables: ['AP_THRESHOLD_5']`**: `GD01-016`, `GD01-070`, `GD03-014`, `GD03-030`, `GD03-058`, `GD03-082`, `GD04-039`, `GD05-004`, `GD05-008`, `GD05-037`, `GD06-050`, and `ST08-001` all trigger `synergy.ts:189` (`step.action === 'MODIFY_AP' && step.delta > 0 && step.target.owner === 'SELF'`) because their `cost -N` modifier was mis-lowered as `MODIFY_STAT: AP +N`! (`GD05-041` escaped only because its owner was also inverted to `'ENEMY'`.)
2. **Corrupted AST targets inverting synergy edges (`7` cards)**:
   - `GD05-030`, `GD05-048`, `GD05-078`, `GD06-058` (pseudo-rush Units) falsely emit `requires: ['RESTED_ENEMY_TARGET']`.
   - `GD03-071` (`Z Gundam (Biosensor)`) omits both `enables: ['AP_REDUCTION']` and `requires: ['TRASH_COUNT_FUEL']`.
   - `GD05-036` (`Haow Gundam`) emits `enables: ['SELF_DAMAGE']` instead of `enables: ['DAMAGED_ENEMY_TARGET']`, and `GD02-011` (`Moebius`) falsely emits `enables: ['SELF_DAMAGE']`.
3. **Condition-level synergy blind spots (`11` cards)**:
   - `synergy.ts:145-167` never inspects `BOARD_CARD_COUNT` enemy filters, missing `requires: ['AP_REDUCTION']` on `GD01-098` (`"If an enemy Unit with 1 or less AP is in play"`) and `requires: ['RESTED_ENEMY_TARGET']` on `GD05-067` (`"While a rested enemy Unit is in play"`).
   - Because `lower-conditions.ts:199` shadows `SELF_STATE.battlingEnemy` across `9` combat cards, `GD06-037` (`"while this Unit is battling a damaged enemy Unit"`) misses `requires: ['DAMAGED_ENEMY_TARGET']` (`synergy.ts` also never checks `cond.battlingEnemy`).

---

## 9. Family 8: Official FAQ (`data/rules.json`) Semantic Gaps

Auditing all `437` Q&A rulings across all `334` cards in `data/rules.json` (`0` catalog misses) plus the `119` general FAQs identifies **eight** ruling constraint classes that `CompiledCardEffect` either contradicts or lacks structural fields to represent:

1. **Start-Phase Untap Skip (`FREEZE`) vs Effect Untap Prohibition (`CANT_SET_ACTIVE`) (`6` cards / `7` FAQs)**:
   - **FAQs**: `GD02-004` (Q69), `GD04-102` (Q174), `GD05-073` (Q240), `GD06-067` (Q325), `ST08-009` (Q378), `ST14-001` (Q430).
   - **Official ruling**: `"It won't be set as active during the start phase of your opponent's next turn"` only skips the Start Phase untap; effects such as `GD01-121 Midair Modifications` **can** still set the Unit active. By contrast, `"can't be set as active"` (`GD06-037`, `T-014`) blocks effect untaps.
   - **Gap**: `EB01-001`, `GD02-004`, `GD04-102`, `GD05-073`, and `GD06-067` lower to `RESTRICTION: CANT_SET_ACTIVE` instead of `FREEZE` (`ST08-009` lowers to `steps: []`).

2. **Mandatory Exact-Count & All-Targets Pre-Activation Gates vs `"Do As Much As Possible"` (`21` cards / `22` FAQs + General FAQ line 475)**:
   - **Exact-count Trash / zone gates**: `GD01-003` (Q32: cannot activate `Choose 12 cards from your trash` with 10 cards), `ST13-009` (Q424: opponent with 1 Unit in trash cannot exile 1 when told `"chooses 2 Unit cards"`), `ST14-003` (Q432: same). `TargetSelector` has `count: number | 'ALL' | 'UP_TO'`, but `EffectStep` does not distinguish pre-activation target gates (`Choose N` before action) from post-activation mandatory instructions (`That player chooses N`), nor whether `You may choose` (`GD05-033`, `GD06-002`, `EB01-010` Q6, `EB01-060` Q17, `ST10-002` Q386, `ST10-007` Q387) makes the clause optional when downstream targets are absent (`TargetSelector` lacks `optional?: boolean` on `EXILE` / `REST` / `DESTROY` / `BOUNCE`).
   - **Mandatory dual-target gates (`Choose A and B`)**: `EB01-072` (Q21), `GD01-103` (Q60), `GD03-056` (Q117), `GD03-121` (Q142), `GD04-015` (Q148), `GD04-114` (Q183), `GD05-117` (Q272), `GD06-054` (Q319), `ST05-010` (Q364) all rule that **both** targets must exist to play/activate the card — yet `6` of those clauses drop target A entirely, and the remaining `9` emit two independent sequential `DEAL_DAMAGE` steps without an atomic dual-target gate.
   - **Partial sequential execution (`"do as much as possible"`) vs initial target requirement**: `GD03-039` (Q110), `GD05-057` (Q229), and `GD05-070` (Q239) rule that triggered effects must still choose and rest/destroy target 1 even if step 2 has no legal target or `SET_ACTIVE` is a no-op, whereas Commands `GD05-110` (Q268), `GD05-120` (Q274), and `GD06-101` (Q335) cannot be played at all if sentence 1's target is missing even when `"Then, ..."` is satisfied.

3. **Modal Command Exclusivity and Per-Branch Target Legality (`5` cards / `9` FAQs)**:
   - **FAQs**: `GD05-102` (Q260–Q261), `GD05-106` (Q263), `GD06-114` (Q337–Q338), `ST12-015` (Q416–Q417), `ST14-013` (Q436–Q437).
   - **Official ruling**: Choosing `1` `■` branch at play time requires legal targets for **that chosen branch** only, and only that `1` branch resolves.
   - **Gap**: `normalize.ts:85-102` expands `■` branches into separate unlinked `EFFECT_CLAUSE`s with `modalGroup: undefined`.

4. **Cost-Only vs `Lv.` + Cost Reductions (`11` cards / `11` FAQs)**:
   - **FAQs**: `GD01-016` (Q34), `GD01-070` (Q53), `GD03-014` (Q99), `GD03-030` (Q105), `GD03-058` (Q118), `GD03-082` (Q125), `GD03-085` (Q126), `GD05-004` (Q193), `GD06-086` (Q329), `GD06-100` (Q334), `ST08-001` (Q375) — plus `GD01-002` (Q31).
   - **Gap**: `GD03-085` sets `exactLv: 0` when only `cost` is `0`; `GD06-086` and `GD06-100` emit `steps: []`; and `13` hand/trash cost-reduction Units emit `MODIFY_STAT: AP +N` instead of `COST_REDUCTION` (dropping `lvDelta` on `GD05-004`, `GD05-037`, `GD06-050`, `ST08-001`).

5. **Command Pilot Zone Identity and In-Place Paired `【Main】`/`【Action】` Execution (`9` cards / `14` FAQs + General FAQ line 527)**:
   - **FAQs**: General FAQ (`ST02-013`: a **Command Pilot** is a `COMMAND` in deck/hand/trash and a `PILOT` only while paired in the Battle Area); `GD01-023` (Q37) & `GD01-109` (Q62) (`Pilot card` tutors/recursion in deck/trash **cannot** select a **Command Pilot**); `GD05-035` (Q220–Q221), `GD05-044` (Q222–Q223), `GD05-068` (Q234), `GD05-069` (Q236–Q237), `GD05-076` (Q242–Q243), `GD06-066` (Q323–Q324), `GD05-097` (Q255–Q256).
   - **Gap**: `GD01-109` widens `Unit card/Pilot card` to `cardType: 'CARD'` (falsely matching Command cards in deck); `GD06-066` (`Activate 【Action】 on the card paired with this Unit`) and `GD05-035`/`044`/`069`/`076` (`Activate 【Main】 on the card paired with this Unit`) all collapse into targetless `{ action: 'ACTIVATE_MAIN_EFFECT' }` without distinguishing `MAIN` vs `ACTION` or `self` (Burst Command) vs `pairedPilot` (stays paired in Battle Area, zero cost, fires `WHEN_ACTIVATE_COMMAND`).

6. **Replacement Effect Prerequisite Presence, Single-Unit Replacement Cap, and Once-Per-Event Redirects (`3` cards / `5` FAQs)**:
   - **FAQs**: `GD03-079` (Q123: `G-Defenser` cannot replace resting a Base if no friendly Base is in play), `GD05-124` (Q278–Q279: `White Ark` requires at least 1 Unit in play and can replace only **1** Unit of a 2-Unit rest cost), `GD06-018` (Q291: mutual `REDIRECT_BATTLE_DAMAGE` between two `Qubeley Mk-Ⅱ` applies once each, returning damage to Unit A).
   - **Gap**: `ReplacementEffectAst` (`lib/cfg-parser/ast.ts:60-76` & `lift.ts:122-130`) sets `subject` and `outcome.target` to **the same self selector** (`G-Defenser` / `White Ark`) without recording `interceptedTarget` (`friendly Base` on `GD03-079`; `1 Unit` rested by a `friendly (League Militaire) Unit's effect` on `GD05-124`) — note that `ADR-0006` Decision #2 explicitly called for `interceptedTarget` on `ReplacementEffectAst`, which was never added to `ast.ts`!

7. **Mandatory `LOOK_TOP` Prefix With Optional Selection (`20` FAQs)**:
   - **FAQs**: `EB01-030` (Q12), `EB01-034` (Q13), `EB01-067` (Q19), `GD01-045` (Q45), `GD02-020` (Q72), `GD02-038` (Q78), `GD02-088` (Q89), `GD04-019` (Q150), `GD04-024` (Q152), `GD05-019` (Q206), `GD05-025` (Q210), `GD05-069` (Q238), `GD06-032` (Q299), `GD06-034` (Q304), `GD06-042` (Q311), `GD06-049` (Q312), `ST03-006` (Q357), `ST13-005` (Q423), `ST13-011` (Q425), `ST14-006` (Q435).
   - **Official ruling**: Looking at the top `N` cards (and placing remaining cards at bottom/trash) is **mandatory** whenever the trigger fires; `optional: true` applies strictly to revealing/adding/deploying/pairing an eligible card among them, not to looking at/reordering the top `N` cards. `LOOK_TOP.optional` conflates clause optionality (`You may look...`) with selection optionality (`You may reveal/deploy/pair...`), and `GD06-042` omits `optional: true` on `PAIR_FROM_HAND` while `4` `"If it is..."` clauses omit `optional: true` on `LOOK_TOP`.

8. **State-Change No-Ops, Mutual-Destruction Survival, and Effect-vs-Damage Destruction (`9` cards / `9` FAQs)**:
   - `GD02-002` (Q68): `SET_ACTIVE` on an already-active Unit does not resolve and **does not consume `oncePerTurn`** (whereas `ST01-011` Q348 / `EB01-059` Q15 allow *choosing* an already-active Resource as a no-op).
   - `GD02-085` (Q88) & `ST01-013` (Q350–Q351): An undamaged Unit can be *chosen* by `RECOVER_HP`, but recovers `0` HP and **does not fire `WHEN_RECOVER_HP`**.
   - `GD03-125` (Q143), `GD05-085` (Q246), `ST07-005` (Q370): `WHEN_DESTROY_BY_BATTLE` triggers even on mutual combat destruction (`GD03-097` Q129, `GD04-090` Q167, `ST02-003` Q352), **except** `RECOVER_HP` on the destroyed attacker cannot heal or save it because it has already left the Battle Area.
   - `GD03-052` (Q115), `GD04-101` (Q173), `GD05-054` (Q226): Destroying a Unit via a `DESTROY` step (`"destroy it"`) is distinct from destroying it via battle/effect damage (`CANT_BE_DESTROYED` does not prevent lethal effect damage; `WHEN_UNIT_DESTROYED` *"by an effect"* does not fire on lethal effect damage; `WHEN_DEAL_DAMAGE -> DESTROY` does not count as *"destroys with battle damage"*).

---

## 10. Architectural Takeaways for Downstream Wayfinder Tickets

1. **Eliminate silent `[]` fallbacks in `lib/cfg-parser/`**: Any sentence or sub-clause inside `lowerSentenceNodes`, `lowerBasicSentenceTokens`, `liftContinuousModifier`, `lowerSingleCondition`, or `lowerTriggerEventFromTokens` that fails to match a known construct must emit a `DIAGNOSTIC` (`NO_LOWERING` / `UNPARSED_RESIDUAL`) rather than returning `[]`, `WHEN_ATTACKED`, or `{ kind: 'SELF_STATE' }`.
2. **Split `LvPrefix` from sentence periods and normalize contraction spacing**: Handle sentence-final `"Lv."` (`GD05-002`, `GD06-038`, `ST08-001`) and `"won' t"` / `"opponent' s"` (`ST08-009`) before CST sentence segmentation, and preserve `Development N` cost metadata across `normalizeCardEffectText`.
3. **Separate AST action/target shapes where game rules diverge**:
   - Distinguish `LOOK_TOP` (search/tutor to hand/board) from `SCRY_TOP` / deck-arrangement, `FREEZE` from `CANT_SET_ACTIVE`, `PAIR_FROM_TRASH` / `PAIR_FROM_DECK` from `PAIR_FROM_HAND`, and `ACTIVATE_PAIRED_EFFECT` (`MAIN` vs `ACTION`) from Burst self-activation.
   - Populate `modalGroup` on `■` modal **Effect Clauses**, `keywords` and modal alternatives on `DEPLOY_TOKEN`, `interceptedTarget` + `sourceFilter` on `ReplacementEffectAst`, multi-modifier arrays on `ContinuousModifierAst`, disjunctive `anyOf` filters on `TargetSelector` (`Unit/Base`, `Unit/Pilot`, `"Gundam Lfrith"/"Gundnode"`), and explicit target-binding IDs (instead of mutable single-slot `state.chosenTarget`) for cross-sentence anaphora and dual-target `Choose A and B` gates.
4. **Make `EffectStyle`, `EffectPrerequisite`, and `SynergyNodeKey` polarity- and owner-aware**: Gate `Attack / Ping` and `Removal / Disrupt` on `target.owner !== 'SELF'`, map positive combat buffs / untaps / active-attack grants / disruption steps explicitly, propagate Link-gating (`WHEN_LINKED` / `DURING_LINK`) and `PILOT` baseline utility into `primaryClause: false`, and recompute all `28` **Effect Shards** once `CST` **Lowering** fixes land.
