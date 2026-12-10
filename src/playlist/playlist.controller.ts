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
import { and, desc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { AdminGuard, AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { type AuthPayload, TokenService } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import {
  eventConfig,
  familyGroups,
  members,
  playlistTracks,
  playlistTrackVotes,
} from '../db/schema.js';
import { SpotifyService } from './spotify.service.js';

@Controller('playlist')
export class PlaylistController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly spotifyService: SpotifyService,
    private readonly tokenService: TokenService,
  ) {}

  @Get()
  @UseGuards(AuthGuard)
  async list(@CurrentUser() user: AuthPayload) {
    const [[config], tracks, votes, allMembers, allFamilies] = await Promise.all([
      this.dbService.db.select().from(eventConfig).where(eq(eventConfig.id, 'navidad-2026')),
      this.dbService.db.select().from(playlistTracks).orderBy(desc(playlistTracks.createdAt)),
      this.dbService.db.select().from(playlistTrackVotes),
      this.dbService.db.select().from(members),
      this.dbService.db.select().from(familyGroups),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));

    return {
      spotifyConfigured: this.spotifyService.isConfigured(),
      spotifyConnected: Boolean(config?.spotifyRefreshToken),
      playlistId: config?.spotifyPlaylistId ?? null,
      playlistUrl: config?.spotifyPlaylistUrl ?? null,
      playlistName: config?.spotifyPlaylistName ?? 'Navidad 2026 🎄 Familia',
      tracks: tracks.map((t) => {
        const adder = t.addedByMemberId ? memberMap.get(t.addedByMemberId) : null;
        const fam = adder ? familyMap.get(adder.familyGroupId) : null;
        const trackVotes = votes.filter((v) => v.trackId === t.id);
        return {
          ...t,
          addedByName: adder?.fullName ?? 'Familia',
          addedByFamilyAlias: fam?.alias ?? '',
          addedByFamilyEmoji: fam?.avatarEmoji ?? '🎵',
          votesCount: trackVotes.length,
          hasVoted: trackVotes.some((v) => v.memberId === user.memberId),
        };
      }),
    };
  }

  @Get('search')
  @UseGuards(AuthGuard)
  async search(@Query('q') q?: string) {
    if (!q?.trim()) return { results: [] };
    const results = await this.spotifyService.searchTracks(q);
    return { results };
  }

  @Post('tracks')
  @UseGuards(AuthGuard)
  async addTrack(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      title?: string;
      artist?: string;
      albumArtUrl?: string;
      spotifyUri?: string;
      spotifyTrackId?: string;
      previewUrl?: string;
      externalUrl?: string;
    },
  ) {
    const title = body.title?.trim();
    const artist = body.artist?.trim() || 'Varios';
    if (!title) throw new BadRequestException('El título de la canción es obligatorio');

    let spotifyUri = body.spotifyUri?.trim() || '';
    let spotifyTrackId = body.spotifyTrackId?.trim() || '';
    let externalUrl = body.externalUrl?.trim() || '';

    if (!spotifyUri) {
      const resolved = await this.spotifyService.resolveSpotifyTrackByQuery(title, artist);
      if (resolved) {
        spotifyUri = resolved.uri;
        spotifyTrackId = resolved.id;
        externalUrl = externalUrl || resolved.externalUrl;
      }
    }

    const syncedToSpotify = spotifyUri
      ? await this.spotifyService.addUriToPlaylist(spotifyUri)
      : false;

    const [created] = await this.dbService.db
      .insert(playlistTracks)
      .values({
        title,
        artist,
        albumArtUrl: body.albumArtUrl?.trim() || '',
        spotifyUri,
        spotifyTrackId,
        previewUrl: body.previewUrl?.trim() || '',
        externalUrl,
        addedByMemberId: user.memberId,
        syncedToSpotify,
      })
      .returning();

    return created;
  }

  @Post('tracks/:id/vote')
  @UseGuards(AuthGuard)
  async toggleVote(@Param('id') trackId: string, @CurrentUser() user: AuthPayload) {
    const existing = await this.dbService.db
      .select()
      .from(playlistTrackVotes)
      .where(
        and(eq(playlistTrackVotes.trackId, trackId), eq(playlistTrackVotes.memberId, user.memberId)),
      );

    if (existing.length > 0) {
      await this.dbService.db
        .delete(playlistTrackVotes)
        .where(eq(playlistTrackVotes.id, existing[0].id));
      return { voted: false };
    }

    await this.dbService.db.insert(playlistTrackVotes).values({
      trackId,
      memberId: user.memberId,
    });
    return { voted: true };
  }

  @Delete('tracks/:id')
  @UseGuards(AuthGuard)
  async deleteTrack(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const [existing] = await this.dbService.db
      .select()
      .from(playlistTracks)
      .where(eq(playlistTracks.id, id));
    if (!existing) throw new NotFoundException('Canción no encontrada');
    if (!user.isAdmin && existing.addedByMemberId !== user.memberId) {
      throw new ForbiddenException('Solo quien agregó la canción o el organizador puede quitarla');
    }

    await this.dbService.db.delete(playlistTracks).where(eq(playlistTracks.id, id));
    return { deleted: true };
  }

  @Get('spotify/auth-url')
  @UseGuards(AuthGuard, AdminGuard)
  getSpotifyAuthUrl() {
    const issuedAt = String(Date.now());
    const state = `${issuedAt}.${this.tokenService.signResource(`spotify:${issuedAt}`)}`;
    return { url: this.spotifyService.buildAuthUrl(state) };
  }

  @Get('spotify/callback')
  async spotifyCallback(
    @Query('code') code: string | undefined,
    @Query('error') error: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: Response,
  ) {
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:4200').replace(/\/$/, '');
    // Solo se acepta la respuesta de una autorización que inició el organizador.
    if (error || !code || !this.isValidSpotifyState(state)) {
      res.redirect(`${frontendUrl}/playlist?spotify=cancelled`);
      return;
    }

    try {
      await this.spotifyService.exchangeCodeAndCreatePlaylist(code);
      res.redirect(`${frontendUrl}/playlist?spotify=connected`);
    } catch {
      res.redirect(`${frontendUrl}/playlist?spotify=error`);
    }
  }

  @Post('spotify/sync')
  @UseGuards(AuthGuard, AdminGuard)
  async syncAllPendingTracks() {
    const pending = await this.dbService.db
      .select()
      .from(playlistTracks)
      .where(eq(playlistTracks.syncedToSpotify, false));

    let syncedCount = 0;
    for (const track of pending) {
      let uri = track.spotifyUri;
      let trackId = track.spotifyTrackId;
      let extUrl = track.externalUrl;

      if (!uri) {
        const resolved = await this.spotifyService.resolveSpotifyTrackByQuery(
          track.title,
          track.artist,
        );
        if (resolved) {
          uri = resolved.uri;
          trackId = resolved.id;
          extUrl = extUrl || resolved.externalUrl;
        }
      }

      if (uri) {
        const ok = await this.spotifyService.addUriToPlaylist(uri);
        if (ok) {
          await this.dbService.db
            .update(playlistTracks)
            .set({
              spotifyUri: uri,
              spotifyTrackId: trackId,
              externalUrl: extUrl,
              syncedToSpotify: true,
            })
            .where(eq(playlistTracks.id, track.id));
          syncedCount++;
        }
      }
    }

    return { syncedCount, totalPending: pending.length };
  }

  @Patch('spotify/playlist-url')
  @UseGuards(AuthGuard, AdminGuard)
  async linkManualPlaylist(@Body() body: { playlistUrl?: string; playlistName?: string }) {
    const raw = body.playlistUrl?.trim() || '';
    const match = raw.match(/playlist\/([a-zA-Z0-9]+)/);
    const playlistId = match ? match[1] : null;
    if (raw && !playlistId) {
      throw new BadRequestException('Pega un enlace válido de playlist de Spotify');
    }

    await this.dbService.db
      .update(eventConfig)
      .set({
        spotifyPlaylistId: playlistId,
        spotifyPlaylistUrl: raw || null,
        spotifyPlaylistName: body.playlistName?.trim() || 'Navidad 2026 🎄 Familia',
        updatedAt: new Date(),
      })
      .where(eq(eventConfig.id, 'navidad-2026'));

    return { playlistId, playlistUrl: raw || null };
  }

  private isValidSpotifyState(state: string | undefined): boolean {
    const [issuedAt, signature] = (state ?? '').split('.');
    const age = Date.now() - Number(issuedAt);
    return (
      age >= 0 &&
      age < 15 * 60 * 1000 &&
      this.tokenService.verifyResource(`spotify:${issuedAt}`, signature)
    );
  }
}
