import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

const { Pool } = pg;

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  const db = drizzle(pool, { schema });

  const existing = await db
    .select()
    .from(schema.eventConfig)
    .where(eq(schema.eventConfig.id, 'navidad-2026'));

  if (existing.length > 0) {
    console.log('Seed skipped: Navidad 2026 already initialized.');
    await pool.end();
    return;
  }

  console.log('Seeding Navidad 2026 database...');

  await db.insert(schema.eventConfig).values({
    id: 'navidad-2026',
    title: 'Navidad 2026',
    subtitle: 'Reunión Familiar · ¡Este año nos organizamos en equipo!',
    eventDate: new Date('2026-12-24T20:00:00-06:00'),
    locationName: 'Casa de la Familia (por confirmar en Admin)',
    locationAddress: 'Agrega aquí la dirección exacta desde el panel Admin',
    mapsUrl: 'https://maps.google.com',
    wazeUrl: 'https://waze.com',
    pinMode: 'FAMILY',
    sharedPin: '2026',
    giftBudget: '350.00',
    itinerary: [
      {
        id: '1',
        time: '19:30',
        title: 'Llegada y bienvenida con ponche',
        description: 'Acomodamos platillos, saludos y fotos iniciales',
        emoji: '☕',
      },
      {
        id: '2',
        time: '20:30',
        title: 'Piñata y actividades en familia',
        description: 'Primero los peques y luego adultos',
        emoji: '🪅',
      },
      {
        id: '3',
        time: '21:30',
        title: 'Cena navideña',
        description: 'Todos a la mesa a disfrutar lo que preparamos',
        emoji: '🍽️',
      },
      {
        id: '4',
        time: '23:00',
        title: 'Intercambio de regalos',
        description: 'Revelamos a nuestro amigo secreto',
        emoji: '🎁',
      },
      {
        id: '5',
        time: '00:00',
        title: '¡Feliz Navidad y brindis!',
        description: 'Abrazos, brindis y música',
        emoji: '🥂',
      },
    ],
  });

  // 1) Organizer family (PIN 2026 pre-set so organizer can enter immediately)
  const [hostFamily] = await db
    .insert(schema.familyGroups)
    .values({
      name: 'Familia Anfitriona',
      alias: 'Los Reyes del Ponche',
      avatarEmoji: '🎅',
      accentColor: '#c81e32',
      pin: '2026',
    })
    .returning();

  const [adminMember] = await db
    .insert(schema.members)
    .values({
      familyGroupId: hostFamily.id,
      fullName: 'Eduardo (Organizador)',
      isAdult: true,
      isAdmin: true,
      rsvpStatus: 'CONFIRMED',
      secretSantaOptIn: true,
      wishlist: ['Taza navideña', 'Calcetines divertidos', 'Café de grano'],
    })
    .returning();

  // 2) Example family (PIN null so they configure their own 4-digit PIN on first login)
  const [exampleFamily] = await db
    .insert(schema.familyGroups)
    .values({
      name: 'Familia Pérez García',
      alias: 'Los Elfos Bailarines',
      avatarEmoji: '🧝',
      accentColor: '#166534',
      pin: null,
    })
    .returning();

  await db.insert(schema.members).values([
    {
      familyGroupId: exampleFamily.id,
      fullName: 'Juan Pérez',
      isAdult: true,
      isAdmin: false,
      rsvpStatus: 'CONFIRMED',
      secretSantaOptIn: true,
      wishlist: ['Termo térmico', 'Juego de mesa'],
    },
    {
      familyGroupId: exampleFamily.id,
      fullName: 'María García',
      isAdult: true,
      isAdmin: false,
      rsvpStatus: 'CONFIRMED',
      secretSantaOptIn: true,
      wishlist: ['Vela aromática', 'Bufanda calientita'],
    },
    {
      familyGroupId: exampleFamily.id,
      fullName: 'Sofía Pérez',
      isAdult: false,
      isAdmin: false,
      rsvpStatus: 'CONFIRMED',
      secretSantaOptIn: false,
      wishlist: [],
    },
  ]);

  // Starter announcement
  await db.insert(schema.announcements).values({
    title: '¡Bienvenidos a Navidad 2026!',
    body: 'Este año nos organizamos entre todos para que nadie cargue con todo. Pueden entrar a cualquier fase en el orden que quieran: confirmar asistencia, apartar compras, votar actividades o sumar canciones a la playlist.',
    emoji: '🎄',
    pinned: true,
    authorMemberId: adminMember.id,
  });

  // Starter shopping items
  await db.insert(schema.shoppingItems).values([
    {
      title: 'Hielo (3 bolsas grandes)',
      category: 'DESECHABLES',
      quantity: '3 bolsas',
      notes: 'Para bebidas y hielera',
      status: 'PENDING',
      createdByMemberId: adminMember.id,
    },
    {
      title: 'Platos, vasos y servilletas navideñas',
      category: 'DESECHABLES',
      quantity: 'Paquete 50 pzas',
      notes: 'Resistentes para cena caliente',
      status: 'PENDING',
      createdByMemberId: adminMember.id,
    },
    {
      title: 'Ponche navideño',
      category: 'BEBIDAS',
      quantity: '1 olla grande',
      notes: 'Con tejocote, guayaba y caña',
      status: 'CLAIMED',
      claimedByMemberId: adminMember.id,
      claimedByFamilyId: hostFamily.id,
      createdByMemberId: adminMember.id,
    },
    {
      title: 'Refrescos variados y agua mineral',
      category: 'BEBIDAS',
      quantity: '6 botellas de 2L',
      notes: 'Incluir opciones sin azúcar',
      status: 'PENDING',
      createdByMemberId: adminMember.id,
    },
    {
      title: 'Ensalada de manzana',
      category: 'POSTRES',
      quantity: '1 refractario grande',
      notes: 'Con nuez y bombones',
      status: 'PENDING',
      createdByMemberId: adminMember.id,
    },
  ]);

  // Starter activities + requirements
  const [pinata] = await db
    .insert(schema.activities)
    .values({
      title: 'Piñata Navideña',
      description: 'Clásica piñata de 7 picos con turno para niños y ronda especial para adultos.',
      scheduledTime: '20:30',
      emoji: '🪅',
      createdByMemberId: adminMember.id,
    })
    .returning();

  await db.insert(schema.activityRequirements).values([
    { activityId: pinata.id, itemName: 'Piñata grande de estrella', quantity: '1', status: 'PENDING' },
    { activityId: pinata.id, itemName: 'Bolsa de dulces y colación', quantity: '4 kg', status: 'PENDING' },
    { activityId: pinata.id, itemName: 'Palo resistente y lazo largo', quantity: '1 juego', status: 'PENDING' },
    { activityId: pinata.id, itemName: 'Venda para los ojos', quantity: '1', status: 'PENDING' },
  ]);

  const [loteria] = await db
    .insert(schema.activities)
    .values({
      title: 'Lotería Navideña',
      description: 'Rondas rápidas con premios simbólicos y risas garantizadas.',
      scheduledTime: '22:15',
      emoji: '🃏',
      createdByMemberId: adminMember.id,
    })
    .returning();

  await db.insert(schema.activityRequirements).values([
    { activityId: loteria.id, itemName: 'Juego de lotería con tablas', quantity: '1 juego', status: 'PENDING' },
    { activityId: loteria.id, itemName: 'Frijolitos o fichas', quantity: '1 bolsa', status: 'PENDING' },
    { activityId: loteria.id, itemName: 'Premios chicos / chocolates', quantity: '6 pzas', status: 'PENDING' },
  ]);

  console.log('Seed completed successfully!');
  await pool.end();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
