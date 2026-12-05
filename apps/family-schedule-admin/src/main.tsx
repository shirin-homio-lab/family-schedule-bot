import { createRoot } from 'react-dom/client';
import { MaxUI } from '@maxhub/max-ui';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <MaxUI>
    <App />
  </MaxUI>,
);
