import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { applyTheme, readTheme } from './theme.js';
import './tokens.css';
import './app.css';
import './chat.css';
import './playbook.css';
import './providers.css';
import './agents.css';
import './menus.css';

applyTheme(readTheme(localStorage));
createRoot(document.getElementById('root')!).render(<App />);
