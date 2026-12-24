import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo, type Person } from '../../src/storage/repositories/persons.js';
import { DialogsRepo } from '../../src/storage/repositories/dialogs.js';
import {
  planResolution,
  applyClarificationPick,
  parseNlPayload,
  renderDraftText,
  draftButtons,
  clarifyButtons,
  type ClarifyState,
} from '../../src/nl/dialog.js';
import type { EventCandidate } from '../../src/nl/resolve.js';
import { randomUUID } from 'node:crypto';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let dialogs: DialogsRepo;
let owner: Person;
let misha: Person;
const NOW = new Date('2026-12-23T12:00:00Z');

function candidate(over: Partial<EventCandidate> = {}): EventCandidate {
  return {
    id: randomUUID(),
    personId: misha.id,
    title: 'Секция',
    kind: 'recurring',
    date: null,
    ...over,
  };
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  dialogs = new DialogsRepo(db);
  const persons = new PersonsRepo(db);
  owner = persons.create({ name: 'Папа', binding_status: 'active', is_owner: true });
  misha = persons.create({ name: 'Миша', binding_status: 'active' });
});

describe('planResolution (4.3)', () => {
  it('opens a create-once draft with readable text and buttons', () => {
    const result = planResolution(
      dialogs,
      100,
      owner,
      {
        kind: 'create',
        person: 'Миша',
        event: 'секция',
        date: '2026-12-24',
        newStart: '17:00',
        newEnd: '18:00',
        eventType: 'training',
      },
      misha,
      [],
      NOW,
    );
    expect(result.type).toBe('draft');
    if (result.type !== 'draft') return;
    expect(result.draft.action).toBe('create-once');
    expect(result.text).toContain('Миша');
    expect(result.text).toContain('Секция');
    expect(draftButtons(result.session.id)).toEqual([
      [
        { text: 'Применить', payload: `nl:a:${result.session.id}` },
        { text: 'Отменить', payload: `nl:x:${result.session.id}` },
      ],
    ]);
  });

  it('opens a create-series draft for weekly recurrence', () => {
    const result = planResolution(
      dialogs,
      100,
      owner,
      {
        kind: 'create',
        person: 'Миша',
        event: 'секция',
        weekday: 2,
        newStart: '17:00',
        newEnd: '18:00',
      },
      misha,
      [],
      NOW,
    );
    expect(result.type).toBe('draft');
    if (result.type === 'draft') {
      expect(result.draft.action).toBe('create-series');
      expect(result.draft.weekday).toBe(2);
    }
  });

  it('asks for time when create lacks it, without a session', () => {
    const result = planResolution(
      dialogs,
      100,
      owner,
      { kind: 'create', person: 'Миша', event: 'секция', date: '2026-12-24' },
      misha,
      [],
      NOW,
    );
    expect(result.type).toBe('reply');
    expect(dialogs.getActive(100, owner.id, NOW)).toBeUndefined();
  });

  it('opens clarification when several events match', () => {
    const a = candidate({ title: 'Секция' });
    const b = candidate({ title: 'Тренировка' });
    const result = planResolution(
      dialogs,
      100,
      owner,
      { kind: 'cancel', person: 'Миша', event: '' },
      misha,
      [a, b],
      NOW,
    );
    expect(result.type).toBe('clarify');
    if (result.type !== 'clarify') return;
    expect(result.options).toHaveLength(2);
    const rows = clarifyButtons(result.session.id, result.options);
    expect(rows[0][0].payload).toBe(`nl:c:${result.session.id}:0`);
  });

  it('replies "not found" for an empty candidate list', () => {
    const result = planResolution(
      dialogs,
      100,
      misha,
      { kind: 'cancel', event: 'тренировка' },
      misha,
      [],
      NOW,
    );
    expect(result).toEqual({ type: 'reply', text: 'Не нашёл такое событие в доступном расписании.' });
  });

  it('routes an explicit date to a day override draft', () => {
    const c = candidate();
    const result = planResolution(
      dialogs,
      100,
      owner,
      { kind: 'edit', person: 'Миша', event: 'секция', date: '2026-12-24', newStart: '18:00', newEnd: '19:00' },
      misha,
      [c],
      NOW,
    );
    expect(result.type).toBe('draft');
    if (result.type === 'draft') {
      expect(result.draft.action).toBe('edit-day');
      expect(result.draft.date).toBe('2026-12-24');
      expect(renderDraftText(result.draft)).toContain('18:00–19:00');
    }
  });

  it('routes a series edit without a date to a series draft', () => {
    const c = candidate();
    const result = planResolution(
      dialogs,
      100,
      owner,
      { kind: 'edit', person: 'Миша', event: 'секция', allSeries: true, newStart: '18:00', newEnd: '19:00' },
      misha,
      [c],
      NOW,
    );
    expect(result.type).toBe('draft');
    if (result.type === 'draft') expect(result.draft.action).toBe('edit-series');
  });
});

describe('applyClarificationPick (4.3)', () => {
  it('completes the intent from the picked option without re-parsing', () => {
    const a = candidate({ title: 'Секция' });
    const b = candidate({ title: 'Тренировка' });
    const clarify = planResolution(
      dialogs,
      100,
      owner,
      { kind: 'cancel', person: 'Миша', event: '' },
      misha,
      [a, b],
      NOW,
    );
    expect(clarify.type).toBe('clarify');
    if (clarify.type !== 'clarify') return;

    const picked = applyClarificationPick(dialogs, clarify.session, owner, misha, 1, [a, b], NOW);
    expect(picked?.type).toBe('draft');
    if (picked?.type === 'draft') {
      expect(picked.draft.eventTitle).toBe('Тренировка');
      expect(picked.draft.action).toBe('cancel-series');
    }
  });

  it('returns null for an unknown option index', () => {
    const a = candidate();
    const clarify = planResolution(
      dialogs,
      100,
      owner,
      { kind: 'cancel', person: 'Миша', event: '' },
      misha,
      [a, candidate()],
      NOW,
    );
    if (clarify.type !== 'clarify') throw new Error('expected clarify');
    expect(applyClarificationPick(dialogs, clarify.session, owner, misha, 9, [a], NOW)).toBeNull();
  });
});

describe('parseNlPayload (4.3)', () => {
  it('parses apply, cancel and clarify payloads', () => {
    expect(parseNlPayload('nl:a:abc-123')).toEqual({ action: 'apply', sessionId: 'abc-123' });
    expect(parseNlPayload('nl:x:abc-123')).toEqual({ action: 'cancel', sessionId: 'abc-123' });
    expect(parseNlPayload('nl:c:abc-123:2')).toEqual({
      action: 'clarify',
      sessionId: 'abc-123',
      optionIndex: 2,
    });
    expect(parseNlPayload('nl:c:abc-123:x')).toBeNull();
    expect(parseNlPayload('conf:y:1')).toBeNull();
  });
});

describe('clarify session state', () => {
  it('stores options in the session intent for later picks', () => {
    const a = candidate({ title: 'Секция' });
    const clarify = planResolution(
      dialogs,
      100,
      owner,
      { kind: 'cancel', person: 'Миша', event: '' },
      misha,
      [a, candidate({ title: 'Кружок' })],
      NOW,
    );
    if (clarify.type !== 'clarify') throw new Error('expected clarify');
    const stored = JSON.parse(clarify.session.intent_json) as ClarifyState;
    expect(stored.purpose).toBe('event');
    expect(stored.options).toHaveLength(2);
  });
});
