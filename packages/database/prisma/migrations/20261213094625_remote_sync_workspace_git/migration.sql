-- CreateEnum
CREATE TYPE "ConnectionProtocol" AS ENUM ('SFTP', 'FTPS');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('UNTESTED', 'OK', 'FAILED', 'DISABLED');

-- CreateEnum
CREATE TYPE "WorkspaceStatus" AS ENUM ('PENDING', 'READY', 'LOCKED', 'ERROR', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SyncDirection" AS ENUM ('REMOTE_TO_LOCAL', 'LOCAL_TO_REMOTE');

-- CreateEnum
CREATE TYPE "SyncStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FileSyncStatus" AS ENUM ('NEW', 'MODIFIED', 'DELETED', 'UNCHANGED', 'CONFLICT', 'SKIPPED', 'DOWNLOADED', 'ERROR');

-- CreateEnum
CREATE TYPE "SyncResolution" AS ENUM ('KEEP_LOCAL', 'KEEP_REMOTE');

-- CreateTable
CREATE TABLE "secrets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "auth_tag" BYTEA NOT NULL,
    "key_version" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotated_at" TIMESTAMP(3),

    CONSTRAINT "secrets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_connections" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "label" TEXT,
    "protocol" "ConnectionProtocol" NOT NULL,
    "hostname" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "username" TEXT NOT NULL,
    "secret_reference" UUID NOT NULL,
    "remote_root_path" TEXT NOT NULL,
    "host_key_fingerprint" TEXT,
    "connection_status" "ConnectionStatus" NOT NULL DEFAULT 'UNTESTED',
    "last_verified_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "website_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspaces" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "local_path" TEXT NOT NULL,
    "repository_id" UUID,
    "status" "WorkspaceStatus" NOT NULL DEFAULT 'PENDING',
    "disk_usage_bytes" BIGINT NOT NULL DEFAULT 0,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "git_repositories" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "repository_path" TEXT NOT NULL,
    "current_branch" TEXT NOT NULL DEFAULT 'main',
    "last_commit_hash" TEXT,
    "remote_snapshot_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "git_repositories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "git_commits" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "commit_hash" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "task_run_id" UUID,
    "files_changed" INTEGER NOT NULL,
    "insertions" INTEGER NOT NULL,
    "deletions" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "git_commits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_snapshots" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "snapshot_hash" TEXT NOT NULL,
    "sync_direction" "SyncDirection" NOT NULL,
    "total_files" INTEGER NOT NULL DEFAULT 0,
    "changed_files" INTEGER NOT NULL DEFAULT 0,
    "deleted_files" INTEGER NOT NULL DEFAULT 0,
    "sync_status" "SyncStatus" NOT NULL DEFAULT 'PENDING',
    "error" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "sync_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_file_records" (
    "id" UUID NOT NULL,
    "snapshot_id" UUID NOT NULL,
    "relative_path" TEXT NOT NULL,
    "remote_checksum" TEXT,
    "local_checksum" TEXT,
    "remote_modified_at" TIMESTAMP(3),
    "remote_size" BIGINT,
    "sync_status" "FileSyncStatus" NOT NULL,
    "resolution" "SyncResolution",
    "error" TEXT,

    CONSTRAINT "sync_file_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "snapshot_id" UUID,
    "direction" "SyncDirection" NOT NULL,
    "mode" TEXT NOT NULL,
    "status" "SyncStatus" NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "stats" JSONB,
    "error" JSONB,

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "secrets_tenant_id_idx" ON "secrets"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "website_connections_website_id_key" ON "website_connections"("website_id");

-- CreateIndex
CREATE UNIQUE INDEX "website_connections_secret_reference_key" ON "website_connections"("secret_reference");

-- CreateIndex
CREATE UNIQUE INDEX "workspaces_website_id_key" ON "workspaces"("website_id");

-- CreateIndex
CREATE UNIQUE INDEX "workspaces_repository_id_key" ON "workspaces"("repository_id");

-- CreateIndex
CREATE UNIQUE INDEX "git_repositories_website_id_key" ON "git_repositories"("website_id");

-- CreateIndex
CREATE INDEX "git_commits_repository_id_created_at_idx" ON "git_commits"("repository_id", "created_at");

-- CreateIndex
CREATE INDEX "sync_snapshots_website_id_created_at_idx" ON "sync_snapshots"("website_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sync_file_records_snapshot_id_relative_path_key" ON "sync_file_records"("snapshot_id", "relative_path");

-- CreateIndex
CREATE INDEX "sync_runs_website_id_started_at_idx" ON "sync_runs"("website_id", "started_at");

-- AddForeignKey
ALTER TABLE "secrets" ADD CONSTRAINT "secrets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_connections" ADD CONSTRAINT "website_connections_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_connections" ADD CONSTRAINT "website_connections_secret_reference_fkey" FOREIGN KEY ("secret_reference") REFERENCES "secrets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "git_repositories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "git_repositories" ADD CONSTRAINT "git_repositories_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "git_commits" ADD CONSTRAINT "git_commits_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "git_repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_snapshots" ADD CONSTRAINT "sync_snapshots_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_file_records" ADD CONSTRAINT "sync_file_records_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "sync_snapshots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_runs" ADD CONSTRAINT "sync_runs_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_runs" ADD CONSTRAINT "sync_runs_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "sync_snapshots"("id") ON DELETE SET NULL ON UPDATE CASCADE;
