import type {
  DeckFlaw,
  EffectStyleTag,
  GundamCardPrint,
  HexagonAxes,
  MergedSynergyPair,
  SavedDeck,
} from '@/types/gundam';
import {
  EFFECT_STYLE_RULE_BY_TAG,
  collectNestedConditions,
  evaluateCardPairSynergy,
  evaluateCardPrerequisitesInDeck,
  flattenEffectSteps,
  formatPrerequisiteLabel,
  getBurstIndicator,
  hypergeometricHitProbability,
  type BurstIndicator,
  type CardPrerequisiteEvaluation,
  type EffectCondition,
  type EffectPrerequisite,
  type PrerequisiteStatus,
  type RuleHit,
} from '@/lib/effect-parser';
import { getAbilitySteps } from '@/lib/cfg-parser';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { detectEffectStyles, evaluateCardAxisSignals } from './card-signals';
import { computeCardEffectReliability } from './hexagon';
import { clamp } from './shared';
import { HEXAGON_AXIS_META } from './strategy-meta';
import { buildDeckSynergyGraph } from './synergy-graph';

export type CardLinkStatus = 'LINKED' | 'UNPAIRED' | 'NONE';

export interface CardLinkPartner {
  card: GundamCardPrint;
  isCommandPilot: boolean;
  copiesInDeck: number;
}

export interface CardIdentitySummary {
  payoffStyles: EffectStyleTag[];
  setupStyles: EffectStyleTag[];
  isStatsOnly: boolean;
  burst: BurstIndicator;
  isCommandPilot: boolean;
  prerequisiteLabels: string[];
  matchTimeNotes: string[];
  compatibleLinkPartners: CardLinkPartner[];
}

export interface PrerequisiteFixTip {
  label: string;
  status: PrerequisiteStatus;
  displayText: string;
  currentMatches: number;
  targetMatches: number;
  addNeeded: number;
  tip: string;
  suggestedSearchQuery?: string;
}

export interface DeckTeammateSynergy {
  card: GundamCardPrint;
  qty: number;
  tier: 1 | 2;
  labels: string[];
  summaries: string[];
}

export interface CardAxisBar {
  key: keyof HexagonAxes;
  label: string;
  shortLabel: string;
  score: number;
  potentialScore: number;
  hits: RuleHit[];
}

export interface CardDeckFitSummary {
  deckName: string;
  deckCardCount: number;
  copiesInDeck: number;
  linkStatus: CardLinkStatus;
  prerequisiteEval: CardPrerequisiteEvaluation;
  reliabilityFactor: number;
  fixTips: PrerequisiteFixTip[];
  tier1Teammates: DeckTeammateSynergy[];
  tier2Teammates: DeckTeammateSynergy[];
  axisStrengths: CardAxisBar[];
  structuralFlaws?: DeckFlaw[];
  mergedSynergies?: { partner: GundamCardPrint; qty: number; pair: MergedSynergyPair }[];
}

function formatRangeLabel(min?: number, max?: number, unit = ''): string {
  if (min !== undefined && max !== undefined) return `${min}–${max}${unit}`;
  if (min !== undefined) return `${min}+${unit}`;
  if (max !== undefined) return `${max} or fewer${unit}`;
  return unit ? `any${unit}` : '';
}

function describeMatchTimeCondition(cond: EffectCondition): string | null {
  switch (cond.kind) {
    case 'IS_YOUR_TURN':
      return 'Only active during your turn.';
    case 'IS_OPPONENT_TURN':
      return "Only active during your opponent's turn.";
    case 'HAND_COUNT': {
      const side = cond.owner === 'ENEMY' ? "opponent's hand" : 'your hand';
      return `Checks ${side} size (${formatRangeLabel(cond.min, cond.max, ' cards')}).`;
    }
    case 'SHIELD_COUNT': {
      const side =
        cond.owner === 'ENEMY'
          ? "opponent's Shields"
          : cond.owner === 'ANY'
          ? 'either player’s Shields'
          : 'your Shields';
      return `Checks ${side} (${formatRangeLabel(cond.min, cond.max)}).`;
    }
    case 'RESOURCE_COUNT': {
      const side = cond.owner === 'ENEMY' ? "opponent's" : 'your';
      const exLabel = cond.ex ? 'EX Resources' : 'Resources';
      return `Checks ${side} ${exLabel} (${formatRangeLabel(cond.min, cond.max)}).`;
    }
    case 'PLAYER_LV_AT_LEAST':
      return `Requires player Lv. ${cond.minLv}+.`;
    case 'SELF_AP_AT_LEAST':
      return `Checks if this Unit has ${cond.minAp}+ AP.`;
    case 'SELF_RESTED':
      return 'Requires this card to be rested.';
    case 'DESTROYED_BY_BATTLE':
      return 'Only triggers when destroyed by battle.';
    case 'DEVELOPMENT_EXILE':
      return `Uses Development ${cond.count} (exiles from Trash at play time).`;
    case 'FRIENDLY_BASE_IN_PLAY':
      if (!cond.trait && !cond.color) return 'Requires a friendly Base in play.';
      return null;
    case 'TRASH_COUNT_AT_LEAST':
      if (
        cond.owner !== 'ENEMY' &&
        !cond.trait &&
        !cond.traits?.length &&
        !cond.color &&
        !cond.cardType &&
        !cond.nameContains
      ) {
        return `Requires ${cond.count}+ cards in your Trash.`;
      }
      return null;
    default:
      return null;
  }
}

