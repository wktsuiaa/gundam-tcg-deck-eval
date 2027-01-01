import type { EffectStyleTag, HexagonAxes, PacingTier, TacticalStyleTag } from '@/types/gundam';
import type { DeclarativeRule, RuleHit } from '@/lib/effect-parser';

export interface DeckProfileContext {
  hexagon: HexagonAxes;
  totalQty: number;
  avgCost: number;
  avgLv: number;
  earlyUnitCopies: number;
  highLvUnitCopies: number;
  linkCoveragePct: number;
  linkedUnitCopies: number;
  attackTriggerCopies: number;
  tier1SynergyEdges: number;
  trashSacSynergyEdges: number;
  styleReliableCopies: Partial<Record<EffectStyleTag, number>>;
  styleRawCopies: Partial<Record<EffectStyleTag, number>>;
}

export interface StrategyProfileSubRule {
  id: string;
  label: string;
  summary: string;
  weight: number;
  score: (ctx: DeckProfileContext) => number;
  detail?: (ctx: DeckProfileContext) => string;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const rel = (ctx: DeckProfileContext, style: EffectStyleTag): number =>
  ctx.styleReliableCopies[style] ?? 0;
const raw = (ctx: DeckProfileContext, style: EffectStyleTag): number =>
  ctx.styleRawCopies[style] ?? 0;
const earlyRatio = (ctx: DeckProfileContext): number =>
  ctx.earlyUnitCopies / Math.max(1, ctx.totalQty);

/** Declarative priority list for auto-computed Pacing tiers (ADR-0008). */
export const PACING_RULES: readonly DeclarativeRule<DeckProfileContext, PacingTier>[] = [
  {
    id: 'pacing:ramp-late-boss',
    output: 'Ramp / Late Boss',
    label: 'Ramp / Late Boss',
    summary: 'Reliable Resource acceleration (6+ copies) paired with high-level boss payoffs or elevated curve.',
    threshold: 6,
    predicate: (ctx) =>
      rel(ctx, 'Ramp & Cost') >= 6 && (ctx.highLvUnitCopies >= 6 || ctx.avgLv >= 3.3),
  },
  {
    id: 'pacing:fast-early-rush',
    output: 'Fast / Early Rush',
    label: 'Fast / Early Rush',
    summary: 'High Early Speed, low average cost, and strong early Unit density for Turns 1–2.',
    threshold: 66,
    predicate: (ctx) =>
      (ctx.hexagon.earlySpeed >= 66 &&
        ctx.avgCost <= 2.15 &&
        earlyRatio(ctx) >= 0.34 &&
        ctx.hexagon.firepower >= 52) ||
      (ctx.hexagon.earlySpeed >= 78 && ctx.avgCost <= 2.1),
  },
  {
    id: 'pacing:late-game-control',
    output: 'Late-Game Control',
    label: 'Late-Game Control',
    summary: 'Slower curve backed by Defense / Survival and Control / Disruption tools.',
    threshold: 58,
    predicate: (ctx) =>
      (ctx.hexagon.defense >= 58 && ctx.hexagon.control >= 52 && ctx.hexagon.earlySpeed < 62) ||
      (ctx.avgCost >= 2.35 &&
        ctx.hexagon.earlySpeed < 58 &&
        (ctx.hexagon.defense >= 45 || ctx.hexagon.control >= 45)) ||
      (ctx.avgLv >= 4.0 &&
        ctx.hexagon.earlySpeed < 54 &&
        (ctx.hexagon.defense >= 45 || ctx.hexagon.control >= 45)),
  },
  {
    id: 'pacing:midrange',
    output: 'Midrange',
    label: 'Midrange',
    summary: 'Balanced curve paced across midgame turns without extreme ramp, rush, or stall tilt.',
    predicate: () => true,
  },
];

function computeBalanceScore(hex: HexagonAxes): number {
  const vals = [hex.earlySpeed, hex.firepower, hex.defense, hex.flow, hex.synergy, hex.control];
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length;
  const std = Math.sqrt(variance);
  return clamp01(1 - std / 32) * clamp01(mean / 62);
}

/** Declarative 0–100% Deck Tactical Profile sub-rules keyed by the 7 unified Build Deck Strategies. */
export const STRATEGY_PROFILE_RULES: Record<TacticalStyleTag, readonly StrategyProfileSubRule[]> = {
  'Rush / Aggro': [
    {
      id: 'profile:rush:early-speed',
      label: 'Early Speed',
      summary: 'High Early Speed score drives Turn 1–2 pressure.',
      weight: 40,
      score: (ctx) => clamp01(ctx.hexagon.earlySpeed / 86),
      detail: (ctx) => `${ctx.hexagon.earlySpeed}/86`,
    },
    {
      id: 'profile:rush:early-unit-ratio',
      label: 'Early Unit Density',
      summary: 'Strong share of Cost ≤ 2, Lv. ≤ 3 Units at a low average cost.',
      weight: 25,
      score: (ctx) =>
        clamp01(earlyRatio(ctx) / 0.44) * (ctx.avgCost <= 2.15 ? 1 : 0.6),
      detail: (ctx) => `${ctx.earlyUnitCopies} units, avg cost ${ctx.avgCost}`,
    },
    {
      id: 'profile:rush:firepower',
      label: 'Firepower / Ping',
      summary: 'Converts early board presence into Shield damage.',
      weight: 25,
      score: (ctx) => clamp01(ctx.hexagon.firepower / 84),
      detail: (ctx) => `${ctx.hexagon.firepower}/84`,
    },
    {
      id: 'profile:rush:tempo-styles',
      label: 'Aggressive Effect Styles',
      summary: 'Combines Combat Mobility, Token & Deploy, AP Boost, and Combat Keywords.',
      weight: 10,
      score: (ctx) =>
        clamp01(
          (rel(ctx, 'Combat Mobility') +
            rel(ctx, 'Token & Deploy') +
            rel(ctx, 'AP Boost') +
            rel(ctx, 'Combat Keywords')) /
            20
        ),
    },
  ],
  'Burn / Ping': [
    {
      id: 'profile:burn:direct-damage',
      label: 'Direct Damage Density',
      summary: 'Reliable copies dealing non-combat effect damage.',
      weight: 45,
      score: (ctx) => clamp01(rel(ctx, 'Direct Damage') / 20),
      detail: (ctx) => `${rel(ctx, 'Direct Damage').toFixed(1)}/20`,
    },
    {
      id: 'profile:burn:firepower',
      label: 'Firepower / Ping',
      summary: 'Overall Firepower / Ping strength across effects and stats.',
      weight: 30,
      score: (ctx) => clamp01(ctx.hexagon.firepower / 88),
      detail: (ctx) => `${ctx.hexagon.firepower}/88`,
    },
    {
      id: 'profile:burn:attack-pressure',
      label: 'Attack Triggers & Combat Keywords',
      summary: 'Attack-phase triggers and evasive keywords chip past blockers.',
      weight: 15,
      score: (ctx) => clamp01((ctx.attackTriggerCopies + rel(ctx, 'Combat Keywords')) / 16),
    },
    {
      id: 'profile:burn:control',
      label: 'Control Support',
      summary: 'Removes or shrinks blockers to keep damage flowing.',
      weight: 10,
      score: (ctx) => clamp01(ctx.hexagon.control / 70),
    },
  ],
  'Control / Attrition': [
    {
      id: 'profile:control:disruption',
      label: 'Control / Disruption',
      summary: 'Enemy removal, bounce, rest, and AP reduction density.',
      weight: 40,
      score: (ctx) => clamp01(ctx.hexagon.control / 82),
      detail: (ctx) => `${ctx.hexagon.control}/82`,
    },
    {
      id: 'profile:control:defense',
      label: 'Defense / Survival',
      summary: 'Blockers, Bases, healing, and damage shields stall aggressive decks.',
      weight: 35,
      score: (ctx) => clamp01(ctx.hexagon.defense / 82),
      detail: (ctx) => `${ctx.hexagon.defense}/82`,
    },
    {
      id: 'profile:control:flow',
      label: 'Card & Resource Flow',
      summary: 'Maintains card advantage through long attrition games.',
      weight: 15,
      score: (ctx) => clamp01(ctx.hexagon.flow / 68),
    },
    {
      id: 'profile:control:tool-diversity',
      label: 'Control & Defense Effect Styles',
      summary: 'Volume of reliable removal, rest, blocker, shield, and repair cards.',
      weight: 10,
      score: (ctx) =>
        clamp01(
          (rel(ctx, 'Enemy Destroy') +
            rel(ctx, 'Bounce & Deck') +
            rel(ctx, 'Rest & Disrupt') +
            rel(ctx, 'AP Shrink') +
            rel(ctx, 'Blocker & Ready') +
            rel(ctx, 'Damage Shield') +
            rel(ctx, 'Repair & Heal')) /
            24
        ),
    },
  ],
  'Ramp / Big Unit': [
    {
      id: 'profile:ramp:ramp-copies',
      label: 'Reliable Ramp & Cost Copies',
      summary: 'Cards that accelerate Resources or reduce deployment costs.',
      weight: 55,
      score: (ctx) => clamp01(rel(ctx, 'Ramp & Cost') / 8),
      detail: (ctx) => `${rel(ctx, 'Ramp & Cost').toFixed(1)}/8`,
    },
    {
      id: 'profile:ramp:top-end',
      label: 'High-Level Payoff Units',
      summary: 'Lv. 5+ or Cost 4+ Units capitalized by Resource acceleration.',
      weight: 25,
      score: (ctx) => (rel(ctx, 'Ramp & Cost') > 0 ? clamp01(ctx.highLvUnitCopies / 14) : 0),
      detail: (ctx) => `${ctx.highLvUnitCopies}/14`,
    },
    {
      id: 'profile:ramp:flow',
      label: 'Card & Resource Flow',
      summary: 'Card flow helps bridge early turns into boss deployments.',
      weight: 10,
      score: (ctx) => clamp01(ctx.hexagon.flow / 70),
    },
    {
      id: 'profile:ramp:payoff-stats',
      label: 'Boss Impact (Firepower or Defense)',
      summary: 'Top-end threats dominate through AP firepower or sturdy walls.',
      weight: 10,
      score: (ctx) => clamp01(Math.max(ctx.hexagon.firepower, ctx.hexagon.defense) / 76),
    },
  ],
  'Link / Synergy Combo': [
    {
      id: 'profile:link:synergy-axis',
      label: 'Synergy / Teamwork',
      summary: 'Overall Synergy / Teamwork axis strength.',
      weight: 35,
      score: (ctx) => clamp01(ctx.hexagon.synergy / 86),
      detail: (ctx) => `${ctx.hexagon.synergy}/86`,
    },
    {
      id: 'profile:link:coverage',
      label: 'Link Coverage & Volume',
      summary: 'Percentage and count of Link Units paired with matching Pilots.',
      weight: 30,
      score: (ctx) =>
        clamp01((ctx.linkCoveragePct / 100) * Math.min(1, ctx.linkedUnitCopies / 14)),
      detail: (ctx) => `${ctx.linkCoveragePct}% (${ctx.linkedUnitCopies} linked)`,
    },
    {
      id: 'profile:link:effect-styles',
      label: 'Link Payoff & Pair Utility',
      summary: 'Cards that fire bonus abilities when linked or paired.',
      weight: 20,
      score: (ctx) => clamp01((rel(ctx, 'Link Payoff') + rel(ctx, 'Pair Utility')) / 20),
    },
    {
      id: 'profile:link:tier1-edges',
      label: 'Tier 1 Card Synergy Connections',
      summary: 'Direct Link pairs, paired Command loops, hard engines, and composite filters.',
      weight: 15,
      score: (ctx) => clamp01(ctx.tier1SynergyEdges / 10),
      detail: (ctx) => `${ctx.tier1SynergyEdges}/10`,
    },
  ],
  'Trash / Sacrifice': [
    {
      id: 'profile:trash:payoffs',
      label: 'Trash Payoff & Death Triggers',
      summary: 'Reliable payoffs rewarding cards entering or sitting in Trash.',
      weight: 35,
      score: (ctx) => clamp01((rel(ctx, 'Trash Payoff') + rel(ctx, 'Death Trigger')) / 18),
    },
    {
      id: 'profile:trash:enablers',
      label: 'Trash Fuel, Sacrifice & Self-Damage',
      summary: 'Setup engines that fill Trash, sacrifice friendly fodder, or trigger self-damage.',
      weight: 35,
      score: (ctx) =>
        clamp01(
          (raw(ctx, 'Trash Fuel') +
            raw(ctx, 'Self-Sacrifice') * 2.2 +
            raw(ctx, 'Self-Damage') * 0.6) /
            16
        ),
    },
    {
      id: 'profile:trash:synergy-edges',
      label: 'Verified Trash / Sacrifice Chains',
      summary: 'Tier 1 and Tier 2 Card Synergy edges across Trash, Sacrifice, and Self-Damage channels.',
      weight: 15,
      score: (ctx) => clamp01(ctx.trashSacSynergyEdges / 6),
      detail: (ctx) => `${ctx.trashSacSynergyEdges}/6`,
    },
    {
      id: 'profile:trash:flow-synergy',
      label: 'Flow & Teamwork Support',
      summary: 'Combines Card & Resource Flow with Synergy / Teamwork.',
      weight: 15,
      score: (ctx) => clamp01((ctx.hexagon.flow + ctx.hexagon.synergy) / 155),
    },
  ],
  'Midrange / Value': [
    {
      id: 'profile:midrange:balance',
      label: 'Balanced 6-Axis Profile',
      summary: 'Avoids extreme weak corners while maintaining solid overall power.',
      weight: 40,
      score: (ctx) => computeBalanceScore(ctx.hexagon),
    },
    {
      id: 'profile:midrange:flow',
      label: 'Card & Resource Flow',
      summary: 'Consistent draw, search, and resource access sustain value trades.',
      weight: 25,
      score: (ctx) => clamp01(ctx.hexagon.flow / 72),
    },
    {
      id: 'profile:midrange:curve',
      label: 'Midrange Cost Curve',
      summary: 'Average cost anchored cleanly near 2.05 Resources.',
      weight: 20,
      score: (ctx) => clamp01(1 - Math.abs(ctx.avgCost - 2.05) / 0.7),
      detail: (ctx) => `avg cost ${ctx.avgCost}`,
    },
    {
      id: 'profile:midrange:core-trio',
      label: 'Firepower, Defense & Teamwork',
      summary: 'Well-rounded threat quality across combat, survival, and links.',
      weight: 15,
      score: (ctx) =>
        clamp01((ctx.hexagon.firepower + ctx.hexagon.defense + ctx.hexagon.synergy) / 210),
    },
  ],
};

export function evaluatePacingRules(ctx: DeckProfileContext): {
  pacing: PacingTier;
  pacingHits: RuleHit[];
} {
  const matched = PACING_RULES.find((r) => r.predicate(ctx)) ?? PACING_RULES[PACING_RULES.length - 1];
  return {
    pacing: matched.output,
    pacingHits: [
      {
        ruleId: matched.id,
        label: matched.label,
        summary: matched.summary,
        threshold: matched.threshold,
        detail: `earlySpeed=${ctx.hexagon.earlySpeed}, avgCost=${ctx.avgCost}, avgLv=${ctx.avgLv}, ramp=${rel(ctx, 'Ramp & Cost').toFixed(1)}`,
      },
    ],
  };
}
