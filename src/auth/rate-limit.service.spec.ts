import { HttpException } from '@nestjs/common';
import { RateLimitService } from './rate-limit.service.js';

describe('RateLimitService', () => {
  afterEach(() => vi.useRealTimers());

  it('bloquea al llegar al máximo de intentos fallidos', () => {
    const limiter = new RateLimitService();
    for (let i = 0; i < 3; i++) {
      expect(() => limiter.assertAllowed('pin:a', 3)).not.toThrow();
      limiter.registerFailure('pin:a');
    }
    expect(() => limiter.assertAllowed('pin:a', 3)).toThrow(HttpException);
    expect(() => limiter.assertAllowed('pin:b', 3)).not.toThrow();
  });

  it('vuelve a permitir cuando pasan los diez minutos', () => {
    vi.useFakeTimers();
    const limiter = new RateLimitService();
    limiter.registerFailure('pin:a');
    expect(() => limiter.assertAllowed('pin:a', 1)).toThrow(HttpException);

    vi.advanceTimersByTime(10 * 60 * 1000 + 1);
    expect(() => limiter.assertAllowed('pin:a', 1)).not.toThrow();
  });

  it('olvida los fallos cuando se limpia la llave', () => {
    const limiter = new RateLimitService();
    limiter.registerFailure('pin:a');
    limiter.clear('pin:a');
    expect(() => limiter.assertAllowed('pin:a', 1)).not.toThrow();
  });
});
