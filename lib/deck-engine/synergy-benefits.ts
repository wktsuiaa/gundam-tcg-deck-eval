import type {
  DeckFlaw,
  GundamCardPrint,
  MergedSynergyPair,
  SynergyEdgeLayer,
  SynergyNodeIssueCue,
  SynergyPartnerBadge,
  SynergyVisualFamily,
} from '@/types/gundam';
import {
  getCommandPilotTimings,
  type CardPrerequisiteEvaluation,
  type SynergyNodeKey,
} from '@/lib/effect-parser';
import {
  getAbilities,
  getRefireTiming,
  shortCardName,
  summarizeCardClausePhrase,
  summarizePrereqBenefit,
  summarizeSacrificeBenefit,
  summarizeStepsPhrase,
} from './synergy-benefit-phrases';
import { flattenEffectSteps } from '@/lib/effect-parser';
import { getAbilitySteps } from '@/lib/cfg-parser';

export type RawPairSignalKind =
  | 'LINK_PAIR'
  | 'PAIRED_COMMAND_LOOP'
  | 'PAIR_FILTER'
  | 'SPECIAL_MOVE_ENGINE'
  | 'DEPLOY_FROM_TRASH'
  | 'SELF_DAMAGE'
  | 'COMPOSITE_PREREQ'
  | 'SELF_SACRIFICE_TRIGGER'
  | 'SELF_SACRIFICE_FODDER'
  | 'TRASH_COUNT_FUEL'
  | 'RESTED_ENEMY_TARGET'
  | 'DAMAGED_ENEMY_TARGET'
  | 'AP_REDUCTION'
  | 'AP_THRESHOLD_5'
  | 'RESOURCE_RAMP'
  | 'PLAYER_LV_UP'
  | 'FRIENDLY_BASE_SUPPORT'
  | 'BROAD_TRAIT_PREREQ'
  | 'DEFENSE_BASE';

export interface RawPairSignal {
  source: string;
  target: string;
  kind: RawPairSignalKind;
  layer: SynergyEdgeLayer;
  label?: string;
  channel?: SynergyNodeKey;
  actorCardNo?: string;
  matchedCardNo?: string;
}

export const BANNED_SYNERGY_JARGON: readonly string[] = [
  'enabler',
  'payoff',
  'hard engine',
  'shared engine',
  'merged pair',
  'layer isolation',
  'both roles',
  'cmd-pilot',
  'pod 1',
  'pod 2',
  'pod 3',
];

const KIND_PRIORITY: Record<RawPairSignalKind, number> = {
  PAIRED_COMMAND_LOOP: 100,
  LINK_PAIR: 95,
  PAIR_FILTER: 90,
  SPECIAL_MOVE_ENGINE: 85,
  DEPLOY_FROM_TRASH: 84,
  SELF_DAMAGE: 82,
  COMPOSITE_PREREQ: 80,
  SELF_SACRIFICE_TRIGGER: 70,
  SELF_SACRIFICE_FODDER: 68,
  RESTED_ENEMY_TARGET: 56,
  DAMAGED_ENEMY_TARGET: 56,
  AP_REDUCTION: 56,
  AP_THRESHOLD_5: 54,
  TRASH_COUNT_FUEL: 52,
  RESOURCE_RAMP: 50,
  PLAYER_LV_UP: 50,
  FRIENDLY_BASE_SUPPORT: 42,
  BROAD_TRAIT_PREREQ: 40,
  DEFENSE_BASE: 32,
};

const PRIMARY_AT_REST_KINDS = new Set<RawPairSignalKind>([
  'LINK_PAIR',
  'PAIRED_COMMAND_LOOP',
  'PAIR_FILTER',
  'SPECIAL_MOVE_ENGINE',
  'DEPLOY_FROM_TRASH',
  'SELF_DAMAGE',
  'COMPOSITE_PREREQ',
]);

const PRIMARY_ON_FOCUS_KINDS = new Set<RawPairSignalKind>([
  ...PRIMARY_AT_REST_KINDS,
  'SELF_SACRIFICE_TRIGGER',
  'SELF_SACRIFICE_FODDER',
]);

const LINK_FAMILY_KINDS = new Set<RawPairSignalKind>([
  'LINK_PAIR',
  'PAIRED_COMMAND_LOOP',
  'PAIR_FILTER',
]);

const COMBO_FAMILY_KINDS = new Set<RawPairSignalKind>([
  'SPECIAL_MOVE_ENGINE',
  'DEPLOY_FROM_TRASH',
  'SELF_DAMAGE',
  'COMPOSITE_PREREQ',
]);

