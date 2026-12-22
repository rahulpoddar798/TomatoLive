import { Module } from '@nestjs/common';
import { TrackingModule } from '../tracking/tracking.module.js';
import { SupportController } from './support.controller.js';
import { SupportService } from './support.service.js';
import { OrderTools } from './tools.js';
import { Gemini } from './gemini.js';

@Module({
  imports: [TrackingModule],
  controllers: [SupportController],
  providers: [
    OrderTools,
    SupportService,
    { provide: Gemini, useFactory: () => new Gemini() },
  ],
})
export class SupportModule {}
