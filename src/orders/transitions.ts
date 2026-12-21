import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { orderStatus } from '../database/schema.js';
import type { Role } from '../auth/tokens.js';

type Status = (typeof orderStatus.enumValues)[number];
export class StatusRequest {
  @ApiProperty({ enum: orderStatus.enumValues })
  @IsIn(orderStatus.enumValues)
  status!: Status;
}

const steps: Partial<Record<Status, { from: Status; role: Role }>> = {
  ACCEPTED: { from: 'PLACED', role: 'RESTAURANT' },
  READY: { from: 'ACCEPTED', role: 'RESTAURANT' },
  PICKED_UP: { from: 'READY', role: 'RIDER' },
  DELIVERED: { from: 'PICKED_UP', role: 'RIDER' },
};

// The caller verifies ownership against the locked order and any active assignment.
export function requireTransition(
  role: Role,
  from: Status,
  to: Status,
  paid: boolean,
) {
  if (to === 'CANCELLED') {
    if (role === 'RIDER') throw new ForbiddenException();
    if (from === 'PLACED') return;
    if (role !== 'CUSTOMER' && (from === 'ACCEPTED' || from === 'READY'))
      return;
    throw new ConflictException();
  }
  const step = steps[to];
  if (!step) throw new ConflictException();
  if (role !== step.role) throw new ForbiddenException();
  if (from !== step.from || !paid) throw new ConflictException();
}
