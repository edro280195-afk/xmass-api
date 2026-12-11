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
  UseGuards,
} from '@nestjs/common';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { AdminGuard, AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { cleanHttpsUrl, cleanText } from '../common/text.js';
import { DatabaseService } from '../db/database.service.js';
import {
  eventConfig,
  familyGroups,
  members,
  playlistTracks,
  playlistTrackVotes,
} from '../db/schema.js';
import { findEvent } from '../event/find-event.js';
import { parseMusicLink } from './music-links.js';

const MAX_TRACKS_PER_EVENT = 500;

/**
 * La música de cada celebración: la familia pide canciones y vota. La búsqueda
 * se hace desde el celular; aquí solo se guarda lo que eligen.
 */
@Controller('playlist')
@UseGuards(AuthGuard)
export class PlaylistController {
  constructor(private readonly dbService: DatabaseService) {}

  @Get()
  async list(@CurrentUser() user: AuthPayload) {
    const [event, tracks, people, families] = await Promise.all([
      findEvent(this.dbService, user.eventId),
      this.dbService.db
        .select()
        .from(playlistTracks)
        .where(eq(playlistTracks.eventId, user.eventId))
        .orderBy(desc(playlistTracks.createdAt)),
      this.dbService.db.select().from(members).where(eq(members.eventId, user.eventId)),
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId)),
    ]);
    const votes = await this.dbService.db
      .select()
      .from(playlistTrackVotes)
      .where(
        inArray(
          playlistTrackVotes.trackId,
          tracks.map((t) => t.id),
        ),
      );

    const memberMap = new Map(people.map((m) => [m.id, m]));
    const familyMap = new Map(families.map((f) => [f.id, f]));

    return {
      playlistUrl: event.playlistUrl,
      tracks: tracks.map((t) => {
        const adder = t.addedByMemberId ? memberMap.get(t.addedByMemberId) : null;
        const family = adder ? familyMap.get(adder.familyGroupId) : null;
        const trackVotes = votes.filter((v) => v.trackId === t.id);
        return {
          ...t,
          addedByName: adder?.fullName ?? null,
          addedByFamilyAlias: family?.alias ?? '',
          votesCount: trackVotes.length,
          hasVoted: trackVotes.some((v) => v.memberId === user.memberId),
        };
      }),
    };
  }

  @Post('tracks')
  async addTrack(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      title?: string;
      artist?: string;
      albumArtUrl?: string;
      previewUrl?: string;
      externalUrl?: string;
    },
  ) {
    const title = cleanText(body.title, 140);
    if (!title) throw new BadRequestException('El título de la canción es obligatorio');

    const [total] = await this.dbService.db
      .select({ value: count() })
      .from(playlistTracks)
      .where(eq(playlistTracks.eventId, user.eventId));
    if (total.value >= MAX_TRACKS_PER_EVENT) {
      throw new BadRequestException('La lista ya está llena. Quiten alguna para agregar otra.');
    }

    const [created] = await this.dbService.db
      .insert(playlistTracks)
      .values({
        eventId: user.eventId,
        title,
        artist: cleanText(body.artist, 140) || 'Varios',
        albumArtUrl: cleanHttpsUrl(body.albumArtUrl),
        previewUrl: cleanHttpsUrl(body.previewUrl),
        externalUrl: cleanHttpsUrl(body.externalUrl),
        addedByMemberId: user.memberId,
      })
      .returning();

    return created;
  }

  @Post('tracks/:id/vote')
  async toggleVote(@Param('id') trackId: string, @CurrentUser() user: AuthPayload) {
    await this.findTrack(trackId, user.eventId);
    const [existing] = await this.dbService.db
      .select()
      .from(playlistTrackVotes)
      .where(
        and(eq(playlistTrackVotes.trackId, trackId), eq(playlistTrackVotes.memberId, user.memberId)),
      );

    if (existing) {
      await this.dbService.db
        .delete(playlistTrackVotes)
        .where(eq(playlistTrackVotes.id, existing.id));
      return { voted: false };
    }

    await this.dbService.db.insert(playlistTrackVotes).values({
      trackId,
      memberId: user.memberId,
    });
    return { voted: true };
  }

  @Delete('tracks/:id')
  async deleteTrack(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const track = await this.findTrack(id, user.eventId);
    if (!user.isAdmin && track.addedByMemberId !== user.memberId) {
      throw new ForbiddenException('Solo quien agregó la canción o el organizador puede quitarla');
    }

    await this.dbService.db.delete(playlistTracks).where(eq(playlistTracks.id, track.id));
    return { deleted: true };
  }

  /** La familia puede pegar la playlist que ya tenga en su app de música. */
  @Patch('link')
  @UseGuards(AdminGuard)
  async setLink(@CurrentUser() user: AuthPayload, @Body() body: { url?: string }) {
    const raw = cleanText(body.url, 500);
    const playlistUrl = raw ? parseMusicLink(raw) : null;
    if (raw && !playlistUrl) {
      throw new BadRequestException(
        'Pega el enlace de una playlist de Spotify, YouTube, Apple Music o Deezer',
      );
    }

    await this.dbService.db
      .update(eventConfig)
      .set({ playlistUrl, updatedAt: new Date() })
      .where(eq(eventConfig.id, user.eventId));
    return { playlistUrl };
  }

  private async findTrack(id: string, eventId: string) {
    const [track] = await this.dbService.db
      .select()
      .from(playlistTracks)
      .where(and(eq(playlistTracks.id, id), eq(playlistTracks.eventId, eventId)));
    if (!track) throw new NotFoundException('Canción no encontrada');
    return track;
  }
}
