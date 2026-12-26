import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import './ui.css';
import './ui/page.css';
import './ui/panels.css';
import './ui/menu.css';
import './island/island3d.js';
import App from './ui/App.jsx';

createRoot(document.getElementById('root')).render(<App />);
