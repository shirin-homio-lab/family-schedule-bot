import { useState } from 'react';
import { MembersPage } from './pages/Members';
import { EventsPage } from './pages/Events';
import { GroupVisibilityPage } from './pages/GroupVisibility';
import { SettingsPage } from './pages/Settings';
import { HolidaysPage } from './pages/Holidays';
import { InvitesPage } from './pages/Invites';
import { PersonalVisibilityPage } from './pages/PersonalVisibility';
import { ConfirmationRulesPage } from './pages/ConfirmationRules';

const TABS = [
  { id: 'members', title: 'Члены семьи', component: MembersPage },
  { id: 'events', title: 'События', component: EventsPage },
  { id: 'visibility', title: 'Видимость', component: GroupVisibilityPage },
  { id: 'personal', title: 'Личная видимость', component: PersonalVisibilityPage },
  { id: 'invites', title: 'Приглашения', component: InvitesPage },
  { id: 'confirmations', title: 'Уточнения', component: ConfirmationRulesPage },
  { id: 'settings', title: 'Настройки', component: SettingsPage },
  { id: 'holidays', title: 'Праздники', component: HolidaysPage },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function App() {
  const [tab, setTab] = useState<TabId>('members');
  const Active = TABS.find((t) => t.id === tab)!.component;
  const inMax = Boolean(window.WebApp?.initData);

  return (
    <div>
      <h1>Семейное расписание — админка</h1>
      {!inMax && (
        <div className="error">
          Мини-приложение открыто вне MAX: API будет отвечать 401. Откройте админку из чата с ботом.
        </div>
      )}
      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={t.id === tab ? 'active' : ''}
            onClick={() => setTab(t.id)}
          >
            {t.title}
          </button>
        ))}
      </div>
      <Active />
    </div>
  );
}
