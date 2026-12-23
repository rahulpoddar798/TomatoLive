import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
} from '@nestjs/swagger';
import { Roles, CurrentActor, SessionExpiry } from '../auth/access.js';
import type { Actor } from '../auth/tokens.js';
import { Signals } from './signals.js';
import { Snapshots } from './snapshot.js';
import { Metrics } from '../operations/metrics.js';

type State = Awaited<ReturnType<Snapshots['read']>>;
@Controller('api/orders')
@ApiTags('Orders')
@ApiBearerAuth()
export class TrackingController implements OnModuleDestroy {
  private readonly streams = new Set<() => void>();
  constructor(
    private readonly signals: Signals,
    private readonly snapshots: Snapshots,
    private readonly metrics: Metrics,
  ) {}
  onModuleDestroy() {
    this.streams.forEach((close) => close());
  }

  @Roles('CUSTOMER')
  @ApiOperation({
    summary: 'Track an owned order using server-sent events',
    description:
      'Each tracking event carries a full JSON snapshot. Reconnect for the latest state. Location is available only for a fresh accepted rider. ETA uses seconds and UTC timestamps. Delivery, cancellation and token expiry close the stream.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Full snapshots with 15-second heartbeat comments',
    content: {
      'text/event-stream': {
        schema: { type: 'string' },
        example:
          'event: tracking\ndata: {"order_id":"00ae7545-4ee4-4fb7-8869-4e5a339fb26c","status":"READY","assigned":false,"location":null,"promised_at":"2026-12-21T12:20:00.000Z","eta_seconds":null,"eta_at":null,"observed_at":"2026-12-21T12:05:00.000Z"}\n\n',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid order ID' })
  @ApiResponse({ status: 401, description: 'Missing or invalid bearer token' })
  @ApiResponse({
    status: 403,
    description: 'Only the owning customer can track this order',
  })
  @ApiResponse({ status: 404, description: 'Unknown order' })
  @ApiResponse({ status: 503, description: 'Tracking listener unavailable' })
  @Get(':id/track')
  async track(
    @Param('id', ParseUUIDPipe) key: string,
    @CurrentActor() actor: Actor,
    @SessionExpiry() expiry: number,
    @Res() reply: FastifyReply,
  ) {
    const id = key.toLowerCase();
    const output = reply.raw;
    let dirty = false,
      busy = true,
      closed = false;
    let heartbeat: NodeJS.Timeout | undefined,
      deadline: NodeJS.Timeout | undefined,
      stale: NodeJS.Timeout | undefined;
    const unsubscribe = await this.signals.subscribe(id, wake).catch(() => {
      throw new ServiceUnavailableException();
    });
    let release: (() => void) | undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      release?.();
      clearTimeout(deadline);
      clearTimeout(stale);
      clearInterval(heartbeat);
      unsubscribe();
      this.streams.delete(close);
      if (reply.sent && !output.destroyed && !output.writableEnded)
        output.end();
    };
    const write = (frame: string) => {
      if (closed || Date.now() >= expiry || output.destroyed) {
        close();
        return;
      }
      // Slow consumers reconnect to the latest state instead of buffering GPS history.
      if (!output.write(frame)) close();
    };
    const send = (state: State) => {
      if (closed) return;
      clearTimeout(stale);
      write('event: tracking\ndata: ' + JSON.stringify(state) + '\n\n');
      if (closed) return;
      if (state.status === 'DELIVERED' || state.status === 'CANCELLED') {
        close();
        return;
      }
      if (state.location) {
        const remaining =
          60000 +
          Date.parse(state.location.last_seen_at) -
          Date.parse(state.observed_at);
        stale = setTimeout(wake, Math.max(1, remaining));
      }
    };
    // Only one snapshot query per stream at a time. Changes during a read force another read.
    const refresh = async () => {
      busy = true;
      try {
        while (dirty && !closed) {
          dirty = false;
          send(await this.snapshots.read(actor, id));
        }
      } catch {
        close();
      } finally {
        busy = false;
      }
    };
    function wake() {
      dirty = true;
      if (!busy && !closed) void refresh();
    }
    output.once('close', close);
    output.once('error', close);
    this.streams.add(close);
    try {
      const initial = await this.snapshots.read(actor, id);
      if (closed || output.destroyed) {
        close();
        return;
      }
      if (Date.now() >= expiry) throw new UnauthorizedException();
      reply.hijack();
      output.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
        'X-Request-Id': reply.request.id,
      });
      release = this.metrics.opened(reply.elapsedTime);
      deadline = setTimeout(close, expiry - Date.now());
      heartbeat = setInterval(() => {
        write(': heartbeat\n\n');
        wake();
      }, 15000);
      send(initial);
      busy = false;
      if (dirty) wake();
    } catch (error) {
      close();
      if (!reply.sent) throw error;
    }
  }
}
