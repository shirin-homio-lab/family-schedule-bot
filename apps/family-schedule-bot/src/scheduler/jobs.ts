import type { Db } from '../storage/db.js';
import type { Bot } from '@maxhub/max-bot-api';
import {
  parseDigestEventTypes,
  parseDigestWeekdays,
  GroupsRepo,
  type Group,
} from '../storage/repositories/groups.js';
import type { PersonsRepo, Person } from '../storage/repositories/persons.js';
import type { Sender } from '../bot/sender.js';
import { isOwnerPresent } from '../bot/ownerGate.js';
import { buildDaySummary, buildEmptyDayText } from '../core/summary.js';
import { visiblePersonIdsForGroup } from '../core/visibility.js';
import { createConfirmationRequest } from '../core/confirmations.js';
import { formatDateRu, weekdayOf } from '../core/time.js';
import { logger } from '../config/logger.js';
import type { JobExecutor, ScheduledJob } from './index.js';

interface JobDeps {
  db: Db;
  sender: Sender;
  bot: Bot;
  persons: PersonsRepo;
  groups: GroupsRepo;
}

async function sendGroupSummary(
  deps: JobDeps,
  job: ScheduledJob,
  headerKind: 'today' | 'tomorrow',
): Promise<void> {
  const { groupId, date } = JSON.parse(job.payload) as { groupId: string; date: string };
  const group = deps.db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as
    | Group
    | undefined;
  if (!group || !group.active) return;
  if (headerKind === 'today' && !group.digest_enabled) return;
  if (headerKind === 'today' && !parseDigestWeekdays(group.digest_weekdays).includes(weekdayOf(date))) return;
  if (headerKind === 'tomorrow' && !group.reminder_enabled) return;

  // Страховка перед рассылкой: убеждаемся, что владелец всё ещё в группе.
  // Провал переводит группу в pending и отменяет отправку (в т.ч. при
  // пропущенном событии ухода владельца).
  const present = await isOwnerPresent(deps.bot, deps.persons, group.max_chat_id);
  deps.groups.setOwnerPresent(group.max_chat_id, present);
  if (!present) {
    logger.info({ chatId: group.max_chat_id }, 'digest skipped: owner not in group');
    return;
  }

  const personIds = visiblePersonIdsForGroup(deps.db, group.id);
  const eventTypes = headerKind === 'today' ? parseDigestEventTypes(group.digest_event_types) : undefined;
  const text = buildDaySummary(
    deps.db,
    date,
    { channelTz: group.timezone, headerKind },
    { personIds, eventTypes },
  );
  if (!text) {
    if (headerKind === 'today' && !group.digest_on_empty) return;
    if (headerKind === 'tomorrow') return;
    return deps.sender.sendText(group.max_chat_id, buildEmptyDayText(headerKind, date));
  }
  return deps.sender.sendText(group.max_chat_id, text);
}

async function sendConfirmationRequest(
  { db, sender }: JobDeps,
  job: ScheduledJob,
): Promise<void> {
  const { personId, dates, source, responseDeadlineHours } = JSON.parse(job.payload) as {
    personId: string;
    dates: string[];
    source: 'duty' | 'holiday';
    responseDeadlineHours?: number | null;
  };
  const person = db.prepare('SELECT * FROM persons WHERE id = ?').get(personId) as
    | Person
    | undefined;
  if (!person || person.active !== 1 || !person.max_user_id) return;

  const created = createConfirmationRequest(db, personId, dates, source, responseDeadlineHours);
  if (!created) return;

  const lines = dates.map((d) => `• ${formatDateRu(d)}`);
  const rows = created.pendingDayIds.map(({ id, date }) => [
    { text: `${formatDateRu(date)}: работаю`, payload: `conf:y:${id}` },
    { text: 'не работаю', payload: `conf:n:${id}` },
  ]);
  await sender.sendKeyboard(
    person.max_user_id,
    `**Уточнение расписания**\n\nЗдравствуйте, ${person.name}! Работаете ли вы в эти дни?\n${lines.join('\n')}`,
    rows,
  );
}

async function sendHolidayReminder({ db, sender }: JobDeps, job: ScheduledJob): Promise<void> {
  const { year } = JSON.parse(job.payload) as { year: number };
  const owner = db.prepare('SELECT * FROM persons WHERE is_owner = 1').get() as Person | undefined;
  if (!owner?.max_user_id) return;
  await sender.sendText(
    owner.max_user_id,
    `Пора обновить календарь праздников на ${year} год: откройте админку, вкладка «Праздники». От этого зависят уточнения о работе в праздничные дни.`,
  );
}

export function createJobExecutor(deps: JobDeps): JobExecutor {
  return async (job) => {
    switch (job.type) {
      case 'digest':
        await sendGroupSummary(deps, job, 'today');
        return;
      case 'evening_reminder':
        await sendGroupSummary(deps, job, 'tomorrow');
        return;
      case 'confirmation_request':
        await sendConfirmationRequest(deps, job);
        return;
      case 'holiday_reminder':
        await sendHolidayReminder(deps, job);
        return;
      case 'owner_notice': {
        const { chatId, text } = JSON.parse(job.payload) as { chatId: number; text: string };
        await deps.sender.sendText(chatId, text);
        return;
      }
      default:
        throw new Error(`Unknown job type: ${job.type}`);
    }
  };
}
