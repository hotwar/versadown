/** Isolated UI verification fixture. Never imported by the production entrypoint. */
import ReactDOM from 'react-dom/client';
import { loadActiveLocale } from '../i18n';
import { createWorkspaceFixture } from './workspaceFixture';
import '../styles/index.css';

const fixture = createWorkspaceFixture();
Object.assign(window, {
  __TAURI_INTERNALS__: fixture.internals,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __VD_VISUAL_FIXTURE__: fixture,
});
void Promise.all([import('../App'), loadActiveLocale()]).then(([{ App }]) => ReactDOM.createRoot(document.getElementById('root')!).render(<App />));
