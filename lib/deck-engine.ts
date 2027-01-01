export { TACTICAL_STYLE_META, EFFECT_STYLE_META, DEFAULT_CONSTRAINTS, normalizeTraitFocus, DEFAULT_BLUEPRINT, normalizeBlueprint } from './deck-engine/strategy-meta';
export type { StrategyStyleMeta, EffectStyleMeta } from './deck-engine/strategy-meta';
export { hypergeometricAtLeast, resolveCardMap, expandEntries, validateDeck } from './deck-engine/deck-validation';
export { detectEffectStyles, scoreSingleCardSignals } from './deck-engine/card-signals';
export type { CardSignalScores } from './deck-engine/card-signals';
export { computeHexagonAndBreakdowns } from './deck-engine/hexagon';
export { META_ARCHETYPES, evaluateMatchupBetween } from './deck-engine/matchup';
export type { MetaArchetype } from './deck-engine/matchup';
export { generateTurnActionInsights, computeTurnWinChances } from './deck-engine/turn-insights';
export { gradeSimulatedHand, analyzeDeck } from './deck-engine/analysis';
export { blendTargetHexagon, filterPoolByConstraints, evaluateConstraintFeasibility } from './deck-engine/constraints';
export type { ConstraintFeasibility } from './deck-engine/constraints';
export { getRecommendedCardsForStrategy, generateStrategyDeck } from './deck-engine/strategy-deck';
export {
  exportDeckToText,
  parseDeckFromText,
  encodeDeckShareParam,
  decodeDeckShareParam,
  createBlankCustomDeck,
  deriveStarterPresetsFromPackages,
  STARTER_PRESETS,
  buildStarterDeckFromCatalog,
  OFFICIAL_REFERENCE_DECKS,
  getOfficialReferenceDeckById,
  buildOfficialReferenceDeckFromCatalog,
} from './deck-engine/deck-io';
export type { StarterPresetMeta } from './deck-engine/deck-io';
export {
  OFFICIAL_BAN_LIST,
  isVanillaLv2Cost1Ap2Hp2,
  getCardRestrictionStatus,
  getEffectiveMaxCopies,
  findBannedPairConflicts,
  validateDeckBanList,
} from './deck-engine/banlist';
export type { CardRestrictionKind, CardRestrictionStatus } from './deck-engine/banlist';
export { buildDeckSynergyGraph } from './deck-engine/synergy-graph';
export { buildDeckSelectionRationale } from './deck-engine/selection-rationale';


