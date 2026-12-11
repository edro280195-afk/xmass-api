import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

interface AttemptWindow {
  failures: number;
  resetAt: number;
}

const WINDOW_MS = 10 * 60 * 1000;
const MAX_TRACKED_KEYS = 20000;

/**
 * Límite de intentos fallidos en memoria. Evita que alguien adivine un PIN
 * de 4 dígitos o el código de invitación probando una y otra vez.
 */
@Injectable()
export class RateLimitService {
  private readonly windows = new Map<string, AttemptWindow>();

  /** Lanza 429 si la llave ya agotó sus intentos. */
  assertAllowed(key: string, maxFailures: number): void {
    const current = this.windows.get(key);
    if (!current) return;

    const now = Date.now();
    if (current.resetAt <= now) {
      this.windows.delete(key);
      return;
    }

    if (current.failures >= maxFailures) {
      const minutes = Math.max(1, Math.ceil((current.resetAt - now) / 60000));
      throw new HttpException(
        `Demasiados intentos. Espera ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'} o pide ayuda al organizador.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  registerFailure(key: string): void {
    const now = Date.now();
    const current = this.windows.get(key);
    if (!current || current.resetAt <= now) {
      if (this.windows.size >= MAX_TRACKED_KEYS) this.prune(now);
      this.windows.set(key, { failures: 1, resetAt: now + WINDOW_MS });
      return;
    }
    current.failures += 1;
  }

  /** Para acciones que se cuentan aunque salgan bien, como crear una celebración. */
  consume(key: string, max: number): void {
    this.assertAllowed(key, max);
    this.registerFailure(key);
  }

  clear(key: string): void {
    this.windows.delete(key);
  }

  private prune(now: number): void {
    for (const [key, value] of this.windows) {
      if (value.resetAt <= now) this.windows.delete(key);
    }
    // Si aún está lleno, se descartan las entradas más antiguas.
    for (const key of this.windows.keys()) {
      if (this.windows.size < MAX_TRACKED_KEYS) break;
      this.windows.delete(key);
    }
  }
}