function scrubJargon(text: string): string {
  return text
    .replace(/\bpayoffs?\b/gi, 'targets')
    .replace(/\benablers?\b/gi, 'helpers')
    .replace(/\bhard engine\b/gi, 'combo')
    .replace(/\bshared engine\b/gi, 'combo')
    .replace(/\bmerged pair\b/gi, 'card pair')
    .replace(/\blayer isolation\b/gi, 'focus view')
    .replace(/\bboth roles\b/gi, 'dual use')
    .replace(/\bcmd-pilot\b/gi, 'Command Pilot')
    .replace(/\bpod\s+[123]\b/gi, 'group')
    .replace(/\s+/g, ' ')
    .trim();
}

export function trimToMaxWords(text: string, max = 12): string {
  const cleaned = scrubJargon(text);
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Works directly with this card.';
  if (words.length <= max) return cleaned.endsWith('.') ? cleaned : `${cleaned}.`;
  return `${words.slice(0, max).join(' ').replace(/[,;:\s.]+$/, '')}.`;
}

export function getPlainCardRole(card: GundamCardPrint, isCmdPilot: boolean): string {
  if (isCmdPilot) return 'Command Pilot';
  switch (card.type) {
    case 'PILOT':
      return 'Pilot';
    case 'UNIT':
      return 'Unit';
    case 'BASE':
      return 'Base';
    case 'COMMAND':
      return 'Command';
    default:
      return card.type;
  }
}

