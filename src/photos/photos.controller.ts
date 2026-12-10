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
import { count, desc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { type AuthPayload, TokenService } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig, familyGroups, members, photos } from '../db/schema.js';
import { decodeImageDataUrl } from './photo-data.js';
import { photoPath, type PhotoVariant } from './photo-url.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_THUMB_BYTES = 200 * 1024;
const MAX_PHOTOS_TOTAL = 500;
const MAX_PHOTOS_PER_MEMBER = 80;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('photos')
export class PhotosController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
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
        })
        .from(photos)
        .orderBy(desc(photos.createdAt)),
      this.dbService.db.select().from(members),
      this.dbService.db.select().from(familyGroups),
      this.dbService.db
        .select({ heroPhotoId: eventConfig.heroPhotoId })
        .from(eventConfig)
        .where(eq(eventConfig.id, 'navidad-2026')),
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
        imagePath: photoPath(this.tokenService, row.id, 'image'),
        thumbPath: photoPath(this.tokenService, row.id, 'thumb'),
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
      this.dbService.db.select({ value: count() }).from(photos),
      this.dbService.db
        .select({ value: count() })
        .from(photos)
        .where(eq(photos.uploadedByMemberId, user.memberId)),
    ]);
    if (total.value >= MAX_PHOTOS_TOTAL) {
      throw new BadRequestException('El álbum ya está lleno. Pide al organizador hacer espacio.');
    }
    if (!user.isAdmin && mine.value >= MAX_PHOTOS_PER_MEMBER) {
      throw new BadRequestException(`Ya subiste ${MAX_PHOTOS_PER_MEMBER} fotos, que es el máximo`);
    }

    const [created] = await this.dbService.db
      .insert(photos)
      .values({
        uploadedByMemberId: user.memberId,
        caption: body.caption?.trim().slice(0, 140) || '',
        mimeType: image.mimeType,
        imageData: image.base64,
        thumbData: thumb.base64,
        width: Math.max(0, Math.round(Number(body.width) || 0)),
        height: Math.max(0, Math.round(Number(body.height) || 0)),
      })
      .returning({ id: photos.id });

    return {
      id: created.id,
      imagePath: photoPath(this.tokenService, created.id, 'image'),
      thumbPath: photoPath(this.tokenService, created.id, 'thumb'),
    };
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
      .select({ data: column, mimeType: photos.mimeType })
      .from(photos)
      .where(eq(photos.id, id));

    if (!row) throw new NotFoundException('Foto no encontrada');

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
      .select({ uploadedByMemberId: photos.uploadedByMemberId })
      .from(photos)
      .where(eq(photos.id, id));

    if (!existing) throw new NotFoundException('Foto no encontrada');
    if (!user.isAdmin && existing.uploadedByMemberId !== user.memberId) {
      throw new ForbiddenException('Solo quien subió la foto o el organizador puede borrarla');
    }

    await this.dbService.db.delete(photos).where(eq(photos.id, id));
    await this.dbService.db
      .update(eventConfig)
      .set({ heroPhotoId: null })
      .where(eq(eventConfig.heroPhotoId, id));
    return { deleted: true };
  }
}
