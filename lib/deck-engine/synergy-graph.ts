import type {
  DeckFlaw,
  DeckSynergyGraph,
  GundamCardPrint,
  MergedSynergyPair,
  SavedDeck,
  SynergyEdgeLayer,
  SynergyGraphEdge,
  TraitCluster,
} from '@/types/gundam';
import {
  evaluateCardPrerequisitesInDeck,
  evaluateDeckSynergies,
  formatPrerequisiteLabel,
  type CardPrerequisiteEvaluation,
  type SynergyNodeKey,
} from '@/lib/effect-parser';
import {
  SYNERGY_EDGE_LABELS,
  analyzeCardMeta,
  extractLinkSearchHint,
  layoutSynergyPods,
} from './synergy-graph-meta';
import {
  summarizeMergedPair,
  type RawPairSignal,
  type RawPairSignalKind,
} from './synergy-benefits';

const CHANNEL_LAYER_MAP: Record<SynergyNodeKey, SynergyEdgeLayer> = {
  DEPLOY_FROM_TRASH: 'REMOVAL_TRIGGER',
  SELF_DAMAGE: 'RESOURCE_ENGINE',
  SPECIAL_MOVE_ENGINE: 'RESOURCE_ENGINE',
  PAIRED_COMMAND_MAIN: 'LINK_PAIR',
  PAIRED_COMMAND_ACTION: 'LINK_PAIR',
  SELF_SACRIFICE_TRIGGER: 'REMOVAL_TRIGGER',
  SELF_SACRIFICE_FODDER: 'REMOVAL_TRIGGER',
  TRASH_COUNT_FUEL: 'REMOVAL_TRIGGER',
  AP_THRESHOLD_5: 'RESOURCE_ENGINE',
  DAMAGED_ENEMY_TARGET: 'REMOVAL_TRIGGER',
  RESTED_ENEMY_TARGET: 'REMOVAL_TRIGGER',
  AP_REDUCTION: 'REMOVAL_TRIGGER',
  RESOURCE_RAMP: 'RESOURCE_ENGINE',
  PLAYER_LV_UP: 'RESOURCE_ENGINE',
  FRIENDLY_BASE_SUPPORT: 'DEFENSE_BASE',
};

const SECONDARY_SETUP_CHANNELS = new Set<SynergyNodeKey>([
  'AP_REDUCTION',
  'RESTED_ENEMY_TARGET',
  'DAMAGED_ENEMY_TARGET',
  'AP_THRESHOLD_5',
  'TRASH_COUNT_FUEL',
]);

