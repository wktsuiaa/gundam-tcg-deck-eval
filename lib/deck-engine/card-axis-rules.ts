import type { EffectStyleTag, GundamCardPrint, HexagonAxes } from '@/types/gundam';

export interface CardAxisContext {
  card: GundamCardPrint;
  cost: number;
  lv: number;
  ap: number;
  hp: number;
  isPilotLike: boolean;
  styleSet: ReadonlySet<EffectStyleTag>;
  hasAttackTrigger: boolean;
}

export interface CardAxisRule {
  id: string;
  axis: keyof HexagonAxes;
  label: string;
  summary: string;
  weight: number;
  isEffectLocked: boolean;
  predicate: (ctx: CardAxisContext) => boolean;
}

const SETUP_ENGINE_STYLES: readonly EffectStyleTag[] = [
  'Trash Fuel',
  'Death Trigger',
  'Self-Damage',
  'Self-Sacrifice',
];

/** Single declarative rule table mapping Axis Set 2 card points from compiledEffect and printed stats (ADR-0008). */
export const CARD_AXIS_RULES: readonly CardAxisRule[] = [
  // Early Speed (Turn 1–2 curve, Combat Mobility, Token & Deploy; zero overlap with Firepower / Ping)
  {
    id: 'earlySpeed:unit-cost-1',
    axis: 'earlySpeed',
    label: 'Turn 1 Unit (Cost ≤ 1, Lv. ≤ 2)',
    summary: 'Deployable on Turn 1 for immediate opening board presence.',
    weight: 2.6,
    isEffectLocked: false,
    predicate: (ctx) => ctx.card.type === 'UNIT' && ctx.cost <= 1 && ctx.lv <= 2,
  },
  {
    id: 'earlySpeed:unit-cost-2',
    axis: 'earlySpeed',
    label: 'Turn 2 Unit (Cost 2, Lv. ≤ 3)',
    summary: 'Develops reliably on Turn 2 curve.',
    weight: 1.8,
    isEffectLocked: false,
    predicate: (ctx) => ctx.card.type === 'UNIT' && ctx.cost === 2 && ctx.lv <= 3,
  },
  {
    id: 'earlySpeed:unit-cost-2-late-lv',
    axis: 'earlySpeed',
    label: 'Cheap Higher-Lv. Unit (Cost ≤ 2)',
    summary: 'Low Resource cost once level prerequisite is reached.',
    weight: 1.2,
    isEffectLocked: false,
    predicate: (ctx) =>
      ctx.card.type === 'UNIT' &&
      ctx.cost <= 2 &&
      !(ctx.cost <= 1 && ctx.lv <= 2) &&
      !(ctx.cost === 2 && ctx.lv <= 3),
  },
  {
    id: 'earlySpeed:pilot-early',
    axis: 'earlySpeed',
    label: 'Early Pilot (Cost ≤ 1, Lv. ≤ 3)',
    summary: 'Low-cost Pilot or Command Pilot enabling early pairings.',
    weight: 0.5,
    isEffectLocked: false,
    predicate: (ctx) => ctx.isPilotLike && ctx.cost <= 1 && ctx.lv <= 3,
  },
  {
    id: 'earlySpeed:combat-mobility',
    axis: 'earlySpeed',
    label: 'Combat Mobility',
    summary: 'Readies attackers or accelerates tempo through extra swings.',
    weight: 1.8,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Combat Mobility'),
  },
  {
    id: 'earlySpeed:token-deploy',
    axis: 'earlySpeed',
    label: 'Token & Deploy',
    summary: 'Widens the board with tokens or extra Unit deployments.',
    weight: 1.5,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Token & Deploy'),
  },

  // Firepower / Ping (Direct Damage, AP Boost, combat keywords, Attack triggers, heavy AP)
  {
    id: 'firepower:direct-damage',
    axis: 'firepower',
    label: 'Direct Damage',
    summary: 'Deals non-combat effect damage to opposing Units or Shields.',
    weight: 2.8,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Direct Damage'),
  },
  {
    id: 'firepower:ap-boost',
    axis: 'firepower',
    label: 'AP Boost',
    summary: 'Pumps friendly AP to break through blockers and bases.',
    weight: 2.0,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('AP Boost'),
  },
  {
    id: 'firepower:combat-keywords',
    axis: 'firepower',
    label: 'Combat Keywords',
    summary: 'Carries or grants <Breach>, <First Strike>, <High-Maneuver>, or <Suppression>.',
    weight: 2.2,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Combat Keywords'),
  },
  {
    id: 'firepower:attack-trigger',
    axis: 'firepower',
    label: 'Attack Trigger',
    summary: 'Generates extra value each time this card declares an attack.',
    weight: 1.2,
    isEffectLocked: true,
    predicate: (ctx) => ctx.hasAttackTrigger,
  },
  {
    id: 'firepower:heavy-ap-unit',
    axis: 'firepower',
    label: 'Heavy AP Unit (AP ≥ 4)',
    summary: 'High base AP pressures Shields and trades up cleanly.',
    weight: 1.3,
    isEffectLocked: false,
    predicate: (ctx) => ctx.card.type === 'UNIT' && ctx.ap >= 4,
  },
  {
    id: 'firepower:boss-ap-unit',
    axis: 'firepower',
    label: 'Boss AP Unit (AP ≥ 5)',
    summary: 'Top-end AP stat line capable of closing games quickly.',
    weight: 0.7,
    isEffectLocked: false,
    predicate: (ctx) => ctx.card.type === 'UNIT' && ctx.ap >= 5,
  },
  {
    id: 'firepower:high-ap-pilot',
    axis: 'firepower',
    label: 'High-AP Pilot (AP ≥ 2)',
    summary: 'Grants strong AP spike when paired onto a Unit.',
    weight: 1.0,
    isEffectLocked: false,
    predicate: (ctx) => ctx.isPilotLike && ctx.ap >= 2,
  },

  // Defense / Survival (BASE cards, Blocker & Ready, Repair & Heal, Damage Shield, high HP)
  {
    id: 'defense:base-card',
    axis: 'defense',
    label: 'Base Card',
    summary: 'Absorbs incoming Shield attacks directly.',
    weight: 3.2,
    isEffectLocked: false,
    predicate: (ctx) => ctx.card.type === 'BASE',
  },
  {
    id: 'defense:blocker-ready',
    axis: 'defense',
    label: 'Blocker & Ready',
    summary: 'Intercepts attacks or readies defensive blockers.',
    weight: 2.5,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Blocker & Ready'),
  },
  {
    id: 'defense:repair-heal',
    axis: 'defense',
    label: 'Repair & Heal',
    summary: 'Recovers HP to survive sustained trades.',
    weight: 2.5,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Repair & Heal'),
  },
  {
    id: 'defense:damage-shield',
    axis: 'defense',
    label: 'Damage Shield',
    summary: 'Prevents, reduces, or redirects incoming damage.',
    weight: 2.0,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Damage Shield'),
  },
  {
    id: 'defense:high-hp-unit',
    axis: 'defense',
    label: 'Durable Unit (HP ≥ 5 or HP/Cost ≥ 1.5)',
    summary: 'High HP body resists removal and favorable combat trades.',
    weight: 1.1,
    isEffectLocked: false,
    predicate: (ctx) =>
      ctx.card.type === 'UNIT' && (ctx.hp >= 5 || (ctx.cost > 0 && ctx.hp / ctx.cost >= 1.5)),
  },
  {
    id: 'defense:high-hp-pilot',
    axis: 'defense',
    label: 'High-HP Pilot (HP ≥ 2)',
    summary: 'Grants strong HP buffer when paired onto a Unit.',
    weight: 1.0,
    isEffectLocked: false,
    predicate: (ctx) => ctx.isPilotLike && ctx.hp >= 2,
  },

  // Card & Resource Flow (zero <Support> credit per ADR-0008)
  {
    id: 'flow:card-draw',
    axis: 'flow',
    label: 'Card Draw',
    summary: 'Replenishes hand size to avoid running out of plays.',
    weight: 3.0,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Card Draw'),
  },
  {
    id: 'flow:deck-search',
    axis: 'flow',
    label: 'Deck Search',
    summary: 'Filters or tutors needed cards from the top of the deck.',
    weight: 2.6,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Deck Search'),
  },
  {
    id: 'flow:trash-payoff',
    axis: 'flow',
    label: 'Trash Payoff',
    summary: 'Recovers cards or generates value from the Trash.',
    weight: 2.2,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Trash Payoff'),
  },
  {
    id: 'flow:ramp-cost',
    axis: 'flow',
    label: 'Ramp & Cost',
    summary: 'Accelerates Resources, readies Resources, or lowers card costs.',
    weight: 2.6,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Ramp & Cost'),
  },

  // Synergy / Teamwork (Link Payoff, Pair Utility, Pilot/Link Unit presence, Setup engines)
  {
    id: 'synergy:link-payoff',
    axis: 'synergy',
    label: 'Link Payoff',
    summary: 'Unlocks bonus abilities when paired with a matching Link partner.',
    weight: 2.2,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Link Payoff'),
  },
  {
    id: 'synergy:pair-utility',
    axis: 'synergy',
    label: 'Pair Utility',
    summary: 'Triggers value when paired with any Pilot or Command Pilot.',
    weight: 1.8,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Pair Utility'),
  },
  {
    id: 'synergy:pilot-card',
    axis: 'synergy',
    label: 'Pilot / Command Pilot',
    summary: 'Pairs onto Units to elevate stats and unlock Link abilities.',
    weight: 1.4,
    isEffectLocked: false,
    predicate: (ctx) => ctx.isPilotLike,
  },
  {
    id: 'synergy:link-unit',
    axis: 'synergy',
    label: 'Link-Capable Unit',
    summary: 'Carries a Link Requirement that enables immediate paired swings.',
    weight: 1.0,
    isEffectLocked: false,
    predicate: (ctx) => ctx.card.type === 'UNIT' && Boolean(ctx.card.link),
  },
  {
    id: 'synergy:setup-engine',
    axis: 'synergy',
    label: 'Setup / Self-Cost Engine',
    summary: 'Feeds Trash Fuel, Death Trigger, Self-Damage, or Self-Sacrifice engines.',
    weight: 1.5,
    isEffectLocked: true,
    predicate: (ctx) => SETUP_ENGINE_STYLES.some((style) => ctx.styleSet.has(style)),
  },

  // Control / Disruption (enemy-facing styles plus Commands; zero double-counting, zero Direct Damage bleed)
  {
    id: 'control:enemy-destroy',
    axis: 'control',
    label: 'Enemy Destroy',
    summary: 'Directly destroys opposing Units or permanents.',
    weight: 3.0,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Enemy Destroy'),
  },
  {
    id: 'control:bounce-deck',
    axis: 'control',
    label: 'Bounce & Deck',
    summary: 'Returns enemy cards to hand or deck.',
    weight: 2.6,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Bounce & Deck'),
  },
  {
    id: 'control:rest-disrupt',
    axis: 'control',
    label: 'Rest & Disrupt',
    summary: 'Rests, freezes, or restricts opposing Units.',
    weight: 2.4,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('Rest & Disrupt'),
  },
  {
    id: 'control:ap-shrink',
    axis: 'control',
    label: 'AP Shrink',
    summary: 'Reduces opposing AP to disrupt combat math and set up trades.',
    weight: 2.2,
    isEffectLocked: true,
    predicate: (ctx) => ctx.styleSet.has('AP Shrink'),
  },
  {
    id: 'control:command-card',
    axis: 'control',
    label: 'Command Card',
    summary: 'Provides reactive or tactical spell flexibility.',
    weight: 1.2,
    isEffectLocked: false,
    predicate: (ctx) => ctx.card.type === 'COMMAND',
  },
];
