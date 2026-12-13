import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@aiwm/database';
import { bootstrapTenant } from '../modules/tenants/tenant-bootstrap.js';
import { hashPassword } from '../modules/auth/password.js';

config({ path: '../../.env' });
config({ path: '.env' });

/**
 * Creates the first local admin account and tenant if they do not exist.
 * Credentials can be overridden with SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD.
 */
async function main(): Promise<void> {
  const email = (process.env.SEED_ADMIN_EMAIL ?? 'admin@local.test').toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? 'Admin12345678!';
  const connectionString =
    process.env.DATABASE_URL ?? 'postgresql://app:app@localhost:5432/ai_website_manager';

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      console.log(`Admin user ${email} already exists; nothing to do.`);
      return;
    }

    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name: 'Local Admin', email, passwordHash: await hashPassword(password) },
      });
      await bootstrapTenant(tx, user.id, 'Local');
    });

    console.log(`Created admin user: ${email}`);
    console.log(`Password: ${password} (change it after first login)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
