import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentActor, Roles } from '../auth/access.js';
import type { Actor } from '../auth/tokens.js';
import { Coordinates } from '../auth/requests.js';
import { LocationService } from './location.service.js';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

class PingResponse {
  @ApiProperty({ format: 'uuid' }) rider_id!: string;
  @ApiProperty({ format: 'date-time' }) last_seen_at!: string;
}

@ApiTags('Rider location')
@Controller('api/riders')
export class LocationController {
  constructor(private readonly locations: LocationService) {}
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update your latest location',
    description:
      'Send WGS84 coordinates every five seconds. The database sets the heartbeat. At 60 seconds without a ping the rider is offline.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: PingResponse })
  @ApiBadRequestResponse({ description: 'Invalid rider ID or coordinates' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid token' })
  @ApiForbiddenResponse({
    description: 'Only this rider can update their location',
  })
  @ApiNotFoundResponse({ description: 'Rider profile missing' })
  @Roles('RIDER')
  @Post(':id/location')
  @HttpCode(200)
  ping(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() position: Coordinates,
  ) {
    if (actor.id !== id.toLowerCase()) throw new ForbiddenException();
    return this.locations.ping(actor.id, position);
  }
}
