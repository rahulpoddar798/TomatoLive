import { Module } from '@nestjs/common';
import { PaymentVerifier } from './verifier.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    {
      provide: PaymentVerifier,
      useFactory: () => new PaymentVerifier(process.env.PAYMENT_WEBHOOK_SECRET),
    },
  ],
})
export class PaymentsModule {}
