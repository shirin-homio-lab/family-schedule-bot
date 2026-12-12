import { useEffect, useState } from 'react';
import { Button, Switch } from '@maxhub/max-ui';
import { api, type GroupSettings, type Member } from '../api/client';

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const EVENT_TYPES: [string, string][] = [
  ['club', 'Кружок'],
  ['training', 'Тренировка'],
  ['remote_work', 'Удалёнка'],
  ['work', 'Работа'],
  ['duty', 'Дежурство'],
  ['other', 'Другое'],
];

export function SettingsPage() {
  const [settings, setSettings] = useState<GroupSettings | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    Promise.all([api<GroupSettings>('/api/group-settings'), api<Member[]>('/api/members')])
      .then(([nextSettings, nextMembers]) => {
        setSettings(nextSettings);
        setMembers(nextMembers.filter((member) => member.active));
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  if (!settings) {
    return error ? <div className="error">{error}</div> : <div className="muted">Загрузка…</div>;
  }

  const patch = (p: Partial<GroupSettings>) => {
    setSaved(false);
    setSettings({ ...settings, ...p });
  };

  const save = async () => {
    setError('');
    try {
      const [updated] = await Promise.all([
        api<GroupSettings>('/api/group-settings', {
          method: 'PATCH',
          body: JSON.stringify(settings),
        }),
        ...members.map((member) =>
          api(`/api/members/${member.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ in_digest: member.in_digest }),
          }),
        ),
      ]);
      setSettings(updated);
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <h2>Дайджест</h2>
      <div className="card">
        <div className="row">
          <label className="row">
            <Switch
              checked={settings.digest_enabled}
              onChange={(e) => patch({ digest_enabled: e.target.checked })}
            />
            утренний дайджест
          </label>
          <label>
            Время
            <input
              type="time"
              value={settings.digest_time}
              onChange={(e) => patch({ digest_time: e.target.value })}
            />
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={settings.digest_on_empty}
              onChange={(e) => patch({ digest_on_empty: e.target.checked })}
            />
            слать даже если событий нет
          </label>
        </div>
        <div className="row">
          {WEEKDAYS.map((label, day) => (
            <label className="row" key={day}>
              <input
                type="checkbox"
                checked={settings.digest_weekdays.includes(day)}
                onChange={(e) =>
                  patch({
                    digest_weekdays: e.target.checked
                      ? [...settings.digest_weekdays, day]
                      : settings.digest_weekdays.filter((value) => value !== day),
                  })
                }
              />
              {label}
            </label>
          ))}
        </div>
        <h3>Участники в дайджесте</h3>
        <div className="row">
          {members.map((member) => (
            <label className="row" key={member.id}>
              <input
                type="checkbox"
                checked={member.in_digest}
                onChange={(e) =>
                  setMembers((prev) =>
                    prev.map((item) =>
                      item.id === member.id ? { ...item, in_digest: e.target.checked } : item,
                    ),
                  )
                }
              />
              {member.name}
            </label>
          ))}
        </div>
        <h3>Типы событий в дайджесте</h3>
        <div className="row">
          {EVENT_TYPES.map(([type, label]) => (
            <label className="row" key={type}>
              <input
                type="checkbox"
                checked={settings.digest_event_types.includes(type)}
                onChange={(e) =>
                  patch({
                    digest_event_types: e.target.checked
                      ? [...settings.digest_event_types, type]
                      : settings.digest_event_types.filter((value) => value !== type),
                  })
                }
              />
              {label}
            </label>
          ))}
        </div>
      </div>
      <h2>Вечернее напоминание о завтрашнем дне</h2>
      <div className="card">
        <div className="row">
          <label className="row">
            <Switch
              checked={settings.reminder_enabled}
              onChange={(e) => patch({ reminder_enabled: e.target.checked })}
            />
            включено
          </label>
          <label>
            Время
            <input
              type="time"
              value={settings.reminder_time}
              onChange={(e) => patch({ reminder_time: e.target.value })}
            />
          </label>
        </div>
      </div>
      <h2>Кнопки меню группы</h2>
      <div className="card">
        <div className="row">
          {([
            ['today', 'Сегодня'],
            ['tomorrow', 'Завтра'],
            ['week', 'Неделя'],
            ['member_picker', 'Выбрать члена семьи'],
          ] as const).map(([key, label]) => (
            <label className="row" key={key}>
              <Switch
                checked={settings.buttons[key]}
                onChange={(e) =>
                  patch({ buttons: { ...settings.buttons, [key]: e.target.checked } })
                }
              />
              {label}
            </label>
          ))}
        </div>
      </div>
      <h2>Часовой пояс группы</h2>
      <div className="card">
        <select value={settings.timezone} onChange={(e) => patch({ timezone: e.target.value })}>
          <option value="Europe/Moscow">Москва (UTC+3)</option>
          <option value="Europe/Samara">Самара (UTC+4)</option>
        </select>
      </div>
      <div className="row">
        <Button onClick={save}>Сохранить</Button>
        {saved && <span className="muted">сохранено — расписание рассылок пересчитано</span>}
      </div>
    </div>
  );
}
