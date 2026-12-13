/**
 * Database seed.
 *
 * System settings are no longer seeded here: the application reads its
 * configuration from the environment (see packages/shared/src/config.ts), so
 * the old `app.timezone` / `app.registrationEnabled` rows had no readers.
 */
async function main(): Promise<void> {
  console.log('nothing to seed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
