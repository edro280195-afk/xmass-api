import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { type AuthPayload, TokenService } from '../auth/token.service.js';
import { cleanText } from '../common/text.js';
import { DatabaseService } from '../db/database.service.js';
import { members, wishlistItems } from '../db/schema.js';
import { CloudPhotoStorage, type StoredImage } from '../photos/cloud-storage.js';
import { decodeImageDataUrl } from '../photos/photo-data.js';
import { LinkPreviewService } from './link-preview.service.js';
import { extractLinks } from './link-reader.js';
import { toWishView, WISH_COLUMNS } from './wish-view.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// No hay tope de regalos por persona; esto solo acota cada pegado.
const MAX_LINKS_PER_PASTE = 25;
const MAX_LINES_PER_PASTE = 60;
const PARALLEL_PREVIEWS = 4;
/** Freno para que nadie use el servidor como visitador de páginas. */
const MAX_PREVIEWS_PER_PERSON = 150;

@Controller('wishlist')
export class WishlistController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
    private readonly cloud: CloudPhotoStorage,
    private readonly linkPreview: LinkPreviewService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** Foto de un regalo cuando no hay almacén en la nube. La firma autoriza verla. */
  @Get('photo/:id')
  async photo(
    @Param('id') id: string,
    @Query('sig') signature: string | undefined,
    @Res() res: Response,
  ) {
    if (!UUID_PATTERN.test(id) || !this.tokenService.verifyResource(`wish:${id}`, signature)) {
      throw new NotFoundException('Foto no encontrada');
    }
    const [row] = await this.dbService.db
      .select({ data: wishlistItems.photoData, mimeType: wishlistItems.photoMimeType })
      .from(wishlistItems)
      .where(eq(wishlistItems.id, id));
    if (!row?.data || !row.mimeType) throw new NotFoundException('Foto no encontrada');

    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(row.data, 'base64'));
  }

  /** La lista de una persona de la misma celebración. */
  @Get(':memberId')
  @UseGuards(AuthGuard)
  async list(@Param('memberId') memberId: string, @CurrentUser() user: AuthPayload) {
    const member = await this.findMember(memberId, user.eventId);
    const rows = await this.dbService.db
      .select(WISH_COLUMNS)
      .from(wishlistItems)
      .where(eq(wishlistItems.memberId, member.id))
      .orderBy(asc(wishlistItems.createdAt));

    return {
      memberId: member.id,
      fullName: member.fullName,
      canEdit: this.canEdit(user, member),
      items: rows.map((row) => toWishView(this.tokenService, row)),
    };
  }

  /** Un regalo: con nombre, con enlace, con foto o con todo junto. */
  @Post()
  @UseGuards(AuthGuard)
  async create(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      memberId?: string;
      title?: string;
      url?: string;
      price?: string;
      notes?: string;
      photo?: string;
    },
  ) {
    const member = await this.editableMember(user, body.memberId);
    let title = cleanText(body.title, 140);
    let price = cleanText(body.price, 40);
    const url = this.cleanProductLink(body.url);
    const image = body.photo ? decodeImageDataUrl(body.photo, MAX_IMAGE_BYTES) : null;

    let imageUrl = '';
    if (url) {
      this.rateLimit.consume(`preview:${user.memberId}`, MAX_PREVIEWS_PER_PERSON);
      const preview = await this.linkPreview.preview(url);
      title ||= preview.title;
      price ||= preview.price;
      imageUrl = preview.imageUrl;
    }
    if (!title && image) title = 'Algo como el de la foto';
    if (!title) {
      throw new BadRequestException('Escribe qué te gustaría, pega un enlace o sube una foto');
    }

    const stored: StoredImage | null =
      image && this.cloud.enabled
        ? await this.cloud.upload(`data:${image.mimeType};base64,${image.base64}`)
        : null;

    try {
      const [created] = await this.dbService.db
        .insert(wishlistItems)
        .values({
          eventId: user.eventId,
          memberId: member.id,
          title,
          url,
          price,
          notes: cleanText(body.notes, 300),
          imageUrl,
          cloudId: stored?.id ?? null,
          cloudUrl: stored?.url ?? null,
          photoData: image && !stored ? image.base64 : null,
          photoMimeType: image && !stored ? image.mimeType : null,
        })
        .returning(WISH_COLUMNS);
      return toWishView(this.tokenService, created);
    } catch (error) {
      if (stored) await this.cloud.remove(stored.id).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Pegar de golpe una lista: uno o varios enlaces de Mercado Libre, Amazon o
   * cualquier tienda. Si no hay enlaces, cada renglón es un regalo.
   */
  @Post('import')
  @UseGuards(AuthGuard)
  async importList(
    @CurrentUser() user: AuthPayload,
    @Body() body: { memberId?: string; text?: string },
  ) {
    const member = await this.editableMember(user, body.memberId);
    const text = cleanText(body.text, 20_000);
    const links = extractLinks(text)
      .slice(0, MAX_LINKS_PER_PASTE)
      .map((link) => this.cleanProductLink(link))
      .filter(Boolean);

    const found: Array<{ title: string; url: string; imageUrl: string; price: string }> = [];

    if (links.length > 0) {
      for (let i = 0; i < links.length; i += PARALLEL_PREVIEWS) {
        const batch = links.slice(i, i + PARALLEL_PREVIEWS);
        const previews = await Promise.all(
          batch.map(async (url) => {
            this.rateLimit.consume(`preview:${user.memberId}`, MAX_PREVIEWS_PER_PERSON);
            return { url, ...(await this.linkPreview.preview(url)) };
          }),
        );
        found.push(...previews);
      }
    } else {
      const lines = text
        .split('\n')
        // Quita viñetas y numeración de las listas copiadas.
        .map((line) => cleanText(line.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s*/, ''), 140))
        .filter(Boolean)
        .slice(0, MAX_LINES_PER_PASTE);
      found.push(...lines.map((title) => ({ title, url: '', imageUrl: '', price: '' })));
    }

    if (found.length === 0) {
      throw new BadRequestException('Pega al menos un enlace o escribe un regalo por renglón');
    }

    const created = await this.dbService.db
      .insert(wishlistItems)
      .values(
        found.map((item) => ({
          eventId: user.eventId,
          memberId: member.id,
          title: item.title,
          url: item.url,
          price: item.price,
          imageUrl: item.imageUrl,
        })),
      )
      .returning(WISH_COLUMNS);

    return { added: created.map((row) => toWishView(this.tokenService, row)) };
  }

  @Patch(':id')
  @UseGuards(AuthGuard)
  async update(
    @Param('id') id: string,
    @CurrentUser() user: AuthPayload,
    @Body()
    body: { title?: string; url?: string; price?: string; notes?: string; photo?: string },
  ) {
    const item = await this.editableItem(id, user);
    const image = body.photo ? decodeImageDataUrl(body.photo, MAX_IMAGE_BYTES) : null;

    const updates: Partial<typeof wishlistItems.$inferInsert> = {};
    if (cleanText(body.title, 140)) updates.title = cleanText(body.title, 140);
    if (body.price !== undefined) updates.price = cleanText(body.price, 40);
    if (body.notes !== undefined) updates.notes = cleanText(body.notes, 300);
    if (body.url !== undefined) updates.url = this.cleanProductLink(body.url);

    // Hay tiendas que no dejan tomar su foto: la persona puede poner la suya.
    if (image) {
      const stored = this.cloud.enabled
        ? await this.cloud.upload(`data:${image.mimeType};base64,${image.base64}`)
        : null;
      updates.cloudId = stored?.id ?? null;
      updates.cloudUrl = stored?.url ?? null;
      updates.photoData = stored ? null : image.base64;
      updates.photoMimeType = stored ? null : image.mimeType;
    }

    if (Object.keys(updates).length === 0) {
      throw new BadRequestException('No hay cambios que guardar');
    }
    const [updated] = await this.dbService.db
      .update(wishlistItems)
      .set(updates)
      .where(eq(wishlistItems.id, item.id))
      .returning(WISH_COLUMNS);
    if (image && item.cloudId) await this.cloud.remove(item.cloudId).catch(() => undefined);
    return toWishView(this.tokenService, updated);
  }

  @Delete(':id')
  @UseGuards(AuthGuard)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const item = await this.editableItem(id, user);
    if (item.cloudId) await this.cloud.remove(item.cloudId);
    await this.dbService.db.delete(wishlistItems).where(eq(wishlistItems.id, item.id));
    return { deleted: true };
  }

  private async findMember(memberId: string, eventId: string) {
    const [member] = UUID_PATTERN.test(memberId)
      ? await this.dbService.db
          .select()
          .from(members)
          .where(and(eq(members.id, memberId), eq(members.eventId, eventId)))
      : [];
    if (!member) throw new NotFoundException('Persona no encontrada');
    return member;
  }

  /** Cada quien edita su lista; la casa puede ayudar a los peques. */
  private canEdit(
    user: AuthPayload,
    member: { id: string; familyGroupId: string },
  ): boolean {
    return (
      user.isAdmin || member.id === user.memberId || member.familyGroupId === user.familyGroupId
    );
  }

  private async editableMember(user: AuthPayload, memberId: string | undefined) {
    const member = await this.findMember(memberId || user.memberId, user.eventId);
    if (!this.canEdit(user, member)) {
      throw new ForbiddenException('Solo puedes cambiar las listas de tu casa');
    }
    return member;
  }

  private async editableItem(id: string, user: AuthPayload) {
    const [item] = UUID_PATTERN.test(id)
      ? await this.dbService.db
          .select({
            id: wishlistItems.id,
            memberId: wishlistItems.memberId,
            cloudId: wishlistItems.cloudId,
          })
          .from(wishlistItems)
          .where(and(eq(wishlistItems.id, id), eq(wishlistItems.eventId, user.eventId)))
      : [];
    if (!item) throw new NotFoundException('Ese regalo ya no está en la lista');
    await this.editableMember(user, item.memberId);
    return item;
  }

  /** Solo enlaces web: evita que se cuele un "javascript:" en la lista. */
  private cleanProductLink(raw: unknown): string {
    const text = cleanText(raw, 2000);
    if (!text) return '';
    const withProtocol = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
    try {
      const url = new URL(withProtocol);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
    } catch {
      // Cae al error de abajo.
    }
    throw new BadRequestException('Ese enlace no parece válido');
  }
}
