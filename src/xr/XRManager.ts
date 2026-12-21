import type { WebGLRenderer } from 'three';

export type XRSupportState = 'checking' | 'supported' | 'unsupported' | 'insecure' | 'presenting';

const SESSION_INIT: XRSessionInit = {
  requiredFeatures: ['local-floor'],
  // hand-tracking wird optional angefragt: Quest 3 kann es, Desktop-Browser nicht.
  optionalFeatures: ['hand-tracking', 'bounded-floor', 'layers'],
};

/**
 * Kapselt Prüfung, Start und Ende der immersiven Session und baut den
 * "Enter VR"-Button. Der Button ist der einzige HTML-Teil, der in VR eine
 * Rolle spielt – sobald die Session läuft, ist alle UI In-World.
 */
export class XRManager {
  private readonly button: HTMLButtonElement;
  private readonly statusEl: HTMLElement | null;
  private session: XRSession | null = null;
  private state: XRSupportState = 'checking';

  readonly onSessionStart = new Set<(session: XRSession) => void>();
  readonly onSessionEnd = new Set<() => void>();

  constructor(
    private readonly renderer: WebGLRenderer,
    slot: HTMLElement,
    statusEl: HTMLElement | null,
  ) {
    this.statusEl = statusEl;
    this.button = document.createElement('button');
    this.button.className = 'xr-button';
    this.button.textContent = 'Wird geprüft …';
    this.button.disabled = true;
    this.button.addEventListener('click', () => void this.toggleSession());
    slot.appendChild(this.button);

    void this.checkSupport();
  }

  get isPresenting(): boolean {
    return this.session !== null;
  }

  private setStatus(text: string): void {
    if (this.statusEl) this.statusEl.textContent = text;
  }

  private async checkSupport(): Promise<void> {
    if (!window.isSecureContext) {
      this.state = 'insecure';
      this.button.textContent = 'VR nicht verfügbar';
      this.setStatus('WebXR benötigt HTTPS. Dev-Server über https:// öffnen.');
      return;
    }
    const xr = navigator.xr;
    if (!xr) {
      this.state = 'unsupported';
      this.button.textContent = 'Desktop-Modus';
      this.button.disabled = false;
      this.setStatus('Kein WebXR in diesem Browser – Desktop-Ansicht mit Maus.');
      this.button.addEventListener('click', () => this.hideOverlayOnly(), { once: true });
      return;
    }
    try {
      const ok = await xr.isSessionSupported('immersive-vr');
      if (ok) {
        this.state = 'supported';
        this.button.textContent = 'Enter VR';
        this.button.disabled = false;
        this.setStatus('Headset erkannt. Setz dich hin, dann "Enter VR".');
      } else {
        this.state = 'unsupported';
        this.button.textContent = 'Desktop-Modus';
        this.button.disabled = false;
        this.setStatus('Kein immersives Gerät gefunden – Desktop-Ansicht mit Maus.');
        this.button.addEventListener('click', () => this.hideOverlayOnly(), { once: true });
      }
    } catch (err) {
      this.state = 'unsupported';
      this.button.textContent = 'Desktop-Modus';
      this.button.disabled = false;
      this.setStatus(`WebXR-Prüfung fehlgeschlagen: ${String(err)}`);
    }
  }

  private hideOverlayOnly(): void {
    document.getElementById('boot-overlay')?.classList.add('hidden');
  }

  private async toggleSession(): Promise<void> {
    if (this.session) {
      await this.session.end();
      return;
    }
    if (this.state !== 'supported') return;
    try {
      this.button.disabled = true;
      const session = await navigator.xr!.requestSession('immersive-vr', SESSION_INIT);
      await this.renderer.xr.setSession(session);
      this.session = session;
      this.state = 'presenting';
      this.button.textContent = 'VR beenden';
      this.button.disabled = false;
      this.hideOverlayOnly();
      session.addEventListener('end', () => this.handleEnd(), { once: true });
      for (const fn of this.onSessionStart) fn(session);
    } catch (err) {
      this.button.disabled = false;
      this.button.textContent = 'Enter VR';
      this.setStatus(`Session konnte nicht starten: ${String(err)}`);
    }
  }

  private handleEnd(): void {
    this.session = null;
    this.state = 'supported';
    this.button.textContent = 'Enter VR';
    this.button.disabled = false;
    document.getElementById('boot-overlay')?.classList.remove('hidden');
    this.setStatus('Session beendet.');
    for (const fn of this.onSessionEnd) fn();
  }
}
