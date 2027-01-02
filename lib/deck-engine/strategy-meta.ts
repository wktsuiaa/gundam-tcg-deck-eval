import type {
  DeckGenerationConstraints,
  EffectStyleFolder,
  EffectStyleTag,
  GundamCardPrint,
  HexagonAxes,
  StrategyBlueprint,
  TacticalStyleTag,
} from '@/types/gundam';
import { EFFECT_STYLE_RULES, type EffectStyleRole } from '@/lib/effect-parser';
import { isCommandPilot } from '@/lib/gundam-keywords';
import type { CardSignalScores } from './card-signals';
import {
  STRATEGY_PROFILE_RULES,
  type StrategyProfileSubRule,
} from './tactical-profile';

export interface HexagonAxisMeta {
  key: keyof HexagonAxes;
  label: string;
  shortLabel: string;
  targetPoints: number;
  description: string;
}

/** Single source of truth for Axis Set 2 names, display labels, and Formula C2 targets (ADR-0008). */
export const HEXAGON_AXIS_META: readonly HexagonAxisMeta[] = [
  {
    key: 'earlySpeed',
    label: 'Early Speed',
    shortLabel: 'Early Speed',
    targetPoints: 94,
    description: 'Turn 1–2 curve density, opening-hand odds, Combat Mobility, and Token & Deploy.',
  },
  {
    key: 'firepower',
    label: 'Firepower / Ping',
    shortLabel: 'Firepower',
    targetPoints: 112,
    description: 'Direct Damage, AP Boost, combat keywords, Attack triggers, and heavy-AP hitters.',
  },
  {
    key: 'defense',
    label: 'Defense / Survival',
    shortLabel: 'Defense',
    targetPoints: 92,
    description: 'High-HP bodies, Base cards, Blocker & Ready, Repair & Heal, and Damage Shield.',
  },
  {
    key: 'flow',
    label: 'Card & Resource Flow',
    shortLabel: 'Flow',
    targetPoints: 66,
    description: 'Card Draw, Deck Search, Trash Payoff, and Ramp & Cost acceleration.',
  },
  {
    key: 'synergy',
    label: 'Synergy / Teamwork',
    shortLabel: 'Synergy',
    targetPoints: 164,
    description: 'Pilot–Unit Links, Link Payoff, Pair Utility, shared Traits, and Setup combos.',
  },
  {
    key: 'control',
    label: 'Control / Disruption',
    shortLabel: 'Control',
    targetPoints: 64,
    description: 'Enemy Destroy, Bounce & Deck, Rest & Disrupt, AP Shrink, and Command flexibility.',
  },
];

export const AXIS_LABELS: Record<keyof HexagonAxes, string> = HEXAGON_AXIS_META.reduce(
  (acc, meta) => {
    acc[meta.key] = meta.label;
    return acc;
  },
  {} as Record<keyof HexagonAxes, string>
);

export const FORMULA_C2_TARGETS: Record<keyof HexagonAxes, number> = HEXAGON_AXIS_META.reduce(
  (acc, meta) => {
    acc[meta.key] = meta.targetPoints;
    return acc;
  },
  {} as Record<keyof HexagonAxes, number>
);

export interface StrategyCardFitRule {
  id: string;
  label: string;
  summary: string;
  bonus: number;
  predicate: (card: GundamCardPrint, sig: CardSignalScores) => boolean;
}

export interface StrategyStyleMeta {
  id: string;
  tag: TacticalStyleTag;
  description: string;
  targetHexagon: HexagonAxes;
  favoredEffectStyles: EffectStyleTag[];
  deckRatioTargets: {
    units: number;
    pilots: number;
    bases: number;
    minEarlyUnits: number;
  };
  cardFitRules: readonly StrategyCardFitRule[];
  deckProfileRules: readonly StrategyProfileSubRule[];
}

const hasAnyStyle = (sig: CardSignalScores, styles: readonly EffectStyleTag[]): boolean =>
  sig.effectStyles.some((s) => styles.includes(s));

