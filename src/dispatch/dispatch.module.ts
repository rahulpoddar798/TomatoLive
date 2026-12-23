import { Module } from '@nestjs/common';
import { OffersController } from './offers.controller.js';
import { OffersService } from './offers.service.js';
import { RouteController } from './route.controller.js';
@Module({
  controllers: [OffersController, RouteController],
  providers: [OffersService],
})
export class DispatchModule {}
