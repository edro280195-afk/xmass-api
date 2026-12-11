import { BadRequestException } from '@nestjs/common';
import { cleanText } from '../common/text.js';
import type { DbInstance } from '../db/database.service.js';
import { familyGroups, members } from '../db/schema.js';

export const MAX_MEMBERS_PER_FAMILY = 20;
const MAX_TEXT_LENGTH = 60;

/** Lo que llena una familia al registrarse, tal como llega del celular. */
export interface FamilyFormBody {
  name?: string;
  alias?: string;
  avatarEmoji?: string;
  accentColor?: string;
  pin?: string;
  members?: Array<{ fullName?: string; isAdult?: boolean }>;
  selectedMemberIndex?: number;
}

export interface FamilyForm {
  name: string;
  alias: string;
  avatarEmoji: string;
  accentColor: string;
  pin: string;
  members: Array<{ fullName: string; isAdult: boolean }>;
  /** Quién de la lista está llenando el formulario. */
  selectedIndex: number;
}

export function parseFamilyForm(body: FamilyFormBody): FamilyForm {
  const name = cleanText(body.name, MAX_TEXT_LENGTH);
  const alias = cleanText(body.alias, MAX_TEXT_LENGTH);
  const pin = cleanText(body.pin, 10);

  if (!name) {
    throw new BadRequestException('Escribe el nombre de tu familia (ej. Familia López Ruiz)');
  }
  if (!alias) {
    throw new BadRequestException('Elige o escribe un alias navideño para tu equipo');
  }
  if (!/^\d{4}$/.test(pin)) {
    throw new BadRequestException('Configura un PIN de exactamente 4 dígitos numéricos');
  }

  const people = (Array.isArray(body.members) ? body.members : [])
    .map((m) => ({
      fullName: cleanText(m?.fullName, MAX_TEXT_LENGTH),
      isAdult: m?.isAdult ?? true,
    }))
    .filter((m) => m.fullName.length > 0);

  if (people.length === 0) {
    throw new BadRequestException('Agrega al menos un integrante de tu familia');
  }
  if (people.length > MAX_MEMBERS_PER_FAMILY) {
    throw new BadRequestException(
      `Puedes registrar hasta ${MAX_MEMBERS_PER_FAMILY} integrantes por familia`,
    );
  }

  const selectedIndex = Math.min(
    Math.max(Math.trunc(Number(body.selectedMemberIndex)) || 0, 0),
    people.length - 1,
  );

  return {
    name,
    alias,
    avatarEmoji: cleanText(body.avatarEmoji, 24) || 'snowflake',
    accentColor: cleanText(body.accentColor, 24) || '#e11d38',
    pin,
    members: people,
    selectedIndex,
  };
}

/**
 * Guarda una familia con sus integrantes dentro de una celebración y devuelve a
 * quien está registrando. `asOrganizer` lo deja a cargo de la celebración.
 */
export async function insertFamily(
  db: Pick<DbInstance, 'insert'>,
  eventId: string,
  form: FamilyForm,
  asOrganizer: boolean,
) {
  const [family] = await db
    .insert(familyGroups)
    .values({
      eventId,
      name: form.name,
      alias: form.alias,
      avatarEmoji: form.avatarEmoji,
      accentColor: form.accentColor,
      pin: form.pin,
    })
    .returning();

  // La asistencia queda pendiente: registrarse no significa confirmar que van.
  const created: Array<typeof members.$inferSelect> = [];
  for (const [index, person] of form.members.entries()) {
    const isSelected = index === form.selectedIndex;
    const [inserted] = await db
      .insert(members)
      .values({
        eventId,
        familyGroupId: family.id,
        fullName: person.fullName,
        isAdult: person.isAdult,
        isAdmin: asOrganizer && isSelected,
        rsvpStatus: 'PENDING',
        onboardingSeen: isSelected,
      })
      .returning();
    created.push(inserted);
  }

  return { family, member: created[form.selectedIndex] };
}
