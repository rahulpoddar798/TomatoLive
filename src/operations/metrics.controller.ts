import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { Roles } from '../auth/access.js';
import { Database } from '../database/database.js';
import { Metrics } from './metrics.js';

@Controller('api/admin')
@ApiTags('Operations')
@ApiBearerAuth()
export class MetricsController {
  constructor(
    private readonly metrics: Metrics,
    private readonly database: Database,
  ) {}

  @Get('metrics')
  @Roles('ADMIN')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read API counters, tracking streams, backlog and surge offers',
  })
  @ApiOkResponse({
    description:
      'Process-local counters and p95 of the last 256 requests per operation. Queue and surge counts are shared across workers. Surge counts cover expanded offers created in the last 15 minutes.',
    schema: {
      example: {
        active_streams: 2,
        surge: { offered: 6, accepted: 3, pending: 1, expired: 1 },
        http: [
          {
            operation: 'POST /api/riders/:id/location',
            requests: 301,
            client_errors: 3,
            server_errors: 0,
            rate_limited: 2,
            samples: 256,
            p95_ms: 18.2,
          },
        ],
        queue: {
          dispatch_jobs: 4,
          due_dispatch: 1,
          expiry_jobs: 3,
          due_expiry: 0,
          retried_jobs: 1,
          oldest_due_ms: 90,
        },
      },
    },
  })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse()
  @ApiServiceUnavailableResponse({ description: 'Dispatch queue unavailable' })
  async read() {
    const result = await this.database.db
      .execute(
        sql`
      SELECT row_to_json(backlog) AS queue, (
        SELECT json_build_object(
          'offered',count(*),
          'accepted',count(accepted_at),
          'pending',count(*) FILTER (WHERE status='PENDING' AND expires_at>statement_timestamp()),
          'expired',count(*) FILTER (WHERE status='EXPIRED' OR (status='PENDING' AND expires_at<=statement_timestamp()))
        ) FROM dispatch_offers WHERE surge AND offered_at>statement_timestamp()-interval '15 minutes'
      ) AS surge FROM (
      SELECT count(*) FILTER(WHERE kind='DISPATCH')::int AS dispatch_jobs,
        count(*) FILTER(WHERE kind='DISPATCH' AND run_at<=statement_timestamp())::int AS due_dispatch,
        count(*) FILTER(WHERE kind='EXPIRE_OFFER')::int AS expiry_jobs,
        count(*) FILTER(WHERE kind='EXPIRE_OFFER' AND run_at<=statement_timestamp())::int AS due_expiry,
        count(*) FILTER(WHERE attempts>0)::int AS retried_jobs,
        greatest(0,floor(extract(epoch from statement_timestamp()-min(run_at))*1000))::float8 AS oldest_due_ms
      FROM dispatch_jobs) backlog`,
      )
      .catch(() => {
        throw new ServiceUnavailableException();
      });
    return { ...this.metrics.snapshot(), ...result.rows[0] };
  }
}
