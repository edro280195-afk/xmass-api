import { Global, Module } from '@nestjs/common';
import { CloudPhotoStorage } from './cloud-storage.js';

/** El almacén de fotos lo usan el álbum, las listas de regalos y el borrado de cuentas. */
@Global()
@Module({
  providers: [CloudPhotoStorage],
  exports: [CloudPhotoStorage],
})
export class StorageModule {}
