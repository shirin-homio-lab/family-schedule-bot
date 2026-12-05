import { useEffect, useState } from 'react';
import { Button } from '@maxhub/max-ui';
import { api, type Member, type ScheduleEvent } from '../api/client';
import { SchedulePreview } from '../components/SchedulePreview';

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const TYPES: [string, string][] = [
  ['club', 'Кружок'],
  ['training', 'Тренировка'],
  ['remote_work', 'Удалёнка'],
  ['work', 'Работа'],
  ['duty', 'Дежурство'],
  ['other', 'Другое'],
];
const PARITIES: [string, string][] = [
  ['any', 'каждую неделю'],
  ['even', 'чётные недели'],
  ['odd', 'нечётные недели'],
];

export function EventsPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [personId, setPersonId] = useState('');
  const [events, setEvents] = useState<ScheduleEvent[]>([]);
  const [error, setError] = useState('');

  const [title, setTitle] = useState('');
  const [type, setType] = useState('club');
  const [kind, setKind] = useState<'recurring' | 'once'>('recurring');
  const [date, setDate] = useState('');
  const [allDay, setAllDay] = useState(false);
  const [start, setStart] = useState('18:00');
  const [end, setEnd] = useState('19:00');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [parity, setParity] = useState('any');
  const [needsConfirmation, setNeedsConfirmation] = useState(false);

  const [overrideFor, setOverrideFor] = useState<string | null>(null);
  const [ovDate, setOvDate] = useState('');
  const [ovAction, setOvAction] = useState<'cancel' | 'reschedule'>('cancel');
  const [ovStart, setOvStart] = useState('');
  const [ovEnd, setOvEnd] = useState('');

  useEffect(() => {
    api<Member[]>('/api/members')
      .then((list) => {
        const active = list.filter((m) => m.active);
        setMembers(active);
        if (active.length && !personId) setPersonId(active[0].id);
      })
      .catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadEvents = () => {
    if (!personId) return;
    api<ScheduleEvent[]>(`/api/events?person_id=${personId}`)
      .then(setEvents)
      .catch((e) => setError((e as Error).message));
  };

  useEffect(loadEvents, [personId]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleWeekday = (wd: number) =>
    setWeekdays((prev) => (prev.includes(wd) ? prev.filter((d) => d !== wd) : [...prev, wd]));

  const create = async () => {
    setError('');
    try {
      await api('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          person_id: personId,
          title,
          type,
          kind,
          date: kind === 'once' ? date : undefined,
          all_day: allDay,
          start_time: allDay ? undefined : start,
          end_time: allDay ? undefined : end,
          needs_confirmation: needsConfirmation,
          recurrences:
            kind === 'recurring'
              ? weekdays.map((wd) => ({ weekday: wd, week_parity: parity }))
              : undefined,
        }),
      });
      setTitle('');
      setWeekdays([]);
      await loadEvents();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (id: string) => {
    await api(`/api/events/${id}`, { method: 'DELETE' }).catch((e) => setError((e as Error).message));
    await loadEvents();
  };

  const addOverride = async () => {
    if (!overrideFor) return;
    setError('');
    try {
      await api(`/api/events/${overrideFor}/overrides`, {
        method: 'POST',
        body: JSON.stringify({
          date: ovDate,
          action: ovAction,
          new_start: ovAction === 'reschedule' ? ovStart : undefined,
          new_end: ovAction === 'reschedule' ? ovEnd : undefined,
        }),
      });
      setOverrideFor(null);
      setOvDate('');
      await loadEvents();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const removeOverride = async (id: string) => {
    await api(`/api/overrides/${id}`, { method: 'DELETE' }).catch((e) =>
      setError((e as Error).message),
    );
    await loadEvents();
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <div className="row">
        <label>
          Член семьи
          <select value={personId} onChange={(e) => setPersonId(e.target.value)}>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <h2>Новое событие</h2>
      <div className="card">
        <div className="row">
          <label>
            Название
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={128} />
          </label>
          <label>
            Тип
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Повторение
            <select value={kind} onChange={(e) => setKind(e.target.value as 'recurring' | 'once')}>
              <option value="recurring">еженедельно</option>
              <option value="once">разовое</option>
            </select>
          </label>
        </div>
        {kind === 'recurring' ? (
          <div className="row">
            {WEEKDAYS.map((name, wd) => (
              <label key={wd} className="row">
                <input
                  type="checkbox"
                  checked={weekdays.includes(wd)}
                  onChange={() => toggleWeekday(wd)}
                />
                {name}
              </label>
            ))}
            <select value={parity} onChange={(e) => setParity(e.target.value)}>
              {PARITIES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="row">
            <label>
              Дата
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
        )}
        <div className="row">
          <label className="row">
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
            весь день
          </label>
          {!allDay && (
            <>
              <label>
                С
                <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
              </label>
              <label>
                До
                <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
              </label>
            </>
          )}
          <label className="row">
            <input
              type="checkbox"
              checked={needsConfirmation}
              onChange={(e) => setNeedsConfirmation(e.target.checked)}
            />
            требует подтверждения
          </label>
          <Button
            onClick={create}
            disabled={!title.trim() || (kind === 'recurring' && weekdays.length === 0)}
          >
            Создать
          </Button>
        </div>
      </div>

      <h2>События</h2>
      {events.map((ev) => (
        <div className="card" key={ev.id}>
          <div className="row">
            <strong>{ev.title}</strong>
            <span className="muted">{TYPES.find(([v]) => v === ev.type)?.[1]}</span>
            {ev.kind === 'once' ? (
              <span className="muted">разовое {ev.date}</span>
            ) : (
              <span className="muted">
                {ev.recurrences
                  .map(
                    (r) =>
                      WEEKDAYS[r.weekday] +
                      (r.week_parity === 'any'
                        ? ''
                        : r.week_parity === 'even'
                          ? ' (чёт.)'
                          : ' (нечёт.)'),
                  )
                  .join(', ')}
              </span>
            )}
            <span className="muted">
              {ev.all_day === 1 ? 'весь день' : `${ev.start_time}–${ev.end_time}`}
            </span>
            {ev.needs_confirmation === 1 && <span className="pending">подтверждение</span>}
            <Button variant="secondary" size="small" onClick={() => setOverrideFor(ev.id)}>
              Исключение
            </Button>
            <Button variant="destructive" size="small" onClick={() => remove(ev.id)}>
              Удалить
            </Button>
          </div>
          {ev.overrides.length > 0 && (
            <div className="muted">
              {ev.overrides.map((o) => (
                <div className="row" key={o.id}>
                  {o.date}: {o.action === 'cancel' ? 'отмена' : `перенос на ${o.new_start}–${o.new_end}`}
                  <Button variant="ghost" size="small" onClick={() => removeOverride(o.id)}>
                    убрать
                  </Button>
                </div>
              ))}
            </div>
          )}
          {overrideFor === ev.id && (
            <div className="row">
              <input type="date" value={ovDate} onChange={(e) => setOvDate(e.target.value)} />
              <select
                value={ovAction}
                onChange={(e) => setOvAction(e.target.value as 'cancel' | 'reschedule')}
              >
                <option value="cancel">отмена</option>
                <option value="reschedule">перенос</option>
              </select>
              {ovAction === 'reschedule' && (
                <>
                  <input type="time" value={ovStart} onChange={(e) => setOvStart(e.target.value)} />
                  <input type="time" value={ovEnd} onChange={(e) => setOvEnd(e.target.value)} />
                </>
              )}
              <Button size="small" onClick={addOverride} disabled={!ovDate}>
                Сохранить
              </Button>
              <Button variant="ghost" size="small" onClick={() => setOverrideFor(null)}>
                Отмена
              </Button>
            </div>
          )}
        </div>
      ))}

      <h2>Предпросмотр (как видит бот)</h2>
      <SchedulePreview personId={personId} />
    </div>
  );
}
