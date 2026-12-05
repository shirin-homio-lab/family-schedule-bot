import { useEffect, useState } from 'react';
import { Button } from '@maxhub/max-ui';
import { api, type Member } from '../api/client';

const TIMEZONES = ['Europe/Moscow', 'Europe/Samara'];

export function MembersPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [tz, setTz] = useState('Europe/Moscow');
  const [editing, setEditing] = useState<Member | null>(null);

  const load = () =>
    api<Member[]>('/api/members')
      .then(setMembers)
      .catch((e) => setError(String(e.message ?? e)));

  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    setError('');
    try {
      await api('/api/members', {
        method: 'POST',
        body: JSON.stringify({ name, role_label: role, timezone: tz }),
      });
      setName('');
      setRole('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const save = async () => {
    if (!editing) return;
    setError('');
    try {
      await api(`/api/members/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editing.name,
          role_label: editing.role_label,
          timezone: editing.timezone,
          in_digest: editing.in_digest,
        }),
      });
      setEditing(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (id: string) => {
    setError('');
    try {
      await api(`/api/members/${id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <h2>Добавить члена семьи</h2>
      <div className="card">
        <div className="row">
          <label>
            Имя
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
          </label>
          <label>
            Роль
            <input
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="бабушка"
            />
          </label>
          <label>
            Часовой пояс
            <select value={tz} onChange={(e) => setTz(e.target.value)}>
              {TIMEZONES.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={create} disabled={!name.trim()}>
            Добавить
          </Button>
        </div>
        <div className="muted">
          Новые участники также могут присоединиться сами по приглашению (вкладка «Приглашения»).
        </div>
      </div>

      <h2>Список</h2>
      {members
        .filter((m) => m.active)
        .map((m) => (
          <div className="card" key={m.id}>
            {editing?.id === m.id ? (
              <div className="row">
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
                <input
                  value={editing.role_label}
                  onChange={(e) => setEditing({ ...editing, role_label: e.target.value })}
                />
                <select
                  value={editing.timezone}
                  onChange={(e) => setEditing({ ...editing, timezone: e.target.value })}
                >
                  {TIMEZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={editing.in_digest}
                    onChange={(e) => setEditing({ ...editing, in_digest: e.target.checked })}
                  />
                  в дайджесте
                </label>
                <Button onClick={save}>Сохранить</Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>
                  Отмена
                </Button>
              </div>
            ) : (
              <div className="row">
                <strong>{m.name}</strong>
                <span className="muted">{m.role_label}</span>
                <span className="muted">{m.timezone}</span>
                {m.is_owner && <span className="muted">владелец</span>}
                {m.binding_status === 'pending' && <span className="pending">ожидает привязки</span>}
                {!m.in_digest && <span className="muted">не в дайджесте</span>}
                <Button variant="secondary" size="small" onClick={() => setEditing(m)}>
                  Править
                </Button>
                {!m.is_owner && (
                  <Button variant="destructive" size="small" onClick={() => remove(m.id)}>
                    Удалить
                  </Button>
                )}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}
