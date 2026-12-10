import { Module } from '@nestjs/common';
import { AliasGeneratorService } from './alias-generator.service.js';
import { FamiliesController } from './families.controller.js';

@Module({
  controllers: [FamiliesController],
  providers: [AliasGeneratorService],
  exports: [AliasGeneratorService],
})
export class FamiliesModule {}
