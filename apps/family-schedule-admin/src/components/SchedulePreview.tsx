import { useEffect, useState } from 'react';
import { api, type PreviewItem } from '../api/client';

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function SchedulePreview({ personId }: { personId: string }) {
  const [days, setDays] = useState<{ date: string; items: PreviewItem[] }[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!personId) return;
    const from = new Date();
    const to = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    api<{ days: { date: string; items: PreviewItem[] }[] }>(
      `/api/schedule?person_id=${personId}&from=${iso(from)}&to=${iso(to)}`,
    )
      .then((res) => setDays(res.days))
      .catch((e) => setError((e as Error).message));
  }, [personId]);

  if (error) return <div className="error">{error}</div>;

  return (
    <div>
      {days.map((d) => (
        <div className="day" key={d.date}>
          <div className="day-title">{d.date}</div>
          {d.items.length === 0 ? (
            <div className="muted">событий нет</div>
          ) : (
            d.items.map((item, i) => (
              <div key={i}>
                • {item.title} — {item.allDay ? 'весь день' : `${item.startTime}–${item.endTime}`}
                {item.pending === 'awaiting' && <span className="pending"> ❓ не подтверждено</span>}
              </div>
            ))
          )}
        </div>
      ))}
    </div>
  );
}
