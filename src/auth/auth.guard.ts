import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { DatabaseService } from '../db/database.service.js';
import { members } from '../db/schema.js';
import { AuthPayload, TokenService } from './token.service.js';

export interface AuthenticatedRequest extends Request {
  user?: AuthPayload;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly tokenService: TokenService,
    private readonly dbService: DatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Debes iniciar sesión con tu familia');
    }
    const payload = this.tokenService.verify(authHeader.slice(7).trim());

    // La sesión dura semanas: si borran al integrante o le quitan el rol de
    // organizador, debe notarse de inmediato y no cuando expire el token.
    const [member] = await this.dbService.db
      .select({
        eventId: members.eventId,
        familyGroupId: members.familyGroupId,
        fullName: members.fullName,
        isAdmin: members.isAdmin,
      })
      .from(members)
      .where(eq(members.id, payload.memberId));

    if (!member) {
      throw new UnauthorizedException('Tu acceso ya no existe. Pide ayuda al organizador.');
    }

    req.user = { ...payload, ...member };
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user?.isAdmin) {
      throw new ForbiddenException('Solo el organizador puede realizar esta acción');
    }
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthPayload | undefined => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    return req.user;
  },
);
