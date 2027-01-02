import type {
  BanListRules,
  CardColor,
  DeckEntry,
  GundamCardPrint,
  StrategyBlueprint,
} from '@/types/gundam';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import {
  OFFICIAL_BAN_LIST,
  findBannedPairConflicts,
  getCardRestrictionStatus,
  getEffectiveMaxCopies,
} from './banlist';
import { MAIN_DECK_TYPES } from './shared';
import {
  DEFAULT_CONSTRAINTS,
  normalizeLockedSeeds,
  normalizeTraitFocus,
} from './strategy-meta';

export const FIVE_CARD_COLORS: readonly CardColor[] = ['Blue', 'Green', 'Red', 'Purple', 'White'];

function buildCanonicalByCardNo(allCards: GundamCardPrint[]): Map<string, GundamCardPrint> {
  const map = new Map<string, GundamCardPrint>();
  for (const card of allCards) {
    const existing = map.get(card.cardNo);
    if (!existing || (existing.isParallel && !card.isParallel)) {
      map.set(card.cardNo, card);
    }
  }
  return map;
}

export interface SeedColorResolution {
  anchoredColors: CardColor[];
  seedColors: CardColor[];
  conflict: string | null;
}

/** Auto-anchors colors from colored Locked Seed Cards whenever blueprint colors is empty or 1-color (up to 2 colors). */
export function resolveSeedAnchoredColors(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint
): SeedColorResolution {
  const byCardNo = buildCanonicalByCardNo(allCards);
  const seeds = normalizeLockedSeeds(blueprint.lockedSeeds);
  const baseColors = blueprint.colors.filter((c): c is CardColor => c !== 'Colorless');
  const merged: CardColor[] = [];
  const seedColors: CardColor[] = [];

  for (const c of baseColors) {
    if (!merged.includes(c)) merged.push(c);
  }
  for (const seed of seeds) {
    const card = byCardNo.get(seed.cardNo);
    if (!card || card.color === 'Colorless') continue;
    if (!seedColors.includes(card.color)) seedColors.push(card.color);
    if (!merged.includes(card.color)) merged.push(card.color);
  }

  if (merged.length > 2) {
    return {
      anchoredColors: merged,
      seedColors,
      conflict: `Locked Seed Cards and selected colors span ${merged.length} colors (${merged.join(', ')}); Deck Legality allows at most 2 colors.`,
    };
  }
  return { anchoredColors: merged, seedColors, conflict: null };
}

/** Enumerates all legal color pools: fixed anchored colors, or all 10 two-color + 5 mono-color pools in Auto Best 2. */
export function enumerateCandidateColorSets(
  blueprintColors: readonly CardColor[],
  anchoredColors: readonly CardColor[]
): CardColor[][] {
  if (blueprintColors.length > 0) {
    return [anchoredColors.length > 0 ? [...anchoredColors] : [...blueprintColors]];
  }
  if (anchoredColors.length >= 2) {
    return [[anchoredColors[0], anchoredColors[1]]];
  }
  if (anchoredColors.length === 1) {
    const anchor = anchoredColors[0];
    return [
      [anchor],
      ...FIVE_CARD_COLORS.filter((c) => c !== anchor).map((c) => [anchor, c]),
    ];
  }
  const sets: CardColor[][] = [];
  for (let i = 0; i < FIVE_CARD_COLORS.length; i += 1) {
    for (let j = i + 1; j < FIVE_CARD_COLORS.length; j += 1) {
      sets.push([FIVE_CARD_COLORS[i], FIVE_CARD_COLORS[j]]);
    }
  }
  for (const c of FIVE_CARD_COLORS) {
    sets.push([c]);
  }
  return sets;
}

