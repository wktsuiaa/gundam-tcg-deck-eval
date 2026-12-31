import type {
  DeckFlaw,
  GundamCardPrint,
  SynergyGraphEdge,
  SynergyGraphNode,
  SynergyPodKind,
} from '@/types/gundam';
import { getAbilitySteps, getAbilityTimings } from '@/lib/cfg-parser';
import {
  collectNestedConditions,
  flattenEffectSteps,
  type EffectCondition,
  type EffectStep,
  type EffectTiming,
  type SynergyNodeKey,
  type TargetSelector,
} from '@/lib/effect-parser';
import { isCommandPilot } from '@/lib/gundam-keywords';
import { EMPTY_SYNERGY } from './shared';

export interface CardGraphMeta {
  card: GundamCardPrint;
  qty: number;
  isCmdPilot: boolean;
  steps: EffectStep[];
  timings: Set<EffectTiming>;
  conditions: EffectCondition[];
  keywords: Set<string>;
  requires: Set<SynergyNodeKey>;
  enables: Set<SynergyNodeKey>;
  hasFriendlyBaseCond: boolean;
  isBaseOrShieldProtector: boolean;
  hasDefenseTriggerOrRedirect: boolean;
  hasBounceOrDestroyOrDamage: boolean;
  hasRestOrApShrink: boolean;
  hasDestructionTrigger: boolean;
  hasConditionalRemovalTarget: boolean;
  isEarlyEnabler: boolean;
  isRampEnabler: boolean;
}

export const SYNERGY_EDGE_LABELS: Record<SynergyNodeKey, string> = {
  DEPLOY_FROM_TRASH: 'Trash Deploy',
  TRASH_COUNT_FUEL: 'Trash Fuel',
  AP_THRESHOLD_5: '5+ AP Boost',
  DAMAGED_ENEMY_TARGET: 'Damage Setup',
  RESTED_ENEMY_TARGET: 'Rest Setup',
  PLAYER_LV_UP: 'Lv. Ramp',
  RESOURCE_RAMP: 'EX Ramp',
  AP_REDUCTION: 'AP Shrink Setup',
  SELF_DAMAGE: 'Self-Damage',
};

export function matchesSelectorTraitOrName(
  card: GundamCardPrint,
  trait?: string,
  anyTraits?: string[],
  nameContains?: string,
  anyNames?: string[]
): boolean {
  const traitsLower = card.traits.map((t) => t.toLowerCase());
  const targetTraits = [...(trait ? [trait] : []), ...(anyTraits ?? [])].map((t) => t.toLowerCase());
  if (targetTraits.length > 0 && targetTraits.some((tt) => traitsLower.includes(tt))) {
    return true;
  }
  const nameLower = card.name.toLowerCase();
  const targetNames = [...(nameContains ? [nameContains] : []), ...(anyNames ?? [])].map((n) => n.toLowerCase());
  return targetNames.some((tn) => nameLower.includes(tn));
}

function selectorTargetsFriendlyDefense(sel: TargetSelector | undefined): boolean {
  if (!sel || sel.owner !== 'SELF') return false;
  return sel.cardType === 'BASE' || sel.cardType === 'SHIELD' || sel.cardType === 'UNIT' || sel.cardType === 'CARD';
}

