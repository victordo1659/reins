import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { applyTheme, readTheme } from './theme.js';
import './app.css';

applyTheme(readTheme(localStorage));
createRoot(document.getElementById('root')!).render(<App />);
