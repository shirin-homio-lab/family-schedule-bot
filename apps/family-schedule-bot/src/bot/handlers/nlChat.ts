import type { Bot } from '@maxhub/max-bot-api';
import type { Db } from '../../storage/db.js';
import type { PersonsRepo, Person } from '../../storage/repositories/persons.js';
import type { GroupsRepo } from '../../storage/repositories/groups.js';
import type { DialogsRepo } from '../../storage/repositories/dialogs.js';
import type { Sender } from '../sender.js';
import type { LlmGateway } from '../../llm/gateway.js';
import type { QueryScope } from '../query.js';
import { buildGroupScope, buildPersonalScope } from '../query.js';
import { todayInTz, formatDateRu } from '../../core/time.js';
import type { Intent } from '../../nl/intent.js';
import { parseIntent } from '../../nl/parser.js';
import { resolvePerson, canWrite, findEventCandidates } from '../../nl/resolve.js';
import { buildAnswerPacket, type AnswerPacket } from '../../nl/queryData.js';
import { formulateAnswer, emptyAnswerText } from '../../nl/writer.js';
import {
  planResolution,
  applyClarificationPick,
  parseNlPayload,
  draftButtons,
  clarifyButtons,
  type ClarifyState,
  type Draft,
} from '../../nl/dialog.js';
import { applyDraft } from '../../nl/apply.js';
import { reportChangeToOwner } from '../../nl/notify.js';
import { logger } from '../../config/logger.js';

export interface NlDeps {
  db: Db;
  persons: PersonsRepo;
  groups: GroupsRepo;
  dialogs: DialogsRepo;
  sender: Sender;
  gateway: LlmGateway | null;
  writerTemperature: number;
}

const NO_LLM_TEXT =
  'Я пока не умею отвечать на свободный текст. Используйте кнопки — с ними я точно справлюсь.';
const LLM_DOWN_TEXT =
  'Сервис свободного текста временно недоступен. Попробуйте позже или используйте кнопки.';
const UNKNOWN_TEXT = 'Не понял. Переформулируй, пожалуйста: кто, что и когда?';

interface CtxLike {
  chatId?: number | null;
  user?: { user_id?: number } | null;
  message?: { body?: { text?: string | null }; recipient?: { chat_type?: string } } | null;
  callback?: { callback_id: string; payload?: string } | null;
}

function boundPerson(deps: NlDeps, userId: number | undefined): Person | undefined {
  const person = userId ? deps.persons.getByMaxUserId(userId) : undefined;
  return person && person.active === 1 && person.binding_status === 'active' ? person : undefined;
}

export function registerNlChat(bot: Bot, deps: NlDeps): void {
  bot.on('message_created', async (ctx: CtxLike, next: () => Promise<void>) => {
    const chatId = ctx.chatId;
    const text = ctx.message?.body?.text?.trim() ?? '';
    // Команды (и упоминания-команды в группах) остаются штатным обработчикам.
    if (!chatId || !text || text.startsWith('/') || text.startsWith('@')) return next();

    // Личность и scope — до любого вызова LLM. В личке чужаков уже отрезал
    // stranger-gate; в группе проверяем привязку и гейт присутствия владельца.
    const viewer = boundPerson(deps, ctx.user?.user_id);
    if (!viewer) return next();
    const chatType = String(ctx.message?.recipient?.chat_type ?? '').toLowerCase();
    let scope: QueryScope;
    if (chatType === 'dialog') {
      scope = buildPersonalScope(deps.db, viewer);
    } else {
      const group = deps.groups.getByChatId(chatId);
      if (!group || !group.active || !group.owner_present) return next();
      scope = buildGroupScope(deps.db, group.id, group.timezone);
    }

    if (!deps.gateway) {
      await deps.sender.sendText(chatId, NO_LLM_TEXT);
      return;
    }

    const today = todayInTz(scope.channelTz);
    const session = deps.dialogs.getActive(chatId, viewer.id);
    const history = session ? deps.dialogs.listMessages(session.id) : [];

    let intent: Intent;
    try {
      intent = await parseIntent(deps.gateway, text, {
        today,
        visibleNames: scope.persons.map((p) => p.name),
        history,
      });
    } catch (err) {
      logger.error({ err: String(err), chatId }, 'nl parser failed');
      await deps.sender.sendText(chatId, LLM_DOWN_TEXT);
      return;
    }

    try {
      if (intent.kind === 'query') {
        await answerQuery(deps, chatId, intent, scope, viewer, today, text);
        return;
      }
      if (intent.kind === 'unknown') {
        await deps.sender.sendText(chatId, UNKNOWN_TEXT);
        return;
      }
      await handleMutation(deps, chatId, text, intent, scope, viewer);
    } catch (err) {
      logger.error({ err: String(err), chatId }, 'nl handling failed');
      await deps.sender.sendText(chatId, LLM_DOWN_TEXT);
    }
  });

  bot.action(/^nl:/, async (ctx: CtxLike) => {
    const chatId = ctx.chatId;
    const callback = ctx.callback;
    if (!chatId || !callback) return;
    const payload = parseNlPayload(callback.payload ?? '');
    if (!payload) return;
    const viewer = boundPerson(deps, ctx.user?.user_id);
    if (!viewer) return;

    const session = deps.dialogs.getById(payload.sessionId);
    if (!session || session.person_id !== viewer.id || session.status !== 'active') {
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Этот запрос уже неактивен.');
      return;
    }
    if (session.expires_at <= new Date().toISOString()) {
      deps.dialogs.close(session.id, 'expired');
      await deps.sender.answerCallback(
        callback.callback_id,
        chatId,
        'Диалог завершён. Напиши запрос текстом ещё раз.',
      );
      return;
    }

    if (payload.action === 'cancel') {
      deps.dialogs.appendMessage(session.id, 'user', 'Отменить');
      deps.dialogs.close(session.id, 'done');
      await deps.sender.answerCallback(
        callback.callback_id,
        chatId,
        'Отменено, расписание не изменилось.',
      );
      return;
    }

    if (payload.action === 'apply') {
      const draft = JSON.parse(session.intent_json) as Draft;
      try {
        const change = applyDraft(deps.db, draft);
        deps.dialogs.appendMessage(session.id, 'user', 'Применить');
        deps.dialogs.close(session.id, 'done');
        await deps.sender.answerCallback(callback.callback_id, chatId, '✅ Готово.');
        await reportChangeToOwner(deps.db, deps.sender, change, viewer);
      } catch (err) {
        logger.error({ err: String(err), sessionId: session.id }, 'nl draft apply failed');
        deps.dialogs.close(session.id, 'expired');
        await deps.sender.answerCallback(
          callback.callback_id,
          chatId,
          'Не смог применить изменение. Попробуйте ещё раз текстом.',
        );
      }
      return;
    }

    // clarify: выбор кнопки дополняет намерение без повторного парсинга
    // и записывается в историю диалога как ход пользователя.
    const state = JSON.parse(session.intent_json) as ClarifyState;
    const target = deps.persons.get(state.personId);
    if (!target) {
      dialogsSafeClose(deps, session.id);
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Этот запрос уже неактивен.');
      return;
    }
    const option = state.options[payload.optionIndex];
    if (option) deps.dialogs.appendMessage(session.id, 'user', option.label);
    const candidates = findEventCandidates(
      deps.db,
      state.personId,
      state.intent.event,
      state.intent.date,
    );
    const step = applyClarificationPick(
      deps.dialogs,
      session,
      viewer,
      target,
      payload.optionIndex,
      candidates,
    );
    if (!step) {
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Не нашёл такой вариант.');
      return;
    }
    if (step.type === 'draft') {
      deps.dialogs.appendMessage(step.session.id, 'assistant', step.text);
      await deps.sender.sendKeyboard(chatId, step.text, draftButtons(step.session.id));
    } else if (step.type === 'clarify') {
      deps.dialogs.appendMessage(step.session.id, 'assistant', step.question);
      await deps.sender.sendKeyboard(chatId, step.question, clarifyButtons(step.session.id, step.options));
    } else {
      await deps.sender.sendText(chatId, step.text);
    }
  });
}

