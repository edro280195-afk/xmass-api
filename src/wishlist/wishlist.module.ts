import { Module } from '@nestjs/common';
import { LinkPreviewService } from './link-preview.service.js';
import { WishlistController } from './wishlist.controller.js';

@Module({
  controllers: [WishlistController],
  providers: [LinkPreviewService],
})
export class WishlistModule {}
