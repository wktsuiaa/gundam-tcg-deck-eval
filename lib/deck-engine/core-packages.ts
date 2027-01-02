import type {
  BanListRules,
  CardColor,
  CorePackageKind,
  GundamCardPrint,
  HexagonAxes,
  StrategyBlueprint,
} from '@/types/gundam';
import { matchesEffectPrerequisite } from '@/lib/effect-parser';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { OFFICIAL_BAN_LIST, findBannedPairConflicts, getEffectiveMaxCopies } from './banlist';
import { scoreSingleCardSignals, type CardSignalScores } from './card-signals';
import {
  enumerateCandidateColorSets,
  filterPoolByConstraints,
  resolveSeedAnchoredColors,
} from './constraints';
import { discoverMechanicalPackages } from './mechanical-engines';
import { EMPTY_SYNERGY } from './shared';
import {
  DEFAULT_BLUEPRINT,
  getStrategyMeta,
  normalizeLockedSeeds,
  normalizeTraitFocus,
} from './strategy-meta';

export interface PackageSeedPick {
  card: GundamCardPrint;
  desiredQty: number;
  role: 'CORE' | 'LINK_PARTNER' | 'ENABLER' | 'PAYOFF';
}

export interface CorePackage {
  id: string;
  label: string;
  kind: CorePackageKind;
  colors: CardColor[];
  focusTraits: string[];
  engineTag?: string;
  seedCards: PackageSeedPick[];
  score: number;
}

function quickCardStrategyScore(
  card: GundamCardPrint,
  sig: CardSignalScores,
  blueprint: StrategyBlueprint
): number {
  const target = blueprint.targetHexagon;
  const totalWeight = Math.max(
    1,
    target.earlySpeed + target.firepower + target.defense + target.flow + target.synergy + target.control
  );
  const axes: readonly (keyof HexagonAxes)[] = ['earlySpeed', 'firepower', 'defense', 'flow', 'synergy', 'control'];
  let score = axes.reduce((s, ax) => s + sig[ax] * target[ax], 0) / totalWeight;

  const primaryStrategy = blueprint.styles[0] ?? DEFAULT_BLUEPRINT.styles[0];
  const meta = getStrategyMeta(primaryStrategy);
  for (const rule of meta.cardFitRules) {
    if (rule.predicate(card, sig)) score += rule.bonus * 0.7;
  }
  const favored = new Set(meta.favoredEffectStyles);
  for (const es of sig.effectStyles) {
    if (favored.has(es)) score += 6;
  }

  const focuses = normalizeTraitFocus(blueprint.traitFocus);
  if (focuses.length > 0) {
    const matched = focuses.some((f) => card.traits.some((tr) => tr.toLowerCase().includes(f.toLowerCase())));
    if (matched) score += 28;
  }
  return score;
}

function unitMatchesPilotLink(pilot: GundamCardPrint, unit: GundamCardPrint): boolean {
  if (!doesPilotLinkUnit(pilot, unit)) return false;
  const pairedCmdPrereqs = (unit.compiledEffect?.prerequisites ?? []).filter(
    (p) => p.kind === 'ENGINE' && (p.engine === 'PAIRED_COMMAND_MAIN' || p.engine === 'PAIRED_COMMAND_ACTION')
  );
  if (pairedCmdPrereqs.length > 0 && isCommandPilot(pilot)) {
    return pairedCmdPrereqs.some((p) => matchesEffectPrerequisite(pilot, p, unit));
  }
  return true;
}

function computeImpossiblePrimaryNos(pool: readonly GundamCardPrint[]): Set<string> {
  const impossible = new Set<string>();
  for (const card of pool) {
    const primaries = (card.compiledEffect?.prerequisites ?? []).filter((p) => p.primaryClause);
    if (primaries.length === 0) continue;
    const anyMissing = primaries.some(
      (p) => !pool.some((other) => other.cardNo !== card.cardNo && matchesEffectPrerequisite(other, p, card))
    );
    if (anyMissing) impossible.add(card.cardNo);
  }
  return impossible;
}

