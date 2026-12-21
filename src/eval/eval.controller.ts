import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { ActorResponse } from '../auth/requests.js';
import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Public } from '../auth/access.js';
import { ActorRequest } from '../auth/requests.js';
import { Tokens, type Role } from '../auth/tokens.js';
import { Database } from '../database/database.js';
import { sql } from 'drizzle-orm';
import {
  users,
  riders as riderProfiles,
  restaurants as kitchens,
  riderLocations,
  riderSlots,
  wgs84,
} from '../database/schema.js';

@Controller('api/eval')
export class EvalController {
  constructor(
    private readonly database: Database,
    private readonly tokens: Tokens,
  ) {}

  @Public()
  @ApiOperation({ summary: 'Create evaluation actors within 500 m of near' })
  @ApiOkResponse({ type: ActorResponse })
  @Post('actors')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async create(@Body() input: ActorRequest) {
    const group = (n: number, role: Exclude<Role, 'ADMIN'>) =>
      Array.from({ length: n }, () => ({ id: randomUUID(), role }));
    const customers = group(input.customers, 'CUSTOMER');
    const restaurants = group(input.restaurants, 'RESTAURANT');
    const riders = group(input.riders, 'RIDER');
    const actors = [...riders, ...restaurants, ...customers];
    const sign = async (actor: (typeof actors)[number]) => ({
      id: actor.id,
      token: await this.tokens.issue(actor),
    });
    const response = {
      riders: await Promise.all(
        riders.map(async (a) => ({
          ...(await sign(a)),
          capacity: input.rider_capacity,
        })),
      ),
      restaurants: await Promise.all(restaurants.map(sign)),
      customers: await Promise.all(customers.map(sign)),
    };
    if (actors.length) {
      await this.database.db.transaction(async (tx) => {
        await tx.insert(users).values(actors);
        // Project a uniform random offset in meters, including across the date line.
        const nearby = () =>
          sql`ST_Project(${wgs84(input.near)}::geography, 500 * sqrt(random()), 2 * pi() * random())::geometry`;
        if (restaurants.length) {
          await tx.insert(kitchens).values(
            restaurants.map(({ id }, i) => ({
              id,
              name: 'Kitchen ' + (i + 1),
              pickup: nearby(),
            })),
          );
        }
        if (riders.length) {
          await tx
            .insert(riderProfiles)
            .values(riders.map(({ id }) => ({ id })));
          await tx.execute(sql`
            INSERT INTO ${riderSlots} (rider_id,slot_no)
            SELECT rider_id,slot_no
            FROM unnest(${sql.param(riders.map((r) => r.id))}::uuid[]) AS ids(rider_id)
            CROSS JOIN generate_series(1,${input.rider_capacity}::int) AS slots(slot_no)
          `);
          await tx
            .insert(riderLocations)
            .values(
              riders.map(({ id }) => ({ riderId: id, position: nearby() })),
            );
        }
      });
    }
    return response;
  }
}
