import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module.js';
import { AuthModule } from './auth/auth.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { LocationModule } from './location/location.module.js';
import { DispatchModule } from './dispatch/dispatch.module.js';
import { TrackingModule } from './tracking/tracking.module.js';
import { SupportModule } from './support/support.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { HomeController } from './http/home.controller.js';

@Module({
  controllers: [HomeController],
  imports: [
    HealthModule,
    AuthModule,
    OrdersModule,
    PaymentsModule,
    LocationModule,
    DispatchModule,
    TrackingModule,
    SupportModule,
    OperationsModule,
  ],
})
export class AppModule {}
