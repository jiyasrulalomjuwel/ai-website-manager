-- CreateEnum
CREATE TYPE "WebsiteType" AS ENUM ('GENERAL', 'WORDPRESS', 'BLOG_NEWS', 'ECOMMERCE', 'PRODUCT_PRICE_LIBRARY', 'STATIC', 'CUSTOM');

-- CreateEnum
CREATE TYPE "WebsiteStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "WebsiteRole" AS ENUM ('OWNER', 'EDITOR', 'VIEWER');

-- CreateTable
CREATE TABLE "websites" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "website_type" "WebsiteType" NOT NULL DEFAULT 'GENERAL',
    "framework" TEXT,
    "status" "WebsiteStatus" NOT NULL DEFAULT 'DRAFT',
    "default_branch" TEXT NOT NULL DEFAULT 'main',
    "workspace_path" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "websites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_settings" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Dhaka',
    "preferred_language" TEXT NOT NULL DEFAULT 'en',
    "default_model_profile_id" UUID,
    "automation_policy" JSONB NOT NULL DEFAULT '{}',
    "deployment_policy" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "website_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_members" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "WebsiteRole" NOT NULL DEFAULT 'VIEWER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "website_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "websites_tenant_id_idx" ON "websites"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "websites_tenant_id_domain_key" ON "websites"("tenant_id", "domain");

-- CreateIndex
CREATE UNIQUE INDEX "website_settings_website_id_key" ON "website_settings"("website_id");

-- CreateIndex
CREATE INDEX "website_members_user_id_idx" ON "website_members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "website_members_website_id_user_id_key" ON "website_members"("website_id", "user_id");

-- AddForeignKey
ALTER TABLE "websites" ADD CONSTRAINT "websites_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_settings" ADD CONSTRAINT "website_settings_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_members" ADD CONSTRAINT "website_members_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_members" ADD CONSTRAINT "website_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
