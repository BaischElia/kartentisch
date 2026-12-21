# Royal Blackjack VR

WebXR-Blackjack für den Meta Quest 3 Browser. Three.js + TypeScript, keine
Game-Engine, keine heruntergeladenen Assets – Karten, Jetons, Filz und UI
entstehen prozedural (Canvas → Texture).

**Status: Phase 1 (Fundament) abgeschlossen.**

---

## Setup

```bash
npm install
npm run dev        # HTTPS-Dev-Server auf https://<LAN-IP>:5173
```

Weitere Skripte:

| Befehl              | Zweck                                   |
| ------------------- | --------------------------------------- |
| `npm run build`     | Typecheck + Produktionsbundle nach `dist/` |
| `npm run preview`   | Bundle lokal ausliefern                 |
| `npm test`          | Unit-Tests (Vitest)                     |
| `npm run typecheck` | Nur Typprüfung                          |

## Auf der Quest 3 öffnen

WebXR verlangt einen *Secure Context*. Deshalb läuft der Dev-Server über
HTTPS mit selbstsigniertem Zertifikat (`@vitejs/plugin-basic-ssl`).

### Variante A – über das WLAN (empfohlen)

1. Rechner und Quest im selben WLAN.
2. `npm run dev` starten; Vite zeigt die Netzwerk-URL an, z. B.
   `https://192.168.2.161:5173/`.
3. Diese URL im Quest-Browser öffnen.
4. Die Zertifikatswarnung bestätigen: **Advanced → Proceed to … (unsafe)**.
   Das selbstsignierte Zertifikat ist für lokale Entwicklung normal.
5. **Enter VR** antippen. Beim Start wird gefragt, ob die Seite den
   VR-Modus nutzen darf.

### Variante B – über USB (`adb reverse`)

Nützlich, wenn das WLAN die Geräte voneinander abschottet (Client-Isolation)
oder man kabelgebunden entwickeln will:

```bash
adb devices                      # Quest muss "device" sein, nicht "unauthorized"
adb reverse tcp:5173 tcp:5173
```

Danach im Quest-Browser `https://localhost:5173/` öffnen. Über `localhost`
behandelt der Browser die Seite als sicheren Kontext.

## Steuerung

**In VR**

| Eingabe                   | Wirkung                                  |
| ------------------------- | ---------------------------------------- |
| Grip/Squeeze (Controller)  | Sitzposition neu zentrieren (Recenter)   |

Beim Betreten der Session wird der Spieler automatisch auf seinen Sitz
gesetzt: Das Rig misst die reale Kopfpose und verschiebt sich so, dass der
Kopf auf der Sitzposition liegt und der Blick zum Dealer zeigt. Dadurch ist
es egal, wo und wie hoch man in der Realität sitzt.

**Desktop-Fallback**

| Taste / Maus | Wirkung                                 |
| ------------ | --------------------------------------- |
| Maus ziehen  | Umsehen (OrbitControls)                 |
| Mausrad      | Zoom                                    |
| `P`          | Performance-Overlay ein/aus             |
| `R`          | Recenter                                |
| `1`–`5`      | Sitzplatz wechseln                      |

Entwicklungs-Shortcut: `https://localhost:5173/#scene` überspringt den
Startbildschirm und blendet das Performance-Overlay direkt ein.

## Architektur

Strikte Trennung von Logik und Darstellung. `/src/core` bleibt frei von
Three.js, damit die Spiellogik headless testbar ist und später unverändert
vom autoritativen Server benutzt werden kann.

```
/src
  /core        reine Spiellogik (kein Three.js)        – Phase 2
  /net         Transport-Layer (lokal / online)        – Phase 6/7
  /scene       Raum, Tisch, Licht, prozedurale Texturen
  /objects     Karten, Chips, Shoe, Discard Tray       – Phase 3/4
  /xr          XR-Session, Rig, Controller-Input
  /ui          In-World-Panels                         – Phase 5
  /audio       Spatial Audio                           – Phase 8
  /fx          Tweens, Partikel                        – Phase 8
  /perf        Performance-Monitor, Qualitätsstufen
  /desktop     Maus-Fallback zum Entwickeln
```

