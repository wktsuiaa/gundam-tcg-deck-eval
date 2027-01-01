import type { HexagonAxes } from '@/types/gundam';
import { hypergeometricHitProbability } from '@/lib/effect-parser';

export interface TeamBonusContext {
  population: number;
  earlyUnitCopies: number;
  linkCoveragePct: number;
  topTraitShare: number;
  tier1Count: number;
  tier2Count: number;
}

export interface TeamBonusRule {
  id: string;
  axis: keyof HexagonAxes;
  label: string;
  summary: string;
  compute: (ctx: TeamBonusContext) => { points: number; detail: string };
}

/** Named deck-level Team Bonuses added on top of reliability-scaled card points (ADR-0008). */
export const HEXAGON_TEAM_BONUS_RULES: readonly TeamBonusRule[] = [
  {
    id: 'team:earlySpeed:opening-hand',
    axis: 'earlySpeed',
    label: 'Turn 1 Opening Hand Odds',
    summary: 'Bonus scaled by probability of seeing at least 1 Cost ≤ 2 (Lv. ≤ 3) Unit in opening 5 cards.',
    compute: (ctx) => {
      const prob = hypergeometricHitProbability(ctx.population, ctx.earlyUnitCopies, 5, 1);
      return {
        points: prob * 10,
        detail: `${Math.round(prob * 100)}% chance in opening 5 (${ctx.earlyUnitCopies} early Units)`,
      };
    },
  },
  {
    id: 'team:earlySpeed:turn2-double',
    axis: 'earlySpeed',
    label: 'Turn 2 Double-Drop Odds',
    summary: 'Bonus scaled by probability of seeing at least 2 Cost ≤ 2 (Lv. ≤ 3) Units by Turn 2.',
    compute: (ctx) => {
      const prob = hypergeometricHitProbability(ctx.population, ctx.earlyUnitCopies, 6, 2);
      return {
        points: prob * 10,
        detail: `${Math.round(prob * 100)}% chance of 2+ in 6 cards`,
      };
    },
  },
  {
    id: 'team:synergy:link-coverage',
    axis: 'synergy',
    label: 'Link Coverage Bonus',
    summary: 'Rewards matching Pilots or Command Pilots covering your Link Units.',
    compute: (ctx) => ({
      points: (ctx.linkCoveragePct / 100) * 20,
      detail: `${ctx.linkCoveragePct}% of Link Units matched`,
    }),
  },
  {
    id: 'team:synergy:top-trait-share',
    axis: 'synergy',
    label: 'Top Trait Concentration',
    summary: 'Rewards cohesive decks sharing a primary Trait cluster (up to 65% deck share).',
    compute: (ctx) => {
      const pct = Math.round(ctx.topTraitShare * 100);
      return {
        points: Math.min(1, ctx.topTraitShare / 0.65) * 14,
        detail: `${pct}% share on top Trait`,
      };
    },
  },
  {
    id: 'team:synergy:verified-synergy',
    axis: 'synergy',
    label: 'Verified Card Synergy Links',
    summary: 'Rewards Tier 1 direct links/engines and Tier 2 verified Setup-to-Payoff chains.',
    compute: (ctx) => ({
      points: Math.min(14, ctx.tier1Count * 1.2 + ctx.tier2Count * 0.35),
      detail: `${ctx.tier1Count} Tier 1 · ${ctx.tier2Count} Tier 2 links`,
    }),
  },
];

export function axisSummaryForScore(key: keyof HexagonAxes, score: number): string {
  const high = score >= 70;
  const mid = score >= 45;
  switch (key) {
    case 'earlySpeed':
      return high
        ? 'Fast Turn 1–2 deployment curve with consistent opening pressure.'
        : mid
        ? 'Steady early-game curve with moderate opening presence.'
        : 'Slow start; relies on stabilizing or ramping into midgame.';
    case 'firepower':
      return high
        ? 'Heavy direct damage, combat keywords, and high-AP threats close games fast.'
        : mid
        ? 'Balanced combat threats with selective AP boosts or effect damage.'
        : 'Modest damage output; wins through attrition, walls, or tempo.';
    case 'defense':
      return high
        ? 'Fortified defensive shell capable of absorbing sustained attacks.'
        : mid
        ? 'Adequate defensive tools for trading efficiently.'
        : 'Vulnerable to wide rushes without blockers, bases, or healing.';
    case 'flow':
      return high
        ? 'Strong draw, search, Trash recovery, or Resource acceleration keeps plays flowing.'
        : mid
        ? 'Moderate card and Resource flow to find key pieces.'
        : 'Low draw or ramp velocity; vulnerable to running out of options late.';
    case 'synergy':
      return high
        ? 'Tightly woven Pilot–Unit Links, Trait focus, and verified engine pairings.'
        : mid
        ? 'Solid core pairings with room for tighter synergy alignment.'
        : 'Low Link and engine alignment; cards operate mostly individually.';
    case 'control':
      return high
        ? 'Heavy interactive toolkit that removes, rests, or shrinks opposing threats.'
        : mid
        ? 'Selective removal, disruption, and tactical Commands.'
        : 'Minimal opponent interaction; races instead of controlling.';
  }
}
