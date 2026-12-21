import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EvalController } from './eval.controller.js';

@Module({ imports: [AuthModule], controllers: [EvalController] })
export class EvalModule {}
