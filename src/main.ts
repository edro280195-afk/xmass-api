import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: process.env.FRONTEND_URL
      ? [process.env.FRONTEND_URL.replace(/\/$/, ''), 'http://localhost:4200']
      : true,
    credentials: true,
  });

  // Las fotos del álbum llegan dentro del JSON, ya reducidas por el celular.
  app.useBodyParser('json', { limit: '4mb' });

  // En un hosting hay un proxy delante: sin esto todos compartirían la misma IP
  // y el límite de intentos de PIN bloquearía a toda la familia a la vez.
  if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`Xmass 2026 API escuchando en http://localhost:${port}/api`);
}
await bootstrap();
