import {
  type MinimalCardLike,
  doesPilotLinkUnitAst,
  getCommandPilotTimings,
  resolveParsedAst,
} from './ast-walk.ts';
import {
  formatPrerequisiteLabel,
  isCompositeMultiAttributePrereq,
  matchesEffectPrerequisite,
} from './prerequisites.ts';
import {
  SYNERGY_CHANNEL_BY_KEY,
  type SynergyNodeKey,
  type SynergyTier,
  extractSynergyProfile,
} from './synergy.ts';
import type { RuleHit } from './types.ts';

export type CardSynergyEdgeKind =
  | 'LINK_PAIR'
  | 'PAIRED_COMMAND_LOOP'
  | 'HARD_ENGINE'
  | 'COMPOSITE_PREREQ'
  | 'SETUP_PAYOFF'
  | 'BROAD_TRAIT_PREREQ'
  | 'PASSIVE_TRAIT';

export interface CardSynergyEdge {
  tier: SynergyTier;
  kind: CardSynergyEdgeKind;
  ruleId: string;
  sourceCardNo: string;
  targetCardNo: string;
  label: string;
  summary: string;
  channel?: SynergyNodeKey;
  weight: number;
  ruleHit: RuleHit;
}

export interface CardSynergyRuleMeta {
  id: string;
  tier: SynergyTier;
  kind: CardSynergyEdgeKind;
  label: string;
  summary: string;
  weight: number;
}

/** Declarative 3-Tier Card Synergy rule catalog locked in ADR-0008. */
export const CARD_SYNERGY_TIER_RULES: readonly CardSynergyRuleMeta[] = [
  {
    id: 'tier1:link-pair',
    tier: 1,
    kind: 'LINK_PAIR',
    label: 'Direct Link Pair',
    summary: 'Pilot or Command Pilot directly satisfies a Unit’s Link Requirement.',
    weight: 35,
  },
  {
    id: 'tier1:paired-command-loop',
    tier: 1,
    kind: 'PAIRED_COMMAND_LOOP',
    label: 'Paired Command Re-Fire Loop',
    summary: 'Link-compatible Command Pilot matches the exact 【Main】 or 【Action】 timing re-fired by the Unit.',
    weight: 34,
  },
  {
    id: 'tier1:hard-engine',
    tier: 1,
    kind: 'HARD_ENGINE',
    label: 'Hard Engine Trigger',
    summary: 'Enabler directly feeds a hard mechanical engine (Special Move, Self-Damage, Deploy from Trash).',
    weight: 30,
  },
  {
    id: 'tier1:composite-prereq',
    tier: 1,
    kind: 'COMPOSITE_PREREQ',
    label: 'Composite Teammate Match',
    summary: 'Teammate satisfies a multi-attribute composite Effect Prerequisite (2+ constraints on the same card).',
    weight: 26,
  },
  {
    id: 'tier2:setup-payoff',
    tier: 2,
    kind: 'SETUP_PAYOFF',
    label: 'Verified Setup → Payoff',
    summary: 'Verified mechanical setup feeds a matching payoff (Sacrifice, Trash Fuel, Enemy State, AP 5+ when base AP < 5, Base, Ramp).',
    weight: 20,
  },
  {
    id: 'tier2:broad-trait-prereq',
    tier: 2,
    kind: 'BROAD_TRAIT_PREREQ',
    label: 'Broad Trait Support',
    summary: 'Teammate satisfies a single-attribute trait/color/type Effect Prerequisite (kept out of Tier 1 to avoid arrow flooding).',
    weight: 14,
  },
  {
    id: 'tier3:passive-trait',
    tier: 3,
    kind: 'PASSIVE_TRAIT',
    label: 'Passive Shared Trait',
    summary: 'Cards share a printed Trait without a direct ability interaction (hidden by default on the Synergy Graph).',
    weight: 4,
  },
];

function getProfile(card: MinimalCardLike) {
  return card.compiledEffect?.synergy ?? extractSynergyProfile(card, resolveParsedAst(card));
}

function getPrerequisites(card: MinimalCardLike) {
  return card.compiledEffect?.prerequisites ?? [];
}

function pushUniqueEdge(edges: CardSynergyEdge[], seen: Set<string>, edge: CardSynergyEdge): void {
  const key = `${edge.tier}:${edge.kind}:${edge.channel ?? edge.label}:${edge.sourceCardNo}->${edge.targetCardNo}`;
  if (seen.has(key)) return;
  seen.add(key);
  edges.push(edge);
}

