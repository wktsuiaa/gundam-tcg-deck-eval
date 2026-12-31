import type { CardColor } from '@/types/gundam';
import { getAbilitySteps } from '../cfg-parser.ts';
import {
  type MinimalCardLike,
  cardHasKeywordAst,
  doesPilotLinkUnitAst,
  extractPilotNamesAst,
  flattenEffectSteps,
  getCommandPilotTimings,
  isCommandPilotAst,
  resolveParsedAst,
} from './ast-walk.ts';
import type { KeywordName, TargetCardType, TargetSelector } from './types.ts';

export type PrerequisiteCardType = 'UNIT' | 'PILOT' | 'BASE' | 'COMMAND';
export type PrerequisiteZone = 'DECK' | 'HAND' | 'TRASH' | 'BATTLE_AREA';

export interface TeammateFilterSpec {
  cardType?: PrerequisiteCardType;
  cardTypes?: PrerequisiteCardType[];
  traits?: string[];
  color?: CardColor;
  notColor?: CardColor;
  names?: string[];
  lvMin?: number;
  lvMax?: number;
  keyword?: KeywordName;
  excludeKeyword?: KeywordName;
  zone?: PrerequisiteZone;
}

export type HardEngineRequirement =
  | 'DEPLOY_FROM_TRASH'
  | 'SELF_DAMAGE'
  | 'SELF_SACRIFICE'
  | 'PAIRED_COMMAND_MAIN'
  | 'PAIRED_COMMAND_ACTION';

export type EffectPrerequisite =
  | {
      kind: 'TEAMMATE_FILTER';
      filter?: TeammateFilterSpec;
      anyOf?: TeammateFilterSpec[];
      drawWindow: number;
      minHits: number;
      primaryClause: boolean;
    }
  | {
      kind: 'LINK';
      cardType: 'PILOT' | 'UNIT';
      names?: string[];
      traits?: string[];
      drawWindow: number;
      minHits: number;
      primaryClause: false;
    }
  | {
      kind: 'ENGINE';
      engine: HardEngineRequirement;
      drawWindow: number;
      minHits: number;
      primaryClause: boolean;
    };

export const DEFAULT_TURN4_DRAW_WINDOW = 9;

export const HARD_ENGINE_LABELS: Record<HardEngineRequirement, string> = {
  DEPLOY_FROM_TRASH: 'Deploy from Trash enabler',
  SELF_DAMAGE: 'Self-Damage enabler',
  SELF_SACRIFICE: 'Self-Sacrifice enabler',
  PAIRED_COMMAND_MAIN: 'Linkable Command Pilot with 【Main】',
  PAIRED_COMMAND_ACTION: 'Linkable Command Pilot with 【Action】',
};

/** Checks whether a candidate teammate satisfies a single composite TeammateFilterSpec (all fields on the same card). */
export function matchesTeammateFilter(card: MinimalCardLike, spec: TeammateFilterSpec): boolean {
  const parsed = resolveParsedAst(card);
  const zone = spec.zone ?? 'DECK';

  const expectedTypes = spec.cardTypes?.length ? spec.cardTypes : spec.cardType ? [spec.cardType] : [];
  if (expectedTypes.length > 0) {
    const isCmdPilot = isCommandPilotAst(card, parsed);
    const typeOk = expectedTypes.some(
      (t) => t === card.type || (zone === 'BATTLE_AREA' && t === 'PILOT' && isCmdPilot)
    );
    if (!typeOk) return false;
  }

  if (spec.color && card.color !== spec.color) return false;
  if (spec.notColor && card.color === spec.notColor) return false;

  if (spec.traits?.length) {
    const cardTraits = (card.traits ?? []).map((t) => t.toLowerCase());
    if (!spec.traits.some((tr) => cardTraits.includes(tr.toLowerCase()))) return false;
  }

  if (spec.names?.length) {
    const cardNames = [card.name ?? '', ...extractPilotNamesAst(card, parsed)].map((n) => n.toLowerCase());
    if (!spec.names.some((n) => cardNames.some((cn) => cn.includes(n.toLowerCase())))) return false;
  }

  if (spec.lvMin !== undefined && (card.lv === null || card.lv === undefined || card.lv < spec.lvMin)) {
    return false;
  }
  if (spec.lvMax !== undefined && (card.lv === null || card.lv === undefined || card.lv > spec.lvMax)) {
    return false;
  }

  if (spec.keyword && !cardHasKeywordAst(parsed, spec.keyword)) return false;
  if (spec.excludeKeyword && cardHasKeywordAst(parsed, spec.excludeKeyword)) return false;

  return true;
}

