import type {
  CardColor,
  EffectStyleTag,
  GundamCardPrint,
  StrategyBlueprint,
  TacticalStyleTag,
} from '@/types/gundam';
import { matchesEffectPrerequisite } from '@/lib/effect-parser';
import type { CardSignalScores } from './card-signals';
import type { CorePackage, PackageSeedPick } from './core-packages';
import { DEFAULT_BLUEPRINT } from './strategy-meta';

interface MechanicalEngineSpec {
  id: string;
  label: string;
  matchingStrategies: readonly TacticalStyleTag[];
  styles: readonly EffectStyleTag[];
  isMember: (card: GundamCardPrint, sig: CardSignalScores) => boolean;
}

export const MECHANICAL_ENGINE_SPECS: readonly MechanicalEngineSpec[] = [
  {
    id: 'trash-sacrifice',
    label: 'Trash / Sacrifice Engine',
    matchingStrategies: ['Trash / Sacrifice'],
    styles: ['Trash Payoff', 'Trash Fuel', 'Self-Sacrifice', 'Death Trigger'],
    isMember: (card, sig) =>
      sig.effectStyles.some((s) =>
        s === 'Trash Payoff' || s === 'Trash Fuel' || s === 'Self-Sacrifice' || s === 'Death Trigger'
      ) ||
      (card.compiledEffect?.synergy.enables.includes('DEPLOY_FROM_TRASH') ?? false) ||
      (card.compiledEffect?.synergy.requires.includes('DEPLOY_FROM_TRASH') ?? false),
  },
  {
    id: 'self-damage',
    label: 'Self-Damage Engine',
    matchingStrategies: ['Trash / Sacrifice', 'Burn / Ping'],
    styles: ['Self-Damage', 'Direct Damage'],
    isMember: (card, sig) =>
      sig.effectStyles.includes('Self-Damage') ||
      (card.compiledEffect?.synergy.enables.includes('SELF_DAMAGE') ?? false) ||
      (card.compiledEffect?.synergy.requires.includes('SELF_DAMAGE') ?? false),
  },
  {
    id: 'direct-damage',
    label: 'Direct Damage / Ping Engine',
    matchingStrategies: ['Burn / Ping', 'Rush / Aggro'],
    styles: ['Direct Damage', 'Combat Keywords', 'AP Boost'],
    isMember: (_card, sig) => sig.hasPing || (sig.firepower >= 45 && sig.hasAttackTrigger),
  },
  {
    id: 'blocker-control',
    label: 'Blocker / Control Shell',
    matchingStrategies: ['Control / Attrition', 'Midrange / Value'],
    styles: [
      'Blocker & Ready',
      'Repair & Heal',
      'Enemy Destroy',
      'Bounce & Deck',
      'Rest & Disrupt',
      'AP Shrink',
      'Damage Shield',
    ],
    isMember: (card, sig) =>
      sig.hasBlocker ||
      sig.hasRepair ||
      sig.hasRemoval ||
      sig.hasRest ||
      sig.effectStyles.includes('Damage Shield') ||
      card.type === 'BASE',
  },
  {
    id: 'ramp-boss',
    label: 'Ramp / Big Unit Engine',
    matchingStrategies: ['Ramp / Big Unit', 'Midrange / Value'],
    styles: ['Ramp & Cost', 'Card Draw', 'Deck Search'],
    isMember: (card, sig) =>
      sig.hasRamp || (card.type === 'UNIT' && ((card.lv ?? 0) >= 6 || (card.cost ?? 0) >= 5)),
  },
  {
    id: 'rush-swarm',
    label: 'Low-Cost Rush Swarm',
    matchingStrategies: ['Rush / Aggro'],
    styles: ['Combat Mobility', 'Token & Deploy', 'AP Boost', 'Combat Keywords'],
    isMember: (card, sig) =>
      (card.type === 'UNIT' && (card.cost ?? 9) <= 2 && (card.lv ?? 9) <= 3) ||
      sig.hasBreach ||
      sig.hasFirstStrike ||
      sig.effectStyles.includes('Combat Mobility') ||
      sig.effectStyles.includes('Token & Deploy'),
  },
];