export function analyzeCardMeta(card: GundamCardPrint, qty: number): CardGraphMeta {
  const compiled = card.compiledEffect ?? {
    keywords: [],
    abilities: [],
    synergy: EMPTY_SYNERGY,
    prerequisites: [],
  };

  const steps: EffectStep[] = [];
  const timings = new Set<EffectTiming>();
  const conditions: EffectCondition[] = [];
  const keywords = new Set<string>(compiled.keywords.map((k) => k.name));
  let isBaseOrShieldProtector = false;
  let hasDefenseTriggerOrRedirect = false;

  for (const ab of compiled.abilities) {
    for (const t of getAbilityTimings(ab)) timings.add(t);
    if (ab.kind === 'EFFECT_CLAUSE' && ab.triggerEvent) {
      timings.add(ab.triggerEvent.kind);
    }
    if ('condition' in ab && ab.condition) {
      collectNestedConditions(ab.condition, conditions);
    }
    if (ab.kind === 'REPLACEMENT_EFFECT') {
      if (ab.outcome.kind === 'PREVENT_DAMAGE' || ab.outcome.kind === 'PREVENT_DESTROY') {
        isBaseOrShieldProtector = true;
      }
      if (ab.outcome.steps) {
        for (const s of flattenEffectSteps(ab.outcome.steps)) steps.push(s);
      }
    }
    if (ab.kind === 'CONTINUOUS_MODIFIER') {
      if (ab.modifier.type === 'GRANT_KEYWORD') {
        keywords.add(ab.modifier.keyword.name);
      } else if (
        ab.modifier.type === 'PROHIBITION' &&
        ab.modifier.target.owner === 'SELF' &&
        [ab.modifier.rule, ...(ab.modifier.additionalRules ?? [])].some(
          (r) =>
            r === 'CANT_RECEIVE_DAMAGE' ||
            r === 'CANT_RECEIVE_EFFECT_DAMAGE' ||
            r === 'CANT_RECEIVE_BATTLE_DAMAGE' ||
            r === 'CANT_BE_DESTROYED' ||
            r === 'CANT_BE_CHOSEN'
        )
      ) {
        isBaseOrShieldProtector = true;
      } else if (ab.modifier.type === 'REDIRECT_ATTACK_TARGET') {
        hasDefenseTriggerOrRedirect = true;
      }
    }
    for (const s of flattenEffectSteps(getAbilitySteps(ab))) {
      steps.push(s);
      if (s.action === 'IF_CONDITION') collectNestedConditions(s.condition, conditions);
      if (s.action === 'GRANT_CLAUSE') {
        collectNestedConditions(s.clause.condition, conditions);
        for (const ct of s.clause.timings) timings.add(ct);
        if (s.clause.triggerEvent) timings.add(s.clause.triggerEvent.kind);
      }
      if (s.action === 'GRANT_KEYWORD') keywords.add(s.keyword.name);
    }
  }

  for (const s of steps) {
    if (
      (s.action === 'DAMAGE_PROOF' || s.action === 'RECOVER_HP' || s.action === 'ADD_SHIELD_TO_HAND') &&
      (!('target' in s) || !s.target || selectorTargetsFriendlyDefense(s.target))
    ) {
      isBaseOrShieldProtector = true;
    }
    if (
      s.action === 'RESTRICTION' &&
      s.target.owner === 'SELF' &&
      (s.rule === 'CANT_BE_DESTROYED' || s.rule === 'CANT_BE_CHOSEN')
    ) {
      isBaseOrShieldProtector = true;
    }
    if (s.action === 'REDIRECT_ATTACK_TARGET' || s.action === 'CANT_ATTACK') {
      hasDefenseTriggerOrRedirect = true;
    }
  }

  if (timings.has('WHEN_BLOCKED') || timings.has('WHEN_ATTACKED') || timings.has('WHEN_RECOVER_HP')) {
    hasDefenseTriggerOrRedirect = true;
  }

  const hasFriendlyBaseCond =
    conditions.some((c) => c.kind === 'FRIENDLY_BASE_IN_PLAY') ||
    steps.some(
      (s) =>
        'target' in s &&
        s.target &&
        s.target.owner === 'SELF' &&
        (s.target.cardType === 'BASE' || Boolean(s.target.cardTypes?.includes('BASE')))
    );

  const hasBounceOrDestroyOrDamage = steps.some(
    (s) =>
      s.action === 'DESTROY' ||
      s.action === 'BOUNCE' ||
      s.action === 'RETURN_TO_DECK' ||
      (s.action === 'DEAL_DAMAGE' && s.target.owner === 'ENEMY')
  );

  const hasRestOrApShrink = steps.some(
    (s) =>
      ((s.action === 'REST' || s.action === 'FREEZE') && s.target.owner === 'ENEMY') ||
      (s.action === 'MODIFY_AP' && s.delta < 0 && s.target.owner !== 'SELF')
  );

  const hasDestructionTrigger =
    timings.has('DESTROYED') ||
    timings.has('WHEN_UNIT_DESTROYED') ||
    conditions.some(
      (c) =>
        c.kind === 'DESTROYED_BY_BATTLE' ||
        (c.kind === 'TURN_HISTORY' && c.event === 'UNIT_DESTROYED_BY_EFFECT')
    );

  const hasConditionalRemovalTarget = steps.some(
    (s) =>
      (s.action === 'DESTROY' || s.action === 'BOUNCE' || s.action === 'RETURN_TO_DECK') &&
      s.target.owner === 'ENEMY' &&
      (s.target.state === 'RESTED' ||
        s.target.state === 'DAMAGED' ||
        s.target.apMax !== undefined ||
        s.target.apMaxRef !== undefined)
  );

  const isCmdPilot = isCommandPilot(card);
  const requires = new Set<SynergyNodeKey>(compiled.synergy.requires);
  const enables = new Set<SynergyNodeKey>(compiled.synergy.enables);
  const isRampEnabler = enables.has('RESOURCE_RAMP') || enables.has('PLAYER_LV_UP');
  const isEarlyEnabler = (card.type === 'UNIT' && (card.cost ?? 9) <= 2) || isRampEnabler;

  return {
    card,
    qty,
    isCmdPilot,
    steps,
    timings,
    conditions,
    keywords,
    requires,
    enables,
    hasFriendlyBaseCond,
    isBaseOrShieldProtector,
    hasDefenseTriggerOrRedirect,
    hasBounceOrDestroyOrDamage,
    hasRestOrApShrink,
    hasDestructionTrigger,
    hasConditionalRemovalTarget,
    isEarlyEnabler,
    isRampEnabler,
  };
}


