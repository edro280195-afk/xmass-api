import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { and, eq, isNotNull } from 'drizzle-orm';
import { AdminGuard, AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { type EventRow, InviteService } from '../auth/invite.service.js';
import { type AuthPayload, TokenService } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig, type ItineraryItem, photos, wishlistItems } from '../db/schema.js';
import { CloudPhotoStorage } from '../photos/cloud-storage.js';
import { photoPath } from '../photos/photo-url.js';
import { findEvent } from './find-event.js';

/** Los datos de la celebración de quien tiene la sesión abierta. */
@Controller('event')
@UseGuards(AuthGuard)
export class EventController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
    private readonly inviteService: InviteService,
    private readonly cloud: CloudPhotoStorage,
  ) {}

  @Get()
  async getEvent(@CurrentUser() user: AuthPayload) {
    return this.toResponse(await findEvent(this.dbService, user.eventId), user.isAdmin);
  }

  @Patch()
  @UseGuards(AdminGuard)
  async updateEvent(
    @CurrentUser() user: AuthPayload,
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

    if (body.title?.trim()) updates.title = body.title.trim().slice(0, 60);
    if (body.subtitle !== undefined) updates.subtitle = body.subtitle.trim().slice(0, 120);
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
    if (Array.isArray(body.itinerary)) updates.itinerary = body.itinerary.slice(0, 40);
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
        ? await this.assertPhotoExists(body.heroPhotoId, user.eventId)
        : null;
    }

    const [updated] = await this.dbService.db
      .update(eventConfig)
      .set(updates)
      .where(eq(eventConfig.id, user.eventId))
      .returning();

    return this.toResponse(updated, true);
  }

  /** Cambia el código de invitación: los QR y enlaces anteriores dejan de servir. */
  @Post('invite-code')
  @UseGuards(AdminGuard)
  async regenerateInviteCode(@CurrentUser() user: AuthPayload) {
    return { inviteCode: await this.inviteService.regenerate(user.eventId) };
  }

  /** Borra la celebración completa: gente, fotos, listas y todo lo demás. */
  @Delete()
  @UseGuards(AdminGuard)
  async deleteEvent(@CurrentUser() user: AuthPayload) {
    const [albumPhotos, wishPhotos] = await Promise.all([
      this.dbService.db
        .select({ cloudId: photos.cloudId })
        .from(photos)
        .where(and(eq(photos.eventId, user.eventId), isNotNull(photos.cloudId))),
      this.dbService.db
        .select({ cloudId: wishlistItems.cloudId })
        .from(wishlistItems)
        .where(and(eq(wishlistItems.eventId, user.eventId), isNotNull(wishlistItems.cloudId))),
    ]);

    // Las fotos de la nube se borran primero; si alguna falla, se puede reintentar.
    for (const { cloudId } of [...albumPhotos, ...wishPhotos]) {
      if (cloudId) await this.cloud.remove(cloudId);
    }

    await this.dbService.db.delete(eventConfig).where(eq(eventConfig.id, user.eventId));
    return { deleted: true };
  }

  private async assertPhotoExists(photoId: string, eventId: string): Promise<string> {
    const [photo] = await this.dbService.db
      .select({ id: photos.id })
      .from(photos)
      .where(and(eq(photos.id, photoId), eq(photos.eventId, eventId)));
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

  private toResponse(event: EventRow, isAdmin: boolean) {
    return {
      id: event.id,
      title: event.title,
      subtitle: event.subtitle,
      eventDate: event.eventDate,
      locationName: event.locationName,
      locationAddress: event.locationAddress,
      mapsUrl: event.mapsUrl,
      wazeUrl: event.wazeUrl,
      itinerary: event.itinerary,
      pinMode: event.pinMode,
      giftBudget: Number(event.giftBudget ?? 0),
      secretSantaLocked: event.secretSantaLocked,
      heroPhotoId: event.heroPhotoId,
      heroPhotoPath: event.heroPhotoId
        ? photoPath(this.tokenService, event.heroPhotoId, 'image')
        : null,
      // El código lo ve cualquiera de la familia para poder invitar a los demás.
      inviteCode: event.inviteCode,
      ...(isAdmin ? { sharedPin: event.sharedPin } : {}),
    };
  }
}
