import { Injectable, UnauthorizedException } from '@nestjs/common';
import crypto from 'node:crypto';

export interface AuthPayload {
  memberId: string;
  familyGroupId: string;
  fullName: string;
  isAdmin: boolean;
  exp: number;
}

@Injectable()
export class TokenService {
  private readonly secret: string;

  constructor() {
    this.secret = process.env.JWT_SECRET || 'xmass-2026-dev-secret-change-me';
  }

  sign(payload: Omit<AuthPayload, 'exp'>, ttlDays = 45): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + ttlDays * 24 * 60 * 60;
    const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
    const signature = crypto
      .createHmac('sha256', this.secret)
      .update(`${header}.${body}`)
      .digest('base64url');
    return `${header}.${body}.${signature}`;
  }

  verify(token: string): AuthPayload {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('Token inválido');
    }
    const [header, body, signature] = parts;
    const expected = crypto
      .createHmac('sha256', this.secret)
      .update(`${header}.${body}`)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthorizedException('Firma de token inválida');
    }

    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AuthPayload;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedException('Tu sesión expiró, vuelve a ingresar tu PIN');
    }
    return decoded;
  }
}
