import type {
  CardColor,
  CardSelectionRationale,
  DeckSelectionRationale,
  GundamCardPrint,
  HexagonAxes,
  SavedDeck,
} from '@/types/gundam';
import type { RuleHit } from '@/lib/effect-parser';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { scoreSingleCardSignals } from './card-signals';
import { classifyPacingAndStyle, computeHexagonAndBreakdowns } from './hexagon';
import {
  AXIS_LABELS,
  getStrategyMeta,
  normalizeBlueprint,
  normalizeTraitFocus,
} from './strategy-meta';

function resolveCardRole(
  card: GundamCardPrint,
  hasLinkPartner: boolean
): string {
  if (card.type === 'BASE') return 'Base Defense';
  if (card.type === 'PILOT') return hasLinkPartner ? 'Link Pilot' : 'Pilot Support';
  if (isCommandPilot(card)) return hasLinkPartner ? 'Command Pilot (Link)' : 'Command Utility';
  if (card.type === 'COMMAND') return 'Tactical Command';
  if (hasLinkPartner) return 'Link Core Unit';
  if ((card.cost ?? 9) <= 2) return 'Early Curve Unit';
  if ((card.lv ?? 0) >= 5 || (card.cost ?? 0) >= 4) return 'Top-End Payoff';
  return 'Midgame Unit';
}

