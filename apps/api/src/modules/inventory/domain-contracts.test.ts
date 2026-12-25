import { EXIT_REASONS, INVENTORY_DOCUMENT_KINDS, INVENTORY_MOVEMENT_KINDS as CONTRACT_KINDS, SaleLineInput } from '@monaco/contracts';
import { INVENTORY_MOVEMENT_KINDS as DOMAIN_KINDS, movementDelta, PAYMENT_METHODS } from '@monaco/domain';
import { describe, expect, it } from 'vitest';

describe('contracts and @monaco/domain agree', () => {
  it('the movement kinds of the API enum are exactly the domain list, in the same order', () => {
    expect([...CONTRACT_KINDS]).toEqual([...DOMAIN_KINDS]);
  });

  it('every exit reason is a movement kind the domain knows (and signs negative)', () => {
    for (const reason of EXIT_REASONS) {
      expect(DOMAIN_KINDS).toContain(reason);
      expect(movementDelta(reason, 1)).toBe(-1);
    }
  });

  it('every document kind this module writes exists in the contract', () => {
    expect(INVENTORY_DOCUMENT_KINDS).toEqual(expect.arrayContaining(['entry', 'exit', 'adjustment']));
  });

  it('a sale is its own document kind and its movements sign negative (SP4 spec, D1)', () => {
    expect(INVENTORY_DOCUMENT_KINDS).toContain('sale');
    expect(movementDelta('sale', 2)).toBe(-2);
  });

  it('a synced sale accepts exactly the payment methods of the domain', () => {
    expect(SaleLineInput.shape.paymentMethod.options).toEqual([...PAYMENT_METHODS]);
  });
});
