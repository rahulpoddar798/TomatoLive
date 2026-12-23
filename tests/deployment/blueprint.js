import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';

export function evaluationConfig() {
  const blueprint = load(readFileSync('render.yaml', 'utf8'));
  assert.deepEqual(Object.keys(blueprint).sort(), ['databases', 'services']);
  assert.equal(blueprint.services.length, 1);
  assert.equal(blueprint.databases.length, 1);
  const [web] = blueprint.services;
  const [db] = blueprint.databases;
  assert.equal(web.type, 'web');
  assert.equal(web.runtime, 'docker');
  assert.equal(web.plan, 'free');
  assert.equal(web.autoDeployTrigger, 'off');
  assert.equal(web.branch, 'main');
  assert.equal(web.dockerCommand, 'node dist/render.js');
  assert.equal(web.healthCheckPath, '/health/ready');
  assert.ok(web.region && db.region === web.region);
  assert.equal(db.plan, 'free');
  assert.equal(db.postgresMajorVersion, '17');
  assert.deepEqual(db.ipAllowList, []);
  for (const resource of [web, db]) {
    for (const field of [
      'disk',
      'diskSizeGB',
      'scaling',
      'numInstances',
      'readReplicas',
      'highAvailability',
      'previews',
      'preDeployCommand',
    ]) {
      assert.ok(!(field in resource), 'Unexpected field ' + field);
    }
  }
  const vars = new Map(web.envVars.map((entry) => [entry.key, entry]));
  assert.equal(vars.size, web.envVars.length);
  assert.equal(vars.size, 6);
  assert.equal(vars.get('DATABASE_URL')?.fromDatabase?.name, db.name);
  assert.equal(
    vars.get('DATABASE_URL')?.fromDatabase?.property,
    'connectionString',
  );
  for (const key of ['JWT_SECRET', 'PAYMENT_WEBHOOK_SECRET']) {
    const entry = vars.get(key);
    assert.ok(
      entry?.sync === false && Object.keys(entry).length === 2,
      key + ' must be supplied privately',
    );
  }
  for (const entry of web.envVars) {
    if (!entry.key.startsWith('ENABLE_')) assert.ok(!('value' in entry));
  }
  const flags = {};
  for (const key of ['ENABLE_EVAL', 'ENABLE_BATCHING', 'ENABLE_SURGE']) {
    const value = vars.get(key)?.value;
    assert.ok(value === (key === 'ENABLE_EVAL' ? 'true' : 'false'), key);
    flags[key] = value;
  }
  return {
    command: web.dockerCommand.split(' '),
    health: web.healthCheckPath,
    flags,
  };
}