/** Checks whether a candidate teammate satisfies a hard mechanical engine prerequisite. */
export function matchesHardEnginePrerequisite(
  candidate: MinimalCardLike,
  engine: HardEngineRequirement,
  ownerCard?: MinimalCardLike
): boolean {
  const parsed = resolveParsedAst(candidate);
  const steps = parsed.abilities.flatMap((ab) => flattenEffectSteps(getAbilitySteps(ab)));

  switch (engine) {
    case 'DEPLOY_FROM_TRASH':
      return steps.some((s) => s.action === 'DEPLOY_FROM_TRASH');
    case 'SELF_DAMAGE':
      return steps.some((s) => s.action === 'DEAL_DAMAGE' && s.target.owner === 'SELF');
    case 'SELF_SACRIFICE':
      return (
        steps.some((s) => s.action === 'DESTROY' && s.target.owner === 'SELF') ||
        parsed.abilities.some(
          (ab) =>
            (ab.kind === 'EFFECT_CLAUSE' || ab.kind === 'CUSTOM_HOOK') &&
            Boolean(ab.cost?.destroySelf || ab.cost?.destroyTarget?.owner === 'SELF')
        )
      );
    case 'PAIRED_COMMAND_MAIN':
      if (!getCommandPilotTimings(candidate, parsed).has('MAIN')) return false;
      return ownerCard?.link ? doesPilotLinkUnitAst(candidate, ownerCard) : true;
    case 'PAIRED_COMMAND_ACTION':
      if (!getCommandPilotTimings(candidate, parsed).has('ACTION')) return false;
      return ownerCard?.link ? doesPilotLinkUnitAst(candidate, ownerCard) : true;
    default: {
      const _exhaustive: never = engine;
      return _exhaustive;
    }
  }
}

/** Checks whether a candidate card satisfies a composite, Link, or hard-engine EffectPrerequisite. */
export function matchesEffectPrerequisite(
  candidate: MinimalCardLike,
  prereq: EffectPrerequisite,
  ownerCard?: MinimalCardLike
): boolean {
  if (prereq.kind === 'TEAMMATE_FILTER') {
    if (prereq.anyOf?.length) return prereq.anyOf.some((spec) => matchesTeammateFilter(candidate, spec));
    return prereq.filter ? matchesTeammateFilter(candidate, prereq.filter) : true;
  }

  if (prereq.kind === 'ENGINE') {
    return matchesHardEnginePrerequisite(candidate, prereq.engine, ownerCard);
  }

  const parsed = resolveParsedAst(candidate);
  if (prereq.cardType === 'PILOT') {
    const pilotNames = extractPilotNamesAst(candidate, parsed);
    if (candidate.type !== 'PILOT' && pilotNames.length === 0) return false;
    const nameHit =
      prereq.names?.some((n) => {
        const nl = n.toLowerCase();
        return pilotNames.some((pn) => {
          const pnl = pn.toLowerCase();
          return pnl === nl || pnl.includes(nl) || nl.includes(pnl);
        });
      }) ?? false;
    const traitHit =
      prereq.traits?.some((tr) => (candidate.traits ?? []).some((ct) => ct.toLowerCase() === tr.toLowerCase())) ??
      false;
    return nameHit || traitHit;
  }

  if (candidate.type !== 'UNIT' || !candidate.link) return false;
  const linkLower = candidate.link.toLowerCase();
  const nameHit = prereq.names?.some((n) => linkLower.includes(`[${n.toLowerCase()}]`)) ?? false;
  const traitHit = prereq.traits?.some((tr) => linkLower.includes(`(${tr.toLowerCase()})`)) ?? false;
  return nameHit || traitHit;
}

/** Counts distinct specificity axes on a composite filter (separating Tier 1 composite filters from Tier 2 single-trait pools). */
export function countFilterSpecificityAxes(spec: TeammateFilterSpec): number {
  let count = 0;
  if (spec.traits?.length) count += 1;
  if (spec.color || spec.notColor) count += 1;
  if (spec.names?.length) count += 1;
  if (spec.lvMin !== undefined || spec.lvMax !== undefined) count += 1;
  if (spec.keyword) count += 1;
  const nonDefaultType =
    (spec.cardType && spec.cardType !== 'UNIT') ||
    Boolean(spec.cardTypes?.some((t) => t !== 'UNIT'));
  if (nonDefaultType) count += 1;
  return count;
}

export function isCompositeMultiAttributePrereq(prereq: EffectPrerequisite): boolean {
  if (prereq.kind !== 'TEAMMATE_FILTER') return false;
  if (prereq.anyOf?.length) return prereq.anyOf.some((s) => countFilterSpecificityAxes(s) >= 2);
  return prereq.filter ? countFilterSpecificityAxes(prereq.filter) >= 2 : false;
}

