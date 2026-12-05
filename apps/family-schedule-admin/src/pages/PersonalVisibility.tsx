import { useEffect, useState } from 'react';
import { Button, Switch } from '@maxhub/max-ui';
import { api, type Member } from '../api/client';

interface PersonalVisibility {
  targets: { person_id: string; name: string; visible: boolean }[];
  hidden_events: string[];
  all_events: { id: string; title: string; person_name: string }[];
}

export function PersonalVisibilityPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [viewerId, setViewerId] = useState('');
  const [data, setData] = useState<PersonalVisibility | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api<Member[]>('/api/members')
      .then((list) => {
        const active = list.filter((m) => m.active);
        setMembers(active);
        if (active.length && !viewerId) setViewerId(active[0].id);
      })
      .catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!viewerId) return;
    setSaved(false);
    api<PersonalVisibility>(`/api/visibility/personal/${viewerId}`)
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, [viewerId]);

  const save = async () => {
    if (!data) return;
    setError('');
    try {
      await api(`/api/visibility/personal/${viewerId}`, {
        method: 'PUT',
        body: JSON.stringify({ targets: data.targets, hidden_events: data.hidden_events }),
      });
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggleTarget = (personId: string, visible: boolean) => {
    if (!data) return;
    setSaved(false);
    setData({
      ...data,
      targets: data.targets.map((t) => (t.person_id === personId ? { ...t, visible } : t)),
    });
  };

  const toggleEvent = (eventId: string, hidden: boolean) => {
    if (!data) return;
    setSaved(false);
    setData({
      ...data,
      hidden_events: hidden
        ? [...data.hidden_events, eventId]
        : data.hidden_events.filter((id) => id !== eventId),
    });
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <h2>Персональная видимость (личные сообщения)</h2>
      <div className="row">
        <label>
          Кто смотрит
          <select value={viewerId} onChange={(e) => setViewerId(e.target.value)}>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {data && (
        <>
          <h2>Кому видны члены семьи</h2>
          {data.targets.map((t) => (
            <div className="card row" key={t.person_id}>
              <Switch checked={t.visible} onChange={(e) => toggleTarget(t.person_id, e.target.checked)} />
              <strong>{t.name}</strong>
            </div>
          ))}

          <h2>Скрытые события</h2>
          <div className="muted">Отмеченные события не будут показываться этому человеку.</div>
          {data.all_events.map((ev) => (
            <div className="card row" key={ev.id}>
              <input
                type="checkbox"
                checked={data.hidden_events.includes(ev.id)}
                onChange={(e) => toggleEvent(ev.id, e.target.checked)}
              />
              <span>
                {ev.person_name}: {ev.title}
              </span>
            </div>
          ))}

          <div className="row">
            <Button onClick={save}>Сохранить</Button>
            {saved && <span className="muted">сохранено</span>}
          </div>
        </>
      )}
    </div>
  );
}
