import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  HttpCode,
  Injectable,
  Post,
  RawBodyRequest,
  UseGuards,
} from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import type { FastifyRequest } from 'fastify';
import { Public } from '../auth/access.js';
import { PaymentEvent } from './payment-event.js';
import { PaymentVerifier } from './verifier.js';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

@Injectable()
class SignatureGuard implements CanActivate {
  constructor(private readonly verifier: PaymentVerifier) {}
  canActivate(ctx: ExecutionContext) {
    const request = ctx
      .switchToHttp()
      .getRequest<RawBodyRequest<FastifyRequest>>();
    this.verifier.verify(request.headers['x-signature'], request.rawBody);
    return true;
  }
}

@ApiTags('Payments')
@Controller('api/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}
  @Public()
  @ApiOperation({
    summary: 'Record a signed payment and leave the order PLACED',
    description:
      'Send the exact signed JSON bytes within five minutes of the timestamp. Provider authentication only.',
  })
  @ApiHeader({
    name: 'X-Signature',
    required: true,
    description:
      't=<Unix seconds>,v1=<hex HMAC-SHA256 of timestamp, a period and the raw body>',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['received'],
      properties: { received: { type: 'boolean', example: true } },
    },
  })
  @ApiUnauthorizedResponse({ description: 'Invalid signature or timestamp' })
  @ApiBadRequestResponse({ description: 'Invalid event payload' })
  @ApiNotFoundResponse({ description: 'Unknown order' })
  @ApiConflictResponse({
    description:
      'Reused event ID, mismatched amount, cancelled or already paid order',
  })
  @UseGuards(SignatureGuard)
  @Post('webhook')
  @HttpCode(200)
  receive(@Body() event: PaymentEvent) {
    return this.payments.record(event);
  }
}
