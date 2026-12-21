import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './access.js';
import { Tokens } from './tokens.js';
import { AuthController } from './auth.controller.js';
import { RiderController } from './rider.controller.js';

@Module({
  controllers: [AuthController, RiderController],
  providers: [
    { provide: Tokens, useFactory: () => new Tokens(process.env.JWT_SECRET) },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [Tokens],
})
export class AuthModule {}
