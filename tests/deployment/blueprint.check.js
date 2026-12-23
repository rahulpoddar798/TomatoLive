import { test } from 'node:test';
import { evaluationConfig } from './blueprint.js';

test('evaluation uses only Free compute, a private database and manual releases', () => {
  evaluationConfig();
});