/** Unified declarative rulebook covering all 7 Build Deck Strategies and Deck Tactical Profiles (ADR-0008). */
export const TACTICAL_STYLE_META: readonly StrategyStyleMeta[] = [
  {
    id: 'strategy:rush-aggro',
    tag: 'Rush / Aggro',
    description: 'Low-cost attackers, Combat Mobility, and efficient early swings pressure Shields before opponents stabilize.',
    targetHexagon: { earlySpeed: 90, firepower: 76, defense: 35, flow: 40, synergy: 52, control: 38 },
    favoredEffectStyles: ['Combat Mobility', 'Token & Deploy', 'AP Boost', 'Combat Keywords'],
    deckRatioTargets: { units: 30, pilots: 8, bases: 4, minEarlyUnits: 16 },
    cardFitRules: [
      {
        id: 'fit:rush:pressure',
        label: 'Applies Rush pressure',
        summary: 'Cheap Unit, Combat Keywords, Combat Mobility, or Token & Deploy accelerates early attacks.',
        bonus: 16,
        predicate: (c, sig) =>
          sig.hasBreach ||
          sig.hasFirstStrike ||
          (c.type === 'UNIT' && (c.cost ?? 2) <= 2) ||
          hasAnyStyle(sig, ['Combat Mobility', 'Token & Deploy']),
      },
    ],
    deckProfileRules: STRATEGY_PROFILE_RULES['Rush / Aggro'],
  },
  {
    id: 'strategy:midrange-value',
    tag: 'Midrange / Value',
    description: 'Blends curve efficiency, sturdy Unit bodies, Link threats, card flow, and flexible removal.',
    targetHexagon: { earlySpeed: 62, firepower: 65, defense: 65, flow: 68, synergy: 68, control: 60 },
    favoredEffectStyles: ['Card Draw', 'Deck Search', 'AP Boost', 'Pair Utility'],
    deckRatioTargets: { units: 26, pilots: 8, bases: 4, minEarlyUnits: 10 },
    cardFitRules: [
      {
        id: 'fit:midrange:flow',
        label: 'Feeds Midrange / Value card flow',
        summary: 'Draw or deck search smooths curve drops and keeps hands ahead in trades.',
        bonus: 16,
        predicate: (_c, sig) => sig.hasDraw || sig.hasSearch,
      },
    ],
    deckProfileRules: STRATEGY_PROFILE_RULES['Midrange / Value'],
  },
  {
    id: 'strategy:control-attrition',
    tag: 'Control / Attrition',
    description: 'Enemy removal, Rest & Disrupt, AP Shrink, and defensive walls grind opponents out of threats.',
    targetHexagon: { earlySpeed: 38, firepower: 45, defense: 82, flow: 68, synergy: 52, control: 90 },
    favoredEffectStyles: ['Enemy Destroy', 'Bounce & Deck', 'Rest & Disrupt', 'AP Shrink', 'Blocker & Ready', 'Repair & Heal', 'Damage Shield'],
    deckRatioTargets: { units: 24, pilots: 8, bases: 6, minEarlyUnits: 8 },
    cardFitRules: [
      {
        id: 'fit:control:shell',
        label: 'Fortifies Control / Attrition shell',
        summary: 'Commands, Bases, enemy-facing disruption, or protective defenses slow the game down.',
        bonus: 16,
        predicate: (c, sig) =>
          c.type === 'COMMAND' ||
          c.type === 'BASE' ||
          sig.hasRemoval ||
          sig.hasRest ||
          sig.hasRepair ||
          sig.hasBlocker ||
          hasAnyStyle(sig, ['Damage Shield']),
      },
    ],
    deckProfileRules: STRATEGY_PROFILE_RULES['Control / Attrition'],
  },
  {
    id: 'strategy:ramp-big-unit',
    tag: 'Ramp / Big Unit',
    description: 'Accelerates Resources and reduces costs to deploy Lv. 5–7 boss Units ahead of curve.',
    targetHexagon: { earlySpeed: 40, firepower: 78, defense: 65, flow: 80, synergy: 55, control: 50 },
    favoredEffectStyles: ['Ramp & Cost', 'Card Draw', 'Deck Search'],
    deckRatioTargets: { units: 26, pilots: 8, bases: 4, minEarlyUnits: 10 },
    cardFitRules: [
      {
        id: 'fit:ramp:payoff',
        label: 'Supports Ramp / Big Unit curve',
        summary: 'Accelerates Resources or serves as a high-cost boss payoff.',
        bonus: 16,
        predicate: (c, sig) => sig.hasRamp || (c.cost ?? 2) >= 5,
      },
    ],
    deckProfileRules: STRATEGY_PROFILE_RULES['Ramp / Big Unit'],
  },
  {
    id: 'strategy:link-synergy-combo',
    tag: 'Link / Synergy Combo',
    description: 'Maximizes Pilot–Unit Link pairs and hard engine triggers for immediate swing turns.',
    targetHexagon: { earlySpeed: 55, firepower: 65, defense: 55, flow: 60, synergy: 92, control: 50 },
    favoredEffectStyles: ['Link Payoff', 'Pair Utility'],
    deckRatioTargets: { units: 26, pilots: 10, bases: 4, minEarlyUnits: 10 },
    cardFitRules: [
      {
        id: 'fit:link:synergy',
        label: 'Triggers Link / Synergy payoffs',
        summary: 'Link Units, Pilots, Command Pilots, or Pair/Link payoff abilities.',
        bonus: 14,
        predicate: (c, sig) =>
          Boolean(c.link) || c.type === 'PILOT' || isCommandPilot(c) || sig.hasPairTrigger,
      },
    ],
    deckProfileRules: STRATEGY_PROFILE_RULES['Link / Synergy Combo'],
  },
  {
    id: 'strategy:burn-ping',
    tag: 'Burn / Ping',
    description: 'Direct Damage, Attack triggers, and combat keywords chip Units and Shields outside normal blocks.',
    targetHexagon: { earlySpeed: 55, firepower: 92, defense: 45, flow: 55, synergy: 55, control: 65 },
    favoredEffectStyles: ['Direct Damage', 'Combat Keywords', 'AP Boost'],
    deckRatioTargets: { units: 26, pilots: 8, bases: 4, minEarlyUnits: 10 },
    cardFitRules: [
      {
        id: 'fit:burn:ping',
        label: 'Adds Burn / Ping damage',
        summary: 'Deals direct effect damage or contributes strong Firepower / Ping output.',
        bonus: 16,
        predicate: (_c, sig) => sig.hasPing || sig.firepower >= 40,
      },
    ],
    deckProfileRules: STRATEGY_PROFILE_RULES['Burn / Ping'],
  },
  {
    id: 'strategy:trash-sacrifice',
    tag: 'Trash / Sacrifice',
    description: 'Feeds Trash Fuel, Self-Sacrifice, and Self-Damage engines to unlock Death Triggers and Trash Payoffs.',
    targetHexagon: { earlySpeed: 52, firepower: 68, defense: 45, flow: 76, synergy: 78, control: 65 },
    favoredEffectStyles: ['Trash Payoff', 'Trash Fuel', 'Self-Sacrifice', 'Death Trigger', 'Self-Damage'],
    deckRatioTargets: { units: 26, pilots: 8, bases: 4, minEarlyUnits: 10 },
    cardFitRules: [
      {
        id: 'fit:trash:engine',
        label: 'Drives Trash / Sacrifice engine',
        summary: 'Participates in Trash Fuel, Self-Sacrifice, Death Trigger, Self-Damage, or Trash Payoff loops.',
        bonus: 18,
        predicate: (_c, sig) =>
          hasAnyStyle(sig, ['Trash Payoff', 'Trash Fuel', 'Self-Sacrifice', 'Death Trigger', 'Self-Damage']),
      },
    ],
    deckProfileRules: STRATEGY_PROFILE_RULES['Trash / Sacrifice'],
  },
];