function preferredCoreQty(card: GundamCardPrint, maxCopies: number, role: PackageSeedPick['role']): number {
  if (role === 'LINK_PARTNER' || role === 'ENABLER') return Math.min(4, maxCopies);
  if (card.type === 'BASE') return Math.min(2, maxCopies);
  if ((card.lv ?? 0) >= 6 || (card.cost ?? 0) >= 5) return Math.min(3, maxCopies);
  return Math.min(4, maxCopies);
}

function discoverLinkPackages(
  pool: readonly GundamCardPrint[],
  impossibleNos: ReadonlySet<string>,
  blueprint: StrategyBlueprint,
  colorSet: CardColor[],
  lockedSeedNos: ReadonlySet<string>,
  scoreMap: ReadonlyMap<string, number>,
  maxCopies: number
): CorePackage[] {
  const units = pool.filter((c) => c.type === 'UNIT' && Boolean(c.link) && !impossibleNos.has(c.cardNo));
  const pilots = pool.filter(
    (c) => (c.type === 'PILOT' || isCommandPilot(c)) && !impossibleNos.has(c.cardNo)
  );
  const focuses = normalizeTraitFocus(blueprint.traitFocus).map((f) => f.toLowerCase());
  const primaryStrategy = blueprint.styles[0] ?? DEFAULT_BLUEPRINT.styles[0];

  const clusters: CorePackage[] = [];
  for (const pilot of pilots) {
    const linkedUnits = units
      .filter((u) => unitMatchesPilotLink(pilot, u))
      .sort((a, b) => (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0) || a.cardNo.localeCompare(b.cardNo));
    if (linkedUnits.length === 0) continue;

    const topUnits = linkedUnits.slice(0, 3);
    const seedCards: PackageSeedPick[] = [
      { card: pilot, desiredQty: preferredCoreQty(pilot, maxCopies, 'LINK_PARTNER'), role: 'LINK_PARTNER' },
      ...topUnits.map((u, idx) => ({
        card: u,
        desiredQty: preferredCoreQty(u, maxCopies, idx === 0 ? 'CORE' : 'LINK_PARTNER'),
        role: (idx === 0 ? 'CORE' : 'LINK_PARTNER') as PackageSeedPick['role'],
      })),
    ];

    const sharedTraits = new Map<string, number>();
    for (const pick of seedCards) {
      for (const tr of pick.card.traits) {
        sharedTraits.set(tr, (sharedTraits.get(tr) ?? 0) + 1);
      }
    }
    const focusTraits = [...sharedTraits.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 2)
      .map(([tr]) => tr);

    const avgFit =
      seedCards.reduce((s, p) => s + (scoreMap.get(p.card.cardNo) ?? 0), 0) / seedCards.length;
    const focusHit =
      focuses.length > 0 &&
      focusTraits.some((tr) => focuses.some((f) => tr.toLowerCase().includes(f)));
    const seedOverlap = seedCards.some((p) => lockedSeedNos.has(p.card.cardNo));
    const strategyBonus = primaryStrategy === 'Link / Synergy Combo' ? 18 : 6;
    const score =
      avgFit +
      Math.min(18, linkedUnits.length * 5) +
      strategyBonus +
      (focusHit ? 22 : 0) +
      (seedOverlap ? 24 : 0);

    const leadTrait = focusTraits[0] ? ` (${focusTraits[0]})` : '';
    clusters.push({
      id: `link:${colorSet.join('-')}:${pilot.cardNo}`,
      label: `${pilot.name} Link${leadTrait}`,
      kind: 'LINK_CLUSTER',
      colors: [...colorSet],
      focusTraits,
      seedCards,
      score,
    });
  }

  clusters.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const picked: CorePackage[] = [];
  const usedUnits = new Set<string>();
  for (const cluster of clusters) {
    if (picked.length >= 3) break;
    const leadUnit = cluster.seedCards.find((s) => s.card.type === 'UNIT')?.card.cardNo;
    const overlapCount = cluster.seedCards.filter((s) => usedUnits.has(s.card.cardNo)).length;
    if (leadUnit && overlapCount >= 2 && picked.length >= 1) continue;
    picked.push(cluster);
    for (const s of cluster.seedCards) usedUnits.add(s.card.cardNo);
  }
  return picked;
}

