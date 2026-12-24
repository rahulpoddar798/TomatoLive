import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  HttpCode,
} from '@nestjs/common';
import { CurrentActor, Roles } from '../auth/access.js';
import type { Actor } from '../auth/tokens.js';
import { OffersService } from './offers.service.js';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

class Offer {
  @ApiProperty({ format: 'uuid' }) offer_id!: string;
  @ApiProperty({ format: 'uuid' }) order_id!: string;
}
class OfferList {
  @ApiProperty({ type: [Offer] }) offers!: Offer[];
}
class OfferAnswer extends Offer {
  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] }) status!: string;
}

function own(actor: Actor, id: string) {
  if (actor.id !== id.toLowerCase()) throw new ForbiddenException();
  return actor.id;
}

@Controller('api/riders/:id/offers')
@ApiTags('Dispatch')
@ApiBearerAuth()
@ApiParam({ name: 'id', format: 'uuid' })
@ApiUnauthorizedResponse({ description: 'Missing or invalid token' })
@ApiForbiddenResponse({ description: 'Only the owning rider may act' })
@ApiBadRequestResponse({ description: 'Invalid UUID' })
@Roles('RIDER')
export class OffersController {
  constructor(private readonly service: OffersService) {}
  @ApiOperation({ summary: 'Decline this order and release the reserved slot' })
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiOkResponse({ type: OfferAnswer })
  @ApiNotFoundResponse({ description: 'Unknown offer' })
  @ApiConflictResponse({ description: 'Offer expired or already closed' })
  @Post(':offerId/reject')
  @HttpCode(200)
  reject(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.answer(own(actor, id), offerId, 'REJECTED');
  }
  @ApiOperation({
    summary: 'Accept within 30 seconds while online and in range',
  })
  @ApiHeader({
    name: 'X-Allow-Batching',
    required: false,
    schema: { type: 'string', enum: ['true', 'false'], default: 'false' },
    description:
      'When enabled, true requests pairing with a compatible order already held by this rider. Check the rider route before delivery.',
  })
  @ApiBadRequestResponse({ description: 'Invalid UUID or batching header' })
  @ApiParam({ name: 'offerId', format: 'uuid' })
  @ApiOkResponse({ type: OfferAnswer })
  @ApiNotFoundResponse({ description: 'Unknown offer' })
  @ApiConflictResponse({
    description: 'Offer expired, closed or no longer eligible',
  })
  @Post(':offerId/accept')
  @HttpCode(200)
  accept(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Headers('x-allow-batching') batching: string | undefined,
  ) {
    const rider = own(actor, id);
    if (batching !== undefined && batching !== 'true' && batching !== 'false')
      throw new BadRequestException();
    return this.service.answer(rider, offerId, 'ACCEPTED', batching === 'true');
  }
  @ApiOperation({ summary: 'List your unexpired pending offers' })
  @ApiOkResponse({ type: OfferList })
  @Get()
  list(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.list(own(actor, id));
  }
}
