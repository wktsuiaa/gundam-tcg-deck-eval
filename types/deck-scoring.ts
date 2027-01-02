import type {
  CardPrerequisiteEvaluation,
  PrerequisiteStatus,
  RuleHit,
} from '@/lib/effect-parser';
import type { EffectStyleFolder, EffectStyleTag } from './effect-styles';

export type PacingTier =
  | 'Fast / Early Rush'
  | 'Midrange'
  | 'Late-Game Control'
  | 'Ramp / Late Boss';

export type TacticalStyleTag =
  | 'Rush / Aggro'
  | 'Midrange / Value'
  | 'Control / Attrition'
  | 'Ramp / Big Unit'
  | 'Link / Synergy Combo'
  | 'Burn / Ping'
  | 'Trash / Sacrifice';

export interface HexagonAxes {
  earlySpeed: number;
  firepower: number;
  defense: number;
  flow: number;
  synergy: number;
  control: number;
}

export interface AxisContributor {
  cardNo: string;
  name: string;
  qty: number;
  points: number;
  reliabilityFactor: number;
  status: PrerequisiteStatus;
  hits: RuleHit[];
}

export interface AxisTeamBonus {
  ruleId: string;
  label: string;
  summary: string;
  points: number;
  detail: string;
}

export interface AxisBreakdown {
  key: keyof HexagonAxes;
  label: string;
  shortLabel: string;
  score: number;
  rawPoints: number;
  cardPoints: number;
  teamBonusPoints: number;
  targetPoints: number;
  linearPct: number;
  summary: string;
  drivers: string[];
  teamBonuses: AxisTeamBonus[];
  topContributors: AxisContributor[];
  ruleHits: RuleHit[];
}

export interface StrategyMatchScore {
  tag: TacticalStyleTag;
  matchPct: number;
  summary: string;
  ruleHits: RuleHit[];
}

export interface DeckHealthSummary {
  deadCardCount: number;
  shakyCardCount: number;
  reliableCardCount: number;
  byCardNo: Record<string, CardPrerequisiteEvaluation>;
}

export interface DeckEffectStyleSummary {
  tag: EffectStyleTag;
  folder: EffectStyleFolder;
  copyCount: number;
  cardNos: string[];
}

export interface CardSelectionRationale {
  card: import('./gundam').GundamCardPrint;
  qty: number;
  role: string;
  primaryAxis: keyof HexagonAxes;
  primaryAxisLabel: string;
  effectStyles: EffectStyleTag[];
  matchedEffectStyles: EffectStyleTag[];
  prerequisiteEval: CardPrerequisiteEvaluation;
  tier1Partners: { cardNo: string; name: string; label: string }[];
  tier2Partners: { cardNo: string; name: string; label: string }[];
  reasons: string[];
  ruleHits: RuleHit[];
}

export interface DeckSelectionRationale {
  headline: string;
  strategyLabel: string;
  pacing: PacingTier;
  tacticalProfile: StrategyMatchScore[];
  colors: import('./gundam').CardColor[];
  traitFocus: string[];
  effectStyles: EffectStyleTag[];
  items: CardSelectionRationale[];
}

export type CorePackageKind =
  | 'LINK_CLUSTER'
  | 'TRAIT_CLUSTER'
  | 'MECHANICAL_ENGINE'
  | 'SEED_ANCHORED';

export interface CandidateRankingPillarScore {
  ruleId: string;
  label: string;
  summary: string;
  weight: number;
  score: number;
  ratio: number;
  detail: string;
}

export interface CandidateDeckResult {
  rank: 1 | 2 | 3;
  id: string;
  packageLabel: string;
  packageKind: CorePackageKind;
  colors: import('./gundam').CardColor[];
  mainDeck: import('./gundam').DeckEntry[];
  resourceDeck: import('./gundam').DeckEntry[];
  overallScore: number;
  rankingBreakdown: CandidateRankingPillarScore[];
  analysis: import('./gundam').DeckAnalysis;
  aceCardNos: string[];
  orphanPilotCount: number;
  deadPrimaryCount: number;
}
