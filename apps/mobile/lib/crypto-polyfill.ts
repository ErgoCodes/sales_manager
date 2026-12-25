import { getRandomValues } from 'expo-crypto';

/**
 * Hermes has no Web Crypto. `@monaco/contracts/ids` needs `crypto.getRandomValues`
 * for UUIDv7, so this must be imported before anything writes to the database.
 */
if (typeof globalThis.crypto?.getRandomValues !== 'function') {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: { ...globalThis.crypto, getRandomValues },
  });
}
