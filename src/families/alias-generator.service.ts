import { Injectable } from '@nestjs/common';

export interface AliasSuggestion {
  alias: string;
  emoji: string;
  emblem: string;
  accentColor: string;
}

const MASC_NOUNS = [
  { label: 'Los Elfos', emblem: 'spark' },
  { label: 'Los Renos', emblem: 'compass' },
  { label: 'Los Duendes', emblem: 'pine' },
  { label: 'Los Pastores', emblem: 'star' },
  { label: 'Los Pingüinos', emblem: 'snowflake' },
  { label: 'Los Reyes', emblem: 'crown' },
  { label: 'Los Muéganos', emblem: 'gift' },
  { label: 'Los Cascanueces', emblem: 'bell' },
  { label: 'Los Muñecos de Nieve', emblem: 'snowflake' },
  { label: 'Los Osos Polares', emblem: 'snowflake' },
  { label: 'Los Ángeles', emblem: 'star' },
  { label: 'Los Trineos', emblem: 'compass' },
  { label: 'Los Guardianes', emblem: 'crown' },
  { label: 'Los Maestros', emblem: 'spark' },
  { label: 'Los Cómplices', emblem: 'gift' },
];

const MASC_ADJECTIVES = [
  'Bailarines',
  'del Ponche',
  'del Recalentado',
  'Trasnochadores',
  'Fiesteros',
  'de la Piñata',
  'del Buñuelo',
  'Navideños',
  'Alegres',
  'Cantores',
  'del Villancico',
  'del Polo Norte',
  'Brillantes',
  'Inseparables',
  'del Rompope',
  'del Intercambio',
  'Sabrosones',
  'Consentidos',
  'de la Nochebuena',
  'del Trineo Turbo',
];

const FEM_NOUNS = [
  { label: 'La Brigada', emblem: 'crown' },
  { label: 'La Pandilla', emblem: 'spark' },
  { label: 'La Banda', emblem: 'bell' },
  { label: 'La Tropa', emblem: 'compass' },
  { label: 'Las Estrellas', emblem: 'star' },
  { label: 'Las Esferas', emblem: 'snowflake' },
  { label: 'Las Lucecitas', emblem: 'spark' },
  { label: 'Las Galletas', emblem: 'gift' },
];

const FEM_ADJECTIVES_SINGULAR = [
  'del Ponche',
  'de la Piñata',
  'del Recalentado',
  'Navideña',
  'del Buñuelo',
  'de Santa',
  'del Villancico',
  'de la Nochebuena',
  'del Intercambio',
  'Fiestera',
  'del Polo Norte',
  'de los Abrazos',
];

const FEM_ADJECTIVES_PLURAL = [
  'Bailarinas',
  'Brillantes',
  'del Ponche',
  'del Recalentado',
  'Navideñas',
  'de Jengibre',
  'Fiesteras',
  'Cantoras',
  'de la Nochebuena',
  'del Polo Norte',
];

const CURATED_FAVORITES: Array<{ alias: string; emblem: string }> = [
  { alias: 'Los Elfos Bailarines', emblem: 'spark' },
  { alias: 'Los Reyes del Recalentado', emblem: 'crown' },
  { alias: 'Los Duendes del Ponche', emblem: 'pine' },
  { alias: 'La Brigada de la Piñata', emblem: 'bell' },
  { alias: 'Los Osos del Polo Norte', emblem: 'snowflake' },
  { alias: 'Los Renos con Ritmo', emblem: 'compass' },
  { alias: 'Los Maestros del Buñuelo', emblem: 'star' },
  { alias: 'La Pandilla del Tupper', emblem: 'gift' },
  { alias: 'Los Pastores Desvelados', emblem: 'star' },
  { alias: 'Los Pingüinos Fiesteros', emblem: 'snowflake' },
  { alias: 'Los Cómplices de Santa', emblem: 'gift' },
  { alias: 'La Banda del Villancico', emblem: 'bell' },
];

const ACCENT_COLORS = [
  '#e11d38', // Holiday Scarf Crimson
  '#0284c7', // Glacier Sky Blue
  '#2563eb', // Polar Cobalt
  '#0891b2', // Arctic Cyan
  '#be123c', // Berry Ruby
  '#1d4ed8', // Midnight Sapphire
  '#4f46e5', // Aurora Indigo
  '#0f766e', // Winter Teal
];

@Injectable()
export class AliasGeneratorService {
  generateSuggestions(count = 6, existingAliases: string[] = []): AliasSuggestion[] {
    const taken = new Set(existingAliases.map((a) => a.trim().toLowerCase()));
    const results: AliasSuggestion[] = [];
    const seen = new Set<string>();

    const pushIfUnique = (alias: string, emblem: string) => {
      const key = alias.toLowerCase();
      if (taken.has(key) || seen.has(key)) return false;
      seen.add(key);
      results.push({
        alias,
        emoji: emblem,
        emblem,
        accentColor: ACCENT_COLORS[Math.floor(Math.random() * ACCENT_COLORS.length)],
      });
      return true;
    };

    const shuffledCurated = [...CURATED_FAVORITES].sort(() => Math.random() - 0.5);
    for (const item of shuffledCurated.slice(0, Math.min(2, count))) {
      pushIfUnique(item.alias, item.emblem);
    }

    let attempts = 0;
    while (results.length < count && attempts < 120) {
      attempts++;
      const roll = Math.random();
      if (roll < 0.65) {
        const noun = MASC_NOUNS[Math.floor(Math.random() * MASC_NOUNS.length)];
        const adj = MASC_ADJECTIVES[Math.floor(Math.random() * MASC_ADJECTIVES.length)];
        pushIfUnique(`${noun.label} ${adj}`, noun.emblem);
      } else {
        const noun = FEM_NOUNS[Math.floor(Math.random() * FEM_NOUNS.length)];
        const isPlural = noun.label.startsWith('Las ');
        const pool = isPlural ? FEM_ADJECTIVES_PLURAL : FEM_ADJECTIVES_SINGULAR;
        const adj = pool[Math.floor(Math.random() * pool.length)];
        pushIfUnique(`${noun.label} ${adj}`, noun.emblem);
      }
    }

    return results;
  }
}