function discoverTraitPackages(
  pool: readonly GundamCardPrint[],
  impossibleNos: ReadonlySet<string>,
  blueprint: StrategyBlueprint,
  colorSet: CardColor[],
  lockedSeedCards: readonly GundamCardPrint[],
  scoreMap: ReadonlyMap<string, number>,
  maxCopies: number
): CorePackage[] {
  const byTrait = new Map<string, GundamCardPrint[]>();
  for (const card of pool) {
    if (impossibleNos.has(card.cardNo)) continue;
    for (const tr of card.traits) {
      const list = byTrait.get(tr) ?? [];
      list.push(card);
      byTrait.set(tr, list);
    }
  }

  const focuses = normalizeTraitFocus(blueprint.traitFocus).map((f) => f.toLowerCase());
  const seedTraits = new Set(lockedSeedCards.flatMap((c) => c.traits.map((t) => t.toLowerCase())));
  const allPilots = pool.filter((c) => (c.type === 'PILOT' || isCommandPilot(c)) && !impossibleNos.has(c.cardNo));

  const clusters: CorePackage[] = [];
  for (const [trait, members] of byTrait) {
    const tl = trait.toLowerCase();
    const isFocus = focuses.some((f) => tl === f || tl.includes(f));
    const isSeedTrait = seedTraits.has(tl);
    const minSize = isFocus || isSeedTrait ? 4 : 6;
    if (members.length < minSize) continue;

    const sortedUnits = members
      .filter((c) => c.type === 'UNIT')
      .sort((a, b) => (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0) || a.cardNo.localeCompare(b.cardNo));
    if (sortedUnits.length < 2) continue;

    const seedCards: PackageSeedPick[] = [];
    const chosenNos = new Set<string>();
    const pushPick = (card: GundamCardPrint, role: PackageSeedPick['role']) => {
      if (chosenNos.has(card.cardNo)) return;
      chosenNos.add(card.cardNo);
      seedCards.push({ card, desiredQty: preferredCoreQty(card, maxCopies, role), role });
    };

    const earlyUnit = sortedUnits.find((u) => (u.cost ?? 9) <= 2);
    if (earlyUnit) pushPick(earlyUnit, 'CORE');
    for (const u of sortedUnits) {
      if (seedCards.length >= 3) break;
      pushPick(u, 'CORE');
    }

    // Pair any Link Unit in the trait core with a matching Pilot / Command Pilot (preferring same trait)
    const coreUnits = seedCards.map((s) => s.card).filter((c) => c.type === 'UNIT');
    const matchingPilot = allPilots
      .filter((p) => coreUnits.some((u) => unitMatchesPilotLink(p, u)))
      .sort((a, b) => {
        const aSame = a.traits.some((t) => t.toLowerCase() === tl) ? 1 : 0;
        const bSame = b.traits.some((t) => t.toLowerCase() === tl) ? 1 : 0;
        return bSame - aSame || (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0);
      })[0];
    if (matchingPilot) pushPick(matchingPilot, 'LINK_PARTNER');

    const supportCmd = members
      .filter((c) => (c.type === 'COMMAND' || c.type === 'BASE') && !chosenNos.has(c.cardNo))
      .sort((a, b) => (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0))[0];
    if (supportCmd) pushPick(supportCmd, 'ENABLER');

    const avgFit =
      seedCards.reduce((s, p) => s + (scoreMap.get(p.card.cardNo) ?? 0), 0) / Math.max(1, seedCards.length);
    const score =
      avgFit +
      Math.min(20, members.length * 1.4) +
      (isFocus ? 32 : 0) +
      (isSeedTrait ? 20 : 0);

    clusters.push({
      id: `trait:${colorSet.join('-')}:${tl}`,
      label: `(${trait}) Formation`,
      kind: 'TRAIT_CLUSTER',
      colors: [...colorSet],
      focusTraits: [trait],
      seedCards,
      score,
    });
  }

  return clusters.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 3);
}

