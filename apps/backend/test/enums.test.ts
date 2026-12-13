import { describe, expect, it } from 'vitest';
import { $Enums } from '@aiwm/database';
import {
  ConnectionProtocols,
  ConnectionStatuses,
  FileSyncStatuses,
  FindingDetectionMethods,
  FindingSeverities,
  FindingStatuses,
  ScheduleTypes,
  SyncDirections,
  SyncStatuses,
  TaskCategories,
  TaskEventLevels,
  TaskStatuses,
  TaskTriggerTypes,
  TenantStatuses,
  UserStatuses,
  WebsiteRoles,
  WebsiteStatuses,
  WebsiteTypes,
  WorkspaceStatuses,
} from '@aiwm/shared';

/**
 * Shared enum mirrors and their Prisma counterparts. Most names match; the
 * mapping table makes the few that differ explicit.
 */
const enumMirrors: Array<{
  sharedName: string;
  values: readonly string[];
  prismaName: keyof typeof $Enums;
}> = [
  { sharedName: 'UserStatuses', values: UserStatuses, prismaName: 'UserStatus' },
  { sharedName: 'TenantStatuses', values: TenantStatuses, prismaName: 'TenantStatus' },
  { sharedName: 'WebsiteTypes', values: WebsiteTypes, prismaName: 'WebsiteType' },
  { sharedName: 'WebsiteStatuses', values: WebsiteStatuses, prismaName: 'WebsiteStatus' },
  { sharedName: 'WebsiteRoles', values: WebsiteRoles, prismaName: 'WebsiteRole' },
  {
    sharedName: 'ConnectionProtocols',
    values: ConnectionProtocols,
    prismaName: 'ConnectionProtocol',
  },
  { sharedName: 'ConnectionStatuses', values: ConnectionStatuses, prismaName: 'ConnectionStatus' },
  { sharedName: 'WorkspaceStatuses', values: WorkspaceStatuses, prismaName: 'WorkspaceStatus' },
  { sharedName: 'SyncDirections', values: SyncDirections, prismaName: 'SyncDirection' },
  { sharedName: 'SyncStatuses', values: SyncStatuses, prismaName: 'SyncStatus' },
  { sharedName: 'FileSyncStatuses', values: FileSyncStatuses, prismaName: 'FileSyncStatus' },
  // Shared TaskStatuses describes a TaskRun's execution status.
  { sharedName: 'TaskStatuses', values: TaskStatuses, prismaName: 'TaskRunStatus' },
  { sharedName: 'TaskCategories', values: TaskCategories, prismaName: 'TaskCategory' },
  { sharedName: 'TaskTriggerTypes', values: TaskTriggerTypes, prismaName: 'TaskTriggerType' },
  { sharedName: 'ScheduleTypes', values: ScheduleTypes, prismaName: 'ScheduleType' },
  { sharedName: 'TaskEventLevels', values: TaskEventLevels, prismaName: 'TaskEventLevel' },
  // Shared FindingSeverities mirrors Prisma's singular FindingSeverity.
  { sharedName: 'FindingSeverities', values: FindingSeverities, prismaName: 'FindingSeverity' },
  { sharedName: 'FindingStatuses', values: FindingStatuses, prismaName: 'FindingStatus' },
  {
    sharedName: 'FindingDetectionMethods',
    values: FindingDetectionMethods,
    prismaName: 'FindingDetectionMethod',
  },
];

describe('shared enum mirrors', () => {
  for (const { sharedName, values, prismaName } of enumMirrors) {
    it(`${sharedName} matches Prisma ${prismaName}`, () => {
      expect([...values]).toEqual(Object.values($Enums[prismaName]));
    });
  }
});
