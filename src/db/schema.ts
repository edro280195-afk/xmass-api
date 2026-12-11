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

/**
 * Una Navidad por familia. Todo lo demás cuelga de aquí: cada renglón de las
 * otras tablas dice a qué celebración pertenece.
 */
export const eventConfig = pgTable(
  'event_config',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull().default('Navidad en familia'),
    subtitle: text('subtitle').notNull().default(''),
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
    // Enlace a la playlist de la familia (Spotify, YouTube o Apple Music).
    playlistUrl: text('spotify_playlist_url'),
    inviteCode: text('invite_code'), // La llave para entrar: va en el QR
    heroPhotoId: uuid('hero_photo_id'), // Foto del álbum que se usa como portada del inicio
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('event_config_invite_code_idx').on(table.inviteCode)],
);

/** Columna que ata un renglón a su celebración; si se borra, se borra todo. */
const eventId = () =>
  text('event_id')
    .notNull()
    .references(() => eventConfig.id, { onDelete: 'cascade' });

export const familyGroups = pgTable(
  'family_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
    name: text('name').notNull(),
    alias: text('alias').notNull(),
    avatarEmoji: text('avatar_emoji').notNull().default('snowflake'),
    accentColor: text('accent_color').notNull().default('#c81e32'),
    pin: text('pin'), // PIN de 4 dígitos; el organizador puede verlo para recordárselo
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('family_groups_event_id_idx').on(table.eventId)],
);

export const members = pgTable(
  'members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
    familyGroupId: uuid('family_group_id')
      .notNull()
      .references(() => familyGroups.id, { onDelete: 'cascade' }),
    fullName: text('full_name').notNull(),
    isAdult: boolean('is_adult').notNull().default(true),
    isAdmin: boolean('is_admin').notNull().default(false),
    rsvpStatus: text('rsvp_status').notNull().default('PENDING'), // 'PENDING' | 'CONFIRMED' | 'DECLINED'
    onboardingSeen: boolean('onboarding_seen').notNull().default(false),
    secretSantaOptIn: boolean('secret_santa_opt_in').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('members_event_id_idx').on(table.eventId)],
);

export const shoppingItems = pgTable(
  'shopping_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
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
  },
  (table) => [index('shopping_items_event_id_idx').on(table.eventId)],
);

export const activities = pgTable(
  'activities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    scheduledTime: text('scheduled_time').notNull().default(''),
    emoji: text('emoji').notNull().default(''),
    createdByMemberId: uuid('created_by_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('activities_event_id_idx').on(table.eventId)],
);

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

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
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
  },
  (table) => [index('expenses_event_id_idx').on(table.eventId)],
);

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

/** Lo que cada quien quisiera recibir: texto, enlace de tienda o foto. Sin tope. */
export const wishlistItems = pgTable(
  'wishlist_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    url: text('url').notNull().default(''),
    price: text('price').notNull().default(''),
    notes: text('notes').notNull().default(''),
    // Imagen que trae el enlace de la tienda.
    imageUrl: text('image_url').notNull().default(''),
    // Foto propia: en la nube (cloudId/cloudUrl) o, sin nube, aquí en base64.
    cloudId: text('cloud_id'),
    cloudUrl: text('cloud_url'),
    photoData: text('photo_data'),
    photoMimeType: text('photo_mime_type'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('wishlist_items_event_id_idx').on(table.eventId),
    index('wishlist_items_member_id_idx').on(table.memberId),
  ],
);

export const announcements = pgTable(
  'announcements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    emoji: text('emoji').notNull().default(''),
    pinned: boolean('pinned').notNull().default(false),
    authorMemberId: uuid('author_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('announcements_event_id_idx').on(table.eventId)],
);

export const playlistTracks = pgTable(
  'playlist_tracks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
    title: text('title').notNull(),
    artist: text('artist').notNull(),
    albumArtUrl: text('album_art_url').notNull().default(''),
    previewUrl: text('preview_url').notNull().default(''),
    externalUrl: text('external_url').notNull().default(''),
    addedByMemberId: uuid('added_by_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('playlist_tracks_event_id_idx').on(table.eventId)],
);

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
    eventId: eventId(),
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
  (table) => [
    index('photos_created_at_idx').on(table.createdAt),
    index('photos_event_id_idx').on(table.eventId),
  ],
);

/** Los celulares que pidieron recibir avisos. */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: eventId(),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    // Chistes, datos y cuenta regresiva.
    wantsFun: boolean('wants_fun').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('push_subscriptions_endpoint_idx').on(table.endpoint),
    index('push_subscriptions_event_id_idx').on(table.eventId),
  ],
);

/** Lo que el servidor genera solo y debe recordar: las llaves de los avisos. */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
