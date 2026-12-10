import { Module } from '@nestjs/common';
import { ShoppingController } from './shopping.controller.js';

@Module({
  controllers: [ShoppingController],
})
export class ShoppingModule {}
