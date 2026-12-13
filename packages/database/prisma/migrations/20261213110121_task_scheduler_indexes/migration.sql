-- CreateIndex
CREATE INDEX "automation_schedules_task_template_id_idx" ON "automation_schedules"("task_template_id");

-- CreateIndex
CREATE INDEX "automation_schedules_tenant_id_created_at_idx" ON "automation_schedules"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "sync_runs_snapshot_id_idx" ON "sync_runs"("snapshot_id");

-- CreateIndex
CREATE INDEX "task_runs_task_template_id_idx" ON "task_runs"("task_template_id");
