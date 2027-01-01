import type {
  GundamCardPrint,
  SynergyGraphNode,
  SynergyPodGroup,
  SynergyPodKind,
  SynergyPodSide,
  DeckFlaw,
  MergedSynergyPair,
  SynergyGraphEdge,
} from '@/types/gundam';
import type { CardPrerequisiteEvaluation } from '@/lib/effect-parser';
import type { CardGraphMeta } from './synergy-graph-meta';
import { buildNodeIssueCue, getPlainCardRole } from './synergy-benefits';

function isNamedLinkUnit(card: GundamCardPrint): boolean {
  return card.type === 'UNIT' && /\[[^\]]+\]/.test(card.link);
}

function pickPodTitle(
  members: CardGraphMeta[],
  kind: Exclude<SynergyPodKind, 'STANDALONE'>,
  usedTitles: Set<string>
): string {
  const pilots = members.filter((m) => m.card.type === 'PILOT');
  const cmdPilots = members.filter((m) => m.isCmdPilot);
  const units = members.filter((m) => m.card.type === 'UNIT');

  const traitCounts = new Map<string, number>();
  for (const m of members) {
    for (const t of m.card.traits) traitCounts.set(t, (traitCounts.get(t) ?? 0) + 1);
  }
  const topTrait = [...traitCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  const colorCounts = new Map<string, number>();
  for (const m of members) colorCounts.set(m.card.color, (colorCounts.get(m.card.color) ?? 0) + 1);
  const topColor = [...colorCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

  let title = '';
  if (kind === 'DEFENSE_POD') {
    title = topColor ? `${topColor} Blockers & Base` : 'Defense & Base';
  } else if (pilots.length === 1 && units.length > 0) {
    const anchor = units.reduce((best, cur) => ((cur.card.lv ?? 0) > (best.card.lv ?? 0) ? cur : best));
    const shortUnit = anchor.card.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
    title = `${pilots[0].card.name} & ${shortUnit}`;
  } else if (cmdPilots.length >= 2 && pilots.length === 0) {
    title = 'Command Pilots';
  } else if (topTrait && topTrait[1] >= Math.max(2, Math.ceil(members.length / 2))) {
    title = topTrait[0];
  } else if (pilots.length > 0) {
    title = pilots.map((p) => p.card.name.split(/\s+/)[0]).slice(0, 2).join(' & ');
  } else if (members.some((m) => m.card.type === 'BASE')) {
    title = 'Support & Base';
  } else {
    title = members[0]?.card.name ?? 'Card Group';
  }

  if (usedTitles.has(title)) {
    title =
      topColor && !title.includes(topColor)
        ? `${topColor} ${title}`
        : `${title} (${members[0].card.cardNo})`;
  }
  usedTitles.add(title);
  return title;
}

function buildConnectedComponents(ids: string[], adj: Map<string, Set<string>>): string[][] {
  const allowed = new Set(ids);
  const visited = new Set<string>();
  const components: string[][] = [];
  for (const id of ids) {
    if (visited.has(id)) continue;
    const queue = [id];
    visited.add(id);
    const comp: string[] = [];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const nxt of adj.get(cur) ?? []) {
        if (allowed.has(nxt) && !visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    components.push(comp);
  }
  return components;
}

export function layoutSynergyPods(
  metas: CardGraphMeta[],
  edges: SynergyGraphEdge[],
  mergedPairs: MergedSynergyPair[],
  degreeMap: Map<string, number>,
  flawsByCard: Map<string, DeckFlaw[]>,
  prereqEvalByNo: Map<string, CardPrerequisiteEvaluation>
): {
  nodes: SynergyGraphNode[];
  pods: SynergyPodGroup[];
  standaloneIds: string[];
  podCount: number;
  standaloneCount: number;
} {
  const metaByNo = new Map(metas.map((m) => [m.card.cardNo, m]));
  const standaloneIds: string[] = [];
  const connectedIds: string[] = [];

  for (const m of metas) {
    if ((degreeMap.get(m.card.cardNo) ?? 0) === 0) standaloneIds.push(m.card.cardNo);
    else connectedIds.push(m.card.cardNo);
  }

  const namedLinkAdj = new Map<string, Set<string>>();
  for (const id of connectedIds) namedLinkAdj.set(id, new Set());
  for (const e of edges) {
    if (e.layer !== 'LINK_PAIR') continue;
    const tgtMeta = metaByNo.get(e.target);
    if (tgtMeta && isNamedLinkUnit(tgtMeta.card)) {
      namedLinkAdj.get(e.source)?.add(e.target);
      namedLinkAdj.get(e.target)?.add(e.source);
    }
  }

  const rawClusters: string[][] = buildConnectedComponents(connectedIds, namedLinkAdj).filter(
    (c) => c.length > 1
  );
  const assigned = new Map<string, number>();
  rawClusters.forEach((comp, idx) => comp.forEach((id) => assigned.set(id, idx)));

  const pairWeight = new Map<string, Map<string, number>>();
  const linkAdj = new Map<string, Set<string>>();
  for (const id of connectedIds) {
    pairWeight.set(id, new Map());
    linkAdj.set(id, new Set());
  }
  for (const mp of mergedPairs) {
    pairWeight.get(mp.source)?.set(mp.target, mp.priority);
    pairWeight.get(mp.target)?.set(mp.source, mp.priority);
    if (mp.family === 'LINK') {
      linkAdj.get(mp.source)?.add(mp.target);
      linkAdj.get(mp.target)?.add(mp.source);
    }
  }

  const mergeSmallCluster = (keepIdx: number, absorbIdx: number) => {
    if (keepIdx === absorbIdx || rawClusters[absorbIdx].length === 0) return;
    for (const id of rawClusters[absorbIdx]) {
      rawClusters[keepIdx].push(id);
      assigned.set(id, keepIdx);
    }
    rawClusters[absorbIdx] = [];
  };
  for (const id of connectedIds) {
    if (assigned.has(id)) continue;
    const linkedClusterIds = [
      ...new Set(
        [...(linkAdj.get(id) ?? [])]
          .map((nid) => assigned.get(nid))
          .filter((idx): idx is number => idx !== undefined && rawClusters[idx].length <= 3)
      ),
    ].sort((a, b) => a - b);
    if (linkedClusterIds.length >= 2) {
      for (let i = 1; i < linkedClusterIds.length; i += 1) {
        mergeSmallCluster(linkedClusterIds[0], linkedClusterIds[i]);
      }
    }
  }

  const pickBestCluster = (id: string, allowedOnlyLinks: boolean): number | null => {
    const neighbors = allowedOnlyLinks
      ? [...(linkAdj.get(id) ?? [])]
      : [...(pairWeight.get(id)?.keys() ?? [])];
    const scoreByCluster = new Map<number, number>();
    const cardMeta = metaByNo.get(id)!;
    for (const nid of neighbors) {
      const cIdx = assigned.get(nid);
      if (cIdx === undefined || rawClusters[cIdx].length === 0) continue;
      const w = pairWeight.get(id)?.get(nid) ?? 10;
      const bonus = metaByNo.get(nid)?.card.color === cardMeta.card.color ? 3 : 0;
      scoreByCluster.set(cIdx, (scoreByCluster.get(cIdx) ?? 0) + w + bonus);
    }
    if (scoreByCluster.size === 0) return null;
    return [...scoreByCluster.entries()].sort(
      (a, b) => b[1] - a[1] || rawClusters[a[0]].length - rawClusters[b[0]].length || a[0] - b[0]
    )[0][0];
  };

  for (const id of connectedIds) {
    if (assigned.has(id) || (linkAdj.get(id)?.size ?? 0) === 0) continue;
    const best = pickBestCluster(id, true);
    if (best !== null) {
      rawClusters[best].push(id);
      assigned.set(id, best);
    }
  }

  const unassigned = connectedIds.filter((id) => !assigned.has(id));
  const fullAdj = new Map<string, Set<string>>();
  for (const id of unassigned) fullAdj.set(id, new Set());
  for (const mp of mergedPairs) {
    if (!assigned.has(mp.source) && !assigned.has(mp.target)) {
      fullAdj.get(mp.source)?.add(mp.target);
      fullAdj.get(mp.target)?.add(mp.source);
    }
  }
  for (const comp of buildConnectedComponents(unassigned, fullAdj)) {
    if (comp.length >= 2) {
      const idx = rawClusters.length;
      rawClusters.push(comp);
      comp.forEach((id) => assigned.set(id, idx));
    } else {
      const best = pickBestCluster(comp[0], false);
      if (best !== null) {
        rawClusters[best].push(comp[0]);
        assigned.set(comp[0], best);
      } else {
        standaloneIds.push(comp[0]);
      }
    }
  }

  const podDrafts = rawClusters
    .filter((ids) => ids.length >= 2)
    .map((memberIds) => {
      const members = memberIds.map((id) => metaByNo.get(id)!).filter(Boolean);
      const memberSet = new Set(memberIds);
      const podEdges = edges.filter((e) => memberSet.has(e.source) && memberSet.has(e.target));
      const podPairs = mergedPairs.filter((p) => memberSet.has(p.source) && memberSet.has(p.target));
      const hasLink = podEdges.some((e) => e.layer === 'LINK_PAIR');
      const isDefense =
        !hasLink &&
        (members.some((cm) => cm.card.type === 'BASE') ||
          podEdges.every((e) => e.layer === 'DEFENSE_BASE'));
      const kind: Exclude<SynergyPodKind, 'STANDALONE'> = hasLink
        ? 'LINK_POD'
        : isDefense
        ? 'DEFENSE_POD'
        : 'ENGINE_POD';
      return { kind, members, podEdges, podPairs };
    });

  const kindOrder: Record<Exclude<SynergyPodKind, 'STANDALONE'>, number> = {
    LINK_POD: 0,
    ENGINE_POD: 1,
    DEFENSE_POD: 2,
  };
  podDrafts.sort(
    (a, b) =>
      kindOrder[a.kind] - kindOrder[b.kind] ||
      b.members.length - a.members.length ||
      a.members[0].card.cardNo.localeCompare(b.members[0].card.cardNo)
  );

  const usedTitles = new Set<string>();
  const pods: SynergyPodGroup[] = [];
  const nodes: SynergyGraphNode[] = [];
  const NODE_X_START = 40;
  const COL_STEP = 310;
  const ROW_STEP = 134;
  const POD_GAP = 52;
  let cursorY = 40;

  podDrafts.forEach((pod, podIdx) => {
    const podId = `pod-${podIdx}`;
    const title = pickPodTitle(pod.members, pod.kind, usedTitles);
    const inCount = new Map<string, number>();
    const outCount = new Map<string, number>();
    for (const e of pod.podEdges) {
      outCount.set(e.source, (outCount.get(e.source) ?? 0) + 1);
      inCount.set(e.target, (inCount.get(e.target) ?? 0) + 1);
    }

    const left: CardGraphMeta[] = [];
    const right: CardGraphMeta[] = [];
    for (const m of pod.members) {
      const id = m.card.cardNo;
      const inDeg = inCount.get(id) ?? 0;
      const outDeg = outCount.get(id) ?? 0;
      if (
        m.card.type === 'PILOT' ||
        m.isCmdPilot ||
        (m.card.type === 'COMMAND' && (outDeg >= inDeg || inDeg === 0))
      ) {
        left.push(m);
      } else {
        right.push(m);
      }
    }
    if (left.length === 0 && right.length > 1) {
      right.sort((a, b) => (outCount.get(b.card.cardNo) ?? 0) - (outCount.get(a.card.cardNo) ?? 0));
      left.push(right.shift()!);
    }

    const orderByAveragePartner = (col: CardGraphMeta[], other: CardGraphMeta[]) => {
      const otherIdx = new Map(other.map((m, i) => [m.card.cardNo, i]));
      col.sort((a, b) => {
        const avg = (id: string) => {
          const hits = pod.podPairs
            .filter((p) => (p.source === id && otherIdx.has(p.target)) || (p.target === id && otherIdx.has(p.source)))
            .map((p) => otherIdx.get(p.source === id ? p.target : p.source)!);
          return hits.length > 0 ? hits.reduce((s, v) => s + v, 0) / hits.length : 99;
        };
        return (
          avg(a.card.cardNo) - avg(b.card.cardNo) ||
          (a.card.lv ?? 0) - (b.card.lv ?? 0) ||
          a.card.cardNo.localeCompare(b.card.cardNo)
        );
      });
    };

    left.sort(
      (a, b) =>
        (degreeMap.get(b.card.cardNo) ?? 0) - (degreeMap.get(a.card.cardNo) ?? 0) ||
        a.card.cardNo.localeCompare(b.card.cardNo)
    );
    orderByAveragePartner(right, left);
    orderByAveragePartner(left, right);

    pods.push({
      id: podId,
      index: podIdx,
      title,
      kind: pod.kind,
      leftIds: left.map((m) => m.card.cardNo),
      rightIds: right.map((m) => m.card.cardNo),
    });

    const pushNode = (m: CardGraphMeta, side: SynergyPodSide, rowIdx: number) => {
      const flaws = flawsByCard.get(m.card.cardNo) ?? [];
      nodes.push({
        id: m.card.cardNo,
        card: m.card,
        qty: m.qty,
        podKind: pod.kind,
        podIndex: podIdx,
        podId,
        podSide: side,
        roleLabel: getPlainCardRole(m.card, m.isCmdPilot),
        isCommandPilot: m.isCmdPilot,
        flaws,
        issueCue: buildNodeIssueCue(m.card, flaws, prereqEvalByNo.get(m.card.cardNo)),
        degree: degreeMap.get(m.card.cardNo) ?? 0,
        position: { x: NODE_X_START + (side === 'left' ? 0 : COL_STEP), y: cursorY + rowIdx * ROW_STEP },
      });
    };

    left.forEach((m, i) => pushNode(m, 'left', i));
    right.forEach((m, i) => pushNode(m, 'right', i));
    cursorY += Math.max(left.length, right.length, 1) * ROW_STEP + POD_GAP;
  });

  const uniqueStandalone = [...new Set(standaloneIds)];
  uniqueStandalone.forEach((id, idx) => {
    const m = metaByNo.get(id);
    if (!m) return;
    const flaws = flawsByCard.get(id) ?? [];
    nodes.push({
      id,
      card: m.card,
      qty: m.qty,
      podKind: 'STANDALONE',
      podIndex: -1,
      podId: null,
      podSide: 'right',
      roleLabel: getPlainCardRole(m.card, m.isCmdPilot),
      isCommandPilot: m.isCmdPilot,
      flaws,
      issueCue: buildNodeIssueCue(m.card, flaws, prereqEvalByNo.get(id)),
      degree: 0,
      position: { x: NODE_X_START + (idx % 4) * 268, y: cursorY + Math.floor(idx / 4) * ROW_STEP },
    });
  });

  return {
    nodes,
    pods,
    standaloneIds: uniqueStandalone,
    podCount: pods.length,
    standaloneCount: uniqueStandalone.length,
  };
}
