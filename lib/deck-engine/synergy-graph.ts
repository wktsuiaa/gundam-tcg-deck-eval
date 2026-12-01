import type {
  DeckFlaw,
  DeckSynergyGraph,
  GraphSwimlane,
  GundamCardPrint,
  SavedDeck,
  SynergyEdgeLayer,
  SynergyGraphEdge,
  SynergyGraphNode,
  TraitCluster,
} from '@/types/gundam';
import { doesPilotLinkUnit } from '@/lib/gundam-keywords';
import {
  SYNERGY_EDGE_LABELS,
  analyzeCardMeta,
  extractLinkSearchHint,
  matchesSelectorTraitOrName,
  resolveSwimlane,
} from './synergy-graph-meta';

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
    .sort((a, b) => (a.card.lv ?? 0) - (b.card.lv ?? 0) || (a.card.cost ?? 0) - (b.card.cost ?? 0) || a.card.cardNo.localeCompare(b.card.cardNo))
    .map(({ card, qty }) => analyzeCardMeta(card, qty));

  const edges: SynergyGraphEdge[] = [];
  const seenEdgeKeys = new Set<string>();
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

  // 1. Link Pairings (Pilots + Command Pilots <-> Units)
  const pilotCandidates = metas.filter((m) => m.card.type === 'PILOT' || m.isCmdPilot);
  const units = metas.filter((m) => m.card.type === 'UNIT');
  for (const p of pilotCandidates) {
    for (const u of units) {
      if (doesPilotLinkUnit(p.card, u.card)) {
        addEdge(
          p.card.cardNo,
          u.card.cardNo,
          'LINK_PAIR',
          `Link ${u.card.link || p.card.name}`,
          `${p.card.name} satisfies ${u.card.name}'s Link Requirement (${u.card.link}).`
        );
      } else {
        const pairFilter = (u.card.compiledEffect?.abilities ?? []).find(
          (ab) => 'pairFilter' in ab && ab.pairFilter
        );
        const pf = pairFilter && 'pairFilter' in pairFilter ? pairFilter.pairFilter : undefined;
        if (
          pf &&
          (!pf.trait || p.card.traits.some((t) => t.toLowerCase() === pf.trait?.toLowerCase())) &&
          (!pf.color || p.card.color === pf.color) &&
          (!pf.lvMin || (p.card.lv ?? 0) >= pf.lvMin)
        ) {
          addEdge(
            p.card.cardNo,
            u.card.cardNo,
            'LINK_PAIR',
            `Pair ${pf.trait ? `(${pf.trait})` : pf.color ?? 'Pilot'}`,
            `${p.card.name} satisfies ${u.card.name}'s Pair Filter.`
          );
        }
      }
    }
  }

  // 2. AST-Targeted Trait / Name Synergies + Passive Trait Clusters
  for (const m of metas) {
    const prereqs = m.card.compiledEffect?.prerequisites ?? [];
    for (const p of prereqs) {
      if (p.kind !== 'TRAIT' && p.kind !== 'NAME') continue;
      for (const other of metas) {
        if (other.card.cardNo === m.card.cardNo) continue;
        if (p.cardType && p.cardType !== 'CARD' && other.card.type !== p.cardType) continue;
        if (matchesSelectorTraitOrName(other.card, p.trait, p.anyTraits, p.nameContains, p.anyNames)) {
          const tag = p.trait ? `(${p.trait})` : p.nameContains ?? p.anyNames?.[0] ?? 'Match';
          addEdge(
            m.card.cardNo,
            other.card.cardNo,
            'TRAIT_SYNERGY',
            tag,
            `${m.card.name} interacts with ${tag} card ${other.card.name} (${p.reason}).`
          );
        }
      }
    }
  }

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
    for (let i = 0; i < cluster.cardNos.length; i++) {
      for (let j = i + 1; j < cluster.cardNos.length; j++) {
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

  // 3. Defense / Base / Repair / Blocker interactions
  const bases = metas.filter((m) => m.card.type === 'BASE');
  const blockersOrRepairs = metas.filter((m) => m.keywords.has('Blocker') || m.keywords.has('Repair'));
  for (const m of metas) {
    if (m.card.type !== 'BASE' && (m.hasFriendlyBaseCond || m.isBaseOrShieldProtector)) {
      for (const b of bases) {
        addEdge(
          m.card.cardNo,
          b.card.cardNo,
          'DEFENSE_BASE',
          m.hasFriendlyBaseCond ? 'Base Synergy' : 'Base Sustain',
          `${m.card.name} supports or depends on Base ${b.card.name}.`,
          false
        );
      }
    }
    if (m.isBaseOrShieldProtector || m.hasDefenseTriggerOrRedirect) {
      let linkedDefense = 0;
      for (const wall of blockersOrRepairs) {
        if (wall.card.cardNo === m.card.cardNo || linkedDefense >= 3) continue;
        addEdge(
          m.card.cardNo,
          wall.card.cardNo,
          'DEFENSE_BASE',
          wall.keywords.has('Repair') ? 'Repair Shell' : 'Blocker Wall',
          `${m.card.name} reinforces ${wall.card.name} (${[...wall.keywords].join(', ')}).`,
          false
        );
        linkedDefense++;
      }
    }
  }
  for (const b of bases) {
    let wallLinks = 0;
    for (const wall of blockersOrRepairs) {
      if (wallLinks >= 2) break;
      addEdge(
        wall.card.cardNo,
        b.card.cardNo,
        'DEFENSE_BASE',
        wall.keywords.has('Blocker') ? 'Protects Base' : 'Sustains Board',
        `${wall.card.name} defends alongside Base ${b.card.name}.`,
        false
      );
      wallLinks++;
    }
  }

  // 4. Removal / Bounce / Destruction Triggers & Trash Fuel
  const destructionTriggers = metas.filter((m) => m.hasDestructionTrigger);
  const trashPayoffs = metas.filter(
    (m) => m.requires.has('TRASH_COUNT_FUEL') || m.requires.has('DEPLOY_FROM_TRASH')
  );
  for (const m of metas) {
    if (m.hasBounceOrDestroyOrDamage) {
      for (const dt of destructionTriggers) {
        addEdge(
          m.card.cardNo,
          dt.card.cardNo,
          'REMOVAL_TRIGGER',
          'Trigger Chain',
          `${m.card.name} interacts with destruction-trigger timing on ${dt.card.name}.`
        );
      }
    }
    if (m.enables.has('TRASH_COUNT_FUEL') || m.enables.has('DEPLOY_FROM_TRASH')) {
      for (const tp of trashPayoffs) {
        addEdge(
          m.card.cardNo,
          tp.card.cardNo,
          'REMOVAL_TRIGGER',
          m.enables.has('DEPLOY_FROM_TRASH') ? 'Trash Deploy' : 'Trash Fuel',
          `${m.card.name} fuels Trash synergy for ${tp.card.name}.`
        );
      }
    }
    if (m.hasRestOrApShrink) {
      for (const payoff of metas) {
        if (
          payoff.hasConditionalRemovalTarget ||
          payoff.requires.has('RESTED_ENEMY_TARGET') ||
          payoff.requires.has('AP_REDUCTION')
        ) {
          addEdge(
            m.card.cardNo,
            payoff.card.cardNo,
            'REMOVAL_TRIGGER',
            'Setup → Removal',
            `${m.card.name} sets up enemy targets for ${payoff.card.name}.`
          );
        }
      }
    }
  }

  // 5. Resource & Stat Engines (remaining SynergyNodeKey pairs + Ramp -> Top-End)
  const topEndNodes = metas.filter((m) => (m.card.lv ?? 0) >= 5 || (m.card.cost ?? 0) >= 4);
  for (const payoff of metas) {
    for (const key of payoff.requires) {
      if (key === 'TRASH_COUNT_FUEL' || key === 'DEPLOY_FROM_TRASH') continue;
      for (const enabler of metas) {
        if (enabler.enables.has(key)) {
          addEdge(
            enabler.card.cardNo,
            payoff.card.cardNo,
            'RESOURCE_ENGINE',
            SYNERGY_EDGE_LABELS[key],
            `${enabler.card.name} enables ${SYNERGY_EDGE_LABELS[key]} for ${payoff.card.name}.`
          );
        }
      }
    }
  }
  for (const enabler of metas) {
    if (!enabler.isRampEnabler) continue;
    for (const top of topEndNodes) {
      addEdge(
        enabler.card.cardNo,
        top.card.cardNo,
        'RESOURCE_ENGINE',
        'Ramp → Payoff',
        `${enabler.card.name} accelerates deployment for high-curve ${top.card.name}.`
      );
    }
  }

  // Structural Flaw Detection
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
          reasons.push(`unmet ${SYNERGY_EDGE_LABELS[req]} enabler`);
        }
      }
      for (const p of m.card.compiledEffect?.prerequisites ?? []) {
        if (p.kind === 'LINK') continue;
        const matchingCopies = metas
          .filter((other) => {
            if (other.card.cardNo === cardNo) return false;
            if (p.cardType && p.cardType !== 'CARD' && other.card.type !== p.cardType) return false;
            if (p.kind === 'COLOR') return other.card.color === p.color;
            if (p.kind === 'CARD_TYPE') return true;
            return matchesSelectorTraitOrName(other.card, p.trait, p.anyTraits, p.nameContains, p.anyNames);
          })
          .reduce((sum, other) => sum + other.qty, 0);
        if (matchingCopies < p.minCopies) {
          reasons.push(`${p.reason} (${matchingCopies}/${p.minCopies} copies)`);
        }
      }
      if (earlyEnablerCopies < 6) {
        reasons.push(`only ${earlyEnablerCopies}/6 early-game enablers (Cost ≤ 2 or Ramp)`);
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

  // Swimlane deterministic positions
  const LANE_X: Record<GraphSwimlane, number> = {
    PILOTS_BASES: 40,
    EARLY: 350,
    MID_LINK: 660,
    TOP_END: 970,
  };
  const laneOffsets: Record<GraphSwimlane, number> = {
    PILOTS_BASES: 0,
    EARLY: 0,
    MID_LINK: 0,
    TOP_END: 0,
  };

  const nodes: SynergyGraphNode[] = metas.map((m) => {
    const lane = resolveSwimlane(m);
    const idx = laneOffsets[lane]++;
    return {
      id: m.card.cardNo,
      card: m.card,
      qty: m.qty,
      lane,
      isCommandPilot: m.isCmdPilot,
      flaws: flawsByCard.get(m.card.cardNo) ?? [],
      degree: degreeMap.get(m.card.cardNo) ?? 0,
      position: { x: LANE_X[lane], y: 56 + idx * 144 },
    };
  });

  const errorCount = flaws.filter((f) => f.severity === 'error').length;
  const warningCount = flaws.filter((f) => f.severity === 'warning').length;
  const infoCount = flaws.filter((f) => f.severity === 'info').length;

  return {
    nodes,
    edges,
    passiveTraitEdges,
    traitClusters,
    flaws,
    summary: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      errorCount,
      warningCount,
      infoCount,
    },
  };
}
