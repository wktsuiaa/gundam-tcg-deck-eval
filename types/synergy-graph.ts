import type { GundamCardPrint } from './gundam';

export type SynergyEdgeLayer =
  | 'LINK_PAIR'
  | 'TRAIT_SYNERGY'
  | 'DEFENSE_BASE'
  | 'REMOVAL_TRIGGER'
  | 'RESOURCE_ENGINE'
  | 'PASSIVE_TRAIT';

export type DeckFlawKind =
  | 'ORPHAN_PILOT'
  | 'UNPAIRED_LINK_UNIT'
  | 'UNSUPPORTED_PAYOFF'
  | 'ISOLATED_TECH';

export type DeckFlawSeverity = 'error' | 'warning' | 'info';

export interface DeckFlaw {
  id: string;
  kind: DeckFlawKind;
  severity: DeckFlawSeverity;
  cardNo: string;
  cardName: string;
  title: string;
  detail: string;
  suggestedSearchQuery?: string;
}

export type SynergyPodKind = 'LINK_POD' | 'ENGINE_POD' | 'DEFENSE_POD' | 'STANDALONE';

export type SynergyVisualFamily = 'LINK' | 'COMBO' | 'SETUP';

export type SynergyPartnerBadge = 'Best link' | 'Links' | 'Combo' | 'Supports';

export type SynergyPodSide = 'left' | 'right';

export interface SynergyPodGroup {
  id: string;
  index: number;
  title: string;
  kind: Exclude<SynergyPodKind, 'STANDALONE'>;
  leftIds: string[];
  rightIds: string[];
}

export interface MergedSynergyPair {
  id: string;
  source: string;
  target: string;
  family: SynergyVisualFamily;
  badge: SynergyPartnerBadge;
  bestLink: boolean;
  primaryAtRest: boolean;
  primaryOnFocus: boolean;
  benefit: string;
  reasons: string[];
  layers: SynergyEdgeLayer[];
  priority: number;
}

export interface SynergyNodeIssueCue {
  level: DeckFlawSeverity;
  shortCue: string;
  flawTitles: string[];
  prereqStatus?: 'RELIABLE' | 'SHAKY' | 'DEAD';
  prereqDisplayText?: string;
}

export interface SynergyGraphNode {
  id: string;
  card: GundamCardPrint;
  qty: number;
  podKind: SynergyPodKind;
  podIndex: number;
  podId: string | null;
  podSide: SynergyPodSide;
  roleLabel: string;
  isCommandPilot: boolean;
  flaws: DeckFlaw[];
  issueCue: SynergyNodeIssueCue | null;
  degree: number;
  position: { x: number; y: number };
}

export interface SynergyGraphEdge {
  id: string;
  source: string;
  target: string;
  layer: SynergyEdgeLayer;
  label: string;
  detail: string;
}

export interface TraitCluster {
  trait: string;
  cardNos: string[];
}

export interface DeckSynergyGraph {
  nodes: SynergyGraphNode[];
  edges: SynergyGraphEdge[];
  passiveTraitEdges: SynergyGraphEdge[];
  traitClusters: TraitCluster[];
  flaws: DeckFlaw[];
  pods: SynergyPodGroup[];
  standaloneIds: string[];
  mergedPairs: MergedSynergyPair[];
  summary: {
    nodeCount: number;
    edgeCount: number;
    podCount: number;
    standaloneCount: number;
    errorCount: number;
    warningCount: number;
    infoCount: number;
  };
}