Bereits vorhanden:

* `scene/layout.ts` – alle Maße und Sitzpositionen an einer Stelle, ohne
  Three.js-Import, damit Logik und Darstellung dieselben Zahlen nutzen.
* `scene/tableShape.ts` – Umriss der Tischplatte (elliptischer Spielerbogen +
  gerade Dealerkante mit konkaver Nische) und ein Polygon-Offset für den
  gepolsterten Rand. Unit-getestet.
* `scene/textures/TextureFactory.ts` – prozedurale Texturen: Filz mit
  aufgedruckten Markierungen, Holz, Leder, Teppich, Wandpaneel mit gebackenem
  Licht, Blob-Schatten. Alle Größen sind Zweierpotenzen und werden nach
  Qualitätsstufe skaliert.
* `perf/` – Frametime-Messung ohne Allokationen, Overlay und automatische
  Qualitätsabsenkung.
* `xr/` – Session-Handling, Sitz-Rig mit Recenter, minimale Controller.

## Performance-Budget

Ziel: **72 FPS stabil, 90 FPS angestrebt**. Bei Konflikt zwischen Optik und
Performance gewinnt immer die Performance.

| Budget            | Grenze   |
| ----------------- | -------- |
| Draw Calls        | < 100    |
| Dreiecke          | < 300 000 |

Stand nach Phase 1 (leere Szene, Raum + Tisch, Qualitätsstufe *high*):
**10 Draw Calls, 1,2k Dreiecke, 7 Shader-Programme, 6 Texturen.**

Maßnahmen, die bereits greifen:

* **Keine Echtzeit-Schatten.** Kontaktschatten und Raumlicht sind in die
  Texturen gebacken; unter dem Tisch liegt ein Blob-Schatten-Quad.
* **Genau ein dynamisches Licht** (Spot über dem Tisch) plus ein
  Ambient-Term. Die Wandleuchten sind nur emissive Geometrie.
* **`MeshLambertMaterial`/`MeshBasicMaterial`** statt `MeshStandardMaterial`.
* **Zusammengeführte Geometrie**: die vier Wände sind ein einziger Draw Call,
  die Wandleuchten laufen über `InstancedMesh`.
* **Kein Post-Processing**, nur ACES-Tone-Mapping direkt im Shader.
* **Fixed Foveation 1** und `setFramebufferScaleFactor` je Qualitätsstufe
  (low 0.9 / medium 1.0 / high 1.2).
* **Render-Loop ohne Allokationen** – Messpuffer sind vorab angelegt,
  Handler sind gebundene Felder statt Closures pro Frame.
* **Automatische Qualitätsabsenkung**: Liegt die Frametime länger als 3 s um
  mehr als 12 % über dem Budget, wird eine Stufe heruntergeschaltet
  (danach 8 s Sperre, damit es nicht pendelt).

Die Qualitätsstufe wird in `localStorage` unter `rbvr.quality` gespeichert.
Texturgrößen werden beim Start festgelegt; eine Änderung zur Laufzeit wirkt
auf Framebuffer-Skalierung, Pixel-Ratio und Deko, nicht auf schon erzeugte
Texturen.

## Nächste Phase

Phase 2: die komplette Spiellogik in `/src/core` – Shoe mit seedbarem RNG und
Cut-Card, Hand-Bewertung, Regeln (H17/S17, Double, Split, Insurance,
Surrender), State Machine `Lobby → Betting → Dealing → InsuranceCheck →
PlayerTurns → DealerTurn → Payout → Cleanup`, Payouts und Basic-Strategy-Bot –
vollständig headless und per Vitest abgedeckt.