function discoverSeedAnchoredPackage(
  pool: readonly GundamCardPrint[],
  colorSet: CardColor[],
  lockedSeedCards: readonly GundamCardPrint[],
  scoreMap: ReadonlyMap<string, number>,
  maxCopies: number
): CorePackage | null {
  if (lockedSeedCards.length === 0) return null;
  const lockedNos = new Set(lockedSeedCards.map((c) => c.cardNo));
  const seedCards: PackageSeedPick[] = [];
  const chosen = new Set<string>(lockedNos);

  const pushPick = (card: GundamCardPrint, role: PackageSeedPick['role']) => {
    if (chosen.has(card.cardNo)) return;
    chosen.add(card.cardNo);
    seedCards.push({ card, desiredQty: preferredCoreQty(card, maxCopies, role), role });
  };

  for (const seed of lockedSeedCards) {
    if (seed.type === 'UNIT' && seed.link) {
      const partner = pool
        .filter((p) => !chosen.has(p.cardNo) && (p.type === 'PILOT' || isCommandPilot(p)) && unitMatchesPilotLink(p, seed))
        .sort((a, b) => (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0))[0];
      if (partner) pushPick(partner, 'LINK_PARTNER');
    } else if (seed.type === 'PILOT' || isCommandPilot(seed)) {
      const linkedUnits = pool
        .filter((u) => !chosen.has(u.cardNo) && u.type === 'UNIT' && unitMatchesPilotLink(seed, u))
        .sort((a, b) => (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0))
        .slice(0, 2);
      for (const u of linkedUnits) pushPick(u, 'LINK_PARTNER');
    }
    for (const prereq of seed.compiledEffect?.prerequisites ?? []) {
      const enabler = pool
        .filter((c) => !chosen.has(c.cardNo) && c.type !== 'PILOT' && matchesEffectPrerequisite(c, prereq, seed))
        .sort((a, b) => (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0))[0];
      if (enabler) pushPick(enabler, 'ENABLER');
    }
    const reqChannels = seed.compiledEffect?.synergy.requires ?? EMPTY_SYNERGY.requires;
    if (reqChannels.length > 0) {
      const enabler = pool
        .filter((c) => !chosen.has(c.cardNo) && c.type !== 'PILOT' && reqChannels.some((ch) => c.compiledEffect?.synergy.enables.includes(ch)))
        .sort((a, b) => (scoreMap.get(b.cardNo) ?? 0) - (scoreMap.get(a.cardNo) ?? 0))[0];
      if (enabler) pushPick(enabler, 'ENABLER');
    }
  }

  const focusTraits = [...new Set(lockedSeedCards.flatMap((c) => c.traits))].slice(0, 2);
  const leadName = lockedSeedCards[0].name;
  return {
    id: `seed:${colorSet.join('-')}:${lockedSeedCards[0].cardNo}`,
    label: `${leadName} Core`,
    kind: 'SEED_ANCHORED',
    colors: [...colorSet],
    focusTraits,
    seedCards: seedCards.slice(0, 5),
    score: 120,
  };
}

