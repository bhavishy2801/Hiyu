import '@fontsource-variable/instrument-sans/wdth.css';
import '@fontsource-variable/jetbrains-mono';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './themes.css';
import './styles.css';

createRoot(document.getElementById('root')!).render(<App />);