function summarizeSingleSignal(
  signal: RawPairSignal,
  cardByNo: Map<string, GundamCardPrint>
): { text: string; bestLink: boolean } {
  const src = cardByNo.get(signal.source);
  const tgt = cardByNo.get(signal.target);

  switch (signal.kind) {
    case 'PAIRED_COMMAND_LOOP':
    case 'LINK_PAIR': {
      const cmdTimings = src
        ? getCommandPilotTimings(src, { abilities: src.compiledEffect?.abilities ?? [] })
        : new Set<'MAIN' | 'ACTION'>();
      const refireTiming = getRefireTiming(tgt);
      if (cmdTimings.size > 0 && refireTiming) {
        if (cmdTimings.has(refireTiming)) {
          const phrase = summarizeCardClausePhrase(src, [refireTiming]);
          return {
            text: phrase ? `Attacks now & re-casts: ${phrase}.` : `Attacks now & re-casts ${refireTiming}.`,
            bestLink: true,
          };
        }
        const tName = refireTiming === 'MAIN' ? 'Main' : 'Action';
        return { text: `Links to attack now (${tName} won't re-cast).`, bestLink: false };
      }
      const srcPhrase = summarizeCardClausePhrase(src, ['WHEN_LINKED', 'WHEN_PAIRED', 'DURING_LINK', 'DESTROYED']);
      const tgtPhrase = summarizeCardClausePhrase(tgt, ['WHEN_LINKED', 'DURING_LINK', 'ATTACK']);
      if (srcPhrase && tgtPhrase) return { text: `Attacks now; ${srcPhrase} & ${tgtPhrase}.`, bestLink: false };
      if (srcPhrase || tgtPhrase) return { text: `Attacks now; ${srcPhrase ?? tgtPhrase}.`, bestLink: false };
      const kwGrant = getAbilities(src).find(
        (ab) => ab.kind === 'CONTINUOUS_MODIFIER' && ab.modifier.type === 'GRANT_KEYWORD'
      );
      if (kwGrant && kwGrant.kind === 'CONTINUOUS_MODIFIER' && kwGrant.modifier.type === 'GRANT_KEYWORD') {
        return { text: `Attacks now; grants <${kwGrant.modifier.keyword.name}>.`, bestLink: false };
      }
      return { text: 'Links so this Unit can attack right away.', bestLink: false };
    }
    case 'PAIR_FILTER': {
      const phrase = summarizeCardClausePhrase(tgt, ['WHEN_PAIRED', 'DURING_PAIR']);
      const trait = src?.traits?.[0];
      return {
        text: phrase ? `Pairs to ${phrase}${trait ? ` (${trait})` : ''}.` : 'Pairs to activate bonus effect.',
        bestLink: false,
      };
    }
    case 'SPECIAL_MOVE_ENGINE': {
      const isDiscardCast = getAbilities(tgt).some((ab) =>
        flattenEffectSteps(getAbilitySteps(ab)).some(
          (s) => s.action === 'ACTIVATE_MAIN_EFFECT' && s.fromDiscard
        )
      );
      if (isDiscardCast) return { text: 'Discard when pairing to cast Main free.', bestLink: false };
      for (const ab of getAbilities(tgt)) {
        if (ab.kind === 'EFFECT_CLAUSE' && ab.triggerEvent?.kind === 'WHEN_ACTIVATE_COMMAND') {
          const phrase = summarizeStepsPhrase(ab.steps);
          if (phrase) {
            const text = /^[-+\d]/.test(phrase)
              ? `Casting this Command triggers ${phrase}.`
              : `Casting this Command ${phrase}.`;
            return { text, bestLink: false };
          }
        }
      }
      return { text: 'Casting this Command triggers bonus effect.', bestLink: false };
    }
    case 'DEPLOY_FROM_TRASH':
      return { text: `Deploys ${shortCardName(tgt?.name ?? 'card')} directly from trash.`, bestLink: false };
    case 'SELF_DAMAGE':
      return { text: 'Deals friendly damage to unlock effect.', bestLink: false };
    case 'COMPOSITE_PREREQ':
      return {
        text: summarizePrereqBenefit(
          cardByNo.get(signal.actorCardNo ?? signal.source),
          cardByNo.get(signal.matchedCardNo ?? signal.target),
          true
        ),
        bestLink: false,
      };
    case 'BROAD_TRAIT_PREREQ':
      return {
        text: summarizePrereqBenefit(
          cardByNo.get(signal.actorCardNo ?? signal.source),
          cardByNo.get(signal.matchedCardNo ?? signal.target),
          false
        ),
        bestLink: false,
      };
    case 'SELF_SACRIFICE_TRIGGER':
      return { text: summarizeSacrificeBenefit(src, tgt), bestLink: false };
    case 'SELF_SACRIFICE_FODDER':
      return { text: summarizeSacrificeBenefit(tgt, src), bestLink: false };
    case 'TRASH_COUNT_FUEL': {
      const mill = getAbilities(src)
        .flatMap((ab) => flattenEffectSteps(getAbilitySteps(ab)))
        .find((s) => s.action === 'MILL');
      if (mill && mill.action === 'MILL') return { text: `Mills top ${mill.count} cards to fill trash.`, bestLink: false };
      return { text: 'Discards or mills to fill trash.', bestLink: false };
    }
    case 'RESTED_ENEMY_TARGET':
      return { text: 'Rests an enemy for rested-target effect.', bestLink: false };
    case 'DAMAGED_ENEMY_TARGET':
      return { text: 'Damages an enemy for damaged-target bonus.', bestLink: false };
    case 'AP_REDUCTION':
      return { text: 'Lowers enemy AP into effect range.', bestLink: false };
    case 'AP_THRESHOLD_5': {
      if (src?.type === 'BASE') {
        const mod = getAbilities(src)
          .flatMap((ab) => flattenEffectSteps(getAbilitySteps(ab)))
          .find((s) => s.action === 'MODIFY_AP' && s.delta > 0);
        const delta = mod && mod.action === 'MODIFY_AP' ? mod.delta : 2;
        return { text: `Rests Base to grant +${delta} AP.`, bestLink: false };
      }
      return { text: 'Boosts AP toward 5+ AP bonus.', bestLink: false };
    }
    case 'RESOURCE_RAMP':
    case 'PLAYER_LV_UP':
      return { text: 'Adds Resources for higher-level plays.', bestLink: false };
    case 'FRIENDLY_BASE_SUPPORT':
    case 'DEFENSE_BASE': {
      const base = src?.type === 'BASE' ? src : tgt?.type === 'BASE' ? tgt : undefined;
      const other = base === src ? tgt : src;
      if (base && other) {
        const kws = other.compiledEffect?.keywords ?? [];
        const hasBlocker = kws.some((k) => k.name === 'Blocker');
        const hasRepair = kws.some((k) => k.name === 'Repair');
        if (hasBlocker || hasRepair) {
          return { text: `${hasBlocker ? 'Blocker' : 'Repair'} protects this Base from attacks.`, bestLink: false };
        }
        const baseMod = getAbilities(base)
          .flatMap((ab) => flattenEffectSteps(getAbilitySteps(ab)))
          .find((s) => s.action === 'MODIFY_AP' && s.delta > 0);
        if (baseMod && baseMod.action === 'MODIFY_AP') {
          return { text: `Rests Base to grant +${baseMod.delta} AP.`, bestLink: false };
        }
        return { text: 'Supports or protects this Base.', bestLink: false };
      }
      return { text: 'Reinforces this defensive shell.', bestLink: false };
    }
    default:
      return { text: 'Works directly with this card.', bestLink: false };
  }
}

