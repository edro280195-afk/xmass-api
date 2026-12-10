import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig } from '../db/schema.js';

export interface SearchTrackResult {
  title: string;
  artist: string;
  albumArtUrl: string;
  spotifyUri: string;
  spotifyTrackId: string;
  previewUrl: string;
  externalUrl: string;
  source: 'spotify' | 'itunes';
}

interface SpotifyTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

interface SpotifyTrackItem {
  id: string;
  uri: string;
  name: string;
  preview_url?: string | null;
  external_urls?: { spotify?: string };
  artists?: Array<{ name: string }>;
  album?: { images?: Array<{ url: string }> };
}

interface ItunesSearchResult {
  results?: Array<{
    trackName?: string;
    artistName?: string;
    artworkUrl100?: string;
    previewUrl?: string;
    trackViewUrl?: string;
  }>;
}

@Injectable()
export class SpotifyService {
  private readonly logger = new Logger(SpotifyService.name);

  constructor(private readonly dbService: DatabaseService) {}

  isConfigured(): boolean {
    return Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
  }

  getRedirectUri(): string {
    return (
      process.env.SPOTIFY_REDIRECT_URI ||
      `http://127.0.0.1:${process.env.PORT ?? 3000}/api/playlist/spotify/callback`
    );
  }

  buildAuthUrl(state: string): string {
    if (!this.isConfigured()) {
      throw new BadRequestException(
        'Faltan SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET en el archivo .env del API',
      );
    }
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.SPOTIFY_CLIENT_ID!,
      scope: 'playlist-modify-public playlist-modify-private playlist-read-private',
      redirect_uri: this.getRedirectUri(),
      state,
      show_dialog: 'true',
    });
    return `https://accounts.spotify.com/authorize?${params.toString()}`;
  }

  async exchangeCodeAndCreatePlaylist(code: string): Promise<{ playlistUrl: string }> {
    if (!this.isConfigured()) {
      throw new BadRequestException('Credenciales de Spotify no configuradas en .env');
    }

    const basic = Buffer.from(
      `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`,
    ).toString('base64');

    const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.getRedirectUri(),
      }),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      this.logger.error(`Spotify token exchange failed: ${errText}`);
      throw new BadRequestException('No se pudo autorizar con Spotify');
    }

    const tokens = (await tokenRes.json()) as SpotifyTokenResponse;
    const expiresAt = new Date(Date.now() + (tokens.expires_in - 60) * 1000);

    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    let playlistId = config?.spotifyPlaylistId ?? null;
    let playlistUrl = config?.spotifyPlaylistUrl ?? '';
    let playlistName = config?.spotifyPlaylistName ?? 'Navidad 2026 🎄 Familia';

    if (!playlistId) {
      const created = await this.createPlaylist(tokens.access_token, playlistName);
      playlistId = created.id;
      playlistUrl = created.url;
      playlistName = created.name;
    }

    await this.dbService.db
      .update(eventConfig)
      .set({
        spotifyAccessToken: tokens.access_token,
        spotifyRefreshToken: tokens.refresh_token ?? config?.spotifyRefreshToken ?? null,
        spotifyTokenExpiresAt: expiresAt,
        spotifyPlaylistId: playlistId,
        spotifyPlaylistUrl: playlistUrl,
        spotifyPlaylistName: playlistName,
        updatedAt: new Date(),
      })
      .where(eq(eventConfig.id, 'navidad-2026'));

    return { playlistUrl };
  }

  private async createPlaylist(
    accessToken: string,
    name: string,
  ): Promise<{ id: string; url: string; name: string }> {
    const body = JSON.stringify({
      name,
      description: 'Playlist colaborativa creada por toda la familia para Navidad 2026 🎄✨',
      public: true,
    });

    // Try modern /v1/me/playlists first, fall back to /v1/users/{id}/playlists
    let res = await fetch('https://api.spotify.com/v1/me/playlists', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body,
    });

    if (!res.ok) {
      const meRes = await fetch('https://api.spotify.com/v1/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!meRes.ok) {
        throw new BadRequestException('No se pudo obtener el perfil de Spotify');
      }
      const me = (await meRes.json()) as { id: string };
      res = await fetch(`https://api.spotify.com/v1/users/${encodeURIComponent(me.id)}/playlists`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body,
      });
    }

    if (!res.ok) {
      const txt = await res.text();
      this.logger.error(`Create playlist failed: ${txt}`);
      throw new BadRequestException('No se pudo crear la playlist en Spotify');
    }

    const data = (await res.json()) as {
      id: string;
      name: string;
      external_urls?: { spotify?: string };
    };

    return {
      id: data.id,
      name: data.name,
      url: data.external_urls?.spotify ?? `https://open.spotify.com/playlist/${data.id}`,
    };
  }

  async getValidAccessToken(): Promise<string | null> {
    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    if (!config?.spotifyRefreshToken || !this.isConfigured()) return null;

    if (
      config.spotifyAccessToken &&
      config.spotifyTokenExpiresAt &&
      config.spotifyTokenExpiresAt.getTime() > Date.now()
    ) {
      return config.spotifyAccessToken;
    }

    const basic = Buffer.from(
      `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`,
    ).toString('base64');

    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: config.spotifyRefreshToken,
      }),
    });

    if (!res.ok) {
      this.logger.warn('Failed to refresh Spotify access token');
      return null;
    }

    const data = (await res.json()) as SpotifyTokenResponse;
    const expiresAt = new Date(Date.now() + (data.expires_in - 60) * 1000);

    await this.dbService.db
      .update(eventConfig)
      .set({
        spotifyAccessToken: data.access_token,
        spotifyRefreshToken: data.refresh_token ?? config.spotifyRefreshToken,
        spotifyTokenExpiresAt: expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(eventConfig.id, 'navidad-2026'));

    return data.access_token;
  }

  async searchTracks(query: string): Promise<SearchTrackResult[]> {
    const q = query.trim();
    if (!q) return [];

    // 1. Try Spotify API if organizer connected Spotify
    const accessToken = await this.getValidAccessToken();
    if (accessToken) {
      try {
        const res = await fetch(
          `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&limit=10`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (res.ok) {
          const data = (await res.json()) as { tracks?: { items?: SpotifyTrackItem[] } };
          const items = data.tracks?.items ?? [];
          return items.map((t) => ({
            title: t.name,
            artist: (t.artists ?? []).map((a) => a.name).join(', '),
            albumArtUrl: t.album?.images?.[1]?.url ?? t.album?.images?.[0]?.url ?? '',
            spotifyUri: t.uri,
            spotifyTrackId: t.id,
            previewUrl: t.preview_url ?? '',
            externalUrl: t.external_urls?.spotify ?? '',
            source: 'spotify',
          }));
        }
      } catch (err) {
        this.logger.warn(`Spotify search failed, falling back to iTunes: ${String(err)}`);
      }
    }

    // 2. Seamless free fallback: Apple iTunes Search API (gives real covers + 30s previews)
    const itunesRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=10`,
    );
    if (!itunesRes.ok) return [];

    const itunesData = (await itunesRes.json()) as ItunesSearchResult;
    return (itunesData.results ?? []).map((item) => ({
      title: item.trackName ?? 'Sin título',
      artist: item.artistName ?? 'Artista desconocido',
      albumArtUrl: (item.artworkUrl100 ?? '').replace('100x100bb', '300x300bb'),
      spotifyUri: '',
      spotifyTrackId: '',
      previewUrl: item.previewUrl ?? '',
      externalUrl: item.trackViewUrl ?? '',
      source: 'itunes',
    }));
  }

  async addUriToPlaylist(spotifyUri: string): Promise<boolean> {
    if (!spotifyUri) return false;
    const accessToken = await this.getValidAccessToken();
    if (!accessToken) return false;

    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    if (!config?.spotifyPlaylistId) return false;

    const payload = JSON.stringify({ uris: [spotifyUri] });
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };

    let res = await fetch(
      `https://api.spotify.com/v1/playlists/${encodeURIComponent(config.spotifyPlaylistId)}/items`,
      { method: 'POST', headers, body: payload },
    );

    if (res.status === 404) {
      res = await fetch(
        `https://api.spotify.com/v1/playlists/${encodeURIComponent(config.spotifyPlaylistId)}/tracks`,
        { method: 'POST', headers, body: payload },
      );
    }

    return res.ok;
  }

  async resolveSpotifyTrackByQuery(
    title: string,
    artist: string,
  ): Promise<{ uri: string; id: string; externalUrl: string } | null> {
    const accessToken = await this.getValidAccessToken();
    if (!accessToken) return null;

    const q = `${title} ${artist}`.trim();
    const res = await fetch(
      `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&limit=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return null;

    const data = (await res.json()) as { tracks?: { items?: SpotifyTrackItem[] } };
    const first = data.tracks?.items?.[0];
    if (!first) return null;
    return {
      uri: first.uri,
      id: first.id,
      externalUrl: first.external_urls?.spotify ?? '',
    };
  }
}