export function filterPoolByConstraints(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  banList: BanListRules = OFFICIAL_BAN_LIST
): GundamCardPrint[] {
  const uniqueBase = new Map<string, GundamCardPrint>();
  for (const c of allCards) {
    if (!MAIN_DECK_TYPES.has(c.type)) continue;
    const existing = uniqueBase.get(c.cardNo);
    if (!existing || (existing.isParallel && !c.isParallel)) {
      uniqueBase.set(c.cardNo, c);
    }
  }

  const c = blueprint.constraints ?? DEFAULT_CONSTRAINTS;
  const ignoreBanList = Boolean(c.ignoreBanList);
  const allowedSets = new Set(c.allowedPackageCodes);

  let pool = [...uniqueBase.values()].filter((card) => {
    if (!ignoreBanList && getCardRestrictionStatus(card, banList).status === 'BANNED') {
      return false;
    }
    if (allowedSets.size > 0 && !card.packageCodes.some((code) => allowedSets.has(code))) {
      return false;
    }
    if (c.maxCost !== null && (card.cost ?? 0) > c.maxCost) {
      return false;
    }
    if (c.maxLv !== null && (card.lv ?? 0) > c.maxLv) {
      return false;
    }
    const baseRarity = card.rarity.replace(/\+/g, '');
    if (c.rarityCap === 'NO_LR' && (baseRarity === 'LR' || baseRarity === 'SP' || baseRarity === 'LKR')) {
      return false;
    }
    if (c.rarityCap === 'C_U_R_ONLY' && !['C', 'U', 'R', 'P', 'LKC', 'LKU'].includes(baseRarity)) {
      return false;
    }
    return true;
  });

  const { anchoredColors } = resolveSeedAnchoredColors(allCards, blueprint);
  const effectiveFilterColors =
    blueprint.colors.length > 0
      ? anchoredColors.length > 0
        ? anchoredColors
        : blueprint.colors
      : anchoredColors.length >= 2
      ? anchoredColors.slice(0, 2)
      : [];

  if (effectiveFilterColors.length > 0) {
    const allowedColors = new Set(effectiveFilterColors);
    pool = pool.filter((card) => card.color === 'Colorless' || allowedColors.has(card.color));
  }

  // Strict Trait / Link Lock (NO Series!)
  if (c.strictTraitLinkLock) {
    const focuses = normalizeTraitFocus(blueprint.traitFocus as unknown as string | string[]);
    if (focuses.length > 0) {
      const focusLowers = focuses.map((f) => f.toLowerCase());
      const matchesAnyTrait = (card: GundamCardPrint) =>
        card.traits.some((t) => {
          const tl = t.toLowerCase();
          return focusLowers.some((fl) => tl === fl || tl.includes(fl));
        });
      const traitMatches = pool.filter(matchesAnyTrait);
      pool = pool.filter((card) => {
        if (matchesAnyTrait(card)) return true;
        if (
          (card.type === 'PILOT' || isCommandPilot(card)) &&
          traitMatches.some((u) => u.type === 'UNIT' && doesPilotLinkUnit(card, u))
        ) {
          return true;
        }
        if (
          card.type === 'UNIT' &&
          traitMatches.some((p) => (p.type === 'PILOT' || isCommandPilot(p)) && doesPilotLinkUnit(p, card))
        ) {
          return true;
        }
        return false;
      });
    } else {
      // Lock to cards participating in at least one Pilot-Unit Link pair within the constrained pool
      const units = pool.filter((card) => card.type === 'UNIT' && Boolean(card.link));
      const pilots = pool.filter((card) => card.type === 'PILOT' || isCommandPilot(card));
      pool = pool.filter((card) => {
        if (card.type === 'UNIT') return pilots.some((p) => doesPilotLinkUnit(p, card));
        if (card.type === 'PILOT' || isCommandPilot(card)) return units.some((u) => doesPilotLinkUnit(card, u));
        return true;
      });
    }
  }

  return pool;
}

export interface ConstraintFeasibility {
  feasible: boolean;
  uniqueCards: number;
  maxCards: number;
  reason: string;
  anchoredColors?: CardColor[];
  seedConflicts?: string[];
}

