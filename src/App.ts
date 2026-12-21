import {
  ACESFilmicToneMapping,
  FogExp2,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import { Lighting } from './scene/Lighting';
import { Room } from './scene/Room';
import { Table } from './scene/Table';
import { TextureFactory } from './scene/textures/TextureFactory';
import { SEATS, type SeatLayout } from './scene/layout';
import { PerfMonitor } from './perf/PerfMonitor';
import { PerfOverlay } from './perf/PerfOverlay';
import { QualityManager } from './perf/QualityManager';
import { XRManager } from './xr/XRManager';
import { XRRig } from './xr/XRRig';
import { XRInput } from './xr/XRInput';
import { Controllers } from './xr/Controllers';
import { Locomotion } from './xr/Locomotion';
import { DesktopControls } from './desktop/DesktopControls';
import { Game } from './core/game';
import { buildCardAtlas } from './objects/CardAtlas';
import { GameView } from './objects/GameView';
import { DEFAULT_SEAT_INDEX } from './objects/handLayout';
import { TablePanel, hintText, type PanelAction } from './ui/TablePanel';
import { Pointer } from './ui/Pointer';

/**
 * Hält Renderer, Szene, Spiel und den Render-Loop zusammen.
 *
 * Wichtig für das Performance-Budget: Im Loop wird nichts allokiert –
 * keine neuen Vektoren, keine Strings, keine Closures.
 */
export class App {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera: PerspectiveCamera;
  private readonly rig: XRRig;
  private readonly quality: QualityManager;
  private readonly perf: PerfMonitor;
  private readonly overlay = new PerfOverlay();
  private readonly textures: TextureFactory;
  private readonly room: Room;
  private readonly table: Table;
  private readonly lighting = new Lighting();
  private readonly controllers: Controllers;
  private readonly input: XRInput;
  private readonly locomotion: Locomotion;
  private readonly desktop: DesktopControls;
  private readonly xr: XRManager;

  private readonly game: Game;
  private readonly view: GameView;
  private readonly panel: TablePanel;
  private readonly pointer: Pointer;

  /** Beim nächsten Frame mit gültiger XR-Pose neu zentrieren. */
  private recenterPending = false;
  private targetFps = 72;
  private lastTime = 0;
  /** Meldung des Spiels und wie lange sie noch stehen bleibt. */
  private messageTimer = 0;

  constructor(container: HTMLElement) {
    // --- Renderer ---------------------------------------------------------
    this.renderer = new WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      // Kein Stencil/Depth-Overhead, den wir nicht brauchen.
      stencil: false,
      alpha: false,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    // Sehr günstiges Tone Mapping – kein Post-Processing-Pass.
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = false;
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    container.appendChild(this.renderer.domElement);

    // --- Qualität ----------------------------------------------------------
    this.quality = new QualityManager(this.renderer);
    this.quality.apply(this.quality.current.level, false);
    const q = this.quality.current;

    // --- Kamera & Rig -------------------------------------------------------
    this.camera = new PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.05, 30);
    this.rig = new XRRig(DEFAULT_SEAT_INDEX);
    this.rig.root.add(this.camera);
    this.scene.add(this.rig.root);

    // --- Szene ---------------------------------------------------------------
    this.scene.fog = new FogExp2(0x0a0705, 0.085);
    const anisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), q.maxAnisotropy);
    this.textures = new TextureFactory(anisotropy, q.textureScale);
    this.room = new Room(this.textures, q);
    this.table = new Table(this.textures);
    this.scene.add(this.room.root, this.table.root, this.lighting.root);

    // --- Spiel -----------------------------------------------------------------
    this.game = new Game({ bankroll: 500 });
    const atlas = buildCardAtlas(q.textureScale, anisotropy);
    this.view = new GameView(this.game, atlas, this.rig.currentSeat);
    this.scene.add(this.view.root);

    this.panel = new TablePanel(this.game, q.textureScale);
    this.panel.placeAt(this.rig.currentSeat);
    this.scene.add(this.panel.root);

    this.game.events.on('message', (p) => {
      this.panel.setMessage(p.text);
      this.messageTimer = 4;
    });

    // --- Eingabe ---------------------------------------------------------------
    this.controllers = new Controllers(this.renderer, () => {
      this.recenterPending = true;
    });
    this.controllers.attachTo(this.rig.root);
    this.input = new XRInput(this.renderer);
    this.locomotion = new Locomotion(this.rig, this.input, this.camera);
    this.pointer = new Pointer(this.renderer, this.camera);

    this.desktop = new DesktopControls(this.camera, this.renderer);
    this.rig.placeForDesktop(this.camera);
    this.desktop.controls.update();

    this.perf = new PerfMonitor(this.renderer);

    // --- XR -------------------------------------------------------------------
    const slot = document.getElementById('xr-button-slot');
    const status = document.getElementById('xr-status');
    if (!slot) throw new Error('#xr-button-slot fehlt im HTML');
    this.xr = new XRManager(this.renderer, slot, status);
    this.xr.onSessionStart.add((session) => this.handleSessionStart(session));
    this.xr.onSessionEnd.add(() => this.handleSessionEnd());

    // --- Events ------------------------------------------------------------------
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKey);

    this.quality.onChange((s) => {
      this.room.setDecorationsVisible(s.decorations);
    });

    this.renderer.setAnimationLoop(this.tick);
  }

  private handleSessionStart(session: XRSession): void {
    this.desktop.enabled = false;
    this.rig.placeForXR();
    this.recenterPending = true;
    this.perf.reset();
    // Zielbildrate der Quest übernehmen, falls der Browser sie meldet.
    const rate = session.frameRate;
    if (typeof rate === 'number' && rate > 30) this.targetFps = rate;
  }

  private handleSessionEnd(): void {
    this.desktop.enabled = true;
    this.rig.placeForDesktop(this.camera);
    this.desktop.controls.update();
    this.input.reset();
    this.locomotion.reset();
    this.targetFps = 72;
    this.perf.reset();
  }

  private readonly handleResize = (): void => {
    if (this.renderer.xr.isPresenting) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private readonly handleKey = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    switch (e.key.toLowerCase()) {
      case 'p':
        this.overlay.toggle();
        return;
      case 'r':
        this.recenterPending = true;
        return;
      // Spielzüge am Desktop, damit ohne Headset getestet werden kann.
      case ' ':
        e.preventDefault();
        this.runAction({ kind: 'deal' });
        return;
      case 'h':
        this.runAction({ kind: 'play', action: 'hit' });
        return;
      case 's':
        this.runAction({ kind: 'play', action: 'stand' });
        return;
      case 'd':
        this.runAction({ kind: 'play', action: 'double' });
        return;
      case 't':
        this.runAction({ kind: 'play', action: 'split' });
        return;
      case 'y':
        this.runAction({ kind: 'insurance', take: true });
        return;
      case 'n':
        this.runAction({ kind: 'insurance', take: false });
        return;
      case '+':
      case 'e':
        this.runAction({ kind: 'bet', amount: 25 });
        return;
      case '-':
      case 'q':
        this.runAction({ kind: 'clearBet' });
        return;
      default:
        break;
    }
    // Sitzwechsel 1–5 zum Prüfen der Perspektiven.
    const n = Number.parseInt(e.key, 10);
    if (!Number.isNaN(n) && n >= 1 && n <= SEATS.length) this.setSeat(n - 1);
  };

  private setSeat(index: number): void {
    this.rig.setSeat(index);
    this.view.setSeat(this.rig.currentSeat);
    this.panel.placeAt(this.rig.currentSeat);
    if (this.renderer.xr.isPresenting) {
      this.recenterPending = true;
    } else {
      this.rig.placeForDesktop(this.camera);
      this.desktop.controls.update();
    }
  }

  /** Eine Panel- oder Tastatureingabe ausführen. */
  private runAction(action: PanelAction): void {
    switch (action.kind) {
      case 'bet':
        this.game.addToBet(action.amount);
        break;
      case 'clearBet':
        this.game.clearBet();
        break;
      case 'deal':
        this.game.deal();
        break;
      case 'play':
        this.game.act(action.action);
        break;
      case 'insurance':
        this.game.resolveInsurance(action.take);
        break;
      case 'hint':
        this.panel.setHint(hintText(this.game));
        break;
      case 'toggleStance':
        break;
    }
  }

  /** Zeigen und Klicken auf das Panel – in VR und am Desktop. */
  private updatePointer(): void {
    const target = this.panel.mesh;
    let u: number | null = null;
    let v: number | null = null;
    let triggered = false;

    if (this.renderer.xr.isPresenting) {
      for (let i = 0; i < this.controllers.pairs.length; i++) {
        const pair = this.controllers.pairs[i];
        if (!pair || pair.handedness === 'none') continue;
        const hit = this.pointer.pickFrom(pair.ray, target);
        this.controllers.setRayLength(i, hit ? hit.distance : 1.6);
        if (!hit) continue;
        // Der erste Treffer gewinnt; zwei Strahlen auf einem Knopf wären nur
        // verwirrend.
        if (u === null) {
          u = hit.u;
          v = hit.v;
          if (this.input.pressed(pair.handedness, 'trigger')) triggered = true;
        }
      }
    } else {
      const hit = this.pointer.pickFromMouse(target);
      if (hit) {
        u = hit.u;
        v = hit.v;
      }
      if (this.pointer.consumeClick() && hit) triggered = true;
    }

    this.panel.hover(u, v);
    if (triggered && u !== null && v !== null) {
      const action = this.panel.activate(u, v);
      if (action) this.runAction(action);
    }
  }

  private readonly tick = (time: number): void => {
    this.perf.beginFrame(time);

    // Zeitschritt in Sekunden, gegen Sprünge nach einem Hänger gedeckelt.
    const dt = this.lastTime === 0 ? 0 : Math.min(0.1, (time - this.lastTime) / 1000);
    this.lastTime = time;

    if (this.recenterPending) {
      if (this.renderer.xr.isPresenting) {
        // Erst ab der zweiten Frame liegt eine gültige Kopfpose vor.
        if (this.camera.position.lengthSq() > 0.0001) {
          this.rig.calibrateHeight(this.camera);
          this.rig.recenter(this.camera);
          this.recenterPending = false;
        }
      } else {
        this.rig.placeForDesktop(this.camera);
        this.desktop.controls.update();
        this.recenterPending = false;
      }
    }

    this.input.update();
    if (this.renderer.xr.isPresenting) this.locomotion.update(dt, this.camera);

    this.game.update(dt);
    this.view.update(dt);

    if (this.messageTimer > 0) {
      this.messageTimer -= dt;
      if (this.messageTimer <= 0) this.panel.setMessage('');
    }
    this.updatePointer();
    this.panel.update();

    this.desktop.update();
    this.renderer.render(this.scene, this.camera);

    this.perf.endFrame();
    this.quality.tick(time, this.perf, this.targetFps);
    this.overlay.update(time, this.perf.current, this.quality.current.level, this.renderer.xr.isPresenting);
  };

  /** Performance-Overlay von außen umschalten (Dev-Shortcut in main.ts). */
  togglePerfOverlay(): boolean {
    return this.overlay.toggle();
  }

  get seat(): SeatLayout {
    return this.rig.currentSeat;
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKey);
    this.pointer.dispose();
    this.panel.dispose();
    this.view.dispose();
    this.locomotion.dispose();
    this.desktop.dispose();
    this.controllers.dispose();
    this.table.dispose();
    this.room.dispose();
    this.lighting.dispose();
    this.textures.dispose();
    this.overlay.dispose();
    this.renderer.dispose();
  }
}
