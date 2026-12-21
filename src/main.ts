import './styles.css';
import { App } from './App';

const container = document.getElementById('app');
if (!container) throw new Error('#app fehlt im HTML');

const app = new App(container);

// Entwicklungs-Shortcut: Mit "#scene" in der URL startet die Seite direkt in
// der Desktop-Ansicht, ohne Startbildschirm. Praktisch für Screenshots und
// schnelle Iteration am Szenenaufbau.
if (window.location.hash === '#scene') {
  document.getElementById('boot-overlay')?.remove();
  app.togglePerfOverlay();
}

// Hot Module Replacement im Dev-Server: Szene sauber abbauen,
// damit keine WebGL-Kontexte lecken.
if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