export function summarizeMergedPair(
  pairId: string,
  signals: RawPairSignal[],
  cardByNo: Map<string, GundamCardPrint>
): MergedSynergyPair {
  const sorted = [...signals].sort((a, b) => KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind]);
  const evaluated = sorted.map((sig) => ({ sig, ...summarizeSingleSignal(sig, cardByNo) }));
  const bestItem = evaluated.find((x) => x.bestLink) ?? evaluated[0];
  const primaryKind = bestItem.sig.kind;
  const family: SynergyVisualFamily = LINK_FAMILY_KINDS.has(primaryKind)
    ? 'LINK'
    : COMBO_FAMILY_KINDS.has(primaryKind)
    ? 'COMBO'
    : 'SETUP';

  const bestLink = evaluated.some((x) => x.bestLink);
  const primaryAtRest = sorted.some((s) => PRIMARY_AT_REST_KINDS.has(s.kind));
  const primaryOnFocus = sorted.some((s) => PRIMARY_ON_FOCUS_KINDS.has(s.kind));
  const badge: SynergyPartnerBadge = bestLink
    ? 'Best link'
    : family === 'LINK'
    ? 'Links'
    : primaryOnFocus
    ? 'Combo'
    : 'Supports';

  return {
    id: pairId,
    source: bestItem.sig.source,
    target: bestItem.sig.target,
    family,
    badge,
    bestLink,
    primaryAtRest,
    primaryOnFocus,
    benefit: trimToMaxWords(bestItem.text, 12),
    reasons: [...new Set(evaluated.map((x) => scrubJargon(x.text)).filter(Boolean))],
    layers: [...new Set(sorted.map((s) => s.layer))],
    priority: KIND_PRIORITY[primaryKind],
  };
}

export function buildNodeIssueCue(
  card: GundamCardPrint,
  flaws: DeckFlaw[],
  prereqEval: CardPrerequisiteEvaluation | undefined
): SynergyNodeIssueCue | null {
  const nonLinkItems = (prereqEval?.items ?? []).filter((item) => item.prerequisite.kind !== 'LINK');
  const worstNonLink =
    nonLinkItems.find((i) => i.status === 'DEAD') ??
    nonLinkItems.find((i) => i.status === 'SHAKY');

  const flawTitles = flaws.map((f) => f.title);
  const errorFlaw = flaws.find((f) => f.severity === 'error');
  if (errorFlaw) {
    return {
      level: 'error',
      shortCue: errorFlaw.kind === 'ORPHAN_PILOT' ? 'No matching Unit' : errorFlaw.title,
      flawTitles,
      prereqStatus: worstNonLink?.status,
      prereqDisplayText: worstNonLink?.displayText,
    };
  }

  const unpairedFlaw = flaws.find((f) => f.kind === 'UNPAIRED_LINK_UNIT');
  if (unpairedFlaw) {
    const cleanLink = card.link ? card.link.replace(/[\[\]()]/g, '').replace(/\s+Trait$/i, '').trim() : '';
    return {
      level: 'warning',
      shortCue: cleanLink ? `Missing ${cleanLink}` : 'Missing Link Pilot',
      flawTitles,
      prereqStatus: worstNonLink?.status,
      prereqDisplayText: worstNonLink?.displayText,
    };
  }

  const unsupportedFlaw = flaws.find((f) => f.kind === 'UNSUPPORTED_PAYOFF');
  if (unsupportedFlaw) {
    const shortCue = worstNonLink
      ? worstNonLink.status === 'DEAD'
        ? '0% trigger odds'
        : `${Math.round(worstNonLink.hitPct)}% odds`
      : 'Low deck support';
    return {
      level: 'warning',
      shortCue,
      flawTitles,
      prereqStatus: worstNonLink?.status,
      prereqDisplayText: worstNonLink?.displayText,
    };
  }

  if (worstNonLink) {
    return {
      level: 'warning',
      shortCue:
        worstNonLink.status === 'DEAD'
          ? '0% trigger odds'
          : `${Math.round(worstNonLink.hitPct)}% odds`,
      flawTitles,
      prereqStatus: worstNonLink.status,
      prereqDisplayText: worstNonLink.displayText,
    };
  }

  const infoFlaw = flaws.find((f) => f.severity === 'info');
  if (infoFlaw) {
    return {
      level: 'info',
      shortCue: infoFlaw.kind === 'ISOLATED_TECH' ? 'No deck synergy' : infoFlaw.title,
      flawTitles,
    };
  }

  return null;
}
