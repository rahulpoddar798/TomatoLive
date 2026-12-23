import { Module } from '@nestjs/common';
import { Signals } from './signals.js';
import { Snapshots } from './snapshot.js';
import { OperationsModule } from '../operations/operations.module.js';
import { TrackingController } from './tracking.controller.js';

@Module({
  imports: [OperationsModule],
  controllers: [TrackingController],
  providers: [Signals, Snapshots],
  exports: [Snapshots],
})
export class TrackingModule {}
