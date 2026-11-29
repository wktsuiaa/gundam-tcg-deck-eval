import type {
  BanListCardRef,
  BanListRules,
  GundamCardPrint,
} from '@/types/gundam';

export const OFFICIAL_BAN_LIST: BanListRules = {
  sourceUrl: 'https://www.gundam-gcg.com/asia-en/news/01_279.html',
  effectiveDate: 'September 25, 2026',
  banned: [{ cardNo: 'GD01-020', name: 'Anksha' }],
  restricted: [{ cardNo: 'ST02-016', name: 'Corsica Base', maxCopies: 2 }],
  bannedPairs: [
    {
      a: { cardNo: 'ST01-010', name: 'Amuro Ray' },
      b: { cardNo: 'ST05-010', name: 'Mikazuki Augus' },
    },
    {
      a: { cardNo: 'GD01-008', name: 'Guntank' },
      b: { cardNo: 'GD05-015', name: 'M1 Astray Shrike' },
    },
  ],
  bannedPairGroups: [
    {
      id: 'vanilla-lv2-cost1-ap2-hp2',
      description:
        'All combinations of cards that match the above description "a Unit card that is Lv.2 with cost 1, 2 AP, and 2 HP, and without effects" are included as banned pairs, and no more than four copies of one card matching this description can be used in a deck.',
      matchVanillaLv2Cost1Ap2Hp2: true,
      cards: [
        { cardNo: 'GD01-035', name: 'Zaku Ⅱ' },
        { cardNo: 'GD01-060', name: 'Zaku Mariner' },
        { cardNo: 'GD01-085', name: 'Demi Garrison' },
        { cardNo: 'GD02-013', name: 'Hizack' },
        { cardNo: 'GD02-080', name: 'Nemo' },
        { cardNo: 'GD03-032', name: "Zaku (Four Snake Eyes') [YETI] (GQ)" },
        { cardNo: 'GD03-063', name: '0 Gundam' },
        { cardNo: 'GD04-078', name: 'Borjarnon' },
        { cardNo: 'GD05-014', name: 'Javelin' },
        { cardNo: 'GD05-027', name: 'Jegan' },
        { cardNo: 'GD05-042', name: 'Shining Gundam' },
        { cardNo: 'GD05-062', name: 'Hobby Hizack' },
        { cardNo: 'GD05-077', name: 'Leo' },
        { cardNo: 'ST01-005', name: 'GM' },
        { cardNo: 'ST04-008', name: 'Ginn' },
        { cardNo: 'ST05-004', name: 'Graze Custom' },
        { cardNo: 'ST05-009', name: 'Graze' },
        { cardNo: 'ST06-004', name: 'Gelgoog (GQ)' },
        { cardNo: 'ST09-005', name: 'Zaku Warrior' },
        { cardNo: 'ST10-005', name: 'Nemo' },
        { cardNo: 'ST11-008', name: 'Daughseat' },
        { cardNo: 'ST12-010', name: 'Slash Zaku Phantom' },
      ],
    },
  ],
};

export type CardRestrictionKind = 'BANNED' | 'RESTRICTED' | 'PAIR_BANNED' | 'LEGAL';

export interface CardRestrictionStatus {
  status: CardRestrictionKind;
  maxCopies: number;
  label: string;
  detail: string;
  conflictPartners: BanListCardRef[];
  groupDescription?: string;
}

export function isVanillaLv2Cost1Ap2Hp2(card: GundamCardPrint): boolean {
  if (card.type !== 'UNIT') return false;
  if (card.lv !== 2 || card.cost !== 1 || card.ap !== 2 || card.hp !== 2) return false;
  const trimmed = card.effect.trim();
  return trimmed === '' || trimmed === '-';
}

function cardMatchesGroup(
  card: GundamCardPrint,
  group: BanListRules['bannedPairGroups'][number]
): boolean {
  if (group.cards.some((c) => c.cardNo === card.cardNo)) return true;
  if (group.matchVanillaLv2Cost1Ap2Hp2 && isVanillaLv2Cost1Ap2Hp2(card)) return true;
  return false;
}

export function getCardRestrictionStatus(
  card: GundamCardPrint,
  banList: BanListRules = OFFICIAL_BAN_LIST
): CardRestrictionStatus {
  const bannedMatch = banList.banned.find((b) => b.cardNo === card.cardNo);
  if (bannedMatch) {
    return {
      status: 'BANNED',
      maxCopies: 0,
      label: 'BANNED',
      detail: 'No copies are permitted in a tournament deck.',
      conflictPartners: [],
    };
  }

  const restrictedMatch = banList.restricted.find((r) => r.cardNo === card.cardNo);
  if (restrictedMatch) {
    return {
      status: 'RESTRICTED',
      maxCopies: restrictedMatch.maxCopies,
      label: `RESTRICTED ⟨${restrictedMatch.maxCopies}⟩`,
      detail: `Limited to at most ${restrictedMatch.maxCopies} copies in a tournament deck.`,
      conflictPartners: [],
    };
  }

  const partners: BanListCardRef[] = [];
  for (const pair of banList.bannedPairs) {
    if (pair.a.cardNo === card.cardNo) partners.push(pair.b);
    else if (pair.b.cardNo === card.cardNo) partners.push(pair.a);
  }

  let groupDescription: string | undefined;
  for (const group of banList.bannedPairGroups) {
    if (cardMatchesGroup(card, group)) {
      groupDescription = group.description;
      for (const member of group.cards) {
        if (member.cardNo !== card.cardNo && !partners.some((p) => p.cardNo === member.cardNo)) {
          partners.push(member);
        }
      }
    }
  }

  if (partners.length > 0 || groupDescription) {
    const partnerSummary =
      groupDescription ??
      `Cannot be played in the same deck with ${partners.map((p) => `${p.cardNo} (${p.name})`).join(', ')}.`;
    return {
      status: 'PAIR_BANNED',
      maxCopies: 4,
      label: 'PAIR BAN',
      detail: partnerSummary,
      conflictPartners: partners,
      groupDescription,
    };
  }

  return {
    status: 'LEGAL',
    maxCopies: 4,
    label: 'LEGAL',
    detail: 'Up to 4 copies permitted.',
    conflictPartners: [],
  };
}