function extractMatchTimeNotes(card: GundamCardPrint): string[] {
  const abilities = card.compiledEffect?.abilities ?? [];
  const conds: EffectCondition[] = [];
  for (const ab of abilities) {
    if ('condition' in ab && ab.condition) collectNestedConditions(ab.condition, conds);
    for (const step of flattenEffectSteps(getAbilitySteps(ab))) {
      if (step.action === 'IF_CONDITION') collectNestedConditions(step.condition, conds);
      if (step.action === 'GRANT_CLAUSE') collectNestedConditions(step.clause.condition, conds);
    }
  }
  const seen = new Set<string>();
  const notes: string[] = [];
  for (const cond of conds) {
    const note = describeMatchTimeCondition(cond);
    if (note && !seen.has(note)) {
      seen.add(note);
      notes.push(note);
    }
  }
  return notes;
}

function deriveSearchQuery(prereq: EffectPrerequisite): string | undefined {
  if (prereq.kind === 'LINK') {
    return prereq.names?.[0] ?? prereq.traits?.[0];
  }
  if (prereq.kind === 'TEAMMATE_FILTER') {
    const spec = prereq.anyOf?.[0] ?? prereq.filter;
    if (!spec) return undefined;
    return spec.names?.[0] ?? spec.traits?.[0] ?? spec.keyword ?? spec.cardType;
  }
  return undefined;
}

/** Finds minimum copies in a deck of size deckSize for >=50% hypergeometric hit odds. */
export function computeReliableCopyTarget(
  deckSize: number,
  drawWindow: number,
  minHits = 1
): number {
  const population = Math.max(1, deckSize);
  for (let copies = Math.max(1, minHits); copies <= population; copies += 1) {
    if (hypergeometricHitProbability(population, copies, drawWindow, minHits) >= 0.5) {
      return copies;
    }
  }
  return population;
}

function mergeMainDeckEntries(
  deck: SavedDeck,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>
): { card: GundamCardPrint; qty: number }[] {
  const merged = new Map<string, { card: GundamCardPrint; qty: number }>();
  for (const entry of deck.mainDeck) {
    if (entry.qty <= 0) continue;
    const card = byPrintId.get(entry.printId) ?? byCardNo.get(entry.cardNo);
    if (!card || card.type === 'RESOURCE') continue;
    const prev = merged.get(card.cardNo);
    if (prev) prev.qty += entry.qty;
    else merged.set(card.cardNo, { card, qty: entry.qty });
  }
  return [...merged.values()];
}

