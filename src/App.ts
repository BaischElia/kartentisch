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
import { Controllers } from './xr/Controllers';
import { DesktopControls } from './desktop/DesktopControls';

const DEFAULT_SEAT = 2;

/**
 * Hält Renderer, Szene und den Render-Loop zusammen.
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
  private readonly desktop: DesktopControls;
  private readonly xr: XRManager;

  /** Beim nächsten Frame mit gültiger XR-Pose neu zentrieren. */
  private recenterPending = false;
  private targetFps = 72;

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
    this.rig = new XRRig(DEFAULT_SEAT);
    this.rig.root.add(this.camera);
    this.scene.add(this.rig.root);

    // --- Szene ---------------------------------------------------------------
    this.scene.fog = new FogExp2(0x0a0705, 0.085);
    this.textures = new TextureFactory(
      Math.min(this.renderer.capabilities.getMaxAnisotropy(), q.maxAnisotropy),
      q.textureScale,
    );
    this.room = new Room(this.textures, q);
    this.table = new Table(this.textures);
    this.scene.add(this.room.root, this.table.root, this.lighting.root);

    // --- Eingabe ---------------------------------------------------------------
    this.controllers = new Controllers(this.renderer, () => {
      this.recenterPending = true;
    });
    this.controllers.attachTo(this.rig.root);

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
    if (e.key === 'p' || e.key === 'P') this.overlay.toggle();
    if (e.key === 'r' || e.key === 'R') this.recenterPending = true;
    // Sitzwechsel 1–5 zum Prüfen der Perspektiven.
    const n = Number.parseInt(e.key, 10);
    if (!Number.isNaN(n) && n >= 1 && n <= SEATS.length) {
      this.rig.setSeat(n - 1);
      if (this.renderer.xr.isPresenting) this.recenterPending = true;
      else {
        this.rig.placeForDesktop(this.camera);
        this.desktop.controls.update();
      }
    }
  };

  private readonly tick = (time: number): void => {
    this.perf.beginFrame(time);

    if (this.recenterPending) {
      if (this.renderer.xr.isPresenting) {
        // Erst ab der zweiten Frame liegt eine gültige Kopfpose vor.
        if (this.camera.position.lengthSq() > 0.0001) {
          this.rig.recenter(this.camera);
          this.recenterPending = false;
        }
      } else {
        this.rig.placeForDesktop(this.camera);
        this.desktop.controls.update();
        this.recenterPending = false;
      }
    }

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
