import {
  ACESFilmicToneMapping,
  FogExp2,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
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
import { WristMenu, type TableSettings } from './ui/WristMenu';
import { Pointer } from './ui/Pointer';
import { FeltConsole, type ConsoleAction } from './objects/FeltConsole';
import { ChipRack } from './objects/ChipRack';
import { Companions } from './objects/Companions';

/** Wiederverwendeter Puffer – im Loop darf nichts allokiert werden. */
const _handPos = new Vector3();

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
  private readonly console: FeltConsole;
  private readonly rack: ChipRack;
  private readonly companions: Companions;
  /** Seed der aktuellen Mitspielerrunde – steuert Namen und Aussehen. */
  private companionSeed = 1;
  private readonly wrist: WristMenu;
  private readonly pointer: Pointer;
  /** Zuletzt hervorgehobenes Feld – ein Wechsel löst eine Vibration aus. */
  private lastHover: string | null = null;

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
    // Ohne Startguthaben: die Sitzung beginnt am Kassenfenster.
    this.game = new Game();
    const atlas = buildCardAtlas(q.textureScale, anisotropy);
    this.view = new GameView(this.game, atlas);
    this.scene.add(this.view.root);

    // Die gesamte Bedienung liegt auf dem Tisch, nichts schwebt im Blickfeld.
    this.console = new FeltConsole(this.game, q.textureScale);
    this.console.placeAt(this.rig.currentSeat);
    this.scene.add(this.console.root);

    // Eigenes Jeton-Tablett: Einsätze entstehen durch Antippen der Stapel.
    this.rack = new ChipRack();
    this.rack.placeAt(this.rig.currentSeat);
    this.scene.add(this.rack.root);

    // Mitspieler an den übrigen Plätzen.
    this.companions = new Companions(this.game, q.textureScale);
    this.scene.add(this.companions.root);
    // Das Tablett zeigt immer nur, was NICHT auf dem Einsatzfeld liegt,
    // sonst wären dieselben Jetons zweimal zu sehen.
    this.game.events.on('bankrollChanged', () => this.syncRack());
    this.game.events.on('betChanged', () => this.syncRack());
    this.game.events.on('phaseChanged', () => this.syncRack());

    this.game.events.on('message', (p) => {
      this.console.setMessage(p.text);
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

    // Einstellungen am Unterarm der linken Hand.
    this.wrist = new WristMenu(
      {
        locomotion: this.locomotion,
        quality: this.quality,
        rig: this.rig,
        setSeat: (i) => this.setSeat(i),
        recenter: () => {
          this.recenterPending = true;
        },
        seatIndex: () => this.rig.currentSeat.index,
        onTableChange: (t) => this.applyTableSettings(t),
        onReroll: () => {
          this.companionSeed = (this.companionSeed * 1664525 + 1013904223) >>> 0;
          this.game.rerollCompanions(this.companionSeed);
          this.companions.reroll(this.companionSeed);
        },
      },
      q.textureScale,
    );
    this.applyTableSettings(this.wrist.table);
    this.attachWristMenu();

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
        // Am Desktop ersetzt das den Griff ins Jeton-Tablett.
        this.placeChip(25);
        return;
      case '-':
      case 'q':
        this.runAction({ kind: 'clearBet' });
        return;
      case 'b':
        // Jetons kaufen, solange noch keine im Tablett liegen.
        this.runAction({ kind: 'buyIn', amount: 500 });
        return;
      case 'm':
        this.wrist.toggle();
        return;
      default:
        break;
    }
    // Sitzwechsel 1–5 zum Prüfen der Perspektiven.
    const n = Number.parseInt(e.key, 10);
    if (!Number.isNaN(n) && n >= 1 && n <= SEATS.length) this.setSeat(n - 1);
  };

  /**
   * Das Armmenü hängt am Griff-Raum der linken Hand. Welcher der beiden
   * Controller das ist, steht erst fest, wenn er sich verbunden hat.
   */
  private attachWristMenu(): void {
    const left = this.controllers.pairs.find((p) => p.handedness === 'left');
    const fallback = this.controllers.pairs[0];
    const grip = left?.grip ?? fallback?.grip;
    if (grip && this.wrist.root.parent !== grip) this.wrist.attachTo(grip);
  }

  private setSeat(index: number): void {
    if (index < 0 || index >= SEATS.length) return;
    this.rig.setSeat(index);
    this.game.setHumanSeat(index);
    // Die Mitspieler weichen auf andere Plätze aus.
    this.game.setCompanions(this.pickCompanionSeats(this.wrist.table.companions), this.companionSeed);
    this.companions.sync(this.companionSeed);
    this.view.relayout();
    this.console.placeAt(this.rig.currentSeat);
    this.rack.placeAt(this.rig.currentSeat);
    if (this.renderer.xr.isPresenting) {
      this.recenterPending = true;
    } else {
      this.rig.placeForDesktop(this.camera);
      this.desktop.controls.update();
    }
  }

  /** Eine Panel- oder Tastatureingabe ausführen. */
  private runAction(action: ConsoleAction): void {
    switch (action.kind) {
      case 'buyIn':
        this.game.buyIn(action.amount);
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
    }
  }

  /** Aufstehen bzw. hinsetzen – braucht die aktuelle Kamerapose. */
  private toggleStance(): void {
    if (this.rig.mode === 'standing') this.rig.sit(this.camera);
    else this.rig.stand(this.camera);
  }

  /** Einen Jeton aus dem Tablett auf das Einsatzfeld legen. */
  private placeChip(value: number): void {
    if (this.game.phase !== 'betting') return;
    this.game.addToBet(value);
  }

  /** Tablettinhalt = Guthaben abzüglich dessen, was schon gesetzt ist. */
  private syncRack(): void {
    const g = this.game;
    const held = g.phase === 'betting' ? g.bankroll - g.bet : g.bankroll;
    this.rack.setBankroll(Math.max(0, held));
  }

  /** Tischeinstellungen aus dem Armmenü übernehmen. */
  private applyTableSettings(t: TableSettings): void {
    this.console.setAdviceVisible(t.advice);
    this.game.setRules({
      hitSoft17: t.hitSoft17,
      surrender: t.surrender,
      insurance: t.insurance,
    });
    this.game.setCompanions(this.pickCompanionSeats(t.companions), this.companionSeed);
    this.companions.sync(this.companionSeed);
    this.companions.setNameplatesVisible(t.nameplates);
    this.companions.setReactions(t.companionChatter);
    this.view.relayout();
  }

  /**
   * Welche Plätze die Mitspieler bekommen. Besetzt wird von außen nach innen,
   * damit der eigene Platz nicht sofort eingekeilt ist.
   */
  private pickCompanionSeats(count: number): number[] {
    const own = this.rig.currentSeat.index;
    const order: number[] = [];
    for (let d = SEATS.length; d > 0 && order.length < SEATS.length; d--) {
      for (const s of [own - d, own + d]) {
        if (s >= 0 && s < SEATS.length && s !== own && !order.includes(s)) order.push(s);
      }
    }
    return order.slice(0, Math.max(0, Math.min(count, SEATS.length - 1))).sort((a, b) => a - b);
  }

  /**
   * Hände gegen die Filzfelder prüfen. Getastet wird mit dem Griff-Raum, also
   * ungefähr dort, wo die Faust sitzt – das trifft sich am natürlichsten.
   */
  private updateTouch(dt: number): void {
    if (!this.renderer.xr.isPresenting) return;
    this.console.tick(dt);
    this.rack.tick(dt);

    for (let i = 0; i < this.controllers.pairs.length; i++) {
      const pair = this.controllers.pairs[i];
      if (!pair || pair.handedness === 'none') {
        this.console.release(i);
        this.rack.release(i);
        continue;
      }
      _handPos.setFromMatrixPosition(pair.grip.matrixWorld);

      const action = this.console.probe(i, _handPos);
      if (action) {
        this.input.pulse(pair.handedness, 0.7, 55);
        this.runAction(action);
      }

      const chip = this.rack.probe(i, _handPos);
      if (chip > 0) {
        this.input.pulse(pair.handedness, 0.55, 40);
        this.placeChip(chip);
      }
    }

    // Beim Überfahren eines Feldes oder Stapels einmal kurz anstoßen.
    const hover = this.console.hoveredId ?? (this.rack.hoveredValue ? `chip${this.rack.hoveredValue}` : null);
    if (hover !== this.lastHover) {
      this.lastHover = hover;
      if (hover) {
        for (const pair of this.controllers.pairs) {
          if (pair.handedness !== 'none') this.input.pulse(pair.handedness, 0.18, 18);
        }
      }
    }
  }

  /** Zeigen und Klicken auf die Tafeln – in VR und am Desktop. */
  private updatePointer(): void {
    const target = this.console.zonesMesh;
    let u: number | null = null;
    let v: number | null = null;
    let triggered = false;

    if (this.renderer.xr.isPresenting) {
      // Das Armmenü hat Vorrang: Es liegt näher und verdeckt sonst nichts.
      let wristU: number | null = null;
      let wristV: number | null = null;
      let wristTrigger = false;

      for (let i = 0; i < this.controllers.pairs.length; i++) {
        const pair = this.controllers.pairs[i];
        if (!pair || pair.handedness === 'none') continue;

        if (this.wrist.open) {
          // Mit der Hand zeigen, an der das Menü NICHT hängt.
          const wristHit =
            this.wrist.root.parent === pair.grip
              ? null
              : this.pointer.pickFrom(pair.ray, this.wrist.mesh);
          if (wristHit && wristU === null) {
            wristU = wristHit.u;
            wristV = wristHit.v;
            this.controllers.setRayLength(i, wristHit.distance);
            if (this.input.pressed(pair.handedness, 'trigger')) wristTrigger = true;
            continue;
          }
        }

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

      this.wrist.hover(wristU, wristV);
      if (wristTrigger && wristU !== null && wristV !== null) {
        if (this.wrist.activate(wristU, wristV)) {
          this.input.pulse('right', 0.5, 30);
          if (this.wrist.consumeStanceToggle()) this.toggleStance();
          return;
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

    this.console.hoverUV(u, v);
    if (triggered && u !== null && v !== null) {
      const action = this.console.activateUV(u, v);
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
    if (this.renderer.xr.isPresenting) {
      // three aktualisiert die Controller-Posen vor diesem Rückruf, die
      // Weltmatrizen aber erst beim Rendern. Fürs Antasten und fürs Armmenü
      // brauchen wir sie jetzt.
      this.rig.root.updateMatrixWorld(true);
      this.attachWristMenu();
      // Y bzw. B klappt das Armmenü auf und wieder zu.
      if (this.input.pressedEither('secondary')) this.wrist.toggle();
      this.locomotion.update(dt, this.camera);
      this.wrist.update(dt, this.camera);
    }

    this.game.update(dt);
    this.view.update(dt);
    _handPos.setFromMatrixPosition(this.camera.matrixWorld);
    this.companions.update(dt, _handPos);
    this.console.update();
    this.rack.update();
    this.updateTouch(dt);

    if (this.messageTimer > 0) {
      this.messageTimer -= dt;
      if (this.messageTimer <= 0) this.console.setMessage('');
    }
    this.updatePointer();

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
    this.wrist.dispose();
    this.console.dispose();
    this.rack.dispose();
    this.companions.dispose();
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
