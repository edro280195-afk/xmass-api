import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  /** TEMPORAL: muestra a cada quien con qué dirección llega su propia conexión. */
  @Get('diagnostico-conexion')
  connection(@Req() request: Request) {
    const header = (name: string) => request.headers[name] ?? null;
    return {
      ip: request.ip,
      forwardedFor: header('x-forwarded-for'),
      realIp: header('x-real-ip'),
      vercelForwardedFor: header('x-vercel-forwarded-for'),
      cfConnectingIp: header('cf-connecting-ip'),
      trueClientIp: header('true-client-ip'),
    };
  }
}
