import { Module } from '@nestjs/common';
import { Signals } from './signals.js';
import { Snapshots } from './snapshot.js';
import { TrackingController } from './tracking.controller.js';

@Module({
  controllers: [TrackingController],
  providers: [Signals, Snapshots],
  exports: [Snapshots],
})
export class TrackingModule {}
