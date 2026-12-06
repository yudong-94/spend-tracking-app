import type { Benefit, TransactionResponse } from "@/lib/api";

export const BENEFIT_REWARDS_CATEGORY = "Credit Card Rewards";

export function benefitRewardDescription(benefit: Benefit) {
  return benefit.creditCard ? `${benefit.creditCard} - ${benefit.name}` : benefit.name;
}

export function summarizeCardBenefits(benefits: Benefit[], transactions: TransactionResponse[], today: string) {
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const cards = new Map<string, {
    cardName: string;
    usedThisYear: number;
    availableNow: number;
    availableCount: number;
    totalThisPeriod: number;
    totalCount: number;
  }>();
  const benefitsByDescription = new Map<string, Benefit | null>();

  for (const benefit of benefits) {
    const cardName = benefit.creditCard || "No card";
    const card = cards.get(cardName) ?? {
      cardName,
      usedThisYear: 0,
      availableNow: 0,
      availableCount: 0,
      totalThisPeriod: 0,
      totalCount: 0,
    };
    cards.set(cardName, card);

    const active = benefit.validPeriodStart && today >= benefit.validPeriodStart && today <= benefit.validPeriodEnd;
    if (active) {
      card.totalThisPeriod += benefit.amount;
      card.totalCount += 1;
      if (!benefit.used) {
        card.availableNow += benefit.amount;
        card.availableCount += 1;
      }
    }

    if (benefit.usageHistory) {
      for (const redemption of Object.values(benefit.usageHistory.redemptions)) {
        if (redemption.date >= yearStart && redemption.date <= today) card.usedThisYear += redemption.amount;
      }
    } else if (benefit.used && benefit.validPeriodStart >= yearStart && benefit.validPeriodStart <= today) {
      card.usedThisYear += benefit.amount;
    }

    const description = benefitRewardDescription(benefit);
    benefitsByDescription.set(description, benefitsByDescription.has(description) ? null : benefit);
  }

  // Older resets discarded checkbox state. Saved reward transactions can fill that gap.
  for (const transaction of transactions) {
    if (
      transaction.type !== "income" ||
      transaction.category !== BENEFIT_REWARDS_CATEGORY ||
      !transaction.description ||
      transaction.date < yearStart ||
      transaction.date > today
    ) continue;

    const benefit = benefitsByDescription.get(transaction.description);
    if (!benefit || transaction.date < benefit.startDate) continue;
    const trackedFrom = benefit.usageHistory?.trackedFrom || benefit.validPeriodStart;
    if (trackedFrom && transaction.date < trackedFrom) {
      cards.get(benefit.creditCard || "No card")!.usedThisYear += transaction.amount;
    }
  }

  return Array.from(cards.values()).sort((a, b) => {
    if (a.cardName === "No card") return 1;
    if (b.cardName === "No card") return -1;
    return a.cardName.localeCompare(b.cardName);
  });
}