function evaluateDirectedInteraction(
  source: MinimalCardLike,
  target: MinimalCardLike,
  edges: CardSynergyEdge[],
  seen: Set<string>
): void {
  const sourceProf = getProfile(source);
  const targetProf = getProfile(target);
  const sourceParsed = resolveParsedAst(source);
  const targetParsed = resolveParsedAst(target);

  // 1. Tier 1: Direct Pilot / Command Pilot -> Unit Link Pair + exact 【Main】/【Action】 Command Pilot timing
  if (doesPilotLinkUnitAst(source, target)) {
    const label = `Link ${target.link || source.name || source.cardNo}`;
    const summary = `${source.name ?? source.cardNo} satisfies ${target.name ?? target.cardNo}'s Link Requirement (${target.link ?? ''}).`;
    pushUniqueEdge(edges, seen, {
      tier: 1,
      kind: 'LINK_PAIR',
      ruleId: 'tier1:link-pair',
      sourceCardNo: source.cardNo,
      targetCardNo: target.cardNo,
      label,
      summary,
      weight: 35,
      ruleHit: { ruleId: 'tier1:link-pair', label, summary, weight: 35 },
    });

    // Exact 【Main】 vs 【Action】 paired Command Pilot re-fire verification
    const cpTimings = getCommandPilotTimings(source, sourceParsed);
    if (targetProf.requires.includes('PAIRED_COMMAND_MAIN') && cpTimings.has('MAIN')) {
      const ch = SYNERGY_CHANNEL_BY_KEY.get('PAIRED_COMMAND_MAIN')!;
      const summaryLoop = `${source.name ?? source.cardNo} (【Main】 Command Pilot) links and re-fires with ${target.name ?? target.cardNo}.`;
      pushUniqueEdge(edges, seen, {
        tier: 1,
        kind: 'PAIRED_COMMAND_LOOP',
        ruleId: 'tier1:paired-command-loop',
        sourceCardNo: source.cardNo,
        targetCardNo: target.cardNo,
        label: ch.label,
        summary: summaryLoop,
        channel: 'PAIRED_COMMAND_MAIN',
        weight: ch.weight,
        ruleHit: { ruleId: 'tier1:paired-command-loop', label: ch.label, summary: summaryLoop, weight: ch.weight },
      });
    }
    if (targetProf.requires.includes('PAIRED_COMMAND_ACTION') && cpTimings.has('ACTION')) {
      const ch = SYNERGY_CHANNEL_BY_KEY.get('PAIRED_COMMAND_ACTION')!;
      const summaryLoop = `${source.name ?? source.cardNo} (【Action】 Command Pilot) links and re-fires with ${target.name ?? target.cardNo}.`;
      pushUniqueEdge(edges, seen, {
        tier: 1,
        kind: 'PAIRED_COMMAND_LOOP',
        ruleId: 'tier1:paired-command-loop',
        sourceCardNo: source.cardNo,
        targetCardNo: target.cardNo,
        label: ch.label,
        summary: summaryLoop,
        channel: 'PAIRED_COMMAND_ACTION',
        weight: ch.weight,
        ruleHit: { ruleId: 'tier1:paired-command-loop', label: ch.label, summary: summaryLoop, weight: ch.weight },
      });
    }
  }

  // 2. Tier 1 Hard Engines & Tier 2 Verified Setup -> Payoff channels
  for (const key of sourceProf.enables) {
    if (!targetProf.requires.includes(key)) continue;
    // PAIRED_COMMAND_* requires Link compatibility and is handled strictly above.
    if (key === 'PAIRED_COMMAND_MAIN' || key === 'PAIRED_COMMAND_ACTION') continue;
    // Never emit AP+ edges onto base AP >= 5 cards (double guard).
    if (key === 'AP_THRESHOLD_5' && target.ap !== null && target.ap !== undefined && target.ap >= 5) continue;

    const rule = SYNERGY_CHANNEL_BY_KEY.get(key);
    if (!rule) continue;
    const summary = `${source.name ?? source.cardNo} ${rule.verb} ${target.name ?? target.cardNo}.`;
    pushUniqueEdge(edges, seen, {
      tier: rule.tier,
      kind: rule.tier === 1 ? 'HARD_ENGINE' : 'SETUP_PAYOFF',
      ruleId: rule.id,
      sourceCardNo: source.cardNo,
      targetCardNo: target.cardNo,
      label: rule.label,
      summary,
      channel: key,
      weight: rule.weight,
      ruleHit: { ruleId: rule.id, label: rule.label, summary, weight: rule.weight },
    });
  }

  // 3. Composite (Tier 1) vs Broad Single-Trait (Tier 2) Effect Prerequisites (source satisfies target's filter)
  const targetPrereqs = getPrerequisites(target);
  for (const prereq of targetPrereqs) {
    if (prereq.kind !== 'TEAMMATE_FILTER') continue;
    if (!matchesEffectPrerequisite(source, prereq, target)) continue;
    const isComposite = isCompositeMultiAttributePrereq(prereq);
    // Avoid duplicating SPECIAL_MOVE_ENGINE already emitted as Tier 1 HARD_ENGINE above.
    if (
      prereq.filter?.cardType === 'COMMAND' &&
      prereq.filter.traits?.some((t) => t.toLowerCase() === 'special move') &&
      targetProf.requires.includes('SPECIAL_MOVE_ENGINE')
    ) {
      continue;
    }
    const label = formatPrerequisiteLabel(prereq);
    const summary = `${source.name ?? source.cardNo} satisfies ${target.name ?? target.cardNo}'s filter (${label}).`;
    const tier: 1 | 2 = isComposite ? 1 : 2;
    const kind: CardSynergyEdgeKind = isComposite ? 'COMPOSITE_PREREQ' : 'BROAD_TRAIT_PREREQ';
    const ruleId = isComposite ? 'tier1:composite-prereq' : 'tier2:broad-trait-prereq';
    const weight = isComposite ? 26 : 14;
    pushUniqueEdge(edges, seen, {
      tier,
      kind,
      ruleId,
      sourceCardNo: source.cardNo,
      targetCardNo: target.cardNo,
      label,
      summary,
      weight,
      ruleHit: { ruleId, label, summary, weight },
    });
  }

  // Ensure targetParsed reference is kept live for potential future pairFilter timing checks
  void targetParsed;
}

