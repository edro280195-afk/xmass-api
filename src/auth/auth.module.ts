import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AdminGuard, AuthGuard } from './auth.guard.js';
import { InviteService } from './invite.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { TokenService } from './token.service.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [TokenService, AuthGuard, AdminGuard, RateLimitService, InviteService],
  exports: [TokenService, AuthGuard, AdminGuard, InviteService, RateLimitService],
})
export class AuthModule {}