export function buildDeckSelectionRationale(
  deck: SavedDeck,
  byPrintId: Map<string, GundamCardPrint>,
  byCardNo: Map<string, GundamCardPrint>
): DeckSelectionRationale {
  const blueprint = normalizeBlueprint(deck.strategyBlueprint);
  const strategyLabel = blueprint.styles[0] ?? 'Midrange / Value';
  const strategyMeta = getStrategyMeta(strategyLabel);
  const favoredStyles = new Set(strategyMeta.favoredEffectStyles);
  const traitFocus = normalizeTraitFocus(blueprint.traitFocus as unknown as string | string[]);
  const target = blueprint.targetHexagon;

  const merged = new Map<string, { card: GundamCardPrint; qty: number }>();
  for (const entry of deck.mainDeck) {
    if (entry.qty <= 0) continue;
    const card = byPrintId.get(entry.printId) ?? byCardNo.get(entry.cardNo);
    if (!card || card.type === 'RESOURCE') continue;
    const prev = merged.get(card.cardNo);
    if (prev) prev.qty += entry.qty;
    else merged.set(card.cardNo, { card, qty: entry.qty });
  }

  const deckItems = [...merged.values()];
  const colors = [...new Set(deckItems.map((x) => x.card.color).filter((c) => c !== 'Colorless'))] as CardColor[];

  if (deckItems.length === 0) {
    return {
      headline: 'Add cards from Catalog or run the Strategy Generator to explain each selection.',
      strategyLabel,
      pacing: 'Midrange',
      tacticalProfile: [],
      colors: blueprint.colors,
      traitFocus,
      effectStyles: [],
      items: [],
    };
  }

  const hexResult = computeHexagonAndBreakdowns(deckItems);
  const { pacing, tacticalProfile } = classifyPacingAndStyle(hexResult, deckItems);
  const cardByNo = new Map(deckItems.map((x) => [x.card.cardNo, x.card]));
  const topEffectStyles = hexResult.effectStyleSummary.slice(0, 4).map((e) => e.tag);

  const traitFreq = new Map<string, number>();
  const units = deckItems.filter((x) => x.card.type === 'UNIT').map((x) => x.card);
  const pilots = deckItems.filter((x) => x.card.type === 'PILOT' || isCommandPilot(x.card)).map((x) => x.card);

  for (const { card, qty } of deckItems) {
    for (const tr of card.traits) {
      traitFreq.set(tr.toLowerCase(), (traitFreq.get(tr.toLowerCase()) ?? 0) + qty);
    }
  }

  const collectPartners = (cardNo: string, tier: 1 | 2) => {
    const edges = tier === 1 ? hexResult.deckSynergies.tier1 : hexResult.deckSynergies.tier2;
    const seen = new Set<string>();
    const out: { cardNo: string; name: string; label: string }[] = [];
    for (const edge of edges) {
      if (edge.sourceCardNo !== cardNo && edge.targetCardNo !== cardNo) continue;
      const partnerNo = edge.sourceCardNo === cardNo ? edge.targetCardNo : edge.sourceCardNo;
      const key = `${partnerNo}:${edge.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const partner = cardByNo.get(partnerNo);
      if (partner) out.push({ cardNo: partner.cardNo, name: partner.name, label: edge.label });
    }
    return out;
  };

  const items: CardSelectionRationale[] = deckItems.map(({ card, qty }) => {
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
    const primaryAxisLabel = AXIS_LABELS[primaryAxis];

    const prerequisiteEval = hexResult.health.byCardNo[card.cardNo];
    const tier1Partners = collectPartners(card.cardNo, 1);
    const tier2Partners = collectPartners(card.cardNo, 2);
    const matchedEffectStyles = sig.effectStyles.filter((es) => favoredStyles.has(es));

    const reasons: string[] = [];
    const ruleHits: RuleHit[] = [...prerequisiteEval.hits];
    const pushReason = (text: string) => {
      if (text && !reasons.includes(text)) reasons.push(text);
    };

    // Surface Dead or Shaky prerequisite warnings first so deck flaws stay unmissable.
    for (const item of prerequisiteEval.items) {
      if (item.status === 'DEAD') {
        pushReason(`Warning: ${item.label} (${item.displayText})`);
      } else if (item.status === 'SHAKY') {
        pushReason(`Caution: ${item.label} (${item.displayText})`);
      }
    }

    // Live Link partners
    let hasLinkPartner = false;
    if (card.type === 'PILOT' || isCommandPilot(card)) {
      const linkedUnits = units.filter((u) => doesPilotLinkUnit(card, u));
      if (linkedUnits.length > 0) {
        hasLinkPartner = true;
        pushReason(`Links with ${linkedUnits.slice(0, 2).map((u) => u.name).join(', ')}`);
      }
    } else if (card.type === 'UNIT' && card.link) {
      const linkedPilots = pilots.filter((p) => doesPilotLinkUnit(p, card));
      if (linkedPilots.length > 0) {
        hasLinkPartner = true;
        pushReason(`Linked by ${linkedPilots.slice(0, 2).map((p) => p.name).join(', ')}`);
      }
    }

    // Tier 1 & Tier 2 rule-verified Card Synergy partners
    if (tier1Partners.length > 0) {
      const first = tier1Partners[0];
      pushReason(`Tier 1 Card Synergy: ${first.label} with ${first.name}`);
      ruleHits.push({
        ruleId: 'rationale:tier1-partner',
        label: first.label,
        summary: `Tier 1 Card Synergy partner: ${first.name}`,
      });
    }
    if (tier2Partners.length > 0) {
      const first = tier2Partners[0];
      pushReason(`Tier 2 Card Synergy: ${first.label} with ${first.name}`);
      ruleHits.push({
        ruleId: 'rationale:tier2-partner',
        label: first.label,
        summary: `Tier 2 Card Synergy partner: ${first.name}`,
      });
    }

    // Unified Build Deck Strategy rules & system-computed Effect Styles
    for (const rule of strategyMeta.cardFitRules) {
      if (rule.predicate(card, sig)) {
        pushReason(rule.label);
        ruleHits.push({ ruleId: rule.id, label: rule.label, summary: rule.summary, weight: rule.bonus });
      }
    }
    if (matchedEffectStyles.length > 0) {
      pushReason(`Supplies ${matchedEffectStyles.join(' & ')} (${strategyLabel})`);
    } else if (sig.effectStyles.length > 0) {
      pushReason(`Provides ${sig.effectStyles.slice(0, 2).join(' & ')}`);
    } else {
      pushReason('Stats only');
    }

    if (traitFocus.length > 0) {
      const matched = traitFocus.filter((f) =>
        card.traits.some((tr) => tr.toLowerCase().includes(f.toLowerCase()))
      );
      if (matched.length > 0) pushReason(`Matches Trait Focus (${matched.join(', ')})`);
    }
    let bestTrait = '';
    let bestTraitCopies = 0;
    for (const tr of card.traits) {
      const others = (traitFreq.get(tr.toLowerCase()) ?? 0) - qty;
      if (others > bestTraitCopies) {
        bestTraitCopies = others;
        bestTrait = tr;
      }
    }
    if (bestTraitCopies >= 4) {
      pushReason(`Shares (${bestTrait}) trait with ${bestTraitCopies} other copies`);
    }

    const kws = card.compiledEffect?.keywords ?? [];
    if (reasons.length < 2 && kws.length > 0) {
      pushReason(`Carries ${kws.slice(0, 2).map((k) => `<${k.name}>`).join(', ')}`);
    }
    if (reasons.length === 0) {
      pushReason(`Supports ${primaryAxisLabel} at Lv.${card.lv ?? '-'} / Cost ${card.cost ?? '-'}`);
    }

    return {
      card,
      qty,
      role: resolveCardRole(card, hasLinkPartner),
      primaryAxis,
      primaryAxisLabel,
      effectStyles: sig.effectStyles,
      matchedEffectStyles,
      prerequisiteEval,
      tier1Partners,
      tier2Partners,
      reasons: reasons.slice(0, 4),
      ruleHits,
    };
  });

  const typeOrder: Record<string, number> = { UNIT: 0, PILOT: 1, COMMAND: 2, BASE: 3 };
  items.sort(
    (a, b) =>
      (typeOrder[a.card.type] ?? 9) - (typeOrder[b.card.type] ?? 9) ||
      (a.card.cost ?? 0) - (b.card.cost ?? 0) ||
      a.card.cardNo.localeCompare(b.card.cardNo)
  );

  const linkCount = items.filter((i) => i.role.includes('Link')).length;
  const colorLabel = (colors.length > 0 ? colors : blueprint.colors).join('/') || 'Multi-Color';
  const focusNote = traitFocus.length > 0 ? ` centered on (${traitFocus.join(' / ')})` : '';
  const profileNote =
    tacticalProfile.length > 0
      ? ` — profile: ${tacticalProfile.map((p) => `${p.tag} ${p.matchPct}%`).join(', ')}`
      : '';
  const linkNote = linkCount > 0 ? ` Includes ${linkCount} active Link-paired card slots.` : '';

  const headline = `${colorLabel} ${strategyLabel} shell (${pacing})${focusNote}${profileNote}.${linkNote}`;

  return {
    headline,
    strategyLabel,
    pacing,
    tacticalProfile,
    colors: colors.length > 0 ? colors : blueprint.colors,
    traitFocus,
    effectStyles: topEffectStyles,
    items,
  };
}
