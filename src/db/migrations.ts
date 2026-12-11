import { generateInviteCode } from '../auth/invite-code.js';

/**
 * Pone la base de datos al día. Solo AGREGA cosas: se puede ejecutar las veces
 * que haga falta, sirve igual para una base vacía que para la que ya tiene datos.
 */
export type RunQuery = (
  sql: string,
  params?: unknown[],
) => Promise<{ rows: Record<string, unknown>[] }>;

/** La Navidad que existía antes de que cada familia tuviera la suya. */
const LEGACY_EVENT_ID = 'navidad-2026';
const LEGACY_EVENT_DATE = '2026-12-24T20:00:00-06:00';

const ID = '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL';
const CREATED_AT = '"created_at" timestamp with time zone DEFAULT now() NOT NULL';

const BASE_TABLES = [
  `CREATE TABLE IF NOT EXISTS event_config (
    id text PRIMARY KEY NOT NULL,
    title text DEFAULT 'Navidad en familia' NOT NULL,
    subtitle text DEFAULT '' NOT NULL,
    event_date timestamp with time zone NOT NULL,
    location_name text DEFAULT 'Por confirmar' NOT NULL,
    location_address text DEFAULT '' NOT NULL,
    maps_url text DEFAULT '' NOT NULL,
    waze_url text DEFAULT '' NOT NULL,
    itinerary jsonb DEFAULT '[]'::jsonb NOT NULL,
    pin_mode text DEFAULT 'FAMILY' NOT NULL,
    shared_pin text,
    gift_budget numeric(10, 2) DEFAULT '350.00',
    secret_santa_locked boolean DEFAULT false NOT NULL,
    spotify_playlist_url text,
    invite_code text,
    hero_photo_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS family_groups (
    ${ID},
    name text NOT NULL,
    alias text NOT NULL,
    avatar_emoji text DEFAULT 'snowflake' NOT NULL,
    accent_color text DEFAULT '#c81e32' NOT NULL,
    pin text,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS members (
    ${ID},
    family_group_id uuid NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
    full_name text NOT NULL,
    is_adult boolean DEFAULT true NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    rsvp_status text DEFAULT 'PENDING' NOT NULL,
    onboarding_seen boolean DEFAULT false NOT NULL,
    secret_santa_opt_in boolean DEFAULT false NOT NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS shopping_items (
    ${ID},
    title text NOT NULL,
    category text DEFAULT 'CENA' NOT NULL,
    quantity text DEFAULT '1' NOT NULL,
    notes text DEFAULT '' NOT NULL,
    status text DEFAULT 'PENDING' NOT NULL,
    estimated_cost numeric(10, 2),
    claimed_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    claimed_by_family_id uuid REFERENCES family_groups(id) ON DELETE SET NULL,
    created_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS activities (
    ${ID},
    title text NOT NULL,
    description text DEFAULT '' NOT NULL,
    scheduled_time text DEFAULT '' NOT NULL,
    emoji text DEFAULT '' NOT NULL,
    created_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS activity_votes (
    ${ID},
    activity_id uuid NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS activity_requirements (
    ${ID},
    activity_id uuid NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    item_name text NOT NULL,
    quantity text DEFAULT '1' NOT NULL,
    status text DEFAULT 'PENDING' NOT NULL,
    assigned_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    assigned_family_id uuid REFERENCES family_groups(id) ON DELETE SET NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS expenses (
    ${ID},
    description text NOT NULL,
    amount numeric(10, 2) NOT NULL,
    paid_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    paid_by_family_id uuid REFERENCES family_groups(id) ON DELETE SET NULL,
    shopping_item_id uuid REFERENCES shopping_items(id) ON DELETE SET NULL,
    activity_id uuid REFERENCES activities(id) ON DELETE SET NULL,
    notes text DEFAULT '' NOT NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS secret_santa_assignments (
    ${ID},
    giver_member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    receiver_member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    revealed boolean DEFAULT false NOT NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS announcements (
    ${ID},
    title text NOT NULL,
    body text NOT NULL,
    emoji text DEFAULT '' NOT NULL,
    pinned boolean DEFAULT false NOT NULL,
    author_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS playlist_tracks (
    ${ID},
    title text NOT NULL,
    artist text NOT NULL,
    album_art_url text DEFAULT '' NOT NULL,
    preview_url text DEFAULT '' NOT NULL,
    external_url text DEFAULT '' NOT NULL,
    added_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS playlist_track_votes (
    ${ID},
    track_id uuid NOT NULL REFERENCES playlist_tracks(id) ON DELETE CASCADE,
    member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    ${CREATED_AT}
  )`,
  `CREATE TABLE IF NOT EXISTS photos (
    ${ID},
    uploaded_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
    caption text DEFAULT '' NOT NULL,
    mime_type text NOT NULL,
    image_data text,
    thumb_data text,
    width integer DEFAULT 0 NOT NULL,
    height integer DEFAULT 0 NOT NULL,
    ${CREATED_AT}
  )`,
];

