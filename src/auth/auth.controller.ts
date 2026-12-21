import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Identity, LoginResponse } from './requests.js';
import {
  Body,
  Controller,
  Get,
  Post,
  Header,
  HttpCode,
  UnauthorizedException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { users } from '../database/schema.js';
import { CurrentActor, Public } from './access.js';
import { LoginRequest } from './requests.js';
import { matchesPassword } from './password.js';
import { Tokens, type Actor } from './tokens.js';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly database: Database,
    private readonly tokens: Tokens,
  ) {}
  @ApiBearerAuth()
  @ApiOkResponse({ type: Identity })
  @ApiUnauthorizedResponse()
  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@CurrentActor() actor: Actor) {
    return actor;
  }

  @Public()
  @ApiOkResponse({ type: LoginResponse })
  @ApiUnauthorizedResponse()
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(@Body() body: LoginRequest) {
    const [user] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.email, body.email.toLowerCase()))
      .limit(1);
    const valid = await matchesPassword(body.password, user?.passwordHash);
    if (!user || !valid) throw new UnauthorizedException();
    return {
      id: user.id,
      role: user.role,
      token: await this.tokens.issue(user),
    };
  }
}
