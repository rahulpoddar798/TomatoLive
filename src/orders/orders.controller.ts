import {
  Body,
  Controller,
  Headers,
  Post,
  Get,
  Param,
  ParseUUIDPipe,
  HttpCode,
} from '@nestjs/common';
import { StatusRequest } from './transitions.js';
import { CurrentActor, Roles } from '../auth/access.js';
import type { Actor } from '../auth/tokens.js';
import { CreateOrder, keyPattern, normalize } from './create-order.js';
import { OrdersService } from './orders.service.js';
import { orderStatus } from '../database/schema.js';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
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

class OrderResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: orderStatus.enumValues }) status!: string;
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'Total in minor units',
  })
  total!: number;
}

@ApiTags('Orders')
@ApiBearerAuth()
@ApiBadRequestResponse({ description: 'Invalid request' })
@ApiUnauthorizedResponse({ description: 'Missing or invalid token' })
@ApiForbiddenResponse({ description: 'Insufficient role or access' })
@ApiNotFoundResponse({ description: 'Unknown order or restaurant' })
@Controller('api/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}
  @ApiOperation({
    summary: 'Change order status',
    description:
      'Restaurant accepts paid orders and marks them ready. Assigned rider picks up and delivers. Customer may cancel PLACED. Restaurant or admin may cancel before pickup.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OrderResponse })
  @ApiConflictResponse({
    description:
      'Illegal transition, payment pending or delivery out of batch order',
  })
  @Post(':id/status')
  @HttpCode(200)
  change(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: StatusRequest,
  ) {
    return this.orders.change(actor, id, input.status);
  }
  @ApiOperation({
    summary: 'Get current order status',
    description: 'Order customer, restaurant, assigned rider or admin.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OrderResponse })
  @Get(':id')
  read(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.read(actor, id);
  }
  @ApiOperation({
    summary: 'Place an order as a customer',
    description:
      'Use integer minor units. Identical retries return the original 201 response.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: keyPattern.source },
    description: 'Unique per customer and creation request',
  })
  @ApiCreatedResponse({ type: OrderResponse })
  @ApiConflictResponse({
    description: 'Key previously used with a different request',
  })
  @Post()
  @Roles('CUSTOMER')
  create(
    @CurrentActor() actor: Actor,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: CreateOrder,
  ) {
    return this.orders.create(actor.id, normalize(body, key));
  }
}