/** Evaluates all rule-verified Tier 1, Tier 2, and Tier 3 Card Synergy edges between two distinct cards. */
export function evaluateCardPairSynergy(
  cardA: MinimalCardLike,
  cardB: MinimalCardLike
): CardSynergyEdge[] {
  if (cardA.cardNo === cardB.cardNo) return [];
  const edges: CardSynergyEdge[] = [];
  const seen = new Set<string>();

  evaluateDirectedInteraction(cardA, cardB, edges, seen);
  evaluateDirectedInteraction(cardB, cardA, edges, seen);

  // Tier 3: Passive Shared Printed Trait (only when no Tier 1 or Tier 2 edge exists between the pair)
  if (edges.length === 0) {
    const traitsA = cardA.traits ?? [];
    const traitsBLower = new Set((cardB.traits ?? []).map((t) => t.toLowerCase()));
    const shared = traitsA.filter((t) => traitsBLower.has(t.toLowerCase()));
    if (shared.length > 0) {
      const label = shared.map((t) => `(${t})`).join(' · ');
      const summary = `${cardA.name ?? cardA.cardNo} and ${cardB.name ?? cardB.cardNo} share ${label}.`;
      pushUniqueEdge(edges, seen, {
        tier: 3,
        kind: 'PASSIVE_TRAIT',
        ruleId: 'tier3:passive-trait',
        sourceCardNo: cardA.cardNo,
        targetCardNo: cardB.cardNo,
        label,
        summary,
        weight: 4,
        ruleHit: { ruleId: 'tier3:passive-trait', label, summary, weight: 4 },
      });
    }
  }

  return edges.sort((a, b) => a.tier - b.tier || b.weight - a.weight);
}

/** Evaluates all Tier 1, Tier 2, and Tier 3 Card Synergy edges across a deck's unique cards. */
export function evaluateDeckSynergies(cards: readonly MinimalCardLike[]): {
  tier1: CardSynergyEdge[];
  tier2: CardSynergyEdge[];
  tier3: CardSynergyEdge[];
  all: CardSynergyEdge[];
} {
  const unique: MinimalCardLike[] = [];
  const seenNos = new Set<string>();
  for (const c of cards) {
    if (seenNos.has(c.cardNo)) continue;
    seenNos.add(c.cardNo);
    unique.push(c);
  }

  const all: CardSynergyEdge[] = [];
  for (let i = 0; i < unique.length; i += 1) {
    for (let j = i + 1; j < unique.length; j += 1) {
      all.push(...evaluateCardPairSynergy(unique[i], unique[j]));
    }
  }

  return {
    tier1: all.filter((e) => e.tier === 1),
    tier2: all.filter((e) => e.tier === 2),
    tier3: all.filter((e) => e.tier === 3),
    all,
  };
}
