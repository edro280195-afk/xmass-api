import { BadRequestException, Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { AdminGuard, AuthGuard, CurrentUser, OptionalAuthGuard } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import {
  activities,
  activityRequirements,
  announcements,
  eventConfig,
  expenses,
  familyGroups,
  ItineraryItem,
  members,
  playlistTracks,
  shoppingItems,
} from '../db/schema.js';

@Controller('event')
export class EventController {
  constructor(private readonly dbService: DatabaseService) {}

  @Get()
  @UseGuards(OptionalAuthGuard)
  async getEvent(@CurrentUser() user?: AuthPayload) {
    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    if (!config) return null;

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
      ...(user?.isAdmin ? { sharedPin: config.sharedPin } : {}),
    };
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
    if (body.mapsUrl !== undefined) updates.mapsUrl = body.mapsUrl.trim();
    if (body.wazeUrl !== undefined) updates.wazeUrl = body.wazeUrl.trim();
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

    const [updated] = await this.dbService.db
      .update(eventConfig)
      .set(updates)
      .where(eq(eventConfig.id, 'navidad-2026'))
      .returning();

    return {
      ...updated,
      giftBudget: Number(updated.giftBudget ?? 0),
      spotifyAccessToken: undefined,
      spotifyRefreshToken: undefined,
      spotifyConnected: Boolean(updated.spotifyRefreshToken),
    };
  }

  @Get('summary')
  @UseGuards(AuthGuard)
  async getSummary() {
    const [
      allFamilies,
      allMembers,
      allShopping,
      allActivities,
      allReqs,
      allExpenses,
      allTracks,
      recentAnnouncements,
    ] = await Promise.all([
      this.dbService.db.select().from(familyGroups),
      this.dbService.db.select().from(members),
      this.dbService.db.select().from(shoppingItems),
      this.dbService.db.select().from(activities),
      this.dbService.db.select().from(activityRequirements),
      this.dbService.db.select().from(expenses),
      this.dbService.db.select().from(playlistTracks),
      this.dbService.db
        .select()
        .from(announcements)
        .orderBy(desc(announcements.pinned), desc(announcements.createdAt))
        .limit(5),
    ]);

    const confirmedMembers = allMembers.filter((m) => m.rsvpStatus === 'CONFIRMED');
    const confirmedAdults = confirmedMembers.filter((m) => m.isAdult).length;
    const confirmedKids = confirmedMembers.filter((m) => !m.isAdult).length;
    const pendingRsvp = allMembers.filter((m) => m.rsvpStatus === 'PENDING').length;

    const totalSpent = allExpenses.reduce((sum, e) => sum + Number(e.amount), 0);
    const sharePerAdult = confirmedAdults > 0 ? totalSpent / confirmedAdults : 0;

    return {
      familiesCount: allFamilies.length,
      rsvp: {
        totalMembers: allMembers.length,
        confirmedTotal: confirmedMembers.length,
        confirmedAdults,
        confirmedKids,
        pending: pendingRsvp,
      },
      shopping: {
        total: allShopping.length,
        pending: allShopping.filter((i) => i.status === 'PENDING').length,
        claimed: allShopping.filter((i) => i.status === 'CLAIMED').length,
        purchased: allShopping.filter((i) => i.status === 'PURCHASED').length,
      },
      activities: {
        total: allActivities.length,
        requirementsTotal: allReqs.length,
        requirementsReady: allReqs.filter((r) => r.status !== 'PENDING').length,
      },
      expenses: {
        count: allExpenses.length,
        totalSpent: Number(totalSpent.toFixed(2)),
        sharePerAdult: Number(sharePerAdult.toFixed(2)),
      },
      secretSanta: {
        participantsCount: allMembers.filter((m) => m.secretSantaOptIn).length,
      },
      playlist: {
        tracksCount: allTracks.length,
      },
      announcements: recentAnnouncements,
    };
  }
}
