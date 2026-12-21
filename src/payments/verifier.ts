import { createHmac, timingSafeEqual } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';

export class PaymentVerifier {
  private readonly secret: string;

  constructor(secret: string | undefined) {
    if (!secret?.trim() || secret === 'REPLACE_WITH_WEBHOOK_HEX') {
      throw new Error('PAYMENT_WEBHOOK_SECRET is required');
    }
    this.secret = secret;
  }

  verify(
    header: string | string[] | undefined,
    raw: Buffer | undefined,
    now = Math.floor(Date.now() / 1000),
  ) {
    const match =
      typeof header === 'string' &&
      /^t=([1-9][0-9]{0,12}),v1=([0-9a-fA-F]{64})$/.exec(header);
    if (
      !match ||
      !match[1] ||
      !match[2] ||
      !raw ||
      Math.abs(Number(match[1]) - now) > 300
    ) {
      throw new UnauthorizedException();
    }
    const expected = createHmac('sha256', this.secret)
      .update(match[1] + '.')
      .update(raw)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(match[2], 'hex')))
      throw new UnauthorizedException();
  }
}
