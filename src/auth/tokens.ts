import { jwtVerify, SignJWT } from 'jose';
import { actorRole } from '../database/schema.js';

export type Role = (typeof actorRole.enumValues)[number];
export interface Actor {
  id: string;
  role: Role;
}

const issuer = 'tomato-live';
const audience = 'tomato-live-api';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export class Tokens {
  private readonly key: Uint8Array;

  constructor(secret: string | undefined) {
    if (!secret || !/^[0-9a-f]{64}$/i.test(secret)) {
      throw new Error('JWT_SECRET must contain 32 random bytes encoded as hex');
    }
    this.key = Buffer.from(secret, 'hex');
  }

  issue(actor: Actor) {
    return new SignJWT({ role: actor.role })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(actor.id)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(this.key);
  }

  async verify(token: string): Promise<Actor> {
    return (await this.session(token)).actor;
  }

  async session(token: string) {
    const { payload } = await jwtVerify(token, this.key, {
      algorithms: ['HS256'],
      typ: 'JWT',
      issuer,
      audience,
      requiredClaims: ['exp', 'iat', 'sub', 'role'],
      maxTokenAge: '1h',
    });
    const role = actorRole.enumValues.find((value) => value === payload.role);
    if (!role || typeof payload.sub !== 'string' || !uuid.test(payload.sub)) {
      throw new Error('Invalid actor');
    }
    if (typeof payload.exp !== 'number' || typeof payload.iat !== 'number')
      throw new Error('Invalid lifetime');
    return {
      actor: { id: payload.sub, role },
      expiresAt: Math.min(payload.exp, payload.iat + 3600) * 1000,
    };
  }
}
