import { Injectable, UnauthorizedException } from '@nestjs/common';
import crypto from 'node:crypto';

export interface AuthPayload {
  memberId: string;
  /** La celebración a la que pertenece: todo lo que ve y toca es de ahí. */
  eventId: string;
  familyGroupId: string;
  fullName: string;
  isAdmin: boolean;
  exp: number;
}

const DEV_SECRET = 'xmass-2026-dev-secret-change-me';

@Injectable()
export class TokenService {
  private readonly secret: string;

  constructor() {
    const configured = process.env.JWT_SECRET;
    if (!configured && process.env.NODE_ENV === 'production') {
      // Sin secreto propio cualquiera podría fabricar una sesión de organizador.
      throw new Error('JWT_SECRET es obligatorio en producción');
    }
    this.secret = configured || DEV_SECRET;
  }

  sign(payload: Omit<AuthPayload, 'exp'>, ttlDays = 45): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + ttlDays * 24 * 60 * 60;
    const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
    const signature = this.hmac(`${header}.${body}`);
    return `${header}.${body}.${signature}`;
  }

  verify(token: string): AuthPayload {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('Token inválido');
    }
    const [header, body, signature] = parts;

    if (!this.safeEquals(signature, this.hmac(`${header}.${body}`))) {
      throw new UnauthorizedException('Firma de token inválida');
    }

    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AuthPayload;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedException('Tu sesión expiró, vuelve a ingresar tu PIN');
    }
    return decoded;
  }

  /** Firma corta para enlaces que no pueden mandar cabeceras (como <img src>). */
  signResource(resource: string): string {
    return this.hmac(`resource:${resource}`).slice(0, 24);
  }

  verifyResource(resource: string, signature: string | undefined): boolean {
    return Boolean(signature) && this.safeEquals(signature!, this.signResource(resource));
  }

  private hmac(data: string): string {
    return crypto.createHmac('sha256', this.secret).update(data).digest('base64url');
  }

  private safeEquals(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
  }
}
