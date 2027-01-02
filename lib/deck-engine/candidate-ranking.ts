import type {
  BanListRules,
  DeckEntry,
  DeckRecommendation,
  GundamCardPrint,
  HexagonAxes,
  StrategyBlueprint,
} from '@/types/gundam';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import {
  evaluatePrerequisiteOdds,
  formatPrerequisiteLabel,
  matchesEffectPrerequisite,
  type EffectPrerequisite,
  type SynergyNodeKey,
} from '@/lib/effect-parser';
import { OFFICIAL_BAN_LIST, findBannedPairConflicts, getEffectiveMaxCopies } from './banlist';
import {
  evaluateCardPrerequisites,
  getActiveEffectStyles,
  type UnmetPrereqCheck,
} from './candidate-prerequisites';
import { collectLoweredSteps, evaluateCardAxisSignals, scoreSingleCardSignals } from './card-signals';
import { filterPoolByConstraints } from './constraints';
import { EMPTY_SYNERGY, clamp } from './shared';
import {
  AXIS_LABELS,
  DEFAULT_BLUEPRINT,
  getStrategyMeta,
  normalizeTraitFocus,
} from './strategy-meta';

export { matchesEffectPrerequisite, evaluateCardPrerequisites, getActiveEffectStyles };
export type { UnmetPrereqCheck };

export interface StaticCardMetrics {
  sig: ReturnType<typeof scoreSingleCardSignals>;
  unconditionalPoints: HexagonAxes;
  lockedPoints: HexagonAxes;
  refTrait?: string;
}

export interface CachedCardMetrics extends StaticCardMetrics {
  poolLinkCount: number;
  maxPoolTraitFreq: number;
}

export interface PoolRankingCache {
  allByCardNo: Map<string, GundamCardPrint>;
  metricsByNo: Map<string, CachedCardMetrics>;
}

/** Precomputes static per-card metrics for a pool so iterative live-deck assembly runs in O(pool) per pick. */
export function buildPoolRankingCache(
  allCards: GundamCardPrint[],
  pool: GundamCardPrint[],
  existingAllByCardNo?: Map<string, GundamCardPrint>,
  sharedStaticMetrics?: Map<string, StaticCardMetrics>
): PoolRankingCache {
  const allByCardNo = existingAllByCardNo ?? new Map<string, GundamCardPrint>();
  if (!existingAllByCardNo) {
    for (const c of allCards) {
      const prev = allByCardNo.get(c.cardNo);
      if (!prev || (prev.isParallel && !c.isParallel)) allByCardNo.set(c.cardNo, c);
    }
  }

  const poolTraitFreq = new Map<string, number>();
  const poolUnits: GundamCardPrint[] = [];
  const poolPilots: GundamCardPrint[] = [];
  for (const c of pool) {
    for (const tr of c.traits) {
      poolTraitFreq.set(tr.toLowerCase(), (poolTraitFreq.get(tr.toLowerCase()) ?? 0) + 1);
    }
    if (c.type === 'UNIT') poolUnits.push(c);
    if (c.type === 'PILOT' || isCommandPilot(c)) poolPilots.push(c);
  }

  const metricsByNo = new Map<string, CachedCardMetrics>();
  for (const card of pool) {
    let base = sharedStaticMetrics?.get(card.cardNo);
    if (!base) {
      const sig = scoreSingleCardSignals(card);
      const fullEval = evaluateCardAxisSignals(card, 1);
      const unitTraitPrereq =
        card.compiledEffect?.prerequisites.find(
          (p) =>
            p.kind === 'TEAMMATE_FILTER' &&
            Boolean(p.filter?.traits?.[0]) &&
            (!p.filter?.cardType || p.filter.cardType === 'UNIT')
        ) ?? null;
      const stepTrait = collectLoweredSteps(card)
        .steps.map((x) => ('target' in x.step ? x.step.target?.trait ?? x.step.target?.traits?.[0] : undefined))
        .find(Boolean);
      const refTrait =
        (unitTraitPrereq?.kind === 'TEAMMATE_FILTER' ? unitTraitPrereq.filter?.traits?.[0] : undefined) ?? stepTrait;
      base = {
        sig,
        unconditionalPoints: fullEval.unconditionalPoints,
        lockedPoints: fullEval.lockedPoints,
        refTrait,
      };
      sharedStaticMetrics?.set(card.cardNo, base);
    }

    let poolLinkCount = 0;
    if (card.type === 'PILOT' || isCommandPilot(card)) {
      poolLinkCount = poolUnits.filter((u) => doesPilotLinkUnit(card, u)).length;
    } else if (card.type === 'UNIT' && card.link) {
      poolLinkCount = poolPilots.filter((p) => doesPilotLinkUnit(p, card)).length;
    }

    const maxPoolTraitFreq =
      card.traits.length > 0
        ? Math.max(...card.traits.map((t) => poolTraitFreq.get(t.toLowerCase()) ?? 0))
        : 0;

    metricsByNo.set(card.cardNo, {
      ...base,
      poolLinkCount,
      maxPoolTraitFreq,
    });
  }

  return { allByCardNo, metricsByNo };
}

