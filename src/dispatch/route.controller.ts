import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentActor, Roles } from '../auth/access.js';
import type { Actor } from '../auth/tokens.js';
import { Database } from '../database/database.js';
import { activeRoute } from './routes.js';

@Controller('api/riders')
@ApiTags('Dispatch')
@ApiBearerAuth()
export class RouteController {
  constructor(private readonly database: Database) {}
  @Roles('RIDER')
  @Get(':id/route')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read the signed-in rider’s active two-order route',
    description:
      'Collect all remaining pickups in either order, then deliver in the listed order. A null batch means existing assignments proceed independently.',
  })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse()
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['batch'],
      properties: {
        batch: {
          type: 'object',
          nullable: true,
          required: ['pickup_order_ids', 'delivery_order_ids'],
          properties: {
            pickup_order_ids: {
              type: 'array',
              items: { type: 'string', format: 'uuid' },
              maxItems: 2,
            },
            delivery_order_ids: {
              type: 'array',
              items: { type: 'string', format: 'uuid' },
              minItems: 2,
              maxItems: 2,
            },
          },
        },
      },
    },
  })
  async route(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    if (actor.id !== id.toLowerCase()) throw new ForbiddenException();
    return { batch: await activeRoute(this.database.db, actor.id) };
  }
}