const STRATEGY_BY_TAG = new Map<TacticalStyleTag, StrategyStyleMeta>(
  TACTICAL_STYLE_META.map((m) => [m.tag, m])
);

export function getStrategyMeta(tag: TacticalStyleTag): StrategyStyleMeta {
  return STRATEGY_BY_TAG.get(tag) ?? TACTICAL_STYLE_META[1];
}

export function getStrategyTargetHexagon(tag: TacticalStyleTag): HexagonAxes {
  return { ...getStrategyMeta(tag).targetHexagon };
}

export interface EffectStyleMeta {
  tag: EffectStyleTag;
  label: string;
  folder: EffectStyleFolder;
  role: EffectStyleRole;
  description: string;
  primaryAxis: keyof HexagonAxes;
}

const FOLDER_PRIMARY_AXIS: Record<EffectStyleFolder, keyof HexagonAxes> = {
  'Offense & Combat': 'firepower',
  'Enemy Removal & Control': 'control',
  'Defense & Board': 'defense',
  'Cards, Trash & Resources': 'flow',
  'Pairing & Links': 'synergy',
  'Setup & Self-Cost': 'synergy',
};

export const EFFECT_STYLE_META: EffectStyleMeta[] = EFFECT_STYLE_RULES.map((rule) => ({
  tag: rule.output,
  label: rule.label,
  folder: rule.folder,
  role: rule.role,
  description: rule.summary,
  primaryAxis:
    rule.output === 'Combat Mobility' || rule.output === 'Token & Deploy'
      ? 'earlySpeed'
      : FOLDER_PRIMARY_AXIS[rule.folder],
}));

export const DEFAULT_CONSTRAINTS: DeckGenerationConstraints = {
  allowedPackageCodes: [],
  maxCopiesPerCard: 4,
  maxCost: null,
  maxLv: null,
  rarityCap: 'ALL',
  strictTraitLinkLock: false,
  ignoreBanList: false,
};

