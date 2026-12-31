export type EffectStyleFolder =
  | 'Offense & Combat'
  | 'Enemy Removal & Control'
  | 'Defense & Board'
  | 'Cards, Trash & Resources'
  | 'Pairing & Links'
  | 'Setup & Self-Cost';

export type EffectStyleTag =
  // Offense & Combat
  | 'Direct Damage'
  | 'AP Boost'
  | 'Combat Keywords'
  | 'Combat Mobility'
  // Enemy Removal & Control (enemy targets only)
  | 'Enemy Destroy'
  | 'Bounce & Deck'
  | 'Rest & Disrupt'
  | 'AP Shrink'
  // Defense & Board
  | 'Blocker & Ready'
  | 'Repair & Heal'
  | 'Damage Shield'
  | 'Token & Deploy'
  // Cards, Trash & Resources
  | 'Card Draw'
  | 'Deck Search'
  | 'Trash Payoff'
  | 'Ramp & Cost'
  // Pairing & Links
  | 'Pair Utility'
  | 'Link Payoff'
  // Setup & Self-Cost
  | 'Trash Fuel'
  | 'Death Trigger'
  | 'Self-Damage'
  | 'Self-Sacrifice';
