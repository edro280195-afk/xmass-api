import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AppService } from './app.service.js';
import { CurrentVisitor, type Visitor } from './auth/visitor.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  /** TEMPORAL: muestra a cada quien cómo lo reconoce el servidor. */
  @Get('diagnostico-conexion')
  connection(@CurrentVisitor() visitor: Visitor, @Req() request: Request) {
    return { ...visitor, vercelForwardedFor: request.headers['x-vercel-forwarded-for'] ?? null };
  }
}
