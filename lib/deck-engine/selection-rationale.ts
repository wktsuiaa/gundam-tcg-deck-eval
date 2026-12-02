import type {
  CardColor,
  CardSelectionRationale,
  DeckSelectionRationale,
  GundamCardPrint,
  HexagonAxes,
  SavedDeck,
} from '@/types/gundam';
import { doesPilotLinkUnit, isCommandPilot } from '@/lib/gundam-keywords';
import { AXIS_LABELS, STRATEGY_FIT_RULES } from './candidate-ranking';
import { scoreSingleCardSignals } from './card-signals';
import { blendTargetHexagon } from './constraints';
import { EMPTY_SYNERGY } from './shared';
import { normalizeBlueprint, normalizeTraitFocus } from './strategy-meta';
import { SYNERGY_EDGE_LABELS } from './synergy-graph-meta';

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
  const traitFocus = normalizeTraitFocus(blueprint.traitFocus as unknown as string | string[]);
  const effectStyles = blueprint.effectStyles ?? [];
  const selectedStyles = new Set(blueprint.styles);
  const selectedEffects = new Set(effectStyles);
  const blendedTarget = blendTargetHexagon(blueprint);

  // Merge duplicate entries in mainDeck by cardNo while preserving deck order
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
      pacing: blueprint.pacing,
      colors: blueprint.colors,
      traitFocus,
      effectStyles,
      items: [],
    };
  }

  const traitFreq = new Map<string, number>();
  const units = deckItems.filter((x) => x.card.type === 'UNIT').map((x) => x.card);
  const pilots = deckItems.filter((x) => x.card.type === 'PILOT' || isCommandPilot(x.card)).map((x) => x.card);

  for (const { card, qty } of deckItems) {
    for (const tr of card.traits) {
      traitFreq.set(tr.toLowerCase(), (traitFreq.get(tr.toLowerCase()) ?? 0) + qty);
    }
  }

  const items: CardSelectionRationale[] = deckItems.map(({ card, qty }) => {
    const sig = scoreSingleCardSignals(card);
    const axisContribs: { axis: keyof HexagonAxes; val: number }[] = [
      { axis: 'aggro', val: sig.aggro * blendedTarget.aggro },
      { axis: 'defense', val: sig.defense * blendedTarget.defense },
      { axis: 'attack', val: sig.attack * blendedTarget.attack },
      { axis: 'liquidity', val: sig.liquidity * blendedTarget.liquidity },
      { axis: 'synergy', val: sig.synergy * blendedTarget.synergy },
      { axis: 'control', val: sig.control * blendedTarget.control },
    ];
    axisContribs.sort((a, b) => b.val - a.val);
    const primaryAxisLabel = AXIS_LABELS[axisContribs[0].axis];

    const reasons: string[] = [];
    const pushReason = (text: string) => {
      if (text && !reasons.includes(text)) reasons.push(text);
    };

    // 1. Live Link partner in deck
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

    // 2. Build Strategy & Effect Style alignment
    for (const rule of STRATEGY_FIT_RULES) {
      if (selectedStyles.has(rule.tag) && rule.matches(card, sig) && rule.reason) {
        pushReason(rule.reason);
      }
    }

    const matchedEffectStyles = sig.effectStyles.filter((es) => selectedEffects.has(es));
    if (matchedEffectStyles.length > 0) {
      pushReason(`Supplies ${matchedEffectStyles.join(' & ')} effect`);
    } else if (sig.effectStyles.length > 0) {
      pushReason(`Provides ${sig.effectStyles.slice(0, 2).join(' & ')}`);
    }

    // 3. Trait Focus or shared deck Trait cluster
    if (traitFocus.length > 0) {
      const matched = traitFocus.filter((f) =>
        card.traits.some((tr) => tr.toLowerCase().includes(f.toLowerCase()))
      );
      if (matched.length > 0) {
        pushReason(`Matches Trait Focus (${matched.join(', ')})`);
      }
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

    // 4. Mechanical Synergy Enabler / Payoff from compiledEffect
    const syn = card.compiledEffect?.synergy ?? EMPTY_SYNERGY;
    for (const req of syn.requires) {
      const enabler = deckItems.find(
        (other) => other.card.cardNo !== card.cardNo && other.card.compiledEffect?.synergy.enables.includes(req)
      );
      if (enabler) {
        pushReason(`${SYNERGY_EDGE_LABELS[req]} payoff unlocked by ${enabler.card.name}`);
        break;
      }
    }
    for (const en of syn.enables) {
      const payoff = deckItems.find(
        (other) => other.card.cardNo !== card.cardNo && other.card.compiledEffect?.synergy.requires.includes(en)
      );
      if (payoff) {
        pushReason(`Enables ${SYNERGY_EDGE_LABELS[en]} for ${payoff.card.name}`);
        break;
      }
    }

    // 5. Curve or keyword fallback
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
      primaryAxisLabel,
      matchedEffectStyles,
      reasons: reasons.slice(0, 3),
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
  const effectNote = effectStyles.length > 0 ? ` with ${effectStyles.join(' & ')} priorities` : '';
  const linkNote = linkCount > 0 ? ` Includes ${linkCount} active Link-paired card slots.` : '';

  const headline = `${colorLabel} ${strategyLabel} shell (${blueprint.pacing})${focusNote}${effectNote}.${linkNote}`;

  return {
    headline,
    strategyLabel,
    pacing: blueprint.pacing,
    colors: colors.length > 0 ? colors : blueprint.colors,
    traitFocus,
    effectStyles,
    items,
  };
}
