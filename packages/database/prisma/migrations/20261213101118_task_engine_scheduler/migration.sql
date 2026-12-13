-- CreateEnum
CREATE TYPE "TaskCategory" AS ENUM ('SYNC', 'SEO_AUDIT', 'UI_AUDIT', 'ANALYTICS', 'RESEARCH', 'PRICE_MONITORING', 'CODE_CHANGE', 'QA_REVIEW', 'DEPLOYMENT', 'CUSTOM');

-- CreateEnum
CREATE TYPE "TaskRunStatus" AS ENUM ('PENDING', 'QUEUED', 'RUNNING', 'WAITING_APPROVAL', 'SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TaskTriggerType" AS ENUM ('MANUAL', 'SCHEDULE', 'EVENT', 'RETRY');

-- CreateEnum
CREATE TYPE "ScheduleType" AS ENUM ('ONE_TIME', 'DAILY', 'WEEKLY', 'MONTHLY', 'CRON', 'MANUAL', 'EVENT');

-- CreateEnum
CREATE TYPE "TaskEventLevel" AS ENUM ('DEBUG', 'INFO', 'WARN', 'ERROR');

-- CreateEnum
CREATE TYPE "FindingSeverity" AS ENUM ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'IGNORED', 'FALSE_POSITIVE');

-- CreateEnum
CREATE TYPE "FindingDetectionMethod" AS ENUM ('DETERMINISTIC', 'AI_ASSISTED');

-- AlterTable
ALTER TABLE "sync_runs" ADD COLUMN     "task_run_id" UUID;

-- CreateTable
CREATE TABLE "task_templates" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "task_category" "TaskCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "default_agent_profile_id" UUID,
    "default_permissions" JSONB NOT NULL DEFAULT '{}',
    "default_execution_policy" JSONB NOT NULL DEFAULT '{}',
    "required_capabilities" TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_schedules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "task_template_id" UUID,
    "name" TEXT NOT NULL,
    "schedule_type" "ScheduleType" NOT NULL,
    "cron_expression" TEXT,
    "run_at" TIMESTAMP(3),
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Dhaka',
    "custom_prompt" TEXT,
    "execution_policy" JSONB NOT NULL DEFAULT '{}',
    "retry_policy" JSONB NOT NULL DEFAULT '{}',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "paused_reason" TEXT,
    "next_run_at" TIMESTAMP(3),
    "last_run_at" TIMESTAMP(3),
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "schedule_id" UUID,
    "task_template_id" UUID,
    "task_type" "TaskCategory" NOT NULL,
    "trigger_type" "TaskTriggerType" NOT NULL,
    "execution_status" "TaskRunStatus" NOT NULL DEFAULT 'PENDING',
    "idempotency_key" TEXT NOT NULL,
    "scheduled_for" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "input_snapshot" JSONB NOT NULL,
    "normalized_spec" JSONB,
    "result_summary" JSONB,
    "error" JSONB,
    "cancel_requested_at" TIMESTAMP(3),
    "created_by" UUID,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "parent_run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_run_events" (
    "id" BIGSERIAL NOT NULL,
    "task_run_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "level" "TaskEventLevel" NOT NULL DEFAULT 'INFO',
    "event_type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_run_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_findings" (
    "id" UUID NOT NULL,
    "task_run_id" UUID NOT NULL,
    "severity" "FindingSeverity" NOT NULL,
    "finding_type" TEXT NOT NULL,
    "page_url" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "evidence_reference" JSONB,
    "detection_method" "FindingDetectionMethod" NOT NULL DEFAULT 'DETERMINISTIC',
    "suggested_action" TEXT,
    "status" "FindingStatus" NOT NULL DEFAULT 'OPEN',
    "occurrence_count" INTEGER NOT NULL DEFAULT 1,
    "last_seen_run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_artifacts" (
    "id" UUID NOT NULL,
    "task_run_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "task_templates_slug_key" ON "task_templates"("slug");

-- CreateIndex
CREATE INDEX "automation_schedules_enabled_next_run_at_idx" ON "automation_schedules"("enabled", "next_run_at");

-- CreateIndex
CREATE INDEX "automation_schedules_website_id_idx" ON "automation_schedules"("website_id");

-- CreateIndex
CREATE UNIQUE INDEX "task_runs_idempotency_key_key" ON "task_runs"("idempotency_key");

-- CreateIndex
CREATE INDEX "task_runs_website_id_created_at_idx" ON "task_runs"("website_id", "created_at");

-- CreateIndex
CREATE INDEX "task_runs_tenant_id_execution_status_idx" ON "task_runs"("tenant_id", "execution_status");

-- CreateIndex
CREATE UNIQUE INDEX "task_runs_schedule_id_scheduled_for_key" ON "task_runs"("schedule_id", "scheduled_for");

-- CreateIndex
CREATE INDEX "task_run_events_task_run_id_seq_idx" ON "task_run_events"("task_run_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "task_run_events_task_run_id_seq_key" ON "task_run_events"("task_run_id", "seq");

-- CreateIndex
CREATE INDEX "task_findings_task_run_id_idx" ON "task_findings"("task_run_id");

-- CreateIndex
CREATE INDEX "task_artifacts_task_run_id_idx" ON "task_artifacts"("task_run_id");

-- CreateIndex
CREATE INDEX "sync_runs_task_run_id_idx" ON "sync_runs"("task_run_id");

-- AddForeignKey
ALTER TABLE "sync_runs" ADD CONSTRAINT "sync_runs_task_run_id_fkey" FOREIGN KEY ("task_run_id") REFERENCES "task_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_schedules" ADD CONSTRAINT "automation_schedules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_schedules" ADD CONSTRAINT "automation_schedules_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_schedules" ADD CONSTRAINT "automation_schedules_task_template_id_fkey" FOREIGN KEY ("task_template_id") REFERENCES "task_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "automation_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_task_template_id_fkey" FOREIGN KEY ("task_template_id") REFERENCES "task_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_run_events" ADD CONSTRAINT "task_run_events_task_run_id_fkey" FOREIGN KEY ("task_run_id") REFERENCES "task_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_findings" ADD CONSTRAINT "task_findings_task_run_id_fkey" FOREIGN KEY ("task_run_id") REFERENCES "task_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_artifacts" ADD CONSTRAINT "task_artifacts_task_run_id_fkey" FOREIGN KEY ("task_run_id") REFERENCES "task_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
