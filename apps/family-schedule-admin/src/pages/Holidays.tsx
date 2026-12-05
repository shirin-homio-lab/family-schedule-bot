import { useEffect, useState } from 'react';
import { Button } from '@maxhub/max-ui';
import { api, type Holiday } from '../api/client';

export function HolidaysPage() {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(String(currentYear));
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [error, setError] = useState('');
  const [date, setDate] = useState('');
  const [name, setName] = useState('');

  const load = (y: string) =>
    api<Holiday[]>(`/api/holidays?year=${y}`)
      .then(setHolidays)
      .catch((e) => setError((e as Error).message));

  useEffect(() => {
    void load(year);
  }, [year]);

  const add = async () => {
    setError('');
    try {
      await api('/api/holidays', { method: 'POST', body: JSON.stringify({ date, name }) });
      setDate('');
      setName('');
      await load(year);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (d: string) => {
    await api(`/api/holidays/${d}`, { method: 'DELETE' }).catch((e) =>
      setError((e as Error).message),
    );
    await load(year);
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <div className="row">
        <label>
          Год
          <select value={year} onChange={(e) => setYear(e.target.value)}>
            {[currentYear, currentYear + 1].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
      </div>
      <h2>Добавить праздничный день</h2>
      <div className="card row">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Название"
          maxLength={128}
        />
        <Button onClick={add} disabled={!date || !name.trim()}>
          Добавить
        </Button>
      </div>
      <h2>Календарь {year}</h2>
      {holidays.length === 0 && (
        <div className="muted">
          Календарь на {year} пуст — добавьте даты вручную (бот напомнит об этом в декабре).
        </div>
      )}
      {holidays.map((h) => (
        <div className="card row" key={h.date}>
          <strong>{h.date}</strong>
          <span>{h.name}</span>
          <Button variant="destructive" size="small" onClick={() => remove(h.date)}>
            Удалить
          </Button>
        </div>
      ))}
    </div>
  );
}
