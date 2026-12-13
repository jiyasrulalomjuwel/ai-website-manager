import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Tenant, User } from '@aiwm/database';
import type { AppConfig } from '@aiwm/shared';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { APP_CONFIG } from '../../config/config.module.js';
import { Public } from '../../common/decorators/metadata.decorators.js';
import {
  CurrentPermissions,
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/param.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AuthService, type AuthTokens } from './auth.service.js';
import { loginSchema, registerSchema, switchTenantSchema } from './auth.schemas.js';
import type { LoginInput, RegisterInput, SwitchTenantInput } from './auth.schemas.js';
import { REFRESH_COOKIE, refreshCookieOptions } from './refresh-cookie.js';
import type { SessionMeta } from './session.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('register')
  async register(
    @Body(new ZodValidationPipe(registerSchema)) input: RegisterInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<AuthTokens, 'refreshToken'>> {
    const result = await this.auth.register(input, metaFrom(req));
    this.setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, user: result.user, tenants: result.tenants };
  }

  @Public()
  @Post('login')
  async login(
    @Body(new ZodValidationPipe(loginSchema)) input: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<AuthTokens, 'refreshToken'>> {
    const result = await this.auth.login(input, metaFrom(req));
    this.setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, user: result.user, tenants: result.tenants };
  }

  @Public()
  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<AuthTokens, 'refreshToken'>> {
    const token = readRefreshCookie(req);
    if (!token) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'No refresh session', 401);
    }
    const result = await this.auth.refresh(token, metaFrom(req));
    this.setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, user: result.user, tenants: result.tenants };
  }

  @Public()
  @Post('logout')
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    await this.auth.logout(readRefreshCookie(req));
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(this.config, 0));
    return { ok: true };
  }

  @Post('logout-all')
  async logoutAll(@CurrentUser() user: User): Promise<{ ok: true }> {
    await this.auth.logoutAll(user.id);
    return { ok: true };
  }

  @Get('me')
  me(
    @CurrentUser() user: User,
    @CurrentTenant() tenant: Tenant,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.auth.me(user, tenant, permissions);
  }

  @Post('switch-tenant')
  async switchTenant(
    @CurrentUser() user: User,
    @Req() req: Request,
    @Body(new ZodValidationPipe(switchTenantSchema)) input: SwitchTenantInput,
  ): Promise<{ accessToken: string }> {
    const sessionId = (req as Request & { auth?: { sid: string } }).auth?.sid;
    if (!sessionId) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'No active session', 401);
    }
    return this.auth.switchTenant(user, sessionId, input.tenantId);
  }

  @Get('sessions')
  listSessions(@CurrentUser() user: User, @Req() req: Request) {
    const sessionId = (req as Request & { auth?: { sid: string } }).auth?.sid;
    return this.auth.listSessions(user.id, sessionId);
  }

  @Delete('sessions/:id')
  async revokeSession(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    await this.auth.revokeSession(user.id, sessionId);
    return { ok: true };
  }

  private setRefreshCookie(res: Response, token: string): void {
    const maxAgeMs = this.config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
    res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(this.config, maxAgeMs));
  }
}

function readRefreshCookie(req: Request): string | undefined {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  return cookies?.[REFRESH_COOKIE];
}

function metaFrom(req: Request): SessionMeta {
  return {
    userAgent: req.headers['user-agent']?.slice(0, 255),
    ip: req.ip,
  };
}