/** Discovers ranked, diverse Core Packages across feasible color pools (10 two-color + 5 mono-color in Auto Best 2). */
export function discoverCandidatePackages(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  banList: BanListRules = OFFICIAL_BAN_LIST
): {
  packages: CorePackage[];
  signalMap: Map<string, CardSignalScores>;
  poolByColorKey: Map<string, GundamCardPrint[]>;
} {
  const signalMap = new Map<string, CardSignalScores>();
  const scoreMap = new Map<string, number>();
  const byCardNo = new Map<string, GundamCardPrint>();
  for (const c of allCards) {
    const prev = byCardNo.get(c.cardNo);
    if (!prev || (prev.isParallel && !c.isParallel)) byCardNo.set(c.cardNo, c);
  }

  const lockedSeeds = normalizeLockedSeeds(blueprint.lockedSeeds);
  const lockedSeedCards = lockedSeeds
    .map((s) => byCardNo.get(s.cardNo))
    .filter((c): c is GundamCardPrint => Boolean(c));
  const lockedSeedNos = new Set(lockedSeeds.map((s) => s.cardNo));
  const lockedSeedQty = new Map(lockedSeeds.map((s) => [s.cardNo, s.qty]));

  const maxCopies = blueprint.constraints?.maxCopiesPerCard ?? 4;
  const ignoreBanList = Boolean(blueprint.constraints?.ignoreBanList);
  const strictLock = Boolean(blueprint.constraints?.strictTraitLinkLock);
  const { anchoredColors } = resolveSeedAnchoredColors(allCards, blueprint);
  const colorSets = enumerateCandidateColorSets(blueprint.colors, anchoredColors);

  const sharedBasePool =
    !strictLock && colorSets.length > 1
      ? filterPoolByConstraints(allCards, { ...blueprint, colors: [] }, banList)
      : null;

  const poolByColorKey = new Map<string, GundamCardPrint[]>();
  const allPackages: CorePackage[] = [];

  for (const colorSet of colorSets) {
    const colorKey = colorSet.join('/');
    const allowedSet = new Set(colorSet);
    const pool = sharedBasePool
      ? sharedBasePool.filter((c) => c.color === 'Colorless' || allowedSet.has(c.color))
      : filterPoolByConstraints(allCards, { ...blueprint, colors: colorSet }, banList);
    const poolByNo = new Map(pool.map((c) => [c.cardNo, c]));
    if (lockedSeedCards.some((s) => !poolByNo.has(s.cardNo))) continue;

    let slots = 0;
    for (const card of pool) {
      const lq = lockedSeedQty.get(card.cardNo);
      if (lq !== undefined) {
        slots += lq;
        continue;
      }
      if (!ignoreBanList && lockedSeedNos.size > 0 && findBannedPairConflicts(card, lockedSeedNos, byCardNo, banList).length > 0) {
        continue;
      }
      slots += getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    }
    if (slots < 50) continue;

    poolByColorKey.set(colorKey, pool);
    for (const card of pool) {
      if (!signalMap.has(card.cardNo)) {
        const sig = scoreSingleCardSignals(card);
        signalMap.set(card.cardNo, sig);
        scoreMap.set(card.cardNo, quickCardStrategyScore(card, sig, blueprint));
      }
    }

    const impossibleNos = computeImpossiblePrimaryNos(pool);
    const seedPkg = discoverSeedAnchoredPackage(pool, colorSet, lockedSeedCards, scoreMap, maxCopies);
    if (seedPkg) allPackages.push(seedPkg);
    allPackages.push(
      ...discoverLinkPackages(pool, impossibleNos, blueprint, colorSet, lockedSeedNos, scoreMap, maxCopies),
      ...discoverTraitPackages(pool, impossibleNos, blueprint, colorSet, lockedSeedCards, scoreMap, maxCopies),
      ...discoverMechanicalPackages(pool, impossibleNos, blueprint, colorSet, signalMap, scoreMap, maxCopies)
    );
  }

  allPackages.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  // Keep a balanced shortlist: if multiple color sets exist, cap per-color-set to encourage color & mono diversity
  const multiColor = poolByColorKey.size > 1;
  const maxPerColor = multiColor ? 1 : 6;
  const maxTotal = multiColor ? 6 : 6;
  const countByColor = new Map<string, number>();
  const shortlist: CorePackage[] = [];

  for (const pkg of allPackages) {
    if (shortlist.length >= maxTotal) break;
    const ck = pkg.colors.join('/');
    const prev = countByColor.get(ck) ?? 0;
    if (prev >= maxPerColor) continue;
    countByColor.set(ck, prev + 1);
    shortlist.push(pkg);
  }

  // Ensure at least one mono-color package is evaluated when Auto Best 2 has feasible mono pools
  if (multiColor && !shortlist.some((p) => p.colors.length === 1)) {
    const bestMono = allPackages.find((p) => p.colors.length === 1);
    if (bestMono) shortlist.push(bestMono);
  }

  // Fallback package if a constrained pool yielded no cluster above thresholds
  if (shortlist.length === 0 && poolByColorKey.size > 0) {
    const [firstKey] = poolByColorKey.keys();
    const colors = firstKey.split('/') as CardColor[];
    shortlist.push({
      id: `fallback:${firstKey}`,
      label: `${colors.join(' / ')} Core`,
      kind: 'MECHANICAL_ENGINE',
      colors,
      focusTraits: normalizeTraitFocus(blueprint.traitFocus),
      seedCards: [],
      score: 50,
    });
  }

  return { packages: shortlist, signalMap, poolByColorKey };
}
