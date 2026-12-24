import { productAlerts } from '../product-alerts';

const unsold = { stock: 5, lastSaleDate: null, expirationDate: null };

it('marks a product nobody bought as stagnant in a register on its own', () => {
  expect(productAlerts(unsold, false)).toEqual({ isStagnant: true, isNearExpiration: false });
});

it('does not call a product stagnant in a linked register: others may be selling it', () => {
  expect(productAlerts(unsold, true).isStagnant).toBe(false);
});

it('warns about the expiration in both', () => {
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  for (const linked of [true, false]) {
    expect(productAlerts({ ...unsold, expirationDate: date }, linked).isNearExpiration).toBe(true);
  }
});
