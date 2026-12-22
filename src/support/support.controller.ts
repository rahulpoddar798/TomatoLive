import { Body, Controller, Post, HttpCode, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiResponse,
} from '@nestjs/swagger';
import { delayReason, orderStatus } from '../database/schema.js';
import { IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { CurrentActor, Roles } from '../auth/access.js';
import type { Actor } from '../auth/tokens.js';
import { SupportService } from './support.service.js';

class Question {
  @ApiProperty({ format: 'uuid' }) @IsUUID() order_id!: string;
  @ApiProperty({ maxLength: 500, example: 'Where is my order?' })
  @IsString()
  @MaxLength(500)
  @Matches(/\S/)
  question!: string;
}

class Answer {
  @ApiProperty({ example: 'Your order is ready and awaiting a rider.' })
  answer!: string;
  @ApiProperty({ enum: orderStatus.enumValues }) status!: string;
  @ApiProperty({ type: 'integer', nullable: true, minimum: 0 }) eta_seconds!:
    number | null;
  @ApiProperty({ enum: delayReason.enumValues, nullable: true, type: String })
  delay_reason!: string | null;
  @ApiProperty({ example: true }) grounded!: boolean;
  @ApiProperty({ enum: ['gemini', 'fallback'] }) source!: string;
}
class Assessment {
  @ApiProperty({ format: 'uuid' }) order_id!: string;
  @ApiProperty({ enum: delayReason.enumValues }) reason!: string;
  @ApiProperty({ type: 'object', additionalProperties: true })
  evidence!: Record<string, unknown>;
  @ApiProperty({ format: 'date-time' }) classified_at!: string;
}
class History {
  @ApiProperty({ type: [Assessment], maxItems: 50 }) assessments!: Assessment[];
}
@Controller('api')
@ApiResponse({ status: 401, description: 'Missing or invalid token' })
@ApiResponse({ status: 403, description: 'Wrong role or order owner' })
@ApiTags('Support')
@ApiBearerAuth()
export class SupportController {
  constructor(private readonly support: SupportService) {}
  @Roles('CUSTOMER')
  @ApiOperation({
    summary: 'Ask about your order status or delay',
    description:
      'One stateless request. The backend authorizes the order and renders verified facts. Source indicates whether Gemini selected the tool.',
  })
  @ApiResponse({ status: 400, description: 'Invalid question or order ID' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiOkResponse({ type: Answer })
  @Post('support/ask')
  @HttpCode(200)
  ask(@CurrentActor() actor: Actor, @Body() input: Question) {
    return this.support.ask(actor, input.order_id, input.question);
  }
  @Roles('ADMIN')
  @ApiOperation({
    summary:
      'Read the latest 50 on-demand delay assessments as an administrator',
  })
  @ApiOkResponse({ type: History })
  @Get('admin/support/delays')
  list() {
    return this.support.assessments();
  }
}
