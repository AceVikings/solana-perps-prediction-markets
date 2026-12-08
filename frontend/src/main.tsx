import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './theme.css';
import './markets.css';

const root = document.getElementById('root');
if (!root) throw new Error('Countertape could not mount');

createRoot(root).render(<StrictMode><App /></StrictMode>);
