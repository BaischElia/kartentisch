import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
} from 'three';

/**
 * Tunnelblick gegen Reisekrankheit.
 *
 * Beim Laufen wird das periphere Sichtfeld abgedunkelt. Das reduziert den
 * Widerspruch zwischen gesehener und gefühlter Bewegung – der Hauptgrund für
 * Übelkeit bei stufenloser Fortbewegung in VR.
 *
 * Umsetzung bewusst billig: ein einziges Quad direkt vor der Kamera mit einer
 * kleinen Radialverlauf-Textur. Kein Post-Processing-Pass, ein Draw Call, und
 * bei Stärke 0 wird das Quad ganz aus dem Baum genommen.
 */
export class ComfortVignette {
  readonly mesh: Mesh;
  private readonly texture: CanvasTexture;
  private readonly material: MeshBasicMaterial;
  private readonly geometry: PlaneGeometry;
  private strength = 0;

  constructor() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D-Kontext für Vignette nicht verfügbar');

    // Innen völlig durchsichtig, nach außen dicht. Der weiche Verlauf
    // verhindert eine sichtbare Kante im Blickfeld.
    const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.17, size / 2, size / 2, size * 0.52);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.05)');
    g.addColorStop(0.8, 'rgba(0,0,0,0.55)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;

    this.material = new MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      // Keine Beleuchtung, kein Fog – das Quad klebt an der Kamera.
      fog: false,
      toneMapped: false,
    });

    // Groß genug, um das Sichtfeld beider Augen bei 0.14 m Abstand zu füllen.
    this.geometry = new PlaneGeometry(0.62, 0.62);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.position.set(0, 0, -0.14);
    this.mesh.renderOrder = 10000;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.name = 'ComfortVignette';
  }

  /** 0 = aus, 1 = voller Tunnelblick. */
  setStrength(value: number): void {
    const v = Math.min(1, Math.max(0, value));
    if (Math.abs(v - this.strength) < 0.002) return;
    this.strength = v;
    // Nie ganz dicht: 0.85 lässt auch bei voller Fahrt noch Rand erkennen.
    this.material.opacity = v * 0.85;
    this.mesh.visible = v > 0.01;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
