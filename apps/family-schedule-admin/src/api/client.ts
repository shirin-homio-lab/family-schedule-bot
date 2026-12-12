export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const initData = window.WebApp?.initData ?? '';
  const res = await fetch(path, {
    ...options,
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      'X-Max-InitData': initData,
      ...(options.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    throw new ApiError(res.status, body.message ?? body.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export interface Member {
  id: string;
  name: string;
  role_label: string;
  timezone: string;
  max_user_id: number | null;
  binding_status: 'pending' | 'active';
  is_owner: boolean;
  in_digest: boolean;
  active: boolean;
}

export interface Recurrence {
  weekday: number;
  week_parity: 'any' | 'even' | 'odd';
  start_time: string | null;
  end_time: string | null;
}

export interface Override {
  id: string;
  date: string;
  action: 'cancel' | 'reschedule';
  new_start: string | null;
  new_end: string | null;
}

export interface ScheduleEvent {
  id: string;
  person_id: string;
  title: string;
  type: string;
  kind: 'recurring' | 'once';
  date: string | null;
  all_day: number;
  start_time: string | null;
  end_time: string | null;
  needs_confirmation: number;
  recurrences: Recurrence[];
  overrides: Override[];
}

export interface GroupSettings {
  timezone: string;
  digest_enabled: boolean;
  digest_time: string;
  digest_weekdays: number[];
  digest_event_types: string[];
  digest_on_empty: boolean;
  reminder_enabled: boolean;
  reminder_time: string;
  buttons: {
    today: boolean;
    tomorrow: boolean;
    week: boolean;
    member_picker: boolean;
  };
}

export interface Holiday {
  date: string;
  name: string;
}

export interface VisibilityRow {
  person_id: string;
  name: string;
  visible: boolean;
}

export interface PreviewItem {
  personName: string;
  title: string;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
  pending: 'awaiting' | 'confirmed' | null;
}