function preferredEngineQty(card: GundamCardPrint, maxCopies: number, role: PackageSeedPick['role']): number {
  if (role === 'ENABLER') return Math.min(4, maxCopies);
  if (card.type === 'BASE') return Math.min(2, maxCopies);
  if ((card.lv ?? 0) >= 6 || (card.cost ?? 0) >= 5) return Math.min(3, maxCopies);
  return Math.min(4, maxCopies);
}

/** Discovers non-Link mechanical engine Core Packages (Trash/Sacrifice, Self-Damage, Ping, Control, Ramp, Rush). */
export function discoverMechanicalPackages(
  pool: readonly GundamCardPrint[],
  impossibleNos: ReadonlySet<string>,
  blueprint: StrategyBlueprint,
  colorSet: CardColor[],
  signalMap: ReadonlyMap<string, CardSignalScores>,
  scoreMap: ReadonlyMap<string, number>,
  maxCopies: number
): CorePackage[] {
  const primaryStrategy = blueprint.styles[0] ?? DEFAULT_BLUEPRINT.styles[0];
  const clusters: CorePackage[] = [];

  for (const spec of MECHANICAL_ENGINE_SPECS) {
    const members = pool.filter((card) => {
      if (card.type === 'PILOT') return false;
      if (impossibleNos.has(card.cardNo)) return false;
      const sig = signalMap.get(card.cardNo);
      return sig ? spec.isMember(card, sig) : false;
    });
    if (members.length < 4) continue;

    const ranked = [...members].sort((a, b) => {
      const aNonLink = a.type === 'UNIT' && !a.link ? 8 : 0;
      const bNonLink = b.type === 'UNIT' && !b.link ? 8 : 0;
      const aSyn = (a.compiledEffect?.synergy.enables.length ?? 0) + (a.compiledEffect?.synergy.requires.length ?? 0);
      const bSyn = (b.compiledEffect?.synergy.enables.length ?? 0) + (b.compiledEffect?.synergy.requires.length ?? 0);
      return (
        (scoreMap.get(b.cardNo) ?? 0) +
          bNonLink +
          bSyn * 4 -
          ((scoreMap.get(a.cardNo) ?? 0) + aNonLink + aSyn * 4) ||
        a.cardNo.localeCompare(b.cardNo)
      );
    });

    const seedCards: PackageSeedPick[] = [];
    const seen = new Set<string>();
    for (const card of ranked) {
      if (seedCards.length >= 5) break;
      if (seen.has(card.cardNo)) continue;
      const primaries = (card.compiledEffect?.prerequisites ?? []).filter((p) => p.primaryClause);
      if (primaries.length > 0) {
        const enabler = members.find(
          (m) => m.cardNo !== card.cardNo && primaries.every((p) => matchesEffectPrerequisite(m, p, card))
        );
        if (!enabler) continue;
        if (!seen.has(enabler.cardNo)) {
          seen.add(enabler.cardNo);
          seedCards.push({ card: enabler, desiredQty: preferredEngineQty(enabler, maxCopies, 'ENABLER'), role: 'ENABLER' });
        }
      }
      seen.add(card.cardNo);
      seedCards.push({ card, desiredQty: preferredEngineQty(card, maxCopies, 'CORE'), role: 'CORE' });
    }
    if (seedCards.length < 3) continue;

    const avgFit = seedCards.reduce((s, p) => s + (scoreMap.get(p.card.cardNo) ?? 0), 0) / seedCards.length;
    const strategyMatch = spec.matchingStrategies.includes(primaryStrategy);
    const score = avgFit + (strategyMatch ? 26 : 4) + Math.min(14, members.length * 0.8);

    const traitCounts = new Map<string, number>();
    for (const pick of seedCards) {
      for (const tr of pick.card.traits) traitCounts.set(tr, (traitCounts.get(tr) ?? 0) + 1);
    }
    const focusTraits = [...traitCounts.entries()]
      .filter(([, cnt]) => cnt >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([tr]) => tr);

    clusters.push({
      id: `engine:${colorSet.join('-')}:${spec.id}`,
      label: spec.label,
      kind: 'MECHANICAL_ENGINE',
      colors: [...colorSet],
      focusTraits,
      engineTag: spec.id,
      seedCards,
      score,
    });
  }

  return clusters.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 3);
}
