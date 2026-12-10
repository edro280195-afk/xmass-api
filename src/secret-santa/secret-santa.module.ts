import { Module } from '@nestjs/common';
import { SecretSantaController } from './secret-santa.controller.js';

@Module({
  controllers: [SecretSantaController],
})
export class SecretSantaModule {}
