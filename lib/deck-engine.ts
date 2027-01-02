export {
  HEXAGON_AXIS_META,
  AXIS_LABELS,
  FORMULA_C2_TARGETS,
  TACTICAL_STYLE_META,
  EFFECT_STYLE_META,
  DEFAULT_CONSTRAINTS,
  normalizeTraitFocus,
  normalizeLockedSeeds,
  DEFAULT_BLUEPRINT,
  normalizeBlueprint,
  getStrategyMeta,
  getStrategyTargetHexagon,
} from './deck-engine/strategy-meta';
export type { HexagonAxisMeta, StrategyCardFitRule, StrategyStyleMeta, EffectStyleMeta } from './deck-engine/strategy-meta';
export { PACING_RULES, STRATEGY_PROFILE_RULES, evaluatePacingRules } from './deck-engine/tactical-profile';
export type { DeckProfileContext, StrategyProfileSubRule } from './deck-engine/tactical-profile';
export { hypergeometricAtLeast, resolveCardMap, expandEntries, validateDeck } from './deck-engine/deck-validation';
export {
  CARD_AXIS_RULES,
  detectEffectStyles,
  evaluateCardAxisSignals,
  scoreSingleCardSignals,
} from './deck-engine/card-signals';
export type { CardAxisContext, CardAxisRule, CardAxisSignalEvaluation, CardSignalScores } from './deck-engine/card-signals';
export {
  HEXAGON_TEAM_BONUS_RULES,
  applyFormulaC2,
  computeCardEffectReliability,
  computeHexagonAndBreakdowns,
  classifyPacingAndStyle,
} from './deck-engine/hexagon';
export type { HexagonComputationResult } from './deck-engine/hexagon';
export { META_ARCHETYPES, evaluateMatchupBetween } from './deck-engine/matchup';
export type { MetaArchetype } from './deck-engine/matchup';
export { generateTurnActionInsights, computeTurnWinChances } from './deck-engine/turn-insights';
export { gradeSimulatedHand, analyzeDeck } from './deck-engine/analysis';
export {
  FIVE_CARD_COLORS,
  resolveSeedAnchoredColors,
  enumerateCandidateColorSets,
  filterPoolByConstraints,
  evaluateConstraintFeasibility,
} from './deck-engine/constraints';
export type { ConstraintFeasibility, SeedColorResolution } from './deck-engine/constraints';
export {
  CANDIDATE_RANKING_RULES,
  MIN_CANDIDATE_SLOT_DIFF,
  countDifferingDeckSlots,
  scoreCandidateDeck,
} from './deck-engine/candidate-scoring';
export type {
  CandidateRankingPillarId,
  CandidateRankingContext,
  CandidateRankingRule,
  ScoredCandidateEvaluation,
} from './deck-engine/candidate-scoring';
export { discoverCandidatePackages } from './deck-engine/core-packages';
export type { CorePackage, PackageSeedPick } from './deck-engine/core-packages';
export {
  getRecommendedCardsForStrategy,
  generateTopStrategyDecks,
  generateStrategyDeck,
} from './deck-engine/strategy-deck';
export type { TopStrategyDecksResult } from './deck-engine/strategy-deck';
export {
  computeCandidateDiffSummary,
  buildCandidatePreviewDeck,
  applyCandidateToDeck,
  createSavedDeckFromCandidate,
  toggleLockedSeed,
  updateLockedSeedQty,
  pinDeckAsLockedSeeds,
} from './deck-engine/candidate-preview';
export type { CandidateDiffSummary } from './deck-engine/candidate-preview';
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
export {
  computeReliableCopyTarget,
  computeDeckLinkStatuses,
  evaluateCardIdentity,
  evaluateCardDeckFit,
} from './deck-engine/card-inspector';
export type {
  CardLinkStatus,
  CardLinkPartner,
  CardIdentitySummary,
  PrerequisiteFixTip,
  DeckTeammateSynergy,
  CardAxisBar,
  CardDeckFitSummary,
} from './deck-engine/card-inspector';
