'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useCreateTask, useTaskTemplates, useWebsiteTasks, type TaskRun } from '@/lib/tasks';
import { describeError } from '@/lib/errors';
import { buttonClass, cardClass, inputClass } from '@/components/ui';
import { InlineError, InlineNotice } from '@/components/task-ui';
import { TaskRunTable } from '@/components/task-run-table';
import { Pagination } from '@/components/pagination';

const PAGE_SIZE = 10;

export function TasksPanel({ websiteId }: { websiteId: string }) {
  const { can } = useAuth();
  const templates = useTaskTemplates();
  const [page, setPage] = useState(1);
  const runs = useWebsiteTasks(websiteId, { page, pageSize: PAGE_SIZE });
  const createTask = useCreateTask();

  const [instruction, setInstruction] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<TaskRun | null>(null);

  const templateList = templates.data ?? [];
  const categories = Array.from(new Set(templateList.map((template) => template.taskCategory)));

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCreated(null);
    try {
      const run = await createTask.mutateAsync({
        websiteId,
        instruction,
        ...(templateId ? { taskTemplateId: templateId } : {}),
      });
      setInstruction('');
      setCreated(run);
    } catch (caught) {
      setError(describeError(caught));
    }
  }

  return (
    <div className="space-y-4">
      {can('task.create') && (
        <form onSubmit={onSubmit} className={cardClass}>
          <div className="mb-3 text-sm font-medium">Run a manual task</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label
                className="mb-1 block text-xs text-[var(--muted)]"
                htmlFor="tasks-panel-template"
              >
                Task template
              </label>
              <select
                id="tasks-panel-template"
                className={inputClass}
                value={templateId}
                onChange={(event) => setTemplateId(event.target.value)}
                disabled={templates.isLoading}
              >
                <option value="">
                  {templates.isLoading ? 'Loading templates…' : 'Free-form instruction'}
                </option>
                {categories.map((category) => (
                  <optgroup key={category} label={category.replaceAll('_', ' ')}>
                    {templateList
                      .filter((template) => template.taskCategory === category)
                      .map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label
                className="mb-1 block text-xs text-[var(--muted)]"
                htmlFor="tasks-panel-instruction"
              >
                Instruction
              </label>
              <textarea
                id="tasks-panel-instruction"
                required
                rows={3}
                className={inputClass}
                placeholder="Describe what the agent should do on this website…"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
              />
            </div>
          </div>
          {error && (
            <div className="mt-3">
              <InlineError>{error}</InlineError>
            </div>
          )}
          {created && (
            <div className="mt-3">
              <InlineNotice>
                Task queued.{' '}
                <Link href={`/tasks/${created.id}`} className="text-[var(--accent)]">
                  Open run {created.id.slice(0, 8)}
                </Link>
              </InlineNotice>
            </div>
          )}
          <button type="submit" className={`${buttonClass} mt-3`} disabled={createTask.isPending}>
            {createTask.isPending ? 'Queuing…' : 'Run task'}
          </button>
        </form>
      )}

      <TaskRunTable
        runs={runs.data?.items}
        loading={runs.isLoading}
        failed={runs.isError}
        showWebsite={false}
        emptyMessage="No task runs for this website yet."
      />

      {runs.data && (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={runs.data.total}
          onPageChange={setPage}
          disabled={runs.isFetching}
          itemLabel="run"
        />
      )}
    </div>
  );
}