function dialogsSafeClose(deps: NlDeps, sessionId: string): void {
  try {
    deps.dialogs.close(sessionId, 'expired');
  } catch {
    // сессия уже закрыта
  }
}

async function answerQuery(
  deps: NlDeps,
  chatId: number,
  intent: Intent,
  scope: QueryScope,
  viewer: Person,
  today: string,
  question: string,
): Promise<void> {
  const resolved = resolvePerson(scope, intent.person, viewer);
  if (!resolved.ok) {
    await deps.sender.sendText(chatId, `Не нашёл «${resolved.failure.name}» в доступном расписании.`);
    return;
  }
  const packet = buildAnswerPacket(deps.db, intent, scope, viewer, resolved.person, today);
  let text: string | null;
  try {
    text = deps.gateway
      ? await formulateAnswer(deps.gateway, packet, question, deps.writerTemperature)
      : null;
  } catch (err) {
    // Провайдер упал, а данные локальные — честный шаблонный ответ лучше заглушки.
    logger.error({ err: String(err), chatId }, 'nl writer failed, using template fallback');
    text = packet.days.length > 0 ? templateFromPacket(packet) : null;
  }
  await deps.sender.sendText(chatId, text ?? emptyAnswerText(intent.date ?? today));
}

function templateFromPacket(packet: AnswerPacket): string {
  const lines: string[] = [];
  for (const day of packet.days) {
    lines.push(`**${formatDateRu(day.date)}**`);
    for (const item of day.items) {
      const time = item.allDay ? 'весь день' : `${item.startTime}–${item.endTime}`;
      lines.push(`• ${item.title} — ${time}`);
    }
  }
  return lines.join('\n');
}

async function handleMutation(
  deps: NlDeps,
  chatId: number,
  userText: string,
  intent: Intent,
  scope: QueryScope,
  viewer: Person,
): Promise<void> {
  const resolved = resolvePerson(scope, intent.person, viewer);
  if (!resolved.ok) {
    await deps.sender.sendText(chatId, `Не нашёл «${resolved.failure.name}» в доступном расписании.`);
    return;
  }
  const person = resolved.person;
  if (!canWrite(viewer, person)) {
    await deps.sender.sendText(chatId, `Это расписание ${person.name} — ты можешь менять только своё.`);
    return;
  }
  const candidates = findEventCandidates(deps.db, person.id, intent.event, intent.date);
  const step = planResolution(deps.dialogs, chatId, viewer, intent, person, candidates);
  if (step.type === 'reply') {
    await deps.sender.sendText(chatId, step.text);
    return;
  }
  // История диалога: текст пользователя — ход, ответ ассистента — следующий.
  deps.dialogs.appendMessage(step.session.id, 'user', userText);
  if (step.type === 'draft') {
    deps.dialogs.appendMessage(step.session.id, 'assistant', step.text);
    await deps.sender.sendKeyboard(chatId, step.text, draftButtons(step.session.id));
  } else {
    deps.dialogs.appendMessage(step.session.id, 'assistant', step.question);
    await deps.sender.sendKeyboard(
      chatId,
      step.question,
      clarifyButtons(step.session.id, step.options),
    );
  }
}