/** Columnas que se fueron agregando después de la primera versión. */
const COLUMN_UPGRADES = [
  `ALTER TABLE event_config ADD COLUMN IF NOT EXISTS invite_code text`,
  `ALTER TABLE event_config ADD COLUMN IF NOT EXISTS hero_photo_id uuid`,
  `ALTER TABLE event_config ADD COLUMN IF NOT EXISTS spotify_playlist_url text`,
  `ALTER TABLE event_config ADD COLUMN IF NOT EXISTS created_at timestamp with time zone DEFAULT now() NOT NULL`,
  `ALTER TABLE event_config ALTER COLUMN id DROP DEFAULT`,
  `ALTER TABLE event_config ALTER COLUMN title SET DEFAULT 'Navidad en familia'`,
  `ALTER TABLE event_config ALTER COLUMN subtitle SET DEFAULT ''`,
  `ALTER TABLE photos ADD COLUMN IF NOT EXISTS cloud_id text`,
  `ALTER TABLE photos ADD COLUMN IF NOT EXISTS cloud_url text`,
  // Las fotos que viven en la nube no guardan nada en estas dos columnas.
  `ALTER TABLE photos ALTER COLUMN image_data DROP NOT NULL`,
  `ALTER TABLE photos ALTER COLUMN thumb_data DROP NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS activity_votes_unique_idx ON activity_votes (activity_id, member_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS playlist_votes_unique_idx ON playlist_track_votes (track_id, member_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS secret_santa_giver_unique_idx ON secret_santa_assignments (giver_member_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS secret_santa_receiver_unique_idx ON secret_santa_assignments (receiver_member_id)`,
  `CREATE INDEX IF NOT EXISTS photos_created_at_idx ON photos (created_at)`,
];

/** Tablas que dicen a qué celebración pertenece cada renglón. */
const TENANT_TABLES = [
  'family_groups',
  'members',
  'shopping_items',
  'activities',
  'expenses',
  'announcements',
  'playlist_tracks',
  'photos',
];

async function addTenantColumns(query: RunQuery): Promise<void> {
  for (const table of TENANT_TABLES) {
    await query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS event_id text`);
  }

  // Si hay datos de antes, todos pertenecen a la primera Navidad.
  const orphan = TENANT_TABLES.map(
    (table) => `EXISTS (SELECT 1 FROM ${table} WHERE event_id IS NULL)`,
  ).join(' OR ');
  await query(
    `INSERT INTO event_config (id, event_date)
     SELECT $1, $2::timestamptz WHERE ${orphan}
     ON CONFLICT (id) DO NOTHING`,
    [LEGACY_EVENT_ID, LEGACY_EVENT_DATE],
  );

  for (const table of TENANT_TABLES) {
    await query(`UPDATE ${table} SET event_id = $1 WHERE event_id IS NULL`, [LEGACY_EVENT_ID]);
    await query(`ALTER TABLE ${table} ALTER COLUMN event_id SET NOT NULL`);
    await query(`DO $$ BEGIN
      ALTER TABLE ${table} ADD CONSTRAINT ${table}_event_id_event_config_id_fk
        FOREIGN KEY (event_id) REFERENCES event_config(id) ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$`);
    await query(`CREATE INDEX IF NOT EXISTS ${table}_event_id_idx ON ${table} (event_id)`);
  }
}

async function createWishlist(query: RunQuery): Promise<void> {
  await query(`CREATE TABLE IF NOT EXISTS wishlist_items (
    ${ID},
    event_id text NOT NULL REFERENCES event_config(id) ON DELETE CASCADE,
    member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    title text NOT NULL,
    url text DEFAULT '' NOT NULL,
    price text DEFAULT '' NOT NULL,
    notes text DEFAULT '' NOT NULL,
    image_url text DEFAULT '' NOT NULL,
    cloud_id text,
    cloud_url text,
    photo_data text,
    photo_mime_type text,
    ${CREATED_AT}
  )`);
  await query(
    `CREATE INDEX IF NOT EXISTS wishlist_items_event_id_idx ON wishlist_items (event_id)`,
  );
  await query(
    `CREATE INDEX IF NOT EXISTS wishlist_items_member_id_idx ON wishlist_items (member_id)`,
  );

  // Pasa las ideas que estaban anotadas como texto a la lista nueva, una sola vez.
  const { rows } = await query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_name = 'members' AND column_name = 'wishlist'`,
  );
  if (rows.length === 0) return;

  await query(`INSERT INTO wishlist_items (event_id, member_id, title)
    SELECT m.event_id, m.id, wish.value
      FROM members m, jsonb_array_elements_text(m.wishlist) AS wish(value)
     WHERE jsonb_array_length(m.wishlist) > 0`);
  await query(`UPDATE members SET wishlist = '[]'::jsonb WHERE jsonb_array_length(wishlist) > 0`);
}

async function createNotifications(query: RunQuery): Promise<void> {
  await query(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    ${ID},
    event_id text NOT NULL REFERENCES event_config(id) ON DELETE CASCADE,
    member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    wants_fun boolean DEFAULT true NOT NULL,
    ${CREATED_AT}
  )`);
  await query(
    `CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_idx ON push_subscriptions (endpoint)`,
  );
  await query(
    `CREATE INDEX IF NOT EXISTS push_subscriptions_event_id_idx ON push_subscriptions (event_id)`,
  );
  await query(`CREATE TABLE IF NOT EXISTS app_settings (
    key text PRIMARY KEY NOT NULL,
    value text NOT NULL
  )`);
}

async function assignInviteCodes(query: RunQuery): Promise<number> {
  const { rows } = await query(
    `SELECT id FROM event_config WHERE invite_code IS NULL OR invite_code = ''`,
  );
  for (const row of rows) {
    await query(`UPDATE event_config SET invite_code = $1 WHERE id = $2`, [
      generateInviteCode(),
      row['id'],
    ]);
  }
  await query(
    `CREATE UNIQUE INDEX IF NOT EXISTS event_config_invite_code_idx ON event_config (invite_code)`,
  );
  return rows.length;
}

export async function runMigrations(query: RunQuery): Promise<{ newInviteCodes: number }> {
  for (const statement of BASE_TABLES) await query(statement);
  for (const statement of COLUMN_UPGRADES) await query(statement);
  await addTenantColumns(query);
  await createWishlist(query);
  await createNotifications(query);
  return { newInviteCodes: await assignInviteCodes(query) };
}
