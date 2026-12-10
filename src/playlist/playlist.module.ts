import { Module } from '@nestjs/common';
import { PlaylistController } from './playlist.controller.js';
import { SpotifyService } from './spotify.service.js';

@Module({
  controllers: [PlaylistController],
  providers: [SpotifyService],
})
export class PlaylistModule {}
