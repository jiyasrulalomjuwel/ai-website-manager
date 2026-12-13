import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
export const PERMISSIONS_KEY = 'permissions';
export const WEBSITE_ACCESS_KEY = 'websiteAccessParam';

/** Marks a route as reachable without an access token. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Requires every listed permission on the current tenant role. */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

/** Resolves the named route param as a website and enforces website-level access. */
export const RequireWebsiteAccess = (param = 'id') => SetMetadata(WEBSITE_ACCESS_KEY, param);
