import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { Tokens, type Actor, type Role } from './tokens.js';

const publicKey = Symbol('public');
const roleKey = Symbol('roles');
export const Public = () => SetMetadata(publicKey, true);
export const Roles = (...roles: Role[]) => SetMetadata(roleKey, roles);
type AuthRequest = FastifyRequest & { actor: Actor; expiresAt: number };
export const SessionExpiry = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthRequest>().expiresAt,
);
export const CurrentActor = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthRequest>().actor,
);

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: Tokens,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(publicKey, targets))
      return true;
    const request = ctx.switchToHttp().getRequest<AuthRequest>();
    const token = /^Bearer ([^\s]+)$/i.exec(
      request.headers.authorization ?? '',
    )?.[1];
    if (!token) throw new UnauthorizedException();
    try {
      const session = await this.tokens.session(token);
      request.actor = session.actor;
      request.expiresAt = session.expiresAt;
    } catch {
      throw new UnauthorizedException();
    }
    const allowed = this.reflector.getAllAndOverride<Role[]>(roleKey, targets);
    if (allowed && !allowed.includes(request.actor.role))
      throw new ForbiddenException();
    return true;
  }
}
