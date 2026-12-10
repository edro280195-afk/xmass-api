import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AdminGuard, AuthGuard, OptionalAuthGuard } from './auth.guard.js';
import { TokenService } from './token.service.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [TokenService, AuthGuard, OptionalAuthGuard, AdminGuard],
  exports: [TokenService, AuthGuard, OptionalAuthGuard, AdminGuard],
})
export class AuthModule {}
