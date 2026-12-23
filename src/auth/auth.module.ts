import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './access.js';
import { Tokens } from './tokens.js';
import { AuthController } from './auth.controller.js';
import { RiderController } from './rider.controller.js';
import { RateLimits } from '../operations/limits.js';
import { RateLimitGuard } from '../operations/rate-limit.guard.js';

@Module({
  controllers: [AuthController, RiderController],
  providers: [
    { provide: Tokens, useFactory: () => new Tokens(process.env.JWT_SECRET) },
    { provide: APP_GUARD, useClass: AccessGuard },
    // Resolve the actor and check their role before spending a token.
    RateLimits,
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
  exports: [Tokens],
})
export class AuthModule {}