export function normalizeTraitFocus(raw?: string | string[] | null): string[] {
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (trimmed && !seen.has(trimmed.toLowerCase())) {
        seen.add(trimmed.toLowerCase());
        out.push(trimmed);
      }
    }
    return out;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? [trimmed] : [];
  }
  return [];
}

export function normalizeLockedSeeds(
  raw?: StrategyBlueprint['lockedSeeds'] | null
): NonNullable<StrategyBlueprint['lockedSeeds']> {
  if (!Array.isArray(raw)) return [];
  const byCardNo = new Map<string, { cardNo: string; printId: string; qty: number }>();
  for (const entry of raw) {
    if (!entry || typeof entry.cardNo !== 'string') continue;
    const cardNo = entry.cardNo.trim();
    const qty = typeof entry.qty === 'number' && Number.isFinite(entry.qty) ? Math.floor(entry.qty) : 0;
    if (!cardNo || qty <= 0) continue;
    const printId =
      typeof entry.printId === 'string' && entry.printId.trim() ? entry.printId.trim() : cardNo;
    const prev = byCardNo.get(cardNo);
    if (prev) {
      prev.qty += qty;
    } else {
      byCardNo.set(cardNo, { cardNo, printId, qty });
    }
  }
  return [...byCardNo.values()];
}

export const DEFAULT_BLUEPRINT: StrategyBlueprint = {
  colors: ['Blue', 'White'],
  styles: ['Link / Synergy Combo'],
  traitFocus: [],
  lockedSeeds: [],
  targetHexagon: getStrategyTargetHexagon('Link / Synergy Combo'),
  constraints: DEFAULT_CONSTRAINTS,
};

export const LEGACY_STRATEGY_MAP: Record<string, TacticalStyleTag> = {
  'Link-Strike': 'Link / Synergy Combo',
  'High-Liquidity Draw': 'Midrange / Value',
  'Repair Fortress': 'Control / Attrition',
  'Shield Breach': 'Rush / Aggro',
  'Wide Swarm': 'Rush / Aggro',
  'Command Control': 'Control / Attrition',
  'Resource Ramp': 'Ramp / Big Unit',
  'Balanced Midrange': 'Midrange / Value',
};

const AXIS_KEYS: readonly (keyof HexagonAxes)[] = [
  'earlySpeed',
  'firepower',
  'defense',
  'flow',
  'synergy',
  'control',
];

/** Clean-slate ADR-0008/0009 normalization: defaults lockedSeeds to [] and drops legacy keys without auto-mapping. */
export function normalizeBlueprint(raw?: Partial<StrategyBlueprint> | null): StrategyBlueprint {
  if (!raw) {
    return {
      ...DEFAULT_BLUEPRINT,
      colors: [...DEFAULT_BLUEPRINT.colors],
      styles: [...DEFAULT_BLUEPRINT.styles],
      traitFocus: [...DEFAULT_BLUEPRINT.traitFocus],
      lockedSeeds: [],
      targetHexagon: { ...DEFAULT_BLUEPRINT.targetHexagon },
      constraints: { ...DEFAULT_CONSTRAINTS, allowedPackageCodes: [] },
    };
  }
  const isStrategy = (t: string): t is TacticalStyleTag => STRATEGY_BY_TAG.has(t as TacticalStyleTag);
  const legacyPrimary = (raw as { primaryStyle?: string }).primaryStyle;

  const strategies = [...(Array.isArray(raw.styles) ? raw.styles : []), legacyPrimary ?? '']
    .map((t) => (isStrategy(t) ? t : LEGACY_STRATEGY_MAP[t]))
    .filter((t): t is TacticalStyleTag => Boolean(t));
  const resolvedStrategy = strategies[0] ?? DEFAULT_BLUEPRINT.styles[0];

  const baseTarget = getStrategyTargetHexagon(resolvedStrategy);
  const savedAxes = (raw.targetHexagon ?? {}) as Record<string, unknown>;
  for (const key of AXIS_KEYS) {
    const val = savedAxes[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      baseTarget[key] = Math.max(0, Math.min(100, val));
    }
  }

  return {
    colors: Array.isArray(raw.colors) ? raw.colors : [...DEFAULT_BLUEPRINT.colors],
    styles: [resolvedStrategy],
    traitFocus: normalizeTraitFocus((raw as { traitFocus?: string | string[] }).traitFocus),
    lockedSeeds: normalizeLockedSeeds(raw.lockedSeeds),
    targetHexagon: baseTarget,
    constraints: {
      ...DEFAULT_CONSTRAINTS,
      ...(raw.constraints ?? {}),
      ignoreBanList: Boolean(raw.constraints?.ignoreBanList),
    },
  };
}
