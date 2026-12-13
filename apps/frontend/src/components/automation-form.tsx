'use client';

import { useEffect, useId, useState } from 'react';
import { TaskCategories, type ScheduleType } from '@aiwm/shared';
import type { Website } from '@/lib/websites';
import {
  buildCronExpression,
  useCreateAutomation,
  type AutomationSchedule,
  type CreateAutomationInput,
} from '@/lib/automations';
import type { TaskTemplate } from '@/lib/tasks';
import { describeError } from '@/lib/errors';
import { buttonClass, inputClass } from '@/components/ui';
import { InlineError, InlineNotice } from '@/components/task-ui';

const SCHEDULE_TYPES: Array<{ value: ScheduleType; label: string }> = [
  { value: 'MANUAL', label: 'Manual (run on demand)' },
  { value: 'ONE_TIME', label: 'One time' },
  { value: 'DAILY', label: 'Daily' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'CRON', label: 'Custom cron' },
];

const WEEKDAYS = [
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
];

interface AutomationFormProps {
  websites?: Website[];
  fixedWebsiteId?: string;
  templates: TaskTemplate[];
  templatesLoading?: boolean;
  compact?: boolean;
  onCreated?: (schedule: AutomationSchedule) => void;
}

export function AutomationForm({
  websites = [],
  fixedWebsiteId,
  templates,
  templatesLoading = false,
  compact = false,
  onCreated,
}: AutomationFormProps) {
  const baseId = useId();
  const createAutomation = useCreateAutomation();

  const [websiteId, setWebsiteId] = useState(fixedWebsiteId ?? '');
  const [category, setCategory] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [name, setName] = useState('');
  const [scheduleType, setScheduleType] = useState<ScheduleType>('DAILY');
  const [time, setTime] = useState('09:00');
  const [weekday, setWeekday] = useState(1);
  const [monthDay, setMonthDay] = useState(1);
  const [cronExpression, setCronExpression] = useState('0 9 * * *');
  const [runAt, setRunAt] = useState('');
  const [timezone, setTimezone] = useState('Asia/Dhaka');
  const [customPrompt, setCustomPrompt] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filteredTemplates = templates.filter(
    (template) => !category || template.taskCategory === category,
  );

  // Keep the selection consistent with the category filter.
  useEffect(() => {
    if (!templateId) return;
    const selected = templates.find((template) => template.id === templateId);
    if (selected && category && selected.taskCategory !== category) setTemplateId('');
  }, [category, templateId, templates]);

  const generatedCron =
    scheduleType === 'DAILY' || scheduleType === 'WEEKLY' || scheduleType === 'MONTHLY'
      ? buildCronExpression(scheduleType, { time, weekday, monthDay })
      : null;

  function onTemplateChange(value: string) {
    setTemplateId(value);
    const template = templates.find((item) => item.id === value);
    if (template && !name.trim()) setName(template.name);
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const targetWebsiteId = fixedWebsiteId ?? websiteId;
    if (!targetWebsiteId) {
      setError('Select a website.');
      return;
    }
    if (!name.trim()) {
      setError('Name is required.');
      return;
    }

    const input: CreateAutomationInput = {
      websiteId: targetWebsiteId,
      name: name.trim(),
      scheduleType,
      timezone: timezone.trim() || 'Asia/Dhaka',
      enabled,
    };
    if (templateId) input.taskTemplateId = templateId;
    if (customPrompt.trim()) input.customPrompt = customPrompt.trim();

    if (scheduleType === 'CRON') {
      if (!cronExpression.trim()) {
        setError('Cron expression is required.');
        return;
      }
      input.cronExpression = cronExpression.trim();
    } else if (
      scheduleType === 'DAILY' ||
      scheduleType === 'WEEKLY' ||
      scheduleType === 'MONTHLY'
    ) {
      if (!generatedCron) {
        setError('Enter a valid time.');
        return;
      }
      input.cronExpression = generatedCron;
    } else if (scheduleType === 'ONE_TIME') {
      if (!runAt) {
        setError('Choose the run date and time.');
        return;
      }
      input.runAt = new Date(runAt).toISOString();
    }

    try {
      const created = await createAutomation.mutateAsync(input);
      setNotice(`Automation "${created.name}" created.`);
      setName('');
      setCustomPrompt('');
      onCreated?.(created);
    } catch (caught) {
      setError(describeError(caught));
    }
  }

  const gridClass = compact
    ? 'grid gap-3 sm:grid-cols-2'
    : 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3';
  const fullClass = compact ? 'sm:col-span-2' : 'sm:col-span-2 xl:col-span-3';

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className={gridClass}>
        {!fixedWebsiteId && (
          <div>
            <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-website`}>
              Website
            </label>
            <select
              id={`${baseId}-website`}
              required
              className={inputClass}
              value={websiteId}
              onChange={(event) => setWebsiteId(event.target.value)}
            >
              <option value="">Select a website…</option>
              {websites.map((website) => (
                <option key={website.id} value={website.id}>
                  {website.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-category`}>
            Task category (template filter)
          </label>
          <select
            id={`${baseId}-category`}
            className={inputClass}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="">All categories</option>
            {TaskCategories.map((item) => (
              <option key={item} value={item}>
                {item.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-template`}>
            Task template
          </label>
          <select
            id={`${baseId}-template`}
            className={inputClass}
            value={templateId}
            onChange={(event) => onTemplateChange(event.target.value)}
            disabled={templatesLoading}
          >
            <option value="">{templatesLoading ? 'Loading templates…' : 'No template'}</option>
            {filteredTemplates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name} · {template.taskCategory.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-name`}>
            Name
          </label>
          <input
            id={`${baseId}-name`}
            required
            className={inputClass}
            placeholder="Weekly SEO audit"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-type`}>
            Schedule type
          </label>
          <select
            id={`${baseId}-type`}
            className={inputClass}
            value={scheduleType}
            onChange={(event) => setScheduleType(event.target.value as ScheduleType)}
          >
            {SCHEDULE_TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-timezone`}>
            Timezone
          </label>
          <input
            id={`${baseId}-timezone`}
            className={inputClass}
            placeholder="Asia/Dhaka"
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
          />
        </div>

        {scheduleType === 'ONE_TIME' && (
          <div>
            <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-run-at`}>
              Run at
            </label>
            <input
              id={`${baseId}-run-at`}
              type="datetime-local"
              required
              className={inputClass}
              value={runAt}
              onChange={(event) => setRunAt(event.target.value)}
            />
          </div>
        )}

        {(scheduleType === 'DAILY' || scheduleType === 'WEEKLY' || scheduleType === 'MONTHLY') && (
          <>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-time`}>
                Time
              </label>
              <input
                id={`${baseId}-time`}
                type="time"
                required
                className={inputClass}
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </div>
            {scheduleType === 'WEEKLY' && (
              <div>
                <label
                  className="mb-1 block text-xs text-[var(--muted)]"
                  htmlFor={`${baseId}-weekday`}
                >
                  Day of week
                </label>
                <select
                  id={`${baseId}-weekday`}
                  className={inputClass}
                  value={weekday}
                  onChange={(event) => setWeekday(Number(event.target.value))}
                >
                  {WEEKDAYS.map((day) => (
                    <option key={day.value} value={day.value}>
                      {day.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {scheduleType === 'MONTHLY' && (
              <div>
                <label
                  className="mb-1 block text-xs text-[var(--muted)]"
                  htmlFor={`${baseId}-month-day`}
                >
                  Day of month
                </label>
                <input
                  id={`${baseId}-month-day`}
                  type="number"
                  min={1}
                  max={31}
                  className={inputClass}
                  value={monthDay}
                  onChange={(event) =>
                    setMonthDay(Math.min(31, Math.max(1, Number(event.target.value) || 1)))
                  }
                />
              </div>
            )}
            <div className={fullClass}>
              <p className="text-[11px] text-[var(--muted)]">
                Runs at {time} {timezone || 'Asia/Dhaka'}. Generated cron:{' '}
                <code className="font-mono">{generatedCron ?? 'invalid time'}</code>
              </p>
            </div>
          </>
        )}

        {scheduleType === 'CRON' && (
          <div className={fullClass}>
            <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-cron`}>
              Cron expression
            </label>
            <input
              id={`${baseId}-cron`}
              required
              className={`${inputClass} font-mono`}
              placeholder="0 9 * * 1-5"
              value={cronExpression}
              onChange={(event) => setCronExpression(event.target.value)}
            />
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              Five-field cron (minute hour day-of-month month day-of-week) evaluated in{' '}
              {timezone || 'Asia/Dhaka'}. Example: <code className="font-mono">0 9 * * 1-5</code>{' '}
              runs weekdays at 09:00.
            </p>
          </div>
        )}

        <div className={fullClass}>
          <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor={`${baseId}-prompt`}>
            Custom prompt (optional)
          </label>
          <textarea
            id={`${baseId}-prompt`}
            rows={3}
            className={inputClass}
            placeholder="Extra instructions passed to the agent for each run…"
            value={customPrompt}
            onChange={(event) => setCustomPrompt(event.target.value)}
          />
        </div>
      </div>

      {error && <InlineError>{error}</InlineError>}
      {notice && <InlineNotice>{notice}</InlineNotice>}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={buttonClass} disabled={createAutomation.isPending}>
          {createAutomation.isPending ? 'Creating…' : 'Create automation'}
        </button>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--accent)]"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          Enabled
        </label>
      </div>
    </form>
  );
}