function validateLockedSeeds(
  seeds: readonly DeckEntry[],
  byCardNo: Map<string, GundamCardPrint>,
  blueprint: StrategyBlueprint,
  banList: BanListRules
): { conflicts: string[]; resolvedSeeds: { card: GundamCardPrint; qty: number }[] } {
  const conflicts: string[] = [];
  const resolvedSeeds: { card: GundamCardPrint; qty: number }[] = [];
  const c = blueprint.constraints ?? DEFAULT_CONSTRAINTS;
  const maxCopies = c.maxCopiesPerCard ?? 4;
  const ignoreBanList = Boolean(c.ignoreBanList);
  const allowedSets = new Set(c.allowedPackageCodes);

  let totalSeedCopies = 0;
  for (const seed of seeds) {
    totalSeedCopies += seed.qty;
    const card = byCardNo.get(seed.cardNo);
    if (!card) {
      conflicts.push(`Locked Seed Card ${seed.cardNo} was not found in the catalog.`);
      continue;
    }
    if (!MAIN_DECK_TYPES.has(card.type)) {
      conflicts.push(`Locked Seed Card ${card.cardNo} (${card.name}) is a ${card.type} and cannot go in the Main Deck.`);
      continue;
    }
    resolvedSeeds.push({ card, qty: seed.qty });

    if (seed.qty > 4) {
      conflicts.push(`Locked Seed Card ${card.cardNo} (${card.name}) exceeds the 4-copy Deck Legality limit (×${seed.qty}/4).`);
    } else if (seed.qty > maxCopies) {
      conflicts.push(`Locked Seed Card ${card.cardNo} (${card.name}) exceeds your max-copies constraint (×${seed.qty}/${maxCopies}).`);
    }

    if (!ignoreBanList) {
      const restriction = getCardRestrictionStatus(card, banList);
      if (restriction.status === 'BANNED') {
        conflicts.push(`Locked Seed Card ${card.cardNo} (${card.name}) is a Banned Card (0 copies allowed).`);
      } else if (restriction.status === 'RESTRICTED' && seed.qty > restriction.maxCopies) {
        conflicts.push(
          `Locked Seed Card ${card.cardNo} (${card.name}) is a Restricted Card (max ${restriction.maxCopies} copies; locked at ×${seed.qty}).`
        );
      }
    }

    if (allowedSets.size > 0 && !card.packageCodes.some((code) => allowedSets.has(code))) {
      conflicts.push(
        `Locked Seed Card ${card.cardNo} (${card.name}) is outside the selected set filter (${c.allowedPackageCodes.join(', ')}).`
      );
    }
    if (c.maxCost !== null && (card.cost ?? 0) > c.maxCost) {
      conflicts.push(
        `Locked Seed Card ${card.cardNo} (${card.name}) has Cost ${card.cost ?? 0}, exceeding Max Cost ${c.maxCost}.`
      );
    }
    if (c.maxLv !== null && (card.lv ?? 0) > c.maxLv) {
      conflicts.push(
        `Locked Seed Card ${card.cardNo} (${card.name}) has Lv. ${card.lv ?? 0}, exceeding Max Lv. ${c.maxLv}.`
      );
    }
    const baseRarity = card.rarity.replace(/\+/g, '');
    if (c.rarityCap === 'NO_LR' && (baseRarity === 'LR' || baseRarity === 'SP' || baseRarity === 'LKR')) {
      conflicts.push(`Locked Seed Card ${card.cardNo} (${card.name}) (${card.rarity}) violates the No LR/SP rarity cap.`);
    }
    if (c.rarityCap === 'C_U_R_ONLY' && !['C', 'U', 'R', 'P', 'LKC', 'LKU'].includes(baseRarity)) {
      conflicts.push(`Locked Seed Card ${card.cardNo} (${card.name}) (${card.rarity}) violates the C/U/R Only rarity cap.`);
    }
  }

  if (totalSeedCopies > 50) {
    conflicts.push(`Locked Seed Cards total ${totalSeedCopies}/50 slots; reduce locked copies to 50 or fewer.`);
  }

  if (!ignoreBanList && resolvedSeeds.length > 1) {
    const seenPairs = new Set<string>();
    const seedNos = new Set(resolvedSeeds.map((s) => s.card.cardNo));
    for (const { card } of resolvedSeeds) {
      const pairHits = findBannedPairConflicts(card, seedNos, byCardNo, banList);
      for (const partner of pairHits) {
        const key = [card.cardNo, partner.cardNo].sort().join('|');
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        conflicts.push(
          `Locked Seed Cards ${card.cardNo} (${card.name}) and ${partner.cardNo} (${partner.name}) form a Banned Pair.`
        );
      }
    }
  }

  return { conflicts, resolvedSeeds };
}

