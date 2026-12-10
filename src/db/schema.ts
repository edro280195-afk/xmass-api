import {
  pgTable,
  text,
  boolean,
  timestamp,
  numeric,
  jsonb,
  uniqueIndex,
  uuid,
  integer,
  index,
} from 'drizzle-orm/pg-core';

export interface ItineraryItem {
  id: string;
  time: string;
  title: string;
  description?: string;
  emoji?: string;
}

export const eventConfig = pgTable('event_config', {
  id: text('id').primaryKey().default('navidad-2026'),
  title: text('title').notNull().default('Navidad 2026'),
  subtitle: text('subtitle').notNull().default('Reunión Familiar'),
  eventDate: timestamp('event_date', { withTimezone: true }).notNull(),
  locationName: text('location_name').notNull().default('Por confirmar'),
  locationAddress: text('location_address').notNull().default(''),
  mapsUrl: text('maps_url').notNull().default(''),
  wazeUrl: text('waze_url').notNull().default(''),
  itinerary: jsonb('itinerary').$type<ItineraryItem[]>().notNull().default([]),
  pinMode: text('pin_mode').notNull().default('FAMILY'), // 'FAMILY' | 'GLOBAL'
  sharedPin: text('shared_pin'),
  giftBudget: numeric('gift_budget', { precision: 10, scale: 2 }).default('350.00'),
  secretSantaLocked: boolean('secret_santa_locked').notNull().default(false),
  spotifyPlaylistId: text('spotify_playlist_id'),
  spotifyPlaylistUrl: text('spotify_playlist_url'),
  spotifyPlaylistName: text('spotify_playlist_name'),
  spotifyAccessToken: text('spotify_access_token'),
  spotifyRefreshToken: text('spotify_refresh_token'),
  spotifyTokenExpiresAt: timestamp('spotify_token_expires_at', { withTimezone: true }),
  inviteCode: text('invite_code'), // Código que se comparte por WhatsApp para poder entrar
  heroPhotoId: uuid('hero_photo_id'), // Foto del álbum que se usa como portada del inicio
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const familyGroups = pgTable('family_groups', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  alias: text('alias').notNull(),
  avatarEmoji: text('avatar_emoji').notNull().default('🎄'),
  accentColor: text('accent_color').notNull().default('#c81e32'),
  pin: text('pin'), // 4-digit PIN set by family or admin, readable by admin to remind them
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const members = pgTable('members', {
  id: uuid('id').defaultRandom().primaryKey(),
  familyGroupId: uuid('family_group_id')
    .notNull()
    .references(() => familyGroups.id, { onDelete: 'cascade' }),
  fullName: text('full_name').notNull(),
  isAdult: boolean('is_adult').notNull().default(true),
  isAdmin: boolean('is_admin').notNull().default(false),
  rsvpStatus: text('rsvp_status').notNull().default('PENDING'), // 'PENDING' | 'CONFIRMED' | 'DECLINED'
  onboardingSeen: boolean('onboarding_seen').notNull().default(false),
  secretSantaOptIn: boolean('secret_santa_opt_in').notNull().default(false),
  wishlist: jsonb('wishlist').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shoppingItems = pgTable('shopping_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull(),
  category: text('category').notNull().default('CENA'), // CENA | BEBIDAS | POSTRES | DESECHABLES | DECORACION | OTROS
  quantity: text('quantity').notNull().default('1'),
  notes: text('notes').notNull().default(''),
  status: text('status').notNull().default('PENDING'), // PENDING | CLAIMED | PURCHASED
  estimatedCost: numeric('estimated_cost', { precision: 10, scale: 2 }),
  claimedByMemberId: uuid('claimed_by_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  claimedByFamilyId: uuid('claimed_by_family_id').references(() => familyGroups.id, {
    onDelete: 'set null',
  }),
  createdByMemberId: uuid('created_by_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const activities = pgTable('activities', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  scheduledTime: text('scheduled_time').notNull().default(''),
  emoji: text('emoji').notNull().default('🎉'),
  createdByMemberId: uuid('created_by_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const activityVotes = pgTable(
  'activity_votes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    activityId: uuid('activity_id')
      .notNull()
      .references(() => activities.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('activity_votes_unique_idx').on(table.activityId, table.memberId)],
);

export const activityRequirements = pgTable('activity_requirements', {
  id: uuid('id').defaultRandom().primaryKey(),
  activityId: uuid('activity_id')
    .notNull()
    .references(() => activities.id, { onDelete: 'cascade' }),
  itemName: text('item_name').notNull(),
  quantity: text('quantity').notNull().default('1'),
  status: text('status').notNull().default('PENDING'), // PENDING | CLAIMED | READY
  assignedMemberId: uuid('assigned_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  assignedFamilyId: uuid('assigned_family_id').references(() => familyGroups.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const expenses = pgTable('expenses', {
  id: uuid('id').defaultRandom().primaryKey(),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
  paidByMemberId: uuid('paid_by_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  paidByFamilyId: uuid('paid_by_family_id').references(() => familyGroups.id, {
    onDelete: 'set null',
  }),
  shoppingItemId: uuid('shopping_item_id').references(() => shoppingItems.id, {
    onDelete: 'set null',
  }),
  activityId: uuid('activity_id').references(() => activities.id, {
    onDelete: 'set null',
  }),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const secretSantaAssignments = pgTable(
  'secret_santa_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    giverMemberId: uuid('giver_member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    receiverMemberId: uuid('receiver_member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    revealed: boolean('revealed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('secret_santa_giver_unique_idx').on(table.giverMemberId),
    uniqueIndex('secret_santa_receiver_unique_idx').on(table.receiverMemberId),
  ],
);

export const announcements = pgTable('announcements', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  emoji: text('emoji').notNull().default('📢'),
  pinned: boolean('pinned').notNull().default(false),
  authorMemberId: uuid('author_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const playlistTracks = pgTable('playlist_tracks', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull(),
  artist: text('artist').notNull(),
  albumArtUrl: text('album_art_url').notNull().default(''),
  spotifyUri: text('spotify_uri').notNull().default(''),
  spotifyTrackId: text('spotify_track_id').notNull().default(''),
  previewUrl: text('preview_url').notNull().default(''),
  externalUrl: text('external_url').notNull().default(''),
  addedByMemberId: uuid('added_by_member_id').references(() => members.id, {
    onDelete: 'set null',
  }),
  syncedToSpotify: boolean('synced_to_spotify').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const playlistTrackVotes = pgTable(
  'playlist_track_votes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    trackId: uuid('track_id')
      .notNull()
      .references(() => playlistTracks.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('playlist_votes_unique_idx').on(table.trackId, table.memberId)],
);

export const photos = pgTable(
  'photos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uploadedByMemberId: uuid('uploaded_by_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    caption: text('caption').notNull().default(''),
    mimeType: text('mime_type').notNull(),
    // La foto vive en la nube (cloudId/cloudUrl) o, si no está configurada, aquí en base64.
    cloudId: text('cloud_id'),
    cloudUrl: text('cloud_url'),
    imageData: text('image_data'),
    thumbData: text('thumb_data'),
    width: integer('width').notNull().default(0),
    height: integer('height').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('photos_created_at_idx').on(table.createdAt)],
);
