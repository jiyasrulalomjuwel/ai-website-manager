/*
  Adds the absolute refresh-family lifetime anchor. Existing sessions inherit
  their family age from the session row's created_at.
*/
-- AlterTable
ALTER TABLE "auth_sessions" ADD COLUMN "family_created_at" TIMESTAMP(3);

UPDATE "auth_sessions" SET "family_created_at" = "created_at" WHERE "family_created_at" IS NULL;

ALTER TABLE "auth_sessions" ALTER COLUMN "family_created_at" SET NOT NULL;
