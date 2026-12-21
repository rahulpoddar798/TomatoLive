import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ['scrypt-v1', salt.toString('hex'), key.toString('hex')].join('$');
}

export async function matchesPassword(
  password: string,
  hash: string | null | undefined,
) {
  const parts = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(hash ?? '');
  // Do the same expensive work for unknown accounts and token-only fixtures.
  const actual = await derive(
    password,
    parts ? Buffer.from(parts[1]!, 'hex') : Buffer.alloc(16),
  );
  return !!parts && timingSafeEqual(actual, Buffer.from(parts[2]!, 'hex'));
}