/** Evaluates a card's standalone identity from compiledEffect, including Command Pilot Link partners. */
export function evaluateCardIdentity(
  card: GundamCardPrint,
  allCards: readonly GundamCardPrint[],
  deckQtyByNo?: ReadonlyMap<string, number>
): CardIdentitySummary {
  const styles = detectEffectStyles(card);
  const payoffStyles: EffectStyleTag[] = [];
  const setupStyles: EffectStyleTag[] = [];
  for (const tag of styles) {
    if (EFFECT_STYLE_RULE_BY_TAG.get(tag)?.role === 'SETUP') setupStyles.push(tag);
    else payoffStyles.push(tag);
  }

  const parsed = card.compiledEffect ?? { keywords: [], abilities: [] };
  const burst = getBurstIndicator(parsed);
  const cmdPilot = isCommandPilot(card);
  const prerequisiteLabels = (card.compiledEffect?.prerequisites ?? []).map(formatPrerequisiteLabel);
  const matchTimeNotes = extractMatchTimeNotes(card);

  const canonicalByNo = new Map<string, GundamCardPrint>();
  for (const candidate of allCards) {
    const prev = canonicalByNo.get(candidate.cardNo);
    if (!prev || (prev.isParallel && !candidate.isParallel)) {
      canonicalByNo.set(candidate.cardNo, candidate);
    }
  }
  const pool = [...canonicalByNo.values()];

  let rawPartners: GundamCardPrint[] = [];
  if (card.type === 'UNIT' && card.link) {
    rawPartners = pool.filter(
      (p) => (p.type === 'PILOT' || isCommandPilot(p)) && doesPilotLinkUnit(p, card)
    );
  } else if (card.type === 'PILOT' || cmdPilot) {
    rawPartners = pool.filter((u) => u.type === 'UNIT' && doesPilotLinkUnit(card, u));
  }

  const compatibleLinkPartners: CardLinkPartner[] = rawPartners
    .map((partner) => ({
      card: partner,
      isCommandPilot: isCommandPilot(partner),
      copiesInDeck: deckQtyByNo?.get(partner.cardNo) ?? 0,
    }))
    .sort((a, b) => {
      const aIn = a.copiesInDeck > 0 ? 0 : 1;
      const bIn = b.copiesInDeck > 0 ? 0 : 1;
      return aIn - bIn || a.card.cardNo.localeCompare(b.card.cardNo);
    })
    .slice(0, 12);

  return {
    payoffStyles,
    setupStyles,
    isStatsOnly: payoffStyles.length === 0 && setupStyles.length === 0,
    burst,
    isCommandPilot: cmdPilot,
    prerequisiteLabels,
    matchTimeNotes,
    compatibleLinkPartners,
  };
}

/** Computes Link status per unique Main Deck card; Command Pilots without a Link Unit are NONE, not UNPAIRED. */
export function computeDeckLinkStatuses(
  deck: SavedDeck,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>
): Record<string, CardLinkStatus> {
  const deckItems = mergeMainDeckEntries(deck, byPrintId, byCardNo);
  const units = deckItems.map((x) => x.card).filter((c) => c.type === 'UNIT');
  const pilotLikes = deckItems
    .map((x) => x.card)
    .filter((c) => c.type === 'PILOT' || isCommandPilot(c));

  const out: Record<string, CardLinkStatus> = {};
  for (const { card } of deckItems) {
    if (card.type === 'UNIT' && card.link) {
      out[card.cardNo] = pilotLikes.some((p) => doesPilotLinkUnit(p, card)) ? 'LINKED' : 'UNPAIRED';
    } else if (card.type === 'PILOT') {
      out[card.cardNo] = units.some((u) => doesPilotLinkUnit(card, u)) ? 'LINKED' : 'UNPAIRED';
    } else if (isCommandPilot(card)) {
      out[card.cardNo] = units.some((u) => doesPilotLinkUnit(card, u)) ? 'LINKED' : 'NONE';
    } else {
      out[card.cardNo] = 'NONE';
    }
  }
  return out;
}

