import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { cleanText } from '../common/text.js';
import { isPushEndpoint } from './messages.js';
import { NotificationsService } from './notifications.service.js';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('key')
  @UseGuards(AuthGuard)
  async key() {
    return { publicKey: await this.notifications.publicKey() };
  }

  @Post('subscribe')
  @UseGuards(AuthGuard)
  async subscribe(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; wantsFun?: unknown },
  ) {
    const endpoint = cleanText(body.endpoint, 1000);
    const p256dh = cleanText(body.keys?.p256dh, 200);
    const auth = cleanText(body.keys?.auth, 100);
    if (!isPushEndpoint(endpoint) || !p256dh || !auth) {
      throw new BadRequestException('Este navegador no pudo activar los avisos');
    }
    const wantsFun = typeof body.wantsFun === 'boolean' ? body.wantsFun : undefined;
    return this.notifications.subscribe(user, { endpoint, p256dh, auth }, wantsFun);
  }

  @Post('unsubscribe')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async unsubscribe(@CurrentUser() user: AuthPayload, @Body() body: { endpoint?: unknown }) {
    await this.notifications.unsubscribe(user, cleanText(body.endpoint, 1000));
    return { unsubscribed: true };
  }

  @Post('test')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async test(@CurrentUser() user: AuthPayload, @Body() body: { endpoint?: unknown }) {
    return { sent: await this.notifications.sendTest(user, cleanText(body.endpoint, 1000)) };
  }

  /**
   * Lo toca un reloj de fuera (GitHub Actions) para despertar al servidor gratuito.
   * No pide sesión porque no hace daño: el aviso sale máximo una vez al día.
   */
  @Post('tick')
  @HttpCode(200)
  tick() {
    return this.notifications.sendDailySurprise();
  }
}
