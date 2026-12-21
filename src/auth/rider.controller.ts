import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';
import { RiderProfile } from './requests.js';
import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { riders, riderSlots } from '../database/schema.js';
import { CurrentActor, Roles } from './access.js';
import type { Actor } from './tokens.js';

@Controller('api/riders')
export class RiderController {
  constructor(private readonly database: Database) {}
  @Roles('RIDER', 'ADMIN')
  @ApiBearerAuth()
  @ApiOkResponse({ type: RiderProfile })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  @Get(':id')
  async profile(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.role !== 'ADMIN' && actor.id !== id.toLowerCase())
      throw new ForbiddenException();
    const db = this.database.db;
    const [profile] = await db
      .select({
        id: riders.id,
        capacity: db.$count(riderSlots, eq(riderSlots.riderId, riders.id)),
      })
      .from(riders)
      .where(eq(riders.id, id));
    if (!profile) throw new NotFoundException();
    return profile;
  }
}
