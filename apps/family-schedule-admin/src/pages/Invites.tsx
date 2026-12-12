import { useEffect, useState } from 'react';
import { Button } from '@maxhub/max-ui';
import { api } from '../api/client';

interface InviteRow {
  id: string;
  code: string;
  url: string | null;
  expires_at: string;
  status: string;
}

interface PendingBinding {
  person_id: string;
  suggested_name: string;
  max_user_id: number | null;
  max_profile_name: string | null;
  code: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  active: 'активно',
  used: 'использовано',
  revoked: 'отозвано',
  expired: 'истекло',
};

export function InvitesPage() {
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [pending, setPending] = useState<PendingBinding[]>([]);
  const [error, setError] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});

  const load = () => {
    api<InviteRow[]>('/api/invites')
      .then(setInvites)
      .catch((e) => setError((e as Error).message));
    api<PendingBinding[]>('/api/bindings/pending')
      .then((list) => {
        setPending(list);
        setNames((prev) => {
          const next = { ...prev };
          for (const p of list) next[p.person_id] ??= p.suggested_name;
          return next;
        });
      })
      .catch((e) => setError((e as Error).message));
  };

  useEffect(load, []);

  const create = async () => {
    setError('');
    try {
      await api('/api/invites', { method: 'POST', body: JSON.stringify({ ttl_hours: 72 }) });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const revoke = async (id: string) => {
    await api(`/api/invites/${id}`, { method: 'DELETE' }).catch((e) =>
      setError((e as Error).message),
    );
    load();
  };

  const decide = async (personId: string, action: 'approve' | 'reject') => {
    setError('');
    try {
      await api(`/api/bindings/${personId}/${action}`, {
        method: 'POST',
        body: JSON.stringify(action === 'approve' ? { name: names[personId] } : {}),
      });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}

      <h2>Заявки на привязку</h2>
      {pending.length === 0 && <div className="muted">Нет заявок, ожидающих подтверждения.</div>}
      {pending.map((p) => (
        <div className="card row" key={p.person_id}>
          <label>
            Имя (можно исправить)
            <input
              value={names[p.person_id] ?? ''}
              onChange={(e) => setNames({ ...names, [p.person_id]: e.target.value })}
              maxLength={64}
            />
          </label>
          <span className="muted">Профиль MAX: {p.max_profile_name ?? '—'}</span>
          <span className="muted">MAX ID: {p.max_user_id}</span>
          <span className="muted">Приглашение: {p.code ?? '—'}</span>
          <Button onClick={() => decide(p.person_id, 'approve')}>Подтвердить</Button>
          <Button variant="destructive" onClick={() => decide(p.person_id, 'reject')}>
            Отклонить
          </Button>
        </div>
      ))}

      <h2>Приглашения</h2>
      <div className="row">
        <Button onClick={create}>Создать приглашение (72 ч)</Button>
      </div>
      {invites.map((i) => (
        <div className="card" key={i.id}>
          <div className="row">
            <strong>{i.code}</strong>
            <span className="muted">{STATUS_LABELS[i.status] ?? i.status}</span>
            <span className="muted">до {new Date(i.expires_at).toLocaleString('ru-RU')}</span>
            {i.status === 'active' && (
              <Button variant="destructive" size="small" onClick={() => revoke(i.id)}>
                Отозвать
              </Button>
            )}
          </div>
          {i.url && i.status === 'active' && (
            <div className="row">
              <input readOnly value={i.url} style={{ width: '100%' }} />
              <Button
                variant="secondary"
                size="small"
                onClick={() => navigator.clipboard.writeText(i.url!)}
              >
                Копировать
              </Button>
            </div>
          )}
          {!i.url && i.status === 'active' && (
            <div className="muted">Ссылка появится после первого запуска бота (нужно имя бота).</div>
          )}
        </div>
      ))}
    </div>
  );
}