function formatFilterSpec(spec: TeammateFilterSpec): string {
  const parts: string[] = [];
  if (spec.lvMin !== undefined && spec.lvMax !== undefined) parts.push(`Lv.${spec.lvMin}–${spec.lvMax}`);
  else if (spec.lvMax !== undefined) parts.push(`Lv.<=${spec.lvMax}`);
  else if (spec.lvMin !== undefined) parts.push(`Lv.${spec.lvMin}+`);
  if (spec.color) parts.push(spec.color);
  if (spec.notColor) parts.push(`non-${spec.notColor}`);
  if (spec.traits?.length) parts.push(spec.traits.map((t) => `(${t})`).join('/'));
  if (spec.names?.length) parts.push(spec.names.map((n) => `"${n}"`).join('/'));
  if (spec.keyword) parts.push(`<${spec.keyword}>`);
  if (spec.cardType) parts.push(spec.cardType);
  else if (spec.cardTypes?.length) parts.push(spec.cardTypes.join('/'));
  return parts.join(' ') || 'matching card';
}

/** Generates a concise human-readable label on demand (never stored in Effect Shards). */
export function formatPrerequisiteLabel(prereq: EffectPrerequisite): string {
  if (prereq.kind === 'ENGINE') {
    return `Requires ${HARD_ENGINE_LABELS[prereq.engine]}`;
  }
  if (prereq.kind === 'LINK') {
    const req = [
      ...(prereq.names ?? []).map((n) => `[${n}]`),
      ...(prereq.traits ?? []).map((t) => `(${t})`),
    ].join(' / ');
    return prereq.cardType === 'PILOT' ? `Link requires ${req}` : `Links with Unit matching ${req}`;
  }
  const desc = prereq.anyOf?.length
    ? prereq.anyOf.map(formatFilterSpec).join(' or ')
    : prereq.filter
    ? formatFilterSpec(prereq.filter)
    : 'matching teammate';
  return `Requires ${desc}`;
}

const VALID_PREREQ_TYPES = new Set<PrerequisiteCardType>(['UNIT', 'PILOT', 'BASE', 'COMMAND']);

export function normalizePrereqCardTypes(
  cardType?: TargetCardType | string,
  cardTypes?: (TargetCardType | string)[]
): { cardType?: PrerequisiteCardType; cardTypes?: PrerequisiteCardType[] } {
  const raw = cardTypes?.length ? cardTypes : cardType ? [cardType] : [];
  const mapped: PrerequisiteCardType[] = [];
  for (const entry of raw) {
    const norm = entry === 'UNIT_TOKEN' ? 'UNIT' : entry;
    if (VALID_PREREQ_TYPES.has(norm as PrerequisiteCardType) && !mapped.includes(norm as PrerequisiteCardType)) {
      mapped.push(norm as PrerequisiteCardType);
    }
  }
  if (mapped.length === 1) return { cardType: mapped[0] };
  if (mapped.length > 1) return { cardTypes: mapped };
  return {};
}

export function selectorToFilterSpec(
  t: TargetSelector,
  allowCardTypeOnly: boolean,
  fallbackZone?: PrerequisiteZone
): TeammateFilterSpec | null {
  if (t.owner !== 'SELF') return null;
  const { cardType, cardTypes } = normalizePrereqCardTypes(t.cardType, t.cardTypes);
  const traits = t.traits?.length ? [...new Set(t.traits)] : t.trait ? [t.trait] : undefined;
  const names = t.anyNames?.length ? [...new Set(t.anyNames)] : t.nameContains ? [t.nameContains] : undefined;
  const zone: PrerequisiteZone | undefined =
    t.zone === 'DECK' || t.zone === 'HAND' || t.zone === 'TRASH' || t.zone === 'BATTLE_AREA'
      ? t.zone
      : fallbackZone;
  const spec: TeammateFilterSpec = {
    ...(cardType ? { cardType } : {}),
    ...(cardTypes ? { cardTypes } : {}),
    ...(traits ? { traits } : {}),
    ...(t.color ? { color: t.color } : {}),
    ...(t.notColor ? { notColor: t.notColor } : {}),
    ...(names ? { names } : {}),
    ...(t.lvMin !== undefined ? { lvMin: t.lvMin } : {}),
    ...(t.lvMax !== undefined ? { lvMax: t.lvMax } : {}),
    ...(t.keyword ? { keyword: t.keyword } : {}),
    ...(t.excludeKeyword ? { excludeKeyword: t.excludeKeyword } : {}),
    ...(zone ? { zone } : {}),
  };
  const restrictive = Boolean(
    spec.traits?.length ||
      spec.color ||
      spec.notColor ||
      spec.names?.length ||
      spec.lvMin !== undefined ||
      spec.lvMax !== undefined ||
      spec.keyword ||
      (allowCardTypeOnly && (spec.cardType || spec.cardTypes?.length))
  );
  return restrictive ? spec : null;
}
