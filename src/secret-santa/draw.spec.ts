import { describe, expect, it } from 'vitest';
import { drawWithFewestSameHome, solveSecretSanta } from './draw.js';

/** people(4, 1) = una casa de cuatro y otra de una persona. */
const people = (...sizes: number[]) =>
  sizes.flatMap((size, home) =>
    Array.from({ length: size }, (_, i) => ({
      id: `${home}-${i}`,
      familyGroupId: `casa-${home}`,
    })),
  );

const sameHome = (pairs: Map<string, string>) =>
  [...pairs].filter(([giver, receiver]) => giver[0] === receiver[0]).length;

describe('sorteo del amigo secreto', () => {
  it('da a cada quien una persona distinta y de otra casa', () => {
    for (let i = 0; i < 30; i++) {
      const pairs = solveSecretSanta(people(2, 2, 2), true)!;
      expect(pairs.size).toBe(6);
      expect(new Set(pairs.values()).size).toBe(6);
      expect(sameHome(pairs)).toBe(0);
    }
  });

  it('si una casa es muy grande, junta a los suyos lo menos posible', () => {
    const list = people(4, 1, 1);
    expect(solveSecretSanta(list, true)).toBeNull();

    for (let i = 0; i < 10; i++) {
      const pairs = drawWithFewestSameHome(list)!;
      expect(sameHome(pairs)).toBe(2);
      expect([...pairs].every(([giver, receiver]) => giver !== receiver)).toBe(true);
    }
  });
});
