import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { actorRole, orderStatus } from '../../dist/database/schema.js';
import { requireTransition } from '../../dist/orders/transitions.js';

test('all 288 combinations of role, previous status, target and payment', () => {
  const allowed = {
    CUSTOMER: ['PLACED CANCELLED'],
    RESTAURANT: [
      'PLACED ACCEPTED',
      'ACCEPTED READY',
      'PLACED CANCELLED',
      'ACCEPTED CANCELLED',
      'READY CANCELLED',
    ],
    RIDER: ['READY PICKED_UP', 'PICKED_UP DELIVERED'],
    ADMIN: ['PLACED CANCELLED', 'ACCEPTED CANCELLED', 'READY CANCELLED'],
  };
  let cases = 0;
  for (const role of actorRole.enumValues)
    for (const from of orderStatus.enumValues)
      for (const to of orderStatus.enumValues)
        for (const paid of [false, true]) {
          const run = () => requireTransition(role, from, to, paid);
          if (
            allowed[role].includes(from + ' ' + to) &&
            (paid || to === 'CANCELLED')
          )
            assert.doesNotThrow(run);
          else
            assert.throws(
              run,
              (e) =>
                e instanceof ConflictException ||
                e instanceof ForbiddenException,
            );
          cases++;
        }
  assert.equal(cases, 288);
});
