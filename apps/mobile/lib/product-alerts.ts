import { isNearExpiration, isStagnant } from '@monaco/domain';

interface ProductFacts {
  stock: number;
  lastSaleDate: string | null | undefined;
  expirationDate: string | null | undefined;
}

/**
 * A linked register knows only its own sales, not those of the other registers nor the ones from
 * before linking, so it never says that a product does not sell.
 */
export function productAlerts(product: ProductFacts, linked: boolean) {
  return {
    isStagnant: !linked && isStagnant(product),
    isNearExpiration: isNearExpiration(product),
  };
}
