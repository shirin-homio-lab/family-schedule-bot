import { useEffect, useState } from 'react';
import { Button, Switch } from '@maxhub/max-ui';
import { api, type Member } from '../api/client';

interface Rule {
  id: string;
  person_id: string;
  rule_type: 'weekend_duty' | 'holidays';
  weekday: number | null;
  time_of_day: string;
  days_before: number | null;
  response_deadline_hours: number | null;
  active: number;
}

interface PendingDay {
  id: string;
  person_id: string;
  date: string;
  source: string;
  status: 'awaiting' | 'confirmed' | 'declined';
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const STATUS_LABELS: Record<string, string> = {
  awaiting: '❓ ожидает',
  confirmed: '✅ работает',
  declined: '🚫 не работает',
};

export function ConfirmationRulesPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [personId, setPersonId] = useState('');
  const [rules, setRules] = useState<Rule[]>([]);
  const [pendingDays, setPendingDays] = useState<PendingDay[]>([]);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const [ruleType, setRuleType] = useState<'weekend_duty' | 'holidays'>('weekend_duty');
  const [weekday, setWeekday] = useState(0);
  const [time, setTime] = useState('20:00');
  const [daysBefore, setDaysBefore] = useState(5);
  const [deadlineHours, setDeadlineHours] = useState('');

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

  const load = () => {
    if (!personId) return;
    api<Rule[]>(`/api/confirmation-rules?person_id=${personId}`)
      .then(setRules)
      .catch((e) => setError((e as Error).message));
    api<PendingDay[]>(`/api/pending-days?person_id=${personId}`)
      .then(setPendingDays)
      .catch((e) => setError((e as Error).message));
  };

  useEffect(load, [personId]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    setError('');
    try {
      await api('/api/confirmation-rules', {
        method: 'POST',
        body: JSON.stringify({
          person_id: personId,
          rule_type: ruleType,
          weekday: ruleType === 'weekend_duty' ? weekday : undefined,
          time_of_day: time,
          days_before: ruleType === 'holidays' ? daysBefore : undefined,
          response_deadline_hours: deadlineHours ? Number(deadlineHours) : null,
        }),
      });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggleActive = async (rule: Rule, active: boolean) => {
    await api(`/api/confirmation-rules/${rule.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    }).catch((e) => setError((e as Error).message));
    load();
  };

  const remove = async (id: string) => {
    await api(`/api/confirmation-rules/${id}`, { method: 'DELETE' }).catch((e) =>
      setError((e as Error).message),
    );
    load();
  };

  const reRequest = async () => {
    setError('');
    setInfo('');
    try {
      const res = await api<{ requests_sent: number }>('/api/confirmations/re-request', {
        method: 'POST',
        body: JSON.stringify({ person_id: personId }),
      });
      setInfo(`Отправлено запросов: ${res.requests_sent}`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      {info && <div className="card">{info}</div>}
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
        <Button variant="secondary" onClick={reRequest}>
          Повторить запрос сейчас
        </Button>
      </div>

      <h2>Новое правило уточнения</h2>
      <div className="card">
        <div className="row">
          <label>
            Что уточнять
            <select
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as 'weekend_duty' | 'holidays')}
            >
              <option value="weekend_duty">выходные (дежурства)</option>
              <option value="holidays">праздничные дни</option>
            </select>
          </label>
          {ruleType === 'weekend_duty' ? (
            <label>
              День отправки
              <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
                {WEEKDAYS.map((name, wd) => (
                  <option key={wd} value={wd}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              За сколько дней
              <input
                type="number"
                min={1}
                max={30}
                value={daysBefore}
                onChange={(e) => setDaysBefore(Number(e.target.value))}
              />
            </label>
          )}
          <label>
            Время (пояс человека)
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <label>
            Срок ответа, часов
            <input
              type="number"
              min={1}
              value={deadlineHours}
              placeholder="До первой даты"
              onChange={(e) => setDeadlineHours(e.target.value)}
            />
          </label>
          <Button onClick={create}>Создать</Button>
        </div>
      </div>

      <h2>Правила</h2>
      {rules.length === 0 && <div className="muted">Правил пока нет.</div>}
      {rules.map((r) => (
        <div className="card row" key={r.id}>
          <Switch checked={r.active === 1} onChange={(e) => toggleActive(r, e.target.checked)} />
          <span>
            {r.rule_type === 'weekend_duty'
              ? `Выходные: каждый ${WEEKDAYS[r.weekday ?? 0]} в ${r.time_of_day}`
              : `Праздники: за ${r.days_before} дн. в ${r.time_of_day}`}
          </span>
          <Button variant="destructive" size="small" onClick={() => remove(r.id)}>
            Удалить
          </Button>
        </div>
      ))}

      <h2>Неподтверждённые дни</h2>
      {pendingDays.length === 0 && <div className="muted">Пусто.</div>}
      {pendingDays.map((d) => (
        <div className="card row" key={d.id}>
          <strong>{d.date}</strong>
          <span className="muted">{d.source === 'duty' ? 'дежурство' : 'праздник'}</span>
          <span>{STATUS_LABELS[d.status]}</span>
        </div>
      ))}
    </div>
  );
}