export function extractLinkSearchHint(linkText: string): string | undefined {
  const bracket = linkText.match(/\[([^\]]+)\]/);
  if (bracket?.[1]) return bracket[1].trim();
  const paren = linkText.match(/\(([^)]+)\)/);
  if (paren?.[1]) return paren[1].trim();
  return undefined;
}

export function layoutSynergyPods(
  metas: CardGraphMeta[],
  edges: SynergyGraphEdge[],
  degreeMap: Map<string, number>,
  flawsByCard: Map<string, DeckFlaw[]>
): { nodes: SynergyGraphNode[]; podCount: number; standaloneCount: number } {
  const metaByNo = new Map(metas.map((m) => [m.card.cardNo, m]));
  const adj = new Map<string, Set<string>>();
  for (const m of metas) adj.set(m.card.cardNo, new Set());
  for (const e of edges) {
    adj.get(e.source)?.add(e.target);
    adj.get(e.target)?.add(e.source);
  }

  const visited = new Set<string>();
  const connectedPods: { kind: SynergyPodKind; members: CardGraphMeta[]; podEdges: SynergyGraphEdge[] }[] = [];
  const standaloneMetas: CardGraphMeta[] = [];

  for (const m of metas) {
    const id = m.card.cardNo;
    if (visited.has(id)) continue;
    const queue = [id];
    visited.add(id);
    const compIds: string[] = [];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      compIds.push(cur);
      for (const next of adj.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (compIds.length === 1) {
      standaloneMetas.push(m);
      continue;
    }
    const compSet = new Set(compIds);
    const podEdges = edges.filter((e) => compSet.has(e.source) && compSet.has(e.target));
    const members = compIds.map((cid) => metaByNo.get(cid)!).filter(Boolean);
    const hasLink = podEdges.some((e) => e.layer === 'LINK_PAIR');
    const isDefense =
      !hasLink &&
      (members.some((cm) => cm.card.type === 'BASE') ||
        podEdges.every((e) => e.layer === 'DEFENSE_BASE'));
    const kind: SynergyPodKind = hasLink ? 'LINK_POD' : isDefense ? 'DEFENSE_POD' : 'ENGINE_POD';
    connectedPods.push({ kind, members, podEdges });
  }

  const kindOrder: Record<SynergyPodKind, number> = {
    LINK_POD: 0,
    ENGINE_POD: 1,
    DEFENSE_POD: 2,
    STANDALONE: 3,
  };
  connectedPods.sort(
    (a, b) =>
      kindOrder[a.kind] - kindOrder[b.kind] ||
      b.members.length - a.members.length ||
      a.members[0].card.cardNo.localeCompare(b.members[0].card.cardNo)
  );

  const NODE_X_START = 40;
  const COL_STEP = 310;
  const ROW_STEP = 134;
  const POD_GAP = 52;
  const nodes: SynergyGraphNode[] = [];
  let cursorY = 40;

  connectedPods.forEach((pod, podIdx) => {
    const inCount = new Map<string, number>();
    const outCount = new Map<string, number>();
    const linkTargetSet = new Set<string>();
    const linkNeighbor = new Map<string, string[]>();
    const podAdj = new Map<string, string[]>();

    for (const e of pod.podEdges) {
      outCount.set(e.source, (outCount.get(e.source) ?? 0) + 1);
      inCount.set(e.target, (inCount.get(e.target) ?? 0) + 1);
      podAdj.set(e.source, [...(podAdj.get(e.source) ?? []), e.target]);
      podAdj.set(e.target, [...(podAdj.get(e.target) ?? []), e.source]);
      if (e.layer === 'LINK_PAIR') {
        linkTargetSet.add(e.target);
        linkNeighbor.set(e.source, [...(linkNeighbor.get(e.source) ?? []), e.target]);
        linkNeighbor.set(e.target, [...(linkNeighbor.get(e.target) ?? []), e.source]);
      }
    }

    const rawBuckets: [CardGraphMeta[], CardGraphMeta[], CardGraphMeta[]] = [[], [], []];
    for (const m of pod.members) {
      const id = m.card.cardNo;
      const inDeg = inCount.get(id) ?? 0;
      const outDeg = outCount.get(id) ?? 0;
      if (m.card.type === 'PILOT' || m.isCmdPilot || (inDeg === 0 && outDeg > 0 && !linkTargetSet.has(id))) {
        rawBuckets[0].push(m);
      } else if (m.card.type === 'BASE' || (inDeg > 0 && outDeg === 0 && !linkTargetSet.has(id))) {
        rawBuckets[2].push(m);
      } else {
        rawBuckets[1].push(m);
      }
    }
    const cols = rawBuckets.filter((b) => b.length > 0);
    if (cols.length === 0) return;

    cols[0].sort(
      (a, b) =>
        (linkNeighbor.get(b.card.cardNo)?.length ?? 0) - (linkNeighbor.get(a.card.cardNo)?.length ?? 0) ||
        (degreeMap.get(b.card.cardNo) ?? 0) - (degreeMap.get(a.card.cardNo) ?? 0) ||
        a.card.cardNo.localeCompare(b.card.cardNo)
    );

    const anchorIdx = cols.reduce(
      (best, col, idx) => (col.length > cols[best].length ? idx : best),
      0
    );

    const orderByPartner = (col: CardGraphMeta[], prevIndexByNo: Map<string, number>) => {
      col.sort((a, b) => {
        const bestPartnerIdx = (id: string) => {
          const priority = linkNeighbor.get(id) ?? [];
          const all = podAdj.get(id) ?? [];
          const list = priority.length > 0 ? priority : all;
          const indices = list
            .map((nid) => prevIndexByNo.get(nid))
            .filter((v): v is number => v !== undefined);
          return indices.length > 0 ? Math.min(...indices) : 9999;
        };
        return (
          bestPartnerIdx(a.card.cardNo) - bestPartnerIdx(b.card.cardNo) ||
          (a.card.lv ?? 0) - (b.card.lv ?? 0) ||
          a.card.cardNo.localeCompare(b.card.cardNo)
        );
      });
    };

    for (let c = 1; c < cols.length; c++) {
      const prevIdx = new Map(cols[c - 1].map((m, idx) => [m.card.cardNo, idx]));
      orderByPartner(cols[c], prevIdx);
    }
    if (cols.length > 1) {
      const col1Idx = new Map(cols[1].map((m, idx) => [m.card.cardNo, idx]));
      orderByPartner(cols[0], col1Idx);
    }

    const posYByNo = new Map<string, number>();
    cols[anchorIdx].forEach((m, rowIdx) => {
      posYByNo.set(m.card.cardNo, cursorY + rowIdx * ROW_STEP);
    });

    cols.forEach((col, cIdx) => {
      if (cIdx === anchorIdx) return;
      let prevY = cursorY - ROW_STEP;
      const withIdeal = col.map((m, rIdx) => {
        const partnerIds = (linkNeighbor.get(m.card.cardNo)?.length
          ? linkNeighbor.get(m.card.cardNo)
          : podAdj.get(m.card.cardNo)) ?? [];
        const ys = partnerIds
          .map((pid) => posYByNo.get(pid))
          .filter((v): v is number => v !== undefined);
        const ideal = ys.length > 0 ? ys.reduce((s, v) => s + v, 0) / ys.length : cursorY + rIdx * ROW_STEP;
        return { m, ideal };
      });
      withIdeal.sort((a, b) => a.ideal - b.ideal);
      for (const item of withIdeal) {
        const y = Math.max(cursorY, Math.round(item.ideal), prevY + ROW_STEP);
        posYByNo.set(item.m.card.cardNo, y);
        prevY = y;
      }
    });

    let maxPodY = cursorY;
    cols.forEach((col, cIdx) => {
      const x = NODE_X_START + cIdx * COL_STEP;
      for (const m of col) {
        const y = posYByNo.get(m.card.cardNo) ?? cursorY;
        if (y > maxPodY) maxPodY = y;
        nodes.push({
          id: m.card.cardNo,
          card: m.card,
          qty: m.qty,
          podKind: pod.kind,
          podIndex: podIdx,
          isCommandPilot: m.isCmdPilot,
          flaws: flawsByCard.get(m.card.cardNo) ?? [],
          degree: degreeMap.get(m.card.cardNo) ?? 0,
          position: { x, y },
        });
      }
    });

    cursorY = maxPodY + ROW_STEP + POD_GAP;
  });

  const STANDALONE_COLS = 4;
  standaloneMetas.forEach((m, idx) => {
    const col = idx % STANDALONE_COLS;
    const row = Math.floor(idx / STANDALONE_COLS);
    nodes.push({
      id: m.card.cardNo,
      card: m.card,
      qty: m.qty,
      podKind: 'STANDALONE',
      podIndex: -1,
      isCommandPilot: m.isCmdPilot,
      flaws: flawsByCard.get(m.card.cardNo) ?? [],
      degree: 0,
      position: { x: NODE_X_START + col * 268, y: cursorY + row * ROW_STEP },
    });
  });

  return {
    nodes,
    podCount: connectedPods.length,
    standaloneCount: standaloneMetas.length,
  };
}

