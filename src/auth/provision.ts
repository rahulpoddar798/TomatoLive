import 'reflect-metadata';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { isEmail } from 'class-validator';
import { readSettings } from '../config/settings.js';
import { Database } from '../database/database.js';
import {
  actorRole,
  restaurants,
  riders,
  riderSlots,
  users,
  wgs84,
} from '../database/schema.js';
import { hashPassword } from './password.js';

async function readPassword() {
  const interactive = Boolean(process.stdin.isTTY);
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: interactive,
  });
  try {
    if (interactive) process.stderr.write('Password (hidden): ');
    for await (const line of rl) return line;
    return '';
  } finally {
    rl.close();
    if (interactive) process.stderr.write('\n');
  }
}

async function main() {
  const [roleArg, emailArg, ...args] = process.argv.slice(2);
  const role = actorRole.enumValues.find((value) => value === roleArg);
  const email = emailArg?.toLowerCase();
  if (!role || !email || !isEmail(email) || email.length > 254)
    throw new Error();
  const capacity = Number(args[0]);
  const [name, latText, lngText] = args;
  const lat = Number(latText),
    lng = Number(lngText);
  if (role === 'RESTAURANT') {
    if (
      args.length !== 3 ||
      !name?.trim() ||
      !latText?.trim() ||
      !lngText?.trim() ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    )
      throw new Error();
  } else if (role === 'RIDER') {
    if (
      args.length !== 1 ||
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 20
    )
      throw new Error();
  } else if (args.length) throw new Error();
  const password = await readPassword();
  if (password.length < 12 || password.length > 256) throw new Error();
  const passwordHash = await hashPassword(password);
  const database = new Database(readSettings(process.env).databaseUrl);
  try {
    const id = await database.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email, role, passwordHash })
        .returning({ id: users.id });
      if (!user) throw new Error();
      if (role === 'RESTAURANT') {
        await tx
          .insert(restaurants)
          .values({ id: user.id, name: name!, pickup: wgs84({ lat, lng }) });
      }
      if (role === 'RIDER') {
        await tx.insert(riders).values({ id: user.id });
        await tx.insert(riderSlots).values(
          Array.from({ length: capacity }, (_, i) => ({
            riderId: user.id,
            slotNo: i + 1,
          })),
        );
      }
      return user.id;
    });
    process.stdout.write(JSON.stringify({ id, role }) + '\n');
  } finally {
    await database.onApplicationShutdown();
  }
}
main().catch(() => {
  process.stderr.write(
    'Provisioning failed. Check role, unique email, profile arguments, password length (12–256) and database.\n',
  );
  process.exitCode = 1;
});