export function evaluateConstraintFeasibility(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  banList: BanListRules = OFFICIAL_BAN_LIST
): ConstraintFeasibility {
  const byCardNo = buildCanonicalByCardNo(allCards);
  const seeds = normalizeLockedSeeds(blueprint.lockedSeeds);
  const colorResolution = resolveSeedAnchoredColors(allCards, blueprint);
  const { conflicts, resolvedSeeds } = validateLockedSeeds(seeds, byCardNo, blueprint, banList);

  if (colorResolution.conflict) {
    conflicts.push(colorResolution.conflict);
  }

  if (conflicts.length > 0) {
    return {
      feasible: false,
      uniqueCards: 0,
      maxCards: 0,
      reason: conflicts.join(' '),
      anchoredColors: colorResolution.anchoredColors,
      seedConflicts: conflicts,
    };
  }

  const maxCopies = blueprint.constraints?.maxCopiesPerCard ?? 4;
  const ignoreBanList = Boolean(blueprint.constraints?.ignoreBanList);
  const seedQtyByNo = new Map(resolvedSeeds.map((s) => [s.card.cardNo, s.qty]));
  const seedCardNos = new Set(seedQtyByNo.keys());
  const colorSets = enumerateCandidateColorSets(blueprint.colors, colorResolution.anchoredColors);

  const countSlotsForPool = (pool: GundamCardPrint[]): { slots: number; missingSeeds: GundamCardPrint[] } => {
    const poolByNo = new Map(pool.map((card) => [card.cardNo, card]));
    const missingSeeds: GundamCardPrint[] = [];
    for (const { card } of resolvedSeeds) {
      if (!poolByNo.has(card.cardNo)) missingSeeds.push(card);
    }
    let slots = 0;
    for (const card of pool) {
      const lockedQty = seedQtyByNo.get(card.cardNo);
      if (lockedQty !== undefined) {
        slots += lockedQty;
        continue;
      }
      if (!ignoreBanList && seedCardNos.size > 0 && findBannedPairConflicts(card, seedCardNos, byCardNo, banList).length > 0) {
        continue;
      }
      slots += getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    }
    return { slots, missingSeeds };
  };

  if (colorSets.length === 1) {
    const fixedPool = filterPoolByConstraints(allCards, { ...blueprint, colors: colorSets[0] }, banList);
    const { slots, missingSeeds } = countSlotsForPool(fixedPool);
    if (missingSeeds.length > 0) {
      const lockConflicts = missingSeeds.map(
        (card) => `Locked Seed Card ${card.cardNo} (${card.name}) is excluded by Strict Trait / Link Lock.`
      );
      return {
        feasible: false,
        uniqueCards: fixedPool.length,
        maxCards: slots,
        reason: lockConflicts.join(' '),
        anchoredColors: colorResolution.anchoredColors,
        seedConflicts: lockConflicts,
      };
    }
    if (slots < 50) {
      return {
        feasible: false,
        uniqueCards: fixedPool.length,
        maxCards: slots,
        reason: `Only ${fixedPool.length} eligible cards (${slots} max copies at ×${maxCopies}) match your constraints; need at least 50 Main Deck cards. Relax a Set, Cost/Lv, Rarity, or Strict Lock filter.`,
        anchoredColors: colorResolution.anchoredColors,
        seedConflicts: [],
      };
    }
    return {
      feasible: true,
      uniqueCards: fixedPool.length,
      maxCards: slots,
      reason: `${fixedPool.length} eligible cards (${slots} max slots) available under current constraints.`,
      anchoredColors: colorResolution.anchoredColors,
      seedConflicts: [],
    };
  }

  let bestSlots = 0;
  let anyColorSetKeptAllSeeds = false;
  let sampleMissing: GundamCardPrint[] = [];
  for (const colorSet of colorSets) {
    const subPool = filterPoolByConstraints(allCards, { ...blueprint, colors: colorSet }, banList);
    const { slots, missingSeeds } = countSlotsForPool(subPool);
    if (missingSeeds.length === 0) {
      anyColorSetKeptAllSeeds = true;
      if (slots > bestSlots) bestSlots = slots;
    } else if (sampleMissing.length === 0) {
      sampleMissing = missingSeeds;
    }
  }

  const allEligiblePool = filterPoolByConstraints(allCards, blueprint, banList);
  if (!anyColorSetKeptAllSeeds && sampleMissing.length > 0) {
    const lockConflicts = sampleMissing.map(
      (card) => `Locked Seed Card ${card.cardNo} (${card.name}) is excluded by Strict Trait / Link Lock.`
    );
    return {
      feasible: false,
      uniqueCards: allEligiblePool.length,
      maxCards: 0,
      reason: lockConflicts.join(' '),
      anchoredColors: colorResolution.anchoredColors,
      seedConflicts: lockConflicts,
    };
  }

  return {
    feasible: bestSlots >= 50,
    uniqueCards: allEligiblePool.length,
    maxCards: bestSlots,
    reason:
      bestSlots >= 50
        ? `${allEligiblePool.length} total eligible cards across colors (up to ${bestSlots} slots in best feasible color pool).`
        : `Even the largest eligible color pool only reaches ${bestSlots}/50 slots. Relax a Set, Cost/Lv, Rarity, or Strict Lock filter.`,
    anchoredColors: colorResolution.anchoredColors,
    seedConflicts: [],
  };
}
