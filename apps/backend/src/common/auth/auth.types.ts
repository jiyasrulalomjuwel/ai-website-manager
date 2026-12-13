import type { Request } from 'express';
import type { Tenant, User, Website } from '@aiwm/database';

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  tid: string;
  role: string;
  tv: number;
  jti?: string;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedRequest extends Request {
  requestId?: string;
  user?: User;
  auth?: AccessTokenPayload;
  tenant?: Tenant;
  membership?: { id: string; roleId: string; roleName: string };
  permissions?: string[];
  website?: Website;
  websiteRole?: string;
  isTenantAdmin?: boolean;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  status: string;
  createdAt: Date;
}

export interface TenantSummary {
  id: string;
  name: string;
  status: string;
  role: string;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    status: user.status,
    createdAt: user.createdAt,
  };
}
