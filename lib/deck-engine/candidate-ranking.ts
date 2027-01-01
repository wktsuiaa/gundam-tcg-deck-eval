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
import { collectLoweredSteps, scoreSingleCardSignals } from './card-signals';
import { filterPoolByConstraints } from './constraints';
import { EMPTY_SYNERGY, clamp } from './shared';
import {
  AXIS_LABELS,
  DEFAULT_BLUEPRINT,
  getStrategyMeta,
  normalizeTraitFocus,
} from './strategy-meta';

export { matchesEffectPrerequisite };

export interface UnmetPrereqCheck {
  unmetPrimary: boolean;
  penalty: number;
  reasons: string[];
}

export function evaluateCardPrerequisites(
  card: GundamCardPrint,
  currentEntries: DeckEntry[],
  currentCardObjs: { card: GundamCardPrint; qty: number }[],
  pool: GundamCardPrint[],
  focusPool: GundamCardPrint[]
): UnmetPrereqCheck {
  const prereqs = card.compiledEffect?.prerequisites ?? [];
  if (prereqs.length === 0) return { unmetPrimary: false, penalty: 0, reasons: [] };

  let unmetPrimary = false;
  let penalty = 0;
  const reasons: string[] = [];
  const hasDeckContext = currentEntries.length > 0;

  for (const prereq of prereqs) {
    const label = formatPrerequisiteLabel(prereq);
    if (hasDeckContext) {
      const odds = evaluatePrerequisiteOdds(card, prereq, currentCardObjs, 50);
      if (odds.status === 'DEAD') {
        if (prereq.primaryClause) unmetPrimary = true;
        penalty += prereq.primaryClause ? 70 : 30;
        reasons.push(`${label} (${odds.displayText})`);
      } else if (odds.status === 'SHAKY') {
        if (prereq.primaryClause) unmetPrimary = true;
        penalty += Math.round((prereq.primaryClause ? 70 : 30) * (1 - odds.reliabilityFactor));
        reasons.push(`${label} (${odds.displayText})`);
      }
    } else if (
      focusPool.length > 0 &&
      prereq.kind === 'TEAMMATE_FILTER' &&
      Boolean(prereq.filter?.traits?.length || prereq.anyOf?.some((s) => s.traits?.length))
    ) {
      // shortcut: blank-deck check infers trait availability from focusPool rather than brute-forcing sub-archetype shares; upgrade to full archetype graph if multi-subtrait pools proliferate
      const met = focusPool.some((c) => c.cardNo !== card.cardNo && matchesEffectPrerequisite(c, prereq, card));
      if (!met) {
        if (prereq.primaryClause) unmetPrimary = true;
        penalty += prereq.primaryClause ? 70 : 30;
        reasons.push(label);
      }
    } else {
      const poolMatches = pool.filter((c) => c.cardNo !== card.cardNo && matchesEffectPrerequisite(c, prereq, card)).length;
      const met = poolMatches >= (prereq.minHits >= 2 ? 2 : 1);
      if (!met) {
        if (prereq.primaryClause) unmetPrimary = true;
        penalty += prereq.primaryClause ? 70 : 30;
        reasons.push(label);
      }
    }
  }

  return { unmetPrimary, penalty, reasons };
}

export interface RankedInternal extends DeckRecommendation {
  unmetPrimary: boolean;
  enablesUnitPrereq: boolean;
}

