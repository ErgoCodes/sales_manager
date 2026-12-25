import { HttpStatus } from '@nestjs/common';

import type { MappedError } from '../../../common/http/all-exceptions.filter';
import { OnboardingNotEmpty } from '../domain/sync-ports';

export function toSyncMappedError(error: unknown): MappedError | null {
  if (!(error instanceof OnboardingNotEmpty)) return null;
  return { status: HttpStatus.CONFLICT, body: { error: { code: error.code, message: error.message } } };
}