export function buildDeckSynergyGraph(
  deck: SavedDeck,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>
): DeckSynergyGraph {
  const merged = new Map<string, { card: GundamCardPrint; qty: number }>();
  for (const entry of deck.mainDeck) {
    if (entry.qty <= 0) continue;
    const card = byPrintId.get(entry.printId) ?? byCardNo.get(entry.cardNo);
    if (!card || card.type === 'RESOURCE') continue;
    const prev = merged.get(card.cardNo);
    if (prev) prev.qty += entry.qty;
    else merged.set(card.cardNo, { card, qty: entry.qty });
  }

  const metas = [...merged.values()]
    .sort(
      (a, b) =>
        (a.card.lv ?? 0) - (b.card.lv ?? 0) ||
        (a.card.cost ?? 0) - (b.card.cost ?? 0) ||
        a.card.cardNo.localeCompare(b.card.cardNo)
    )
    .map(({ card, qty }) => analyzeCardMeta(card, qty));

  const cardByNo = new Map(metas.map((m) => [m.card.cardNo, m.card]));
  const deckEntries = metas.map((m) => ({ card: m.card, qty: m.qty }));

  const prereqEvalByNo = new Map<string, CardPrerequisiteEvaluation>();
  const deadPrimaryEngineCards = new Set<string>();
  for (const m of metas) {
    const evalRes = evaluateCardPrerequisitesInDeck(m.card, deckEntries, 50);
    prereqEvalByNo.set(m.card.cardNo, evalRes);
    if (evalRes.items.some((i) => i.prerequisite.kind === 'ENGINE' && i.prerequisite.primaryClause && i.status === 'DEAD')) {
      deadPrimaryEngineCards.add(m.card.cardNo);
    }
  }

  const edges: SynergyGraphEdge[] = [];
  const seenEdgeKeys = new Set<string>();
  const rawSignals: RawPairSignal[] = [];

  const addEdge = (
    source: string,
    target: string,
    layer: SynergyEdgeLayer,
    label: string,
    detail: string,
    directed = true
  ) => {
    if (source === target) return;
    const pairKey = directed ? `${source}->${target}` : [source, target].sort().join('--');
    const key = `${layer}:${pairKey}`;
    if (seenEdgeKeys.has(key)) return;
    seenEdgeKeys.add(key);
    edges.push({ id: key, source, target, layer, label, detail });
  };

  const pushSignal = (signal: RawPairSignal) => {
    if (signal.source === signal.target) return;
    rawSignals.push(signal);
  };

  // 1. Declarative 3-Tier Card Synergy edges (Links, Paired Command Loops, Hard Engines, Composite & Broad Prereqs, Setup -> Payoff)
  const deckSynergies = evaluateDeckSynergies(metas.map((m) => m.card));
  for (const syn of deckSynergies.all) {
    if (syn.tier === 3) continue;
    const src = syn.sourceCardNo;
    const tgt = syn.targetCardNo;

    // Skip secondary setup arrows feeding cards whose primary hard engine is Dead (0% odds in deck).
    if (
      syn.kind === 'SETUP_PAYOFF' &&
      syn.channel &&
      SECONDARY_SETUP_CHANNELS.has(syn.channel) &&
      deadPrimaryEngineCards.has(tgt)
    ) {
      continue;
    }

    if (syn.kind === 'LINK_PAIR') {
      addEdge(src, tgt, 'LINK_PAIR', syn.label, syn.summary);
      pushSignal({ source: src, target: tgt, kind: 'LINK_PAIR', layer: 'LINK_PAIR', label: syn.label });
    } else if (syn.kind === 'PAIRED_COMMAND_LOOP') {
      addEdge(src, tgt, 'LINK_PAIR', syn.label, syn.summary);
      pushSignal({
        source: src,
        target: tgt,
        kind: 'PAIRED_COMMAND_LOOP',
        layer: 'LINK_PAIR',
        label: syn.label,
        channel: syn.channel,
      });
    } else if (syn.kind === 'HARD_ENGINE' && syn.channel) {
      const layer = CHANNEL_LAYER_MAP[syn.channel] ?? 'RESOURCE_ENGINE';
      addEdge(src, tgt, layer, syn.label, syn.summary);
      pushSignal({
        source: src,
        target: tgt,
        kind: syn.channel as RawPairSignalKind,
        layer,
        label: syn.label,
        channel: syn.channel,
      });
    } else if (syn.kind === 'COMPOSITE_PREREQ' || syn.kind === 'BROAD_TRAIT_PREREQ') {
      // Preserve actor -> matched direction on legacy edges (e.g. searcher -> target).
      addEdge(tgt, src, 'TRAIT_SYNERGY', syn.label, syn.summary);
      pushSignal({
        source: tgt,
        target: src,
        kind: syn.kind,
        layer: 'TRAIT_SYNERGY',
        label: syn.label,
        actorCardNo: tgt,
        matchedCardNo: src,
      });
    } else if (syn.kind === 'SETUP_PAYOFF' && syn.channel) {
      const layer = CHANNEL_LAYER_MAP[syn.channel] ?? 'REMOVAL_TRIGGER';
      const undirected = syn.channel === 'FRIENDLY_BASE_SUPPORT';
      addEdge(src, tgt, layer, syn.label, syn.summary, !undirected);
      pushSignal({
        source: src,
        target: tgt,
        kind: syn.channel as RawPairSignalKind,
        layer,
        label: syn.label,
        channel: syn.channel,
      });
    }
  }

  // 2. Pair Filter matches on Units (e.g. ST01-002 Gundam (MA Form) pairing any White Base Team Pilot)
  const pilotCandidates = metas.filter((m) => m.card.type === 'PILOT' || m.isCmdPilot);
  const units = metas.filter((m) => m.card.type === 'UNIT');
  for (const p of pilotCandidates) {
    for (const u of units) {
      const pairFilter = (u.card.compiledEffect?.abilities ?? []).find(
        (ab) => 'pairFilter' in ab && ab.pairFilter
      );
      const pf = pairFilter && 'pairFilter' in pairFilter ? pairFilter.pairFilter : undefined;
      if (!pf) continue;
      const matches =
        (!pf.trait || p.card.traits.some((t) => t.toLowerCase() === pf.trait?.toLowerCase())) &&
        (!pf.color || p.card.color === pf.color) &&
        (!pf.lvMin || (p.card.lv ?? 0) >= pf.lvMin);
      if (matches) {
        const label = `Pair ${pf.trait ? `(${pf.trait})` : pf.color ?? 'Pilot'}`;
        addEdge(
          p.card.cardNo,
          u.card.cardNo,
          'LINK_PAIR',
          label,
          `${p.card.name} satisfies ${u.card.name}'s Pair Filter.`
        );
        pushSignal({
          source: p.card.cardNo,
          target: u.card.cardNo,
          kind: 'PAIR_FILTER',
          layer: 'LINK_PAIR',
          label,
        });
      }
    }
  }

  // 3. Passive Shared Trait Clusters (hidden by default; never included in mergedPairs)
  const traitMap = new Map<string, string[]>();
  for (const m of metas) {
    for (const t of m.card.traits) {
      const list = traitMap.get(t) ?? [];
      if (!list.includes(m.card.cardNo)) list.push(m.card.cardNo);
      traitMap.set(t, list);
    }
  }
  const traitClusters: TraitCluster[] = [...traitMap.entries()]
    .filter(([, cardNos]) => cardNos.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([trait, cardNos]) => ({ trait, cardNos }));

  const passiveTraitEdges: SynergyGraphEdge[] = [];
  const seenPassive = new Set<string>();
  for (const cluster of traitClusters) {
    for (let i = 0; i < cluster.cardNos.length; i += 1) {
      for (let j = i + 1; j < cluster.cardNos.length; j += 1) {
        const a = cluster.cardNos[i];
        const b = cluster.cardNos[j];
        const pairKey = [a, b].sort().join('--');
        if (seenPassive.has(pairKey)) continue;
        seenPassive.add(pairKey);
        passiveTraitEdges.push({
          id: `PASSIVE_TRAIT:${pairKey}`,
          source: a,
          target: b,
          layer: 'PASSIVE_TRAIT',
          label: `(${cluster.trait})`,
          detail: `Both share the (${cluster.trait}) trait.`,
        });
      }
    }
  }

  // 4. Defense / Base / Repair / Blocker interactions
  const bases = metas.filter((m) => m.card.type === 'BASE');
  const blockersOrRepairs = metas.filter((m) => m.keywords.has('Blocker') || m.keywords.has('Repair'));
  for (const m of metas) {
    if (m.card.type !== 'BASE' && m.isBaseOrShieldProtector) {
      for (const b of bases) {
        addEdge(
          m.card.cardNo,
          b.card.cardNo,
          'DEFENSE_BASE',
          m.hasFriendlyBaseCond ? 'Base Synergy' : 'Base Sustain',
          `${m.card.name} supports or depends on Base ${b.card.name}.`,
          false
        );
        pushSignal({
          source: m.card.cardNo,
          target: b.card.cardNo,
          kind: 'DEFENSE_BASE',
          layer: 'DEFENSE_BASE',
          label: m.hasFriendlyBaseCond ? 'Base Synergy' : 'Base Sustain',
        });
      }
    }
    if (m.isBaseOrShieldProtector || m.hasDefenseTriggerOrRedirect) {
      let linkedDefense = 0;
      for (const wall of blockersOrRepairs) {
        if (wall.card.cardNo === m.card.cardNo || linkedDefense >= 3) continue;
        const label = wall.keywords.has('Repair') ? 'Repair Shell' : 'Blocker Wall';
        addEdge(
          m.card.cardNo,
          wall.card.cardNo,
          'DEFENSE_BASE',
          label,
          `${m.card.name} reinforces ${wall.card.name} (${[...wall.keywords].join(', ')}).`,
          false
        );
        pushSignal({
          source: m.card.cardNo,
          target: wall.card.cardNo,
          kind: 'DEFENSE_BASE',
          layer: 'DEFENSE_BASE',
          label,
        });
        linkedDefense += 1;
      }
    }
  }
  for (const b of bases) {
    let wallLinks = 0;
    for (const wall of blockersOrRepairs) {
      if (wallLinks >= 2) break;
      const label = wall.keywords.has('Blocker') ? 'Protects Base' : 'Sustains Board';
      addEdge(
        wall.card.cardNo,
        b.card.cardNo,
        'DEFENSE_BASE',
        label,
        `${wall.card.name} defends alongside Base ${b.card.name}.`,
        false
      );
      pushSignal({
        source: wall.card.cardNo,
        target: b.card.cardNo,
        kind: 'DEFENSE_BASE',
        layer: 'DEFENSE_BASE',
        label,
      });
      wallLinks += 1;
    }
  }

  // 5. Ramp -> Top-End curves
  const topEndNodes = metas.filter((m) => (m.card.lv ?? 0) >= 5 || (m.card.cost ?? 0) >= 4);
  for (const enabler of metas) {
    if (!enabler.isRampEnabler) continue;
    for (const top of topEndNodes) {
      addEdge(
        enabler.card.cardNo,
        top.card.cardNo,
        'RESOURCE_ENGINE',
        'Ramp → High Curve',
        `${enabler.card.name} accelerates deployment for high-curve ${top.card.name}.`
      );
      pushSignal({
        source: enabler.card.cardNo,
        target: top.card.cardNo,
        kind: 'RESOURCE_RAMP',
        layer: 'RESOURCE_ENGINE',
        label: 'Ramp → High Curve',
      });
    }
  }

  // Merge duplicate unordered pairs into deterministic O2 MergedSynergyPair records
  const signalsByPair = new Map<string, RawPairSignal[]>();
  for (const sig of rawSignals) {
    const key =
      sig.source < sig.target
        ? `${sig.source}__${sig.target}`
        : `${sig.target}__${sig.source}`;
    const list = signalsByPair.get(key) ?? [];
    list.push(sig);
    signalsByPair.set(key, list);
  }
  const mergedPairs: MergedSynergyPair[] = [...signalsByPair.entries()]
    .map(([key, list]) => summarizeMergedPair(`MP:${key}`, list, cardByNo))
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  // Structural Flaw Detection (GLOSSARY.md categories)
  const degreeMap = new Map<string, number>();
  const linkDegreeMap = new Map<string, number>();
  for (const e of edges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
    if (e.layer === 'LINK_PAIR') {
      linkDegreeMap.set(e.source, (linkDegreeMap.get(e.source) ?? 0) + 1);
      linkDegreeMap.set(e.target, (linkDegreeMap.get(e.target) ?? 0) + 1);
    }
  }

  const earlyEnablerCopies = metas
    .filter((m) => m.isEarlyEnabler)
    .reduce((sum, m) => sum + m.qty, 0);

  const flaws: DeckFlaw[] = [];
  const flawsByCard = new Map<string, DeckFlaw[]>();
  const pushFlaw = (flaw: DeckFlaw) => {
    flaws.push(flaw);
    const list = flawsByCard.get(flaw.cardNo) ?? [];
    list.push(flaw);
    flawsByCard.set(flaw.cardNo, list);
  };

  for (const m of metas) {
    const cardNo = m.card.cardNo;
    const linkDeg = linkDegreeMap.get(cardNo) ?? 0;
    const deg = degreeMap.get(cardNo) ?? 0;

    if (m.card.type === 'PILOT' && linkDeg === 0) {
      pushFlaw({
        id: `ORPHAN_PILOT:${cardNo}`,
        kind: 'ORPHAN_PILOT',
        severity: 'error',
        cardNo,
        cardName: m.card.name,
        title: 'Orphan Pilot',
        detail: `${m.card.name} has no matching Link Unit in the Main Deck.`,
        suggestedSearchQuery: m.card.name,
      });
    }

    if (m.card.type === 'UNIT' && Boolean(m.card.link) && linkDeg === 0) {
      pushFlaw({
        id: `UNPAIRED_LINK_UNIT:${cardNo}`,
        kind: 'UNPAIRED_LINK_UNIT',
        severity: 'warning',
        cardNo,
        cardName: m.card.name,
        title: 'Unpaired Link Unit',
        detail: `${m.card.name} requires ${m.card.link}, which is missing from the deck.`,
        suggestedSearchQuery: extractLinkSearchHint(m.card.link) ?? m.card.name,
      });
    }

    if ((m.card.lv ?? 0) >= 5 || (m.card.cost ?? 0) >= 4) {
      const reasons: string[] = [];
      for (const req of m.requires) {
        if (!metas.some((other) => other.card.cardNo !== cardNo && other.enables.has(req))) {
          reasons.push(`unmet ${SYNERGY_EDGE_LABELS[req]} support`);
        }
      }
      const prereqEval = prereqEvalByNo.get(cardNo);
      for (const item of prereqEval?.items ?? []) {
        if (item.prerequisite.kind === 'LINK') continue;
        if (item.status !== 'RELIABLE') {
          reasons.push(`${formatPrerequisiteLabel(item.prerequisite)} (${item.displayText})`);
        }
      }
      if (earlyEnablerCopies < 6) {
        reasons.push(`only ${earlyEnablerCopies}/6 early-game plays (Cost ≤ 2 or Ramp)`);
      }
      if (reasons.length > 0) {
        pushFlaw({
          id: `UNSUPPORTED_PAYOFF:${cardNo}`,
          kind: 'UNSUPPORTED_PAYOFF',
          severity: 'warning',
          cardNo,
          cardName: m.card.name,
          title: 'Unsupported High-Level Payoff',
          detail: `${m.card.name} (Lv.${m.card.lv ?? '-'} / C.${m.card.cost ?? '-'}) lacks support: ${reasons.slice(0, 2).join('; ')}.`,
        });
      }
    }

    if (deg === 0) {
      pushFlaw({
        id: `ISOLATED_TECH:${cardNo}`,
        kind: 'ISOLATED_TECH',
        severity: 'info',
        cardNo,
        cardName: m.card.name,
        title: 'Isolated Tech Card',
        detail: `${m.card.name} has zero Link, Trait-target, or mechanical edges in this deck.`,
      });
    }
  }

  const { nodes, pods, standaloneIds, podCount, standaloneCount } = layoutSynergyPods(
    metas,
    edges,
    mergedPairs,
    degreeMap,
    flawsByCard,
    prereqEvalByNo
  );

  const errorCount = flaws.filter((f) => f.severity === 'error').length;
  const warningCount = flaws.filter((f) => f.severity === 'warning').length;
  const infoCount = flaws.filter((f) => f.severity === 'info').length;

  return {
    nodes,
    edges,
    passiveTraitEdges,
    traitClusters,
    flaws,
    pods,
    standaloneIds,
    mergedPairs,
    summary: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      podCount,
      standaloneCount,
      errorCount,
      warningCount,
      infoCount,
    },
  };
}
