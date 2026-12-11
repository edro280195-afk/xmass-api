export interface Participant {
  id: string;
  familyGroupId: string;
}

/**
 * Reparte quién le regala a quién: nadie se saca a sí mismo y, si
 * `avoidSameFamily`, nadie le regala a alguien de su propia casa.
 * Devuelve null si con esas reglas no hay forma.
 */
export function solveSecretSanta(
  participants: Participant[],
  avoidSameFamily: boolean,
): Map<string, string> | null {
  const n = participants.length;
  if (n < 2) return null;

  // Búsqueda con vuelta atrás en orden aleatorio.
  const givers = [...participants].sort(() => Math.random() - 0.5);
  const receivers = [...participants].sort(() => Math.random() - 0.5);
  const used = new Set<string>();
  const result = new Map<string, string>();
  let steps = 0;
  const maxSteps = 50000;

  function backtrack(index: number): boolean {
    if (steps++ > maxSteps) return false;
    if (index === n) return true;

    const giver = givers[index];
    const candidates = receivers
      .filter((r) => {
        if (used.has(r.id)) return false;
        if (r.id === giver.id) return false;
        if (avoidSameFamily && r.familyGroupId === giver.familyGroupId) return false;
        return true;
      })
      .sort(() => Math.random() - 0.5);

    for (const candidate of candidates) {
      used.add(candidate.id);
      result.set(giver.id, candidate.id);
      if (backtrack(index + 1)) return true;
      used.delete(candidate.id);
      result.delete(giver.id);
    }
    return false;
  }

  return backtrack(0) ? result : null;
}

/**
 * Cuando una casa es tan grande que no hay forma de evitarlo, se prueban muchos
 * sorteos y se queda el que menos veces junta a gente de la misma casa.
 */
export function drawWithFewestSameHome(
  participants: Participant[],
  attempts = 200,
): Map<string, string> | null {
  const home = new Map(participants.map((p) => [p.id, p.familyGroupId]));
  let best: Map<string, string> | null = null;
  let bestRepeats = Number.POSITIVE_INFINITY;

  for (let i = 0; i < attempts; i++) {
    const pairs = solveSecretSanta(participants, false);
    if (!pairs) return null;
    const repeats = [...pairs].filter(
      ([giver, receiver]) => home.get(giver) === home.get(receiver),
    ).length;
    if (repeats < bestRepeats) {
      best = pairs;
      bestRepeats = repeats;
    }
  }
  return best;
}