/** Evaluates how a card fits inside an open deck: hit odds, fix tips, Tier 1/2 teammates, and 6-bar strengths. */
export function evaluateCardDeckFit(
  card: GundamCardPrint,
  deck: SavedDeck,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>
): CardDeckFitSummary {
  const deckItems = mergeMainDeckEntries(deck, byPrintId, byCardNo);
  const deckCardCount = deckItems.reduce((sum, x) => sum + x.qty, 0);
  const copiesInDeck = deckItems.find((x) => x.card.cardNo === card.cardNo)?.qty ?? 0;

  const syntheticItems =
    copiesInDeck > 0 ? deckItems : [...deckItems, { card, qty: 1 }];
  const linkStatuses = computeDeckLinkStatuses(
    {
      ...deck,
      mainDeck: syntheticItems.map((x) => ({
        cardNo: x.card.cardNo,
        printId: x.card.printId,
        qty: x.qty,
      })),
    },
    byPrintId,
    byCardNo
  );
  const linkStatus = linkStatuses[card.cardNo] ?? 'NONE';

  const prerequisiteEval = evaluateCardPrerequisitesInDeck(card, deckItems, 50);
  const reliabilityFactor = computeCardEffectReliability(prerequisiteEval);

  const fixTips: PrerequisiteFixTip[] = prerequisiteEval.items
    .filter((item) => item.status === 'DEAD' || item.status === 'SHAKY')
    .map((item) => {
      const targetMatches = computeReliableCopyTarget(50, item.effectiveWindow, item.minHits);
      const addNeeded = Math.max(1, targetMatches - item.matchCount);
      const targetText = item.label.replace(/^Requires\s+/i, '');
      const windowNote =
        item.playTurn === null
          ? `in the top ${item.effectiveWindow} cards`
          : item.drawSearchBoost > 0
          ? `by Turn ${item.playTurn} (${item.baseWindow} base + ${item.drawSearchBoost} Draw/Search = ${item.effectiveWindow} cards)`
          : `by Turn ${item.playTurn} (${item.baseWindow} cards seen)`;
      const tip =
        item.status === 'DEAD'
          ? `Add ${addNeeded}+ more matching card${addNeeded === 1 ? '' : 's'} (${targetText}) to hit 50%+ odds ${windowNote} (${targetMatches} total needed).`
          : `Add ${addNeeded} more matching card${addNeeded === 1 ? '' : 's'} (${targetText}) to reach Reliable 50%+ odds ${windowNote} (${targetMatches} total).`;
      return {
        label: item.label,
        status: item.status,
        displayText: item.displayText,
        currentMatches: item.matchCount,
        targetMatches,
        addNeeded,
        tip,
        suggestedSearchQuery: deriveSearchQuery(item.prerequisite),
      };
    });

  const tier1Map = new Map<string, DeckTeammateSynergy>();
  const tier2Map = new Map<string, DeckTeammateSynergy>();
  for (const teammate of deckItems) {
    if (teammate.card.cardNo === card.cardNo) continue;
    const edges = evaluateCardPairSynergy(card, teammate.card);
    for (const edge of edges) {
      if (edge.tier !== 1 && edge.tier !== 2) continue;
      const bucket = edge.tier === 1 ? tier1Map : tier2Map;
      const existing = bucket.get(teammate.card.cardNo);
      if (existing) {
        if (!existing.labels.includes(edge.label)) existing.labels.push(edge.label);
        if (!existing.summaries.includes(edge.summary)) existing.summaries.push(edge.summary);
      } else {
        bucket.set(teammate.card.cardNo, {
          card: teammate.card,
          qty: teammate.qty,
          tier: edge.tier,
          labels: [edge.label],
          summaries: [edge.summary],
        });
      }
    }
  }

  const liveEval = evaluateCardAxisSignals(card, reliabilityFactor);
  const fullEval = evaluateCardAxisSignals(card, 1);
  const axisStrengths: CardAxisBar[] = HEXAGON_AXIS_META.map((meta) => ({
    key: meta.key,
    label: meta.label,
    shortLabel: meta.shortLabel,
    score: clamp(liveEval.points[meta.key] * 18),
    potentialScore: clamp(fullEval.points[meta.key] * 18),
    hits: liveEval.axisHits[meta.key],
  }));

  const graph = buildDeckSynergyGraph(deck, byPrintId, byCardNo);
  const structuralFlaws = graph.flaws.filter((f) => f.cardNo === card.cardNo);
  const cardByNoFromDeck = new Map(deckItems.map((x) => [x.card.cardNo, x]));
  const mergedSynergies = graph.mergedPairs
    .filter((pair) => pair.source === card.cardNo || pair.target === card.cardNo)
    .map((pair) => {
      const partnerNo = pair.source === card.cardNo ? pair.target : pair.source;
      const entry = cardByNoFromDeck.get(partnerNo);
      if (!entry) return null;
      return { partner: entry.card, qty: entry.qty, pair };
    })
    .filter((item): item is { partner: GundamCardPrint; qty: number; pair: MergedSynergyPair } => item !== null)
    .sort((a, b) => b.pair.priority - a.pair.priority || a.partner.cardNo.localeCompare(b.partner.cardNo));

  return {
    deckName: deck.name,
    deckCardCount,
    copiesInDeck,
    linkStatus,
    prerequisiteEval,
    reliabilityFactor,
    fixTips,
    tier1Teammates: [...tier1Map.values()].sort((a, b) => a.card.cardNo.localeCompare(b.card.cardNo)),
    tier2Teammates: [...tier2Map.values()].sort((a, b) => a.card.cardNo.localeCompare(b.card.cardNo)),
    axisStrengths,
    structuralFlaws,
    mergedSynergies,
  };
}
