import { Module } from '@nestjs/common';
import { CloudPhotoStorage } from './cloud-storage.js';
import { PhotosController } from './photos.controller.js';

@Module({
  controllers: [PhotosController],
  providers: [CloudPhotoStorage],
})
export class PhotosModule {}
