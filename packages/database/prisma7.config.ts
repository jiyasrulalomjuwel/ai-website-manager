import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Load the workspace root .env first, then a package-local .env if present.
config({ path: '../../.env' });
config({ path: '.env' });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env['DATABASE_URL'],
  },
});
