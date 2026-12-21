import { describe, expect, it } from '@jest/globals';
import { readSettings } from '../../dist/config/settings.js';

const url = 'postgresql://localhost:15432/tomato';

describe('settings', () => {
  it('uses the default port or honors the configured port', () => {
    expect(readSettings({ DATABASE_URL: url })).toEqual({
      port: 3000,
      databaseUrl: url,
    });
    expect(readSettings({ DATABASE_URL: url, PORT: '8080' }).port).toBe(8080);
  });

  it.each(['', '0', '3.5', '123abc', '-1', '65536', '1e2'])(
    'rejects port %j',
    (PORT) => {
      expect(() => readSettings({ PORT, DATABASE_URL: url })).toThrow(/PORT/);
    },
  );

  it.each([
    undefined,
    'canary',
    'postgres:///missing',
    'http://canary@localhost:15432',
  ])(
    'rejects an invalid database URL without returning it (%#)',
    (DATABASE_URL) => {
      const read = () => readSettings({ DATABASE_URL });
      expect(read).toThrow(/DATABASE_URL/);
      expect(read).not.toThrow(/canary/);
    },
  );
});
