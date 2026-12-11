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

  /**
   * TEMPORAL: muestra a cada quien por dónde pasó su propia visita. Solo enseña
   * valores que sean direcciones, nunca llaves ni firmas de los intermediarios.
   */
  @Get('diagnostico-conexion')
  connection(@CurrentVisitor() visitor: Visitor, @Req() request: Request) {
    const addresses = Object.entries(request.headers).filter(
      ([name, value]) =>
        !/token|signature|secret|auth|cookie|key/i.test(name) &&
        /^[0-9a-f:., ]*(\d{1,3}(\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:]+)[0-9a-f:., ]*$/i.test(String(value)),
    );
    return { ...visitor, names: Object.keys(request.headers), addresses: Object.fromEntries(addresses) };
  }
}
