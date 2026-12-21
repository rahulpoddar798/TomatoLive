import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Database } from '../database/database.js';
import { Public } from '../auth/access.js';

@ApiTags('Health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly database: Database) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'HTTP process is running',
    schema: { example: { status: 'ok' } },
  })
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'PostgreSQL and PostGIS are reachable',
    schema: { example: { status: 'ready' } },
  })
  @ApiServiceUnavailableResponse({
    description: 'Database or extension unavailable',
    schema: {
      example: {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Service Unavailable',
          request_id: 'example-id',
        },
      },
    },
  })
  async ready() {
    try {
      await this.database.checkSpatialConnection();
    } catch {
      throw new ServiceUnavailableException();
    }
    return { status: 'ready' };
  }
}
