import { spawnSync } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';

// Scan the index, including staged content subsequently edited in the working tree.
const privatePath =
  /(^|\/)(?:\.env(?!\.example$)(?:\..*)?|\.agents|\.tomato-handoff|AGENTS\.md|PROGRESS\.md|\.pgpass|\.netrc|id_rsa|id_ed25519)(?:\/|$)|\.(?:key|pem|p12|pfx|dump|sql\.gz)$/i;
const patterns = [
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  /\b(?:AIza[\w-]{30,}|sk-[\w-]{20,}|gh[pousr]_[\w-]{24,}|github_pat_[\w-]{25,}|whsec_[\w-]{8,}|npm_[\w-]{28,}|(?:AKIA|ASIA)[A-Z0-9]{16})/,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]{8,}/,
  /\b(?:JWT_SECRET|PAYMENT_WEBHOOK_SECRET|POSTGRES_PASSWORD|\w+_API_KEY)["']?[ \t]*[:=][ \t]*["']?(?!REPLACE_WITH_)[\w+/=.-]{16,}/i,
  /\bpostgres(?:ql)?:\/\/[^\s/:@]+:(?!\$|REPLACE_WITH_|synthetic@127\.0\.0\.1:1\/test\b)[^\s/@]+@/i,
];

function git(args, input) {
  const result = spawnSync('git', args, { input, maxBuffer: 64 * 1024 * 1024 });
  // Never dump subprocess buffers or matched lines into CI logs.
  if (result.status !== 0) throw new Error('Cannot read Git index safely');
  return result.stdout;
}

const entries = git(['ls-files', '--stage', '-z', '--full-name'])
  .toString()
  .split('\0')
  .filter(Boolean)
  .map((entry) => {
    const tab = entry.indexOf('\t');
    const [mode, id, stage] = entry.slice(0, tab).split(' ');
    if (stage !== '0' || mode === '160000')
      throw new Error('Unresolved index entry or submodule');
    return { id, path: entry.slice(tab + 1) };
  });
const objects = git(
  ['cat-file', '--batch'],
  entries.map((e) => e.id + '\n').join(''),
);
let offset = 0;
for (const { id, path } of entries) {
  const end = objects.indexOf(10, offset);
  const [hash, type, size] = objects.toString('ascii', offset, end).split(' ');
  if (
    hash !== id ||
    type !== 'blob' ||
    end < 0 ||
    !Number.isSafeInteger(Number(size))
  )
    throw new Error('Unexpected Git object');
  offset = end + 1 + Number(size);
  if (objects[offset] !== 10) throw new Error('Incomplete Git object');
  const content = objects.toString('utf8', end + 1, offset++);
  if (
    privatePath.test(path) ||
    patterns.some((pattern) => pattern.test(content))
  ) {
    console.error(
      'Private file or possible credential in',
      JSON.stringify(path),
    );
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log('Checked', entries.length, 'indexed files.');