export interface RankCandidatesOptions {
  preFilteredPool?: GundamCardPrint[];
  cache?: PoolRankingCache;
  packageFocusTraits?: readonly string[];
  lockedCardNos?: ReadonlySet<string>;
  softAvoidCardNos?: ReadonlySet<string>;
}

export interface RankedInternal extends DeckRecommendation {
  unmetPrimary: boolean;
  hasDeadPrimary: boolean;
  hasDeadSecondary: boolean;
  isFullyActive: boolean;
  isOrphanPilot: boolean;
  enablesUnitPrereq: boolean;
  enablesDeadOrShakyPrereq: boolean;
  linksWithDeckUnit: boolean;
}

export function rankCandidatesForStrategy(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  currentEntries: DeckEntry[],
  limit = 24,
  banList: BanListRules = OFFICIAL_BAN_LIST,
  options: RankCandidatesOptions = {}
): RankedInternal[] {
  const pool = options.preFilteredPool ?? filterPoolByConstraints(allCards, blueprint, banList);
  const cache = options.cache ?? buildPoolRankingCache(allCards, pool);
  const { allByCardNo, metricsByNo } = cache;
  const uniqueByNo = new Map(pool.map((c) => [c.cardNo, c]));

  const maxCopies = blueprint.constraints?.maxCopiesPerCard ?? 4;
  const ignoreBanList = Boolean(blueprint.constraints?.ignoreBanList);
  const currentCounts = new Map<string, number>();
  const currentCardObjs: { card: GundamCardPrint; qty: number }[] = [];
  const currentCards: GundamCardPrint[] = [];
  const deckTraitFreq = new Map<string, number>();

  for (const e of currentEntries) {
    if (e.qty <= 0) continue;
    currentCounts.set(e.cardNo, (currentCounts.get(e.cardNo) ?? 0) + e.qty);
    const c = uniqueByNo.get(e.cardNo) ?? allByCardNo.get(e.cardNo);
    if (c) {
      currentCardObjs.push({ card: c, qty: e.qty });
      currentCards.push(c);
      for (const tr of c.traits) {
        deckTraitFreq.set(tr.toLowerCase(), (deckTraitFreq.get(tr.toLowerCase()) ?? 0) + e.qty);
      }
    }
  }
  const selectedCardNos = new Set(currentCounts.keys());

  const currentUnits = currentCards.filter((c) => c.type === 'UNIT');
  const currentPilots = currentCards.filter((c) => c.type === 'PILOT' || isCommandPilot(c));

  const focuses = normalizeTraitFocus(blueprint.traitFocus as unknown as string | string[]);
  const packageTraitsLower = (options.packageFocusTraits ?? []).map((t) => t.toLowerCase());
  const focusPool =
    focuses.length > 0
      ? pool.filter((c) => c.traits.some((tr) => focuses.some((f) => tr.toLowerCase().includes(f.toLowerCase()))))
      : [];

  const deckEnablers = new Map<SynergyNodeKey, GundamCardPrint>();
  const deckPayoffs = new Map<SynergyNodeKey, GundamCardPrint>();
  const neededDeckPrereqs: { card: GundamCardPrint; prereq: EffectPrerequisite; isDead: boolean }[] = [];
  for (const { card: c } of currentCardObjs) {
    const prof = c.compiledEffect?.synergy ?? EMPTY_SYNERGY;
    for (const k of prof.enables) if (!deckEnablers.has(k)) deckEnablers.set(k, c);
    for (const k of prof.requires) if (!deckPayoffs.has(k)) deckPayoffs.set(k, c);
    for (const p of c.compiledEffect?.prerequisites ?? []) {
      const odds = evaluatePrerequisiteOdds(c, p, currentCardObjs, 50);
      if (odds.status !== 'RELIABLE') {
        neededDeckPrereqs.push({ card: c, prereq: p, isDead: odds.status === 'DEAD' });
      }
    }
  }

  const target = blueprint.targetHexagon;
  const totalWeight = Math.max(
    1,
    target.earlySpeed +
      target.firepower +
      target.defense +
      target.flow +
      target.synergy +
      target.control
  );

  const primaryStrategy = blueprint.styles[0] ?? DEFAULT_BLUEPRINT.styles[0];
  const strategyMeta = getStrategyMeta(primaryStrategy);
  const selectedStyles = new Set(blueprint.styles.length > 0 ? blueprint.styles : [primaryStrategy]);
  const strategyFavoredSet = new Set(strategyMeta.favoredEffectStyles);
  const wantsTrashFuel =
    selectedStyles.has('Trash / Sacrifice') ||
    deckEnablers.has('DEPLOY_FROM_TRASH') ||
    deckEnablers.has('TRASH_COUNT_FUEL') ||
    deckPayoffs.has('TRASH_COUNT_FUEL');

  const scored: RankedInternal[] = [];

  for (const card of pool) {
    if (options.lockedCardNos?.has(card.cardNo)) continue;
    const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    if ((currentCounts.get(card.cardNo) ?? 0) >= effectiveMax) continue;
    if (!ignoreBanList && findBannedPairConflicts(card, selectedCardNos, allByCardNo, banList).length > 0) {
      continue;
    }

    const prereqCheck = evaluateCardPrerequisites(card, currentEntries, currentCardObjs, pool, focusPool);
    const cached = metricsByNo.get(card.cardNo)!;
    const sig = cached.sig;
    const rel = prereqCheck.reliability;
    const axisContribs: { axis: keyof HexagonAxes; val: number }[] = [
      { axis: 'earlySpeed', val: clamp((cached.unconditionalPoints.earlySpeed + cached.lockedPoints.earlySpeed * rel) * 18) * target.earlySpeed },
      { axis: 'firepower', val: clamp((cached.unconditionalPoints.firepower + cached.lockedPoints.firepower * rel) * 18) * target.firepower },
      { axis: 'defense', val: clamp((cached.unconditionalPoints.defense + cached.lockedPoints.defense * rel) * 18) * target.defense },
      { axis: 'flow', val: clamp((cached.unconditionalPoints.flow + cached.lockedPoints.flow * rel) * 18) * target.flow },
      { axis: 'synergy', val: clamp((cached.unconditionalPoints.synergy + cached.lockedPoints.synergy * rel) * 18) * target.synergy },
      { axis: 'control', val: clamp((cached.unconditionalPoints.control + cached.lockedPoints.control * rel) * 18) * target.control },
    ];
    axisContribs.sort((a, b) => b.val - a.val);
    const primaryAxis = axisContribs[0].axis;

    let fit = axisContribs.reduce((s, x) => s + x.val, 0) / totalWeight;
    let coherenceScore = 0;
    const reasons: string[] = [];

    // 1. Unified Build Deck Strategy card fit rules (scaled by live reliability for working-half cards)
    const activeStyles = getActiveEffectStyles(card, prereqCheck, sig.effectStyles);
    const activeStyleSet = new Set(activeStyles);
    const effectiveSig =
      prereqCheck.deadPrereqs.length > 0
        ? {
            ...sig,
            effectStyles: activeStyles,
            hasDraw: activeStyleSet.has('Card Draw'),
            hasSearch: activeStyleSet.has('Deck Search'),
            hasRamp: activeStyleSet.has('Ramp & Cost'),
            hasRest: activeStyleSet.has('Rest & Disrupt'),
            hasRemoval:
              activeStyleSet.has('Enemy Destroy') ||
              activeStyleSet.has('Bounce & Deck') ||
              activeStyleSet.has('AP Shrink'),
            hasPing: activeStyleSet.has('Direct Damage'),
          }
        : sig;

    for (const styleTag of selectedStyles) {
      const meta = getStrategyMeta(styleTag);
      for (const rule of meta.cardFitRules) {
        if (rule.predicate(card, effectiveSig)) {
          fit += rule.bonus;
          reasons.push(rule.label);
        }
      }
    }

    // 2. Favored Effect Styles: 0 strategy credit for dead secondary Effect Styles (ADR-0009)
    const candSynergy = card.compiledEffect?.synergy ?? EMPTY_SYNERGY;
    const matchedEffectStyles = activeStyles.filter((es) => strategyFavoredSet.has(es));
    if (matchedEffectStyles.length > 0) {
      fit += matchedEffectStyles.length * 8;
      reasons.push(`Fits ${primaryStrategy}: ${matchedEffectStyles.join(', ')}`);
    }
    if (wantsTrashFuel && !prereqCheck.hasDeadPrimary && candSynergy.enables.includes('TRASH_COUNT_FUEL')) {
      fit += 18;
      reasons.push('Feeds Trash Payoff and self-mill setup');
    }

    // 3. Trait + Package + Linkage Coherence Counting (Series intentionally excluded)
    if (focuses.length > 0) {
      const matchedFocuses = focuses.filter((focus) =>
        card.traits.some((tr) => tr.toLowerCase().includes(focus.toLowerCase()))
      );
      if (matchedFocuses.length > 0) {
        coherenceScore += card.type === 'COMMAND' ? 32 : 56;
        reasons.push(`Trait coherence: (${matchedFocuses.join(', ')})`);
      }
    }
    if (packageTraitsLower.length > 0) {
      const matchesPackageTrait = card.traits.some((tr) => packageTraitsLower.includes(tr.toLowerCase()));
      if (matchesPackageTrait) {
        coherenceScore += 18;
      }
    }

    let sharedTraitHits = 0;
    let bestSharedTrait = '';
    for (const tr of card.traits) {
      const freq = deckTraitFreq.get(tr.toLowerCase()) ?? 0;
      if (freq > sharedTraitHits) {
        sharedTraitHits = freq;
        bestSharedTrait = tr;
      }
    }
    if (sharedTraitHits > 0) {
      coherenceScore += Math.min(28, sharedTraitHits * 4);
      reasons.push(`Shares (${bestSharedTrait}) trait with ${sharedTraitHits} card(s) in deck`);
    } else if (cached.maxPoolTraitFreq >= 6) {
      coherenceScore += 10;
    }

    if (cached.refTrait && (deckTraitFreq.get(cached.refTrait.toLowerCase()) ?? 0) >= 2) {
      coherenceScore += 20;
      reasons.push(`Buffs/searches (${cached.refTrait}) formation`);
    }

    let linksWithDeckUnit = false;
    let isOrphanPilot = false;
    let linkActiveInDeck = true;
    if (card.type === 'PILOT' || isCommandPilot(card)) {
      const deckLinks = currentUnits.filter((u) => doesPilotLinkUnit(card, u)).length;
      const poolLinks = cached.poolLinkCount;
      linksWithDeckUnit = deckLinks > 0;
      isOrphanPilot = card.type === 'PILOT' && currentUnits.length > 0 && deckLinks === 0;
      if (deckLinks > 0) {
        coherenceScore += 36 + Math.min(18, deckLinks * 6);
        reasons.push(`Links with ${deckLinks} Unit(s) in deck`);
      } else if (poolLinks > 0 && card.type !== 'PILOT') {
        coherenceScore += 12;
        reasons.push(`Links with ${poolLinks} Unit(s) in set pool`);
      } else if (poolLinks > 0 && currentUnits.length === 0) {
        coherenceScore += 14;
        reasons.push(`Links with ${poolLinks} Unit(s) in set pool`);
      }
      if (isOrphanPilot) {
        fit -= 45;
        linkActiveInDeck = false;
      }
    } else if (card.type === 'UNIT' && card.link) {
      const deckLinks = currentPilots.filter((p) => doesPilotLinkUnit(p, card)).length;
      const poolLinks = cached.poolLinkCount;
      if (deckLinks > 0) {
        coherenceScore += 34;
        reasons.push(`Links with Pilot in deck (${card.link})`);
      } else if (poolLinks > 0) {
        coherenceScore += 10;
        linkActiveInDeck = false;
      } else {
        linkActiveInDeck = false;
      }
    }

    for (const req of candSynergy.requires) {
      const enabler = deckEnablers.get(req);
      if (enabler && enabler.cardNo !== card.cardNo) {
        coherenceScore += 28;
        if (sig.hasConditionalGate) fit += 20;
        reasons.push(`Payoff unlocked by ${enabler.name} in deck`);
      }
    }
    for (const en of candSynergy.enables) {
      const payoff = deckPayoffs.get(en);
      if (payoff && payoff.cardNo !== card.cardNo) {
        coherenceScore += 24;
        reasons.push(`Enables ${payoff.name} in deck`);
      }
    }

    let enablesUnitPrereq = false;
    let enablesDeadOrShakyPrereq = false;
    for (const need of neededDeckPrereqs) {
      if (need.card.cardNo !== card.cardNo && matchesEffectPrerequisite(card, need.prereq, need.card)) {
        coherenceScore += need.prereq.primaryClause ? (need.isDead ? 40 : 30) : 14;
        enablesUnitPrereq = true;
        enablesDeadOrShakyPrereq = true;
        reasons.push(`Enables ${need.card.name} (${formatPrerequisiteLabel(need.prereq)})`);
        break;
      }
    }

    // 4. Full-Kit Activation Priority vs. Partially-Effective Cards (ADR-0009)
    const hasPrereqs = (card.compiledEffect?.prerequisites.length ?? 0) > 0;
    const isFullyActive = prereqCheck.penalty === 0 && linkActiveInDeck;
    if (isFullyActive) {
      fit += hasPrereqs ? 10 : 6;
    } else if (prereqCheck.penalty > 0) {
      fit -= prereqCheck.penalty;
      reasons.unshift(...prereqCheck.reasons);
    }

    if (options.softAvoidCardNos?.has(card.cardNo)) {
      fit -= 18;
    }

    const combinedFit = clamp(fit + coherenceScore * 0.65);

    scored.push({
      card,
      fitScore: combinedFit,
      coherenceScore: clamp(coherenceScore),
      primaryAxis,
      primaryAxisLabel: AXIS_LABELS[primaryAxis],
      matchedEffectStyles,
      reason:
        reasons[0] ??
        `${AXIS_LABELS[primaryAxis]} specialist (${card.color} ${card.type}, Lv.${card.lv ?? '-'})`,
      unmetPrimary: prereqCheck.unmetPrimary,
      hasDeadPrimary: prereqCheck.hasDeadPrimary,
      hasDeadSecondary: prereqCheck.hasDeadSecondary,
      isFullyActive,
      isOrphanPilot,
      enablesUnitPrereq,
      enablesDeadOrShakyPrereq,
      linksWithDeckUnit,
    });
  }

  scored.sort(
    (a, b) =>
      b.fitScore - a.fitScore ||
      b.coherenceScore - a.coherenceScore ||
      a.card.cardNo.localeCompare(b.card.cardNo)
  );
  return scored.slice(0, limit);
}
