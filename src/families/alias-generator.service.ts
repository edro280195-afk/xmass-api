import { Injectable } from '@nestjs/common';

export interface AliasSuggestion {
  alias: string;
  emoji: string;
  accentColor: string;
}

const MASC_NOUNS = [
  { label: 'Los Elfos', emoji: '🧝' },
  { label: 'Los Renos', emoji: '🦌' },
  { label: 'Los Duendes', emoji: '🎄' },
  { label: 'Los Pastores', emoji: '⭐' },
  { label: 'Los Pingüinos', emoji: '🐧' },
  { label: 'Los Reyes', emoji: '👑' },
  { label: 'Los Muéganos', emoji: '🍬' },
  { label: 'Los Cascanueces', emoji: '🥁' },
  { label: 'Los Muñecos de Nieve', emoji: '⛄' },
  { label: 'Los Osos Polares', emoji: '🐻‍❄️' },
  { label: 'Los Ángeles', emoji: '👼' },
  { label: 'Los Trineos', emoji: '🛷' },
  { label: 'Los Guardianes', emoji: '🛡️' },
  { label: 'Los Maestros', emoji: '✨' },
  { label: 'Los Cómplices', emoji: '🎁' },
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
  { label: 'La Brigada', emoji: '🎅' },
  { label: 'La Pandilla', emoji: '🎉' },
  { label: 'La Banda', emoji: '🎶' },
  { label: 'La Tropa', emoji: '🦌' },
  { label: 'Las Estrellas', emoji: '🌟' },
  { label: 'Las Esferas', emoji: '🔴' },
  { label: 'Las Lucecitas', emoji: '💡' },
  { label: 'Las Galletas', emoji: '🍪' },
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

const CURATED_FAVORITES: Array<{ alias: string; emoji: string }> = [
  { alias: 'Los Elfos Bailarines', emoji: '🧝' },
  { alias: 'Los Reyes del Recalentado', emoji: '🍲' },
  { alias: 'Los Duendes del Ponche', emoji: '☕' },
  { alias: 'La Brigada de la Piñata', emoji: '🪅' },
  { alias: 'Los Renos con Ritmo', emoji: '🦌' },
  { alias: 'Los Maestros del Buñuelo', emoji: '🍩' },
  { alias: 'La Pandilla del Tupper', emoji: '🥡' },
  { alias: 'Los Pastores Desvelados', emoji: '⭐' },
  { alias: 'Los Pingüinos Fiesteros', emoji: '🐧' },
  { alias: 'Las Galletas de Jengibre', emoji: '🍪' },
  { alias: 'Los Cómplices de Santa', emoji: '🎅' },
  { alias: 'La Banda del Villancico', emoji: '🎶' },
];

const ACCENT_COLORS = [
  '#c81e32', // Crimson Christmas Red
  '#166534', // Pine Forest Green
  '#b45309', // Warm Gold / Gingerbread
  '#0f766e', // Winter Teal
  '#9f1239', // Cranberry
  '#1d4ed8', // Midnight Winter Blue
  '#7e22ce', // Festive Plum
  '#c2410c', // Cinnamon Spice
];

@Injectable()
export class AliasGeneratorService {
  generateSuggestions(count = 6, existingAliases: string[] = []): AliasSuggestion[] {
    const taken = new Set(existingAliases.map((a) => a.trim().toLowerCase()));
    const results: AliasSuggestion[] = [];
    const seen = new Set<string>();

    const pushIfUnique = (alias: string, emoji: string) => {
      const key = alias.toLowerCase();
      if (taken.has(key) || seen.has(key)) return false;
      seen.add(key);
      results.push({
        alias,
        emoji,
        accentColor: ACCENT_COLORS[Math.floor(Math.random() * ACCENT_COLORS.length)],
      });
      return true;
    };

    // Mix 1-2 curated favorites with dynamic combinations
    const shuffledCurated = [...CURATED_FAVORITES].sort(() => Math.random() - 0.5);
    for (const item of shuffledCurated.slice(0, Math.min(2, count))) {
      pushIfUnique(item.alias, item.emoji);
    }

    let attempts = 0;
    while (results.length < count && attempts < 120) {
      attempts++;
      const roll = Math.random();
      if (roll < 0.65) {
        const noun = MASC_NOUNS[Math.floor(Math.random() * MASC_NOUNS.length)];
        const adj = MASC_ADJECTIVES[Math.floor(Math.random() * MASC_ADJECTIVES.length)];
        pushIfUnique(`${noun.label} ${adj}`, noun.emoji);
      } else {
        const noun = FEM_NOUNS[Math.floor(Math.random() * FEM_NOUNS.length)];
        const isPlural = noun.label.startsWith('Las ');
        const pool = isPlural ? FEM_ADJECTIVES_PLURAL : FEM_ADJECTIVES_SINGULAR;
        const adj = pool[Math.floor(Math.random() * pool.length)];
        pushIfUnique(`${noun.label} ${adj}`, noun.emoji);
      }
    }

    return results;
  }
}
