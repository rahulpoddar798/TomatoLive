import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';

const script = fileURLToPath(
  new URL('../../scripts/check-secrets.js', import.meta.url),
);

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'tomato-scan-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  const git = (...args) => execFileSync('git', args, { cwd, env });
  git('init', '--quiet');
  return {
    stage(name, data) {
      writeFileSync(join(cwd, name), data);
      git('add', '-f', '--', name);
      writeFileSync(join(cwd, name), 'clean');
    },
    scan: () =>
      spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' }),
  };
}

test('allows env template and runtime interpolation', (t) => {
  const repo = fixture(t);
  repo.stage(
    '.env.example',
    'JWT_SECRET=REPLACE_WITH_JWT_HEX\nGEMINI_API_KEY=\nGEMINI_MODEL=gemini-3.5-flash-lite',
  );
  repo.stage('compose.yaml', 'postgresql://user:${PASSWORD}@db');
  const result = repo.scan();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Checked 2 indexed files/);
});

test('rejects private files and staged literals without printing their contents', (t) => {
  const repo = fixture(t);
  const marker = 'x'.repeat(40);
  const samples = [
    'AIza' + marker,
    'sk-proj-' + marker,
    'github_pat_' + marker,
    'whsec_' + marker,
    'JWT_SECRET=' + marker,
    'postgresql://test:' + marker + '@localhost/db',
    '-----BEGIN ' + 'PRIVATE KEY-----' + marker,
    'eyJabc.def.' + marker,
  ];
  const names = ['.env.local', 'PROGRESS.md', 'server.key'];
  names.forEach((name) => repo.stage(name, 'private'));
  samples.forEach((value, i) => repo.stage('sample ' + i, value));
  const result = repo.scan();
  assert.equal(result.status, 1);
  assert.equal((result.stdout + result.stderr).includes(marker), false);
  for (const name of [...names, ...samples.map((_, i) => 'sample ' + i)])
    assert.ok(result.stderr.includes(JSON.stringify(name)), name);
});
