import { Module } from '@nestjs/common';
import { PlaylistController } from './playlist.controller.js';

@Module({
  controllers: [PlaylistController],
})
export class PlaylistModule {}