export function rankCandidatesForStrategy(
  allCards: GundamCardPrint[],
  blueprint: StrategyBlueprint,
  currentEntries: DeckEntry[],
  limit = 24,
  banList: BanListRules = OFFICIAL_BAN_LIST
): RankedInternal[] {
  const pool = filterPoolByConstraints(allCards, blueprint, banList);
  const uniqueByNo = new Map(pool.map((c) => [c.cardNo, c]));
  const allByCardNo = new Map<string, GundamCardPrint>();
  for (const c of allCards) {
    const prev = allByCardNo.get(c.cardNo);
    if (!prev || (prev.isParallel && !c.isParallel)) allByCardNo.set(c.cardNo, c);
  }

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

  const poolTraitFreq = new Map<string, number>();
  for (const c of pool) {
    for (const tr of c.traits) {
      poolTraitFreq.set(tr.toLowerCase(), (poolTraitFreq.get(tr.toLowerCase()) ?? 0) + 1);
    }
  }

  const currentUnits = currentCards.filter((c) => c.type === 'UNIT');
  const currentPilots = currentCards.filter((c) => c.type === 'PILOT' || isCommandPilot(c));
  const poolUnits = pool.filter((c) => c.type === 'UNIT');
  const poolPilots = pool.filter((c) => c.type === 'PILOT' || isCommandPilot(c));

  const focuses = normalizeTraitFocus(blueprint.traitFocus as unknown as string | string[]);
  const focusPool =
    focuses.length > 0
      ? pool.filter((c) => c.traits.some((tr) => focuses.some((f) => tr.toLowerCase().includes(f.toLowerCase()))))
      : [];

  const deckEnablers = new Map<SynergyNodeKey, GundamCardPrint>();
  const deckPayoffs = new Map<SynergyNodeKey, GundamCardPrint>();
  const neededDeckPrereqs: { card: GundamCardPrint; prereq: EffectPrerequisite }[] = [];
  for (const { card: c } of currentCardObjs) {
    const prof = c.compiledEffect?.synergy ?? EMPTY_SYNERGY;
    for (const k of prof.enables) if (!deckEnablers.has(k)) deckEnablers.set(k, c);
    for (const k of prof.requires) if (!deckPayoffs.has(k)) deckPayoffs.set(k, c);
    for (const p of c.compiledEffect?.prerequisites ?? []) {
      const odds = evaluatePrerequisiteOdds(c, p, currentCardObjs, 50);
      if (odds.status !== 'RELIABLE') neededDeckPrereqs.push({ card: c, prereq: p });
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
    const effectiveMax = getEffectiveMaxCopies(card, maxCopies, banList, ignoreBanList);
    if ((currentCounts.get(card.cardNo) ?? 0) >= effectiveMax) continue;
    if (!ignoreBanList && findBannedPairConflicts(card, selectedCardNos, allByCardNo, banList).length > 0) {
      continue;
    }

    const sig = scoreSingleCardSignals(card);
    const axisContribs: { axis: keyof HexagonAxes; val: number }[] = [
      { axis: 'earlySpeed', val: sig.earlySpeed * target.earlySpeed },
      { axis: 'firepower', val: sig.firepower * target.firepower },
      { axis: 'defense', val: sig.defense * target.defense },
      { axis: 'flow', val: sig.flow * target.flow },
      { axis: 'synergy', val: sig.synergy * target.synergy },
      { axis: 'control', val: sig.control * target.control },
    ];
    axisContribs.sort((a, b) => b.val - a.val);
    const primaryAxis = axisContribs[0].axis;

    let fit = axisContribs.reduce((s, x) => s + x.val, 0) / totalWeight;
    let coherenceScore = 0;
    const reasons: string[] = [];

    // 1. Unified Build Deck Strategy card fit rules
    for (const styleTag of selectedStyles) {
      const meta = getStrategyMeta(styleTag);
      for (const rule of meta.cardFitRules) {
        if (rule.predicate(card, sig)) {
          fit += rule.bonus;
          reasons.push(rule.label);
        }
      }
    }

    // 2. Favored Effect Styles derived from selected strategy + Trash Fuel setup bonus
    const candSynergy = card.compiledEffect?.synergy ?? EMPTY_SYNERGY;
    const matchedEffectStyles = sig.effectStyles.filter((es) => strategyFavoredSet.has(es));
    if (matchedEffectStyles.length > 0) {
      fit += matchedEffectStyles.length * 8;
      reasons.push(`Fits ${primaryStrategy}: ${matchedEffectStyles.join(', ')}`);
    }
    if (wantsTrashFuel && candSynergy.enables.includes('TRASH_COUNT_FUEL')) {
      fit += 18;
      reasons.push('Feeds Trash Payoff and self-mill setup');
    }

    // 3. Trait + Linkage Coherence Counting (Series intentionally excluded)
    if (focuses.length > 0) {
      const matchedFocuses = focuses.filter((focus) =>
        card.traits.some((tr) => tr.toLowerCase().includes(focus.toLowerCase()))
      );
      if (matchedFocuses.length > 0) {
        coherenceScore += card.type === 'COMMAND' ? 32 : 56;
        reasons.push(`Trait coherence: (${matchedFocuses.join(', ')})`);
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
    } else if (card.traits.length > 0) {
      const maxPoolTrait = Math.max(...card.traits.map((t) => poolTraitFreq.get(t.toLowerCase()) ?? 0));
      if (maxPoolTrait >= 6) {
        coherenceScore += 10;
      }
    }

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
    if (refTrait && (deckTraitFreq.get(refTrait.toLowerCase()) ?? 0) >= 2) {
      coherenceScore += 20;
      reasons.push(`Buffs/searches (${refTrait}) formation`);
    }

    if (card.type === 'PILOT' || isCommandPilot(card)) {
      const deckLinks = currentUnits.filter((u) => doesPilotLinkUnit(card, u)).length;
      const poolLinks = poolUnits.filter((u) => doesPilotLinkUnit(card, u)).length;
      if (deckLinks > 0) {
        coherenceScore += 36 + Math.min(18, deckLinks * 6);
        reasons.push(`Links with ${deckLinks} Unit(s) in deck`);
      } else if (poolLinks > 0) {
        coherenceScore += 14;
        reasons.push(`Links with ${poolLinks} Unit(s) in set pool`);
      }
    } else if (card.type === 'UNIT' && card.link) {
      const deckLinks = currentPilots.filter((p) => doesPilotLinkUnit(p, card)).length;
      const poolLinks = poolPilots.filter((p) => doesPilotLinkUnit(p, card)).length;
      if (deckLinks > 0) {
        coherenceScore += 34;
        reasons.push(`Links with Pilot in deck (${card.link})`);
      } else if (poolLinks > 0) {
        coherenceScore += 14;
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
    for (const need of neededDeckPrereqs) {
      if (need.card.cardNo !== card.cardNo && matchesEffectPrerequisite(card, need.prereq, need.card)) {
        coherenceScore += need.prereq.primaryClause ? 30 : 14;
        enablesUnitPrereq = true;
        reasons.push(`Enables ${need.card.name} (${formatPrerequisiteLabel(need.prereq)})`);
        break;
      }
    }

    const prereqCheck = evaluateCardPrerequisites(card, currentEntries, currentCardObjs, pool, focusPool);
    if (prereqCheck.penalty > 0) {
      fit -= prereqCheck.penalty;
      reasons.unshift(...prereqCheck.reasons);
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
      enablesUnitPrereq,
    });
  }

  scored.sort((a, b) => b.fitScore - a.fitScore || b.coherenceScore - a.coherenceScore);
  return scored.slice(0, limit);
}
