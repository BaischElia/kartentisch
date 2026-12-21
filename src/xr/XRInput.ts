import type { WebGLRenderer } from 'three';

/**
 * Liest die Controller-Gamepads einmal pro Frame aus.
 *
 * WebXR liefert die Sticks nicht als Events, sondern nur als Zustand im
 * `XRInputSource.gamepad`. Diese Klasse puffert den Zustand und bietet
 * Flankenerkennung (`pressed` = in diesem Frame neu gedrückt), damit
 * Tastendrücke nicht in jedem Frame erneut auslösen.
 *
 * Kein `new` im Update-Pfad: alle Puffer sind vorab angelegt.
 */

/** Belegung nach dem Profil "xr-standard" (Quest Touch). */
const BTN_TRIGGER = 0;
const BTN_SQUEEZE = 1;
const BTN_STICK = 3;
/** A (rechts) bzw. X (links). */
const BTN_PRIMARY = 4;
/** B (rechts) bzw. Y (links). */
const BTN_SECONDARY = 5;

export type Hand = 'left' | 'right';
export type ButtonName = 'trigger' | 'squeeze' | 'stick' | 'primary' | 'secondary';

const BUTTON_INDEX: Readonly<Record<ButtonName, number>> = {
  trigger: BTN_TRIGGER,
  squeeze: BTN_SQUEEZE,
  stick: BTN_STICK,
  primary: BTN_PRIMARY,
  secondary: BTN_SECONDARY,
};

interface HandState {
  connected: boolean;
  /** Stick-Achsen, bereits um die Totzone bereinigt. */
  axisX: number;
  axisY: number;
  /** Aktuell gedrückt, je Taste. */
  down: Uint8Array;
  /** In diesem Frame neu gedrückt. */
  justDown: Uint8Array;
  /** In diesem Frame losgelassen. */
  justUp: Uint8Array;
  /** Analogwert des Triggers (0..1). */
  trigger: number;
}

const BUTTON_COUNT = 6;
/** Unter diesem Betrag gilt der Stick als Mitte – gegen Drift. */
const DEADZONE = 0.18;

function makeHandState(): HandState {
  return {
    connected: false,
    axisX: 0,
    axisY: 0,
    down: new Uint8Array(BUTTON_COUNT),
    justDown: new Uint8Array(BUTTON_COUNT),
    justUp: new Uint8Array(BUTTON_COUNT),
    trigger: 0,
  };
}

function applyDeadzone(v: number): number {
  const a = Math.abs(v);
  if (a < DEADZONE) return 0;
  // Nach der Totzone wieder auf den vollen Bereich strecken, damit die
  // Bewegung direkt ab dem Totzonenrand gleichmäßig anläuft.
  return Math.sign(v) * ((a - DEADZONE) / (1 - DEADZONE));
}

export class XRInput {
  private readonly left = makeHandState();
  private readonly right = makeHandState();

  constructor(private readonly renderer: WebGLRenderer) {}

  state(hand: Hand): Readonly<HandState> {
    return hand === 'left' ? this.left : this.right;
  }

  isDown(hand: Hand, button: ButtonName): boolean {
    return this.state(hand).down[BUTTON_INDEX[button]] === 1;
  }

  /** Wahr genau in dem Frame, in dem die Taste gedrückt wurde. */
  pressed(hand: Hand, button: ButtonName): boolean {
    return this.state(hand).justDown[BUTTON_INDEX[button]] === 1;
  }

  released(hand: Hand, button: ButtonName): boolean {
    return this.state(hand).justUp[BUTTON_INDEX[button]] === 1;
  }

  /** Gedrückt an einer der beiden Hände. */
  pressedEither(button: ButtonName): boolean {
    return this.pressed('left', button) || this.pressed('right', button);
  }

  /** Muss am Anfang jedes Frames aufgerufen werden. */
  update(): void {
    const session = this.renderer.xr.getSession();
    this.beginFrame(this.left);
    this.beginFrame(this.right);
    if (!session) return;

    for (const src of session.inputSources) {
      if (src.handedness !== 'left' && src.handedness !== 'right') continue;
      const target = src.handedness === 'left' ? this.left : this.right;
      const pad = src.gamepad;
      if (!pad) continue;
      target.connected = true;

      // Touch-Controller legen den Stick auf die Achsen 2/3; manche Profile
      // melden ihn auf 0/1. Die jeweils belegten Achsen gewinnen.
      const ax = pad.axes[2] ?? 0;
      const ay = pad.axes[3] ?? 0;
      const fx = Math.abs(ax) > 0.001 || Math.abs(ay) > 0.001 ? ax : (pad.axes[0] ?? 0);
      const fy = Math.abs(ax) > 0.001 || Math.abs(ay) > 0.001 ? ay : (pad.axes[1] ?? 0);
      target.axisX = applyDeadzone(fx);
      target.axisY = applyDeadzone(fy);

      for (let i = 0; i < BUTTON_COUNT; i++) {
        const btn = pad.buttons[i];
        const isDown = btn ? btn.pressed || btn.value > 0.6 : false;
        const was = target.down[i] === 1;
        target.down[i] = isDown ? 1 : 0;
        target.justDown[i] = isDown && !was ? 1 : 0;
        target.justUp[i] = !isDown && was ? 1 : 0;
      }
      target.trigger = pad.buttons[BTN_TRIGGER]?.value ?? 0;
    }
  }

  private beginFrame(s: HandState): void {
    s.connected = false;
    s.axisX = 0;
    s.axisY = 0;
    s.justDown.fill(0);
    s.justUp.fill(0);
  }

  /**
   * Kurzer Vibrationsimpuls an einer Hand.
   *
   * Das haptische Signal ist bei Feldern auf dem Tisch der entscheidende
   * Unterschied: Ohne Rückmeldung weiß man nie, ob man wirklich getroffen hat.
   * Nicht jedes Gerät meldet Aktuatoren, deshalb wird alles weggefangen.
   */
  pulse(hand: Hand, intensity = 0.4, durationMs = 35): void {
    const session = this.renderer.xr.getSession();
    if (!session) return;
    for (const src of session.inputSources) {
      if (src.handedness !== hand) continue;
      const actuators = (src.gamepad as { hapticActuators?: { pulse?: (i: number, d: number) => Promise<boolean> }[] } | undefined)
        ?.hapticActuators;
      const actuator = actuators?.[0];
      if (actuator?.pulse) void actuator.pulse(intensity, durationMs).catch(() => undefined);
      return;
    }
  }

  /** Nach dem Sessionende alle Flanken löschen. */
  reset(): void {
    for (const s of [this.left, this.right]) {
      s.connected = false;
      s.axisX = 0;
      s.axisY = 0;
      s.trigger = 0;
      s.down.fill(0);
      s.justDown.fill(0);
      s.justUp.fill(0);
    }
  }
}
