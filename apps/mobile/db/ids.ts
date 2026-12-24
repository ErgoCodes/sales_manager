import { uuidv7 } from '@monaco/contracts/ids';

export function newId(): string {
  return uuidv7();
}