export function getEffectiveMaxCopies(
  card: GundamCardPrint,
  maxCopiesConstraint: number,
  banList: BanListRules = OFFICIAL_BAN_LIST,
  ignoreBanList = false
): number {
  if (card.type === 'RESOURCE') return 10;
  if (ignoreBanList) return maxCopiesConstraint;
  const info = getCardRestrictionStatus(card, banList);
  if (info.status === 'BANNED') return 0;
  if (info.status === 'RESTRICTED') return Math.min(maxCopiesConstraint, info.maxCopies);
  return maxCopiesConstraint;
}

export function findBannedPairConflicts(
  candidate: GundamCardPrint,
  selectedCardNos: Set<string>,
  byCardNo: Map<string, GundamCardPrint>,
  banList: BanListRules = OFFICIAL_BAN_LIST
): BanListCardRef[] {
  const conflicts: BanListCardRef[] = [];
  const seen = new Set<string>();

  for (const pair of banList.bannedPairs) {
    if (pair.a.cardNo === candidate.cardNo && selectedCardNos.has(pair.b.cardNo)) {
      if (!seen.has(pair.b.cardNo)) {
        seen.add(pair.b.cardNo);
        conflicts.push(pair.b);
      }
    } else if (pair.b.cardNo === candidate.cardNo && selectedCardNos.has(pair.a.cardNo)) {
      if (!seen.has(pair.a.cardNo)) {
        seen.add(pair.a.cardNo);
        conflicts.push(pair.a);
      }
    }
  }

  for (const group of banList.bannedPairGroups) {
    if (!cardMatchesGroup(candidate, group)) continue;
    for (const selectedNo of selectedCardNos) {
      if (selectedNo === candidate.cardNo) continue;
      const selectedCard = byCardNo.get(selectedNo);
      const inGroup =
        group.cards.some((m) => m.cardNo === selectedNo) ||
        (selectedCard ? cardMatchesGroup(selectedCard, group) : false);
      if (inGroup && !seen.has(selectedNo)) {
        seen.add(selectedNo);
        conflicts.push({
          cardNo: selectedNo,
          name: selectedCard?.name ?? group.cards.find((m) => m.cardNo === selectedNo)?.name ?? selectedNo,
        });
      }
    }
  }

  return conflicts;
}

export function validateDeckBanList(
  mainExpanded: { card: GundamCardPrint; qty: number }[],
  banList: BanListRules = OFFICIAL_BAN_LIST,
  ignoreBanList = false
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  const countsByCardNo = new Map<string, { card: GundamCardPrint; qty: number }>();
  for (const { card, qty } of mainExpanded) {
    const prev = countsByCardNo.get(card.cardNo);
    countsByCardNo.set(card.cardNo, { card, qty: (prev?.qty ?? 0) + qty });
  }

  const pushMsg = (msg: string) => {
    if (ignoreBanList) warnings.push(`[Casual Mode] ${msg}`);
    else errors.push(msg);
  };

  for (const { card, qty } of countsByCardNo.values()) {
    const banned = banList.banned.find((b) => b.cardNo === card.cardNo);
    if (banned) {
      pushMsg(`${card.cardNo} (${card.name}) is Banned (0 copies allowed; deck has ${qty}).`);
    }
    const restricted = banList.restricted.find((r) => r.cardNo === card.cardNo);
    if (restricted && qty > restricted.maxCopies) {
      pushMsg(
        `${card.cardNo} (${card.name}) is Restricted ⟨${restricted.maxCopies}⟩ (deck has ${qty}/${restricted.maxCopies} copies).`
      );
    }
  }

  for (const pair of banList.bannedPairs) {
    if (countsByCardNo.has(pair.a.cardNo) && countsByCardNo.has(pair.b.cardNo)) {
      pushMsg(
        `Banned Pair: ${pair.a.cardNo} (${pair.a.name}) and ${pair.b.cardNo} (${pair.b.name}) cannot be used in the same deck.`
      );
    }
  }

  for (const group of banList.bannedPairGroups) {
    const present = [...countsByCardNo.values()]
      .filter(({ card }) => cardMatchesGroup(card, group))
      .map(({ card }) => `${card.cardNo} (${card.name})`);
    if (present.length > 1) {
      pushMsg(
        `Banned Pair group violation (${present.join(' + ')}): at most one distinct Lv.2 Cost 1 2AP/2HP vanilla Unit may be used in a deck.`
      );
    }
  }

  return { errors, warnings };
}
