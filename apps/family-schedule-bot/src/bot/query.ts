import type { Db } from '../storage/db.js';
import type { Person } from '../storage/repositories/persons.js';
import { parseGroupButtons, type GroupButtons } from '../storage/repositories/groups.js';
import { buildDaySummary, buildEmptyDayText, buildWeekSummary } from '../core/summary.js';
import { visiblePersonsForGroup } from '../core/visibility.js';
import { visibleTargetsForViewer, hiddenEventIdsForViewer } from '../core/personalVisibility.js';
import { todayInTz, addDays } from '../core/time.js';

export interface QueryResponse {
  text: string;
  rows?: { text: string; payload: string }[][];
}

export interface QueryScope {
  channelTz: string;
  persons: Person[];
  hiddenEventIds?: Set<string>;
  buttons?: GroupButtons;
}

export const MAIN_MENU_ROWS: { text: string; payload: string }[][] = [
  [
    { text: 'Сегодня', payload: 'q:today' },
    { text: 'Завтра', payload: 'q:tomorrow' },
    { text: 'Неделя', payload: 'q:week' },
  ],
  [{ text: 'Выбрать члена семьи', payload: 'q:pick' }],
];

function personMenuRows(personId: string): { text: string; payload: string }[][] {
  return [
    [
      { text: 'Сегодня', payload: `q:today:${personId}` },
      { text: 'Завтра', payload: `q:tomorrow:${personId}` },
      { text: 'Неделя', payload: `q:week:${personId}` },
    ],
    [{ text: '« Назад', payload: 'q:menu' }],
  ];
}

export function buildMainMenu(buttons?: GroupButtons): QueryResponse {
  if (!buttons) return { text: 'Что показать?', rows: MAIN_MENU_ROWS };
  const periods = MAIN_MENU_ROWS[0].filter((button) => {
    const period = button.payload.slice(2) as 'today' | 'tomorrow' | 'week';
    return buttons[period];
  });
  return {
    text: 'Что показать?',
    rows: [
      ...(periods.length > 0 ? [periods] : []),
      ...(buttons.member_picker ? [MAIN_MENU_ROWS[1]] : []),
    ],
  };
}

export function buildGroupScope(db: Db, groupId: string, channelTz: string): QueryScope {
  const group = db.prepare('SELECT buttons FROM groups WHERE id = ?').get(groupId) as
    | { buttons: string }
    | undefined;
  return {
    channelTz,
    persons: visiblePersonsForGroup(db, groupId),
    buttons: group ? parseGroupButtons(group.buttons) : undefined,
  };
}

export function buildPersonalScope(db: Db, viewer: Person): QueryScope {
  return {
    channelTz: viewer.timezone,
    persons: visibleTargetsForViewer(db, viewer.id),
    hiddenEventIds: hiddenEventIdsForViewer(db, viewer.id),
  };
}

export function buildQueryResponse(db: Db, scope: QueryScope, payload: string): QueryResponse {
  if (payload === 'q:menu') return buildMainMenu(scope.buttons);

  if (payload === 'q:pick') {
    if (scope.buttons && !scope.buttons.member_picker) {
      return { text: 'Эта кнопка отключена.', rows: buildMainMenu(scope.buttons).rows };
    }
    if (scope.persons.length === 0) return { text: 'Пока никто не добавлен в расписание.' };
    return {
      text: 'Чьё расписание показать?',
      rows: [
        ...scope.persons.map((p) => [{ text: p.name, payload: `p:${p.id}` }]),
        [{ text: '« Назад', payload: 'q:menu' }],
      ],
    };
  }

  const personMatch = payload.match(/^p:(.+)$/);
  if (personMatch) {
    if (scope.buttons && !scope.buttons.member_picker) {
      return { text: 'Эта кнопка отключена.', rows: buildMainMenu(scope.buttons).rows };
    }
    const person = scope.persons.find((p) => p.id === personMatch[1]);
    if (!person) return { text: 'Этот человек недоступен.', rows: MAIN_MENU_ROWS };
    return { text: `Расписание: **${person.name}**`, rows: personMenuRows(person.id) };
  }

  const queryMatch = payload.match(/^q:(today|tomorrow|week)(?::(.+))?$/);
  if (queryMatch) {
    const [, period, personId] = queryMatch;
    if (scope.buttons && !scope.buttons[period as 'today' | 'tomorrow' | 'week']) {
      return { text: 'Эта кнопка отключена.', rows: buildMainMenu(scope.buttons).rows };
    }
    const chosen = personId ? scope.persons.filter((p) => p.id === personId) : scope.persons;
    if (chosen.length === 0) return { text: 'Нет доступных расписаний.', rows: MAIN_MENU_ROWS };
    const query = { personIds: chosen.map((p) => p.id), hiddenEventIds: scope.hiddenEventIds };

    const today = todayInTz(scope.channelTz);
    if (period === 'week') {
      return {
        text: buildWeekSummary(db, today, scope.channelTz, query),
        rows: [[{ text: '« Меню', payload: 'q:menu' }]],
      };
    }
    const date = period === 'today' ? today : addDays(today, 1);
    const kind = period === 'today' ? 'today' : 'tomorrow';
    const text =
      buildDaySummary(db, date, { channelTz: scope.channelTz, headerKind: kind }, query) ??
      buildEmptyDayText(kind, date);
    return { text, rows: [[{ text: '« Меню', payload: 'q:menu' }]] };
  }

  return { text: 'Не понял команду. Вот меню:', rows: MAIN_MENU_ROWS };
}
