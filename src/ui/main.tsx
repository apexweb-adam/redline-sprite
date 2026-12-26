import '@fontsource-variable/schibsted-grotesk';
import '@fontsource-variable/stix-two-text';
import '@fontsource-variable/stix-two-text/wght-italic.css';
import '@fontsource/commit-mono/400.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(<App />);
