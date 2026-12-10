import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AdminGuard, AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { InviteService } from '../auth/invite.service.js';
import { type AuthPayload, TokenService } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig, ItineraryItem, photos } from '../db/schema.js';
import { photoPath } from '../photos/photo-url.js';

type EventRow = typeof eventConfig.$inferSelect;

@Controller('event')
export class EventController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
    private readonly inviteService: InviteService,
  ) {}

  /** Lo único visible sin sesión: nombre y fecha, nunca la dirección. */
  @Get('public')
  async getPublicEvent() {
    const config = await this.findEvent();
    return {
      title: config.title,
      subtitle: config.subtitle,
      eventDate: config.eventDate,
    };
  }

  @Get()
  @UseGuards(AuthGuard)
  async getEvent(@CurrentUser() user: AuthPayload) {
    return this.toResponse(await this.findEvent(), user.isAdmin);
  }

  @Patch()
  @UseGuards(AuthGuard, AdminGuard)
  async updateEvent(
    @Body()
    body: {
      title?: string;
      subtitle?: string;
      eventDate?: string;
      locationName?: string;
      locationAddress?: string;
      mapsUrl?: string;
      wazeUrl?: string;
      itinerary?: ItineraryItem[];
      pinMode?: 'FAMILY' | 'GLOBAL';
      sharedPin?: string | null;
      giftBudget?: number;
      heroPhotoId?: string | null;
    },
  ) {
    const updates: Partial<typeof eventConfig.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.title?.trim()) updates.title = body.title.trim();
    if (body.subtitle !== undefined) updates.subtitle = body.subtitle.trim();
    if (body.eventDate) {
      const parsed = new Date(body.eventDate);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException('Fecha de evento inválida');
      }
      updates.eventDate = parsed;
    }
    if (body.locationName !== undefined) updates.locationName = body.locationName.trim();
    if (body.locationAddress !== undefined) updates.locationAddress = body.locationAddress.trim();
    if (body.mapsUrl !== undefined) updates.mapsUrl = this.cleanLink(body.mapsUrl);
    if (body.wazeUrl !== undefined) updates.wazeUrl = this.cleanLink(body.wazeUrl);
    if (Array.isArray(body.itinerary)) updates.itinerary = body.itinerary;
    if (body.pinMode && ['FAMILY', 'GLOBAL'].includes(body.pinMode)) {
      updates.pinMode = body.pinMode;
    }
    if (body.sharedPin !== undefined) {
      const pin = body.sharedPin ? body.sharedPin.trim() : null;
      if (pin && !/^\d{4}$/.test(pin)) {
        throw new BadRequestException('El PIN compartido debe tener exactamente 4 dígitos');
      }
      updates.sharedPin = pin;
    }
    if (typeof body.giftBudget === 'number' && body.giftBudget >= 0) {
      updates.giftBudget = body.giftBudget.toFixed(2);
    }
    if (body.heroPhotoId !== undefined) {
      updates.heroPhotoId = body.heroPhotoId
        ? await this.assertPhotoExists(body.heroPhotoId)
        : null;
    }

    const [updated] = await this.dbService.db
      .update(eventConfig)
      .set(updates)
      .where(eq(eventConfig.id, 'navidad-2026'))
      .returning();

    return this.toResponse(updated, true);
  }

  /** Cambia el código de invitación: los enlaces anteriores dejan de servir. */
  @Post('invite-code')
  @UseGuards(AuthGuard, AdminGuard)
  async regenerateInviteCode() {
    return { inviteCode: await this.inviteService.regenerate() };
  }

  private async findEvent(): Promise<EventRow> {
    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    if (!config) {
      throw new NotFoundException('El evento todavía no está creado. Ejecuta npm run db:seed.');
    }
    return config;
  }

  private async assertPhotoExists(photoId: string): Promise<string> {
    const [photo] = await this.dbService.db
      .select({ id: photos.id })
      .from(photos)
      .where(eq(photos.id, photoId));
    if (!photo) throw new BadRequestException('Esa foto ya no está en el álbum');
    return photo.id;
  }

  /** Solo enlaces web: evita que se cuele un "javascript:" en el botón del mapa. */
  private cleanLink(raw: string): string {
    const link = raw.trim();
    if (link && !/^https?:\/\//i.test(link)) {
      throw new BadRequestException('Los enlaces del mapa deben empezar con https://');
    }
    return link;
  }

  private toResponse(config: EventRow, isAdmin: boolean) {
    return {
      id: config.id,
      title: config.title,
      subtitle: config.subtitle,
      eventDate: config.eventDate,
      locationName: config.locationName,
      locationAddress: config.locationAddress,
      mapsUrl: config.mapsUrl,
      wazeUrl: config.wazeUrl,
      itinerary: config.itinerary,
      pinMode: config.pinMode,
      giftBudget: Number(config.giftBudget ?? 0),
      secretSantaLocked: config.secretSantaLocked,
      spotifyConfigured: Boolean(
        process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET,
      ),
      spotifyConnected: Boolean(config.spotifyRefreshToken),
      spotifyPlaylistId: config.spotifyPlaylistId,
      spotifyPlaylistUrl: config.spotifyPlaylistUrl,
      spotifyPlaylistName: config.spotifyPlaylistName,
      heroPhotoId: config.heroPhotoId,
      heroPhotoPath: config.heroPhotoId
        ? photoPath(this.tokenService, config.heroPhotoId, 'image')
        : null,
      // El código lo ve cualquiera de la familia para poder invitar a los demás.
      inviteCode: config.inviteCode,
      ...(isAdmin ? { sharedPin: config.sharedPin } : {}),
    };
  }
}
