import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Actor } from '../auth/tokens.js';
import { RateLimits, operation, policies } from './limits.js';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly limits: RateLimits) {}

  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest & { actor?: Actor }>();
    const policy = policies.get(
      operation(request.method, request.routeOptions.url),
    );
    if (!policy) return true;
    const identity =
      policy.by === 'ip' ? request.ip : request.actor?.id.toLowerCase();
    if (!identity) throw new UnauthorizedException();
    const retry = this.limits.take(policy, identity);
    if (!retry) return true;
    const reply = http.getResponse<FastifyReply>();
    reply
      .header('Retry-After', String(retry))
      .header('Cache-Control', 'no-store');
    throw new HttpException('Too Many Requests', HttpStatus.TOO_MANY_REQUESTS);
  }
}
