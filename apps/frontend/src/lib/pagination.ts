export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/** Some M4 endpoints return a bare array, others a paginated envelope. */
export type ListResponse<T> = T[] | Page<T>;

export function toPage<T>(value: ListResponse<T>, page = 1, pageSize = 20): Page<T> {
  if (Array.isArray(value)) {
    return { items: value, page, pageSize, total: value.length };
  }
  return value;
}

export function toList<T>(value: ListResponse<T>): T[] {
  return Array.isArray(value) ? value : value.items;
}
