import { useEffect, useState } from 'react';
import { Button, Switch } from '@maxhub/max-ui';
import { api, type VisibilityRow } from '../api/client';

export function GroupVisibilityPage() {
  const [rows, setRows] = useState<VisibilityRow[]>([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api<VisibilityRow[]>('/api/visibility/group')
      .then(setRows)
      .catch((e) => setError((e as Error).message));
  }, []);

  const toggle = (personId: string, visible: boolean) => {
    setSaved(false);
    setRows((prev) => prev.map((r) => (r.person_id === personId ? { ...r, visible } : r)));
  };

  const save = async () => {
    setError('');
    try {
      await api('/api/visibility/group', {
        method: 'PUT',
        body: JSON.stringify(rows.map((r) => ({ person_id: r.person_id, visible: r.visible }))),
      });
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <h2>Кто виден в семейной группе</h2>
      <div className="muted">
        Влияет на дайджест и кнопочные ответы в группе. Персональная видимость для личных
        сообщений настраивается на вкладке «Приглашения».
      </div>
      {rows.map((r) => (
        <div className="card row" key={r.person_id}>
          <Switch checked={r.visible} onChange={(e) => toggle(r.person_id, e.target.checked)} />
          <strong>{r.name}</strong>
        </div>
      ))}
      <div className="row">
        <Button onClick={save}>Сохранить</Button>
        {saved && <span className="muted">сохранено</span>}
      </div>
    </div>
  );
}
