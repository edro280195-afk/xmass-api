import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { and, count, desc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { type AuthPayload, TokenService } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig, familyGroups, members, photos } from '../db/schema.js';
import { CloudPhotoStorage, cloudThumbUrl, type StoredImage } from './cloud-storage.js';
import { decodeImageDataUrl } from './photo-data.js';
import { photoPath, type PhotoVariant } from './photo-url.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_THUMB_BYTES = 200 * 1024;
// El espacio gratuito se reparte entre muchas familias: cada álbum tiene su tope.
const DATABASE_LIMITS = { perEvent: 40, perMember: 20 };
const CLOUD_LIMITS = { perEvent: 200, perMember: 100 };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('photos')
export class PhotosController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
    private readonly cloud: CloudPhotoStorage,
  ) {}

  @Get()
  @UseGuards(AuthGuard)
  async list(@CurrentUser() user: AuthPayload) {
    const [rows, allMembers, allFamilies, [config]] = await Promise.all([
      // No se traen los datos de la imagen: la lista debe ser ligera.
      this.dbService.db
        .select({
          id: photos.id,
          caption: photos.caption,
          width: photos.width,
          height: photos.height,
          uploadedByMemberId: photos.uploadedByMemberId,
          createdAt: photos.createdAt,
          cloudUrl: photos.cloudUrl,
        })
        .from(photos)
        .where(eq(photos.eventId, user.eventId))
        .orderBy(desc(photos.createdAt)),
      this.dbService.db.select().from(members).where(eq(members.eventId, user.eventId)),
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId)),
      this.dbService.db
        .select({ heroPhotoId: eventConfig.heroPhotoId })
        .from(eventConfig)
        .where(eq(eventConfig.id, user.eventId)),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));

    return rows.map((row) => {
      const author = row.uploadedByMemberId ? memberMap.get(row.uploadedByMemberId) : null;
      const family = author ? familyMap.get(author.familyGroupId) : null;
      return {
        id: row.id,
        caption: row.caption,
        width: row.width,
        height: row.height,
        createdAt: row.createdAt,
        authorName: author?.fullName ?? null,
        familyAlias: family?.alias ?? null,
        isCover: config?.heroPhotoId === row.id,
        canDelete: user.isAdmin || row.uploadedByMemberId === user.memberId,
        ...this.links(row),
      };
    });
  }

  @Post()
  @UseGuards(AuthGuard)
  async upload(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      image?: string;
      thumb?: string;
      caption?: string;
      width?: number;
      height?: number;
    },
  ) {
    const image = decodeImageDataUrl(body.image, MAX_IMAGE_BYTES);
    const thumb = decodeImageDataUrl(body.thumb, MAX_THUMB_BYTES);
    if (thumb.mimeType !== image.mimeType) {
      throw new BadRequestException('La miniatura no corresponde a la foto');
    }

    const [[total], [mine]] = await Promise.all([
      this.dbService.db
        .select({ value: count() })
        .from(photos)
        .where(eq(photos.eventId, user.eventId)),
      this.dbService.db
        .select({ value: count() })
        .from(photos)
        .where(eq(photos.uploadedByMemberId, user.memberId)),
    ]);
    const limits = this.cloud.enabled ? CLOUD_LIMITS : DATABASE_LIMITS;
    if (total.value >= limits.perEvent) {
      throw new BadRequestException(
        `El álbum ya tiene ${limits.perEvent} fotos, que es el máximo. Borra alguna para subir otra.`,
      );
    }
    if (!user.isAdmin && mine.value >= limits.perMember) {
      throw new BadRequestException(`Ya subiste ${limits.perMember} fotos, que es el máximo`);
    }

    const stored: StoredImage | null = this.cloud.enabled
      ? await this.cloud.upload(`data:${image.mimeType};base64,${image.base64}`)
      : null;

    try {
      const [created] = await this.dbService.db
        .insert(photos)
        .values({
          eventId: user.eventId,
          uploadedByMemberId: user.memberId,
          caption: body.caption?.trim().slice(0, 140) || '',
          mimeType: image.mimeType,
          imageData: stored ? null : image.base64,
          thumbData: stored ? null : thumb.base64,
          cloudId: stored?.id ?? null,
          cloudUrl: stored?.url ?? null,
          width: Math.max(0, Math.round(Number(body.width) || 0)),
          height: Math.max(0, Math.round(Number(body.height) || 0)),
        })
        .returning({ id: photos.id, cloudUrl: photos.cloudUrl });

      return { id: created.id, ...this.links(created) };
    } catch (error) {
      // Si no se pudo anotar en la base, no dejamos la foto huérfana en la nube.
      if (stored) await this.cloud.remove(stored.id).catch(() => undefined);
      throw error;
    }
  }

  @Get(':id/:variant')
  async serve(
    @Param('id') id: string,
    @Param('variant') variant: string,
    @Query('sig') signature: string | undefined,
    @Res() res: Response,
  ) {
    const isKnownVariant = variant === 'image' || variant === 'thumb';
    if (
      !isKnownVariant ||
      !UUID_PATTERN.test(id) ||
      !this.tokenService.verifyResource(`photo:${id}`, signature)
    ) {
      throw new NotFoundException('Foto no encontrada');
    }

    const column = (variant as PhotoVariant) === 'thumb' ? photos.thumbData : photos.imageData;
    const [row] = await this.dbService.db
      .select({ data: column, mimeType: photos.mimeType, cloudUrl: photos.cloudUrl })
      .from(photos)
      .where(eq(photos.id, id));

    if (!row) throw new NotFoundException('Foto no encontrada');

    // La portada usa esta ruta; si la foto vive en la nube, la mandamos allá.
    if (row.cloudUrl) {
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.redirect(variant === 'thumb' ? cloudThumbUrl(row.cloudUrl) : row.cloudUrl);
      return;
    }
    if (!row.data) throw new NotFoundException('Foto no encontrada');

    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(row.data, 'base64'));
  }

  @Delete(':id')
  @UseGuards(AuthGuard)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    if (!UUID_PATTERN.test(id)) throw new NotFoundException('Foto no encontrada');

    const [existing] = await this.dbService.db
      .select({ uploadedByMemberId: photos.uploadedByMemberId, cloudId: photos.cloudId })
      .from(photos)
      .where(and(eq(photos.id, id), eq(photos.eventId, user.eventId)));

    if (!existing) throw new NotFoundException('Foto no encontrada');
    if (!user.isAdmin && existing.uploadedByMemberId !== user.memberId) {
      throw new ForbiddenException('Solo quien subió la foto o el organizador puede borrarla');
    }

    if (existing.cloudId) await this.cloud.remove(existing.cloudId);
    await this.dbService.db.delete(photos).where(eq(photos.id, id));
    await this.dbService.db
      .update(eventConfig)
      .set({ heroPhotoId: null })
      .where(eq(eventConfig.heroPhotoId, id));
    return { deleted: true };
  }

  private links(row: { id: string; cloudUrl: string | null }) {
    if (row.cloudUrl) {
      return { imagePath: row.cloudUrl, thumbPath: cloudThumbUrl(row.cloudUrl) };
    }
    return {
      imagePath: photoPath(this.tokenService, row.id, 'image'),
      thumbPath: photoPath(this.tokenService, row.id, 'thumb'),
    };
  }
}
