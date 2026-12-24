import { OnboardingRequest, OnboardingResponse, SyncPullQuery, SyncPullResponse, SyncPushRequest, SyncPushResponse } from '@monaco/contracts';
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { createZodDto, ZodResponse } from 'nestjs-zod';

import { ApiErrorResponse } from '../../../common/http/api-error-response.decorator';
import { DeviceThrottle } from '../../../infrastructure/rate-limit/rate-limit.module';
import type { AuthenticatedActor } from '../../iam/domain/actor';
import { ClientIp, CurrentActor, RequirePermission } from '../../iam/http/auth.decorators';
import { OnboardRegister } from '../application/onboard-register.use-case';
import { PullSnapshot } from '../application/pull-snapshot.use-case';
import { PushOperations } from '../application/push-operations.use-case';

class SyncPushRequestDto extends createZodDto(SyncPushRequest) {}
class SyncPushResponseDto extends createZodDto(SyncPushResponse) {}
class SyncPullQueryDto extends createZodDto(SyncPullQuery) {}
class SyncPullResponseDto extends createZodDto(SyncPullResponse) {}
class OnboardingRequestDto extends createZodDto(OnboardingRequest) {}
class OnboardingResponseDto extends createZodDto(OnboardingResponse) {}

/**
 * Sync of a linked register (SP5, ADR 0009). No `@RequirePermission` on push and pull: each
 * operation authorizes in its own use case, and the pull accepts any permission of the
 * location. Limited per register, not per IP.
 */
@ApiTags('sync')
@ApiErrorResponse()
@ApiBearerAuth()
@DeviceThrottle()
@Controller('sync')
export class SyncController {
  constructor(
    private readonly pushOperations: PushOperations,
    private readonly pullSnapshot: PullSnapshot,
    private readonly onboardRegister: OnboardRegister,
  ) {}

  @Post('push')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'syncPush', summary: 'Apply a batch of operations a register recorded offline, in order; one result per operation' })
  @ZodResponse({ status: 200, description: 'One result per operation, in the same order', type: SyncPushResponseDto })
  async push(@CurrentActor() actor: AuthenticatedActor, @ClientIp() ip: string | null, @Body() body: SyncPushRequestDto) {
    return { results: await this.pushOperations.execute({ actor, ip }, body) };
  }

  @Get('pull')
  @ApiOperation({ operationId: 'syncPull', summary: 'Catalog, prices and stock of a location, with a renewed permission lease' })
  @ApiHeader({ name: 'If-None-Match', required: false, description: 'ETag of the last snapshot' })
  @ZodResponse({ status: 200, description: 'The snapshot; its ETag comes in the header', type: SyncPullResponseDto })
  @ApiResponse({ status: 304, description: 'Nothing changed since that ETag' })
  async pull(@CurrentActor() actor: AuthenticatedActor, @Query() query: SyncPullQueryDto, @Res({ passthrough: true }) res: Response) {
    const { body, etag } = await this.pullSnapshot.execute(actor, query);
    // Express answers 304 by itself when `If-None-Match` equals the ETag set here.
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    return body;
  }

  @Post('onboarding')
  @RequirePermission('catalog:write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'syncOnboarding', summary: 'Import the catalog and opening stock of a single register into an empty business' })
  @ZodResponse({ status: 200, description: 'What was imported; `created: false` for an idempotent retry', type: OnboardingResponseDto })
  onboarding(@CurrentActor() actor: AuthenticatedActor, @ClientIp() ip: string | null, @Body() body: OnboardingRequestDto) {
    return this.onboardRegister.execute({ actor, ip }, body);
  }
}
