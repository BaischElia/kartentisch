# Royal Blackjack VR

WebXR-Blackjack für den Meta Quest 3 Browser. Three.js + TypeScript, keine
Game-Engine, keine heruntergeladenen Assets – Karten, Jetons, Filz und UI
entstehen prozedural (Canvas → Texture).

**Status: spielbar.** Vollstaendige Blackjack-Regeln, Karten und Jetons auf
dem Tisch, In-World-Bedienfeld und freie Fortbewegung in VR.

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

**In VR (Quest Touch)**

| Eingabe              | Wirkung                                            |
| -------------------- | -------------------------------------------------- |
| Linker Stick         | Laufen und seitwaerts treten (nur im Stehen)        |
| Rechter Stick links/rechts | Drehen (Sprungdrehung, 30 Grad je Schritt)    |
| Auf ein Tischfeld klopfen | Aktion ausloesen                               |
| Jetonstapel antippen | Einen Jeton aufs Einsatzfeld legen                  |
| Y / B                | Armmenue auf- und zuklappen                         |
| Linkes Handgelenk drehen | Armmenue einblenden, ohne Taste                 |
| X / A                | Hinsetzen bzw. aufstehen                            |
| Trigger              | Auf ein Feld oder das Armmenue zeigen und ausloesen |
| Grip / Squeeze       | Sitzposition neu zentrieren                         |

**Alles liegt auf dem Tisch.** Eine Tafel, die vor einem in der Luft schwebt,
verdeckt genau das, worauf man schaut. Deshalb gibt es keine: Vor dem Platz
liegt eine flach geneigte Statusleiste an der Tischkante (Guthaben, Einsatz,
Handwerte, Shoe und was gerade passiert), dahinter flach auf dem Filz die
Aktionsfelder. Man loest ein Feld aus, indem man von oben hineinfaehrt und
nach unten tippt - also auf den Filz klopft, wie am echten Tisch. Zeigen mit
dem Strahl geht genauso. Ueberfahren und Treffer geben je einen kurzen
Vibrationsimpuls; ohne diese Rueckmeldung trifft man in VR nur raten.

Jedes Feld traegt eine zweite Zeile, die sagt, was der Zug konkret bedeutet -
"auf 40, eine Karte" statt nur "Doppeln". Der von der Basic Strategy
empfohlene Zug bekommt einen blauen Rahmen; das laesst sich im Armmenue
abschalten.

**Jetons.** Zu Beginn kauft man am Tisch Jetons. Danach liegen sie wirklich
vor einem, nach Stueckelung sortiert im eigenen Tablett. Ein Einsatz entsteht,
indem man einen Stapel antippt - der oberste Jeton wandert aufs Einsatzfeld.
Ist das Guthaben aufgebraucht, geht es zurueck ans Kassenfenster.

**Menue am Unterarm.** Y bzw. B klappt es auf; alternativ reicht es, das linke
Handgelenk zu sich zu drehen wie beim Blick auf eine Armbanduhr. Vier Reiter:
Komfort (Stehen, Zentrieren, Drehart, Sprungwinkel, Tunnelblick, Tempo),
Tisch (Strategie-Tipp, S17/H17, Aufgeben, Versicherung, Sitzplatz), Leute
(Anzahl Mitspieler, Reaktionen, Namensschilder) und Bild (Qualitaetsstufe).
Bedient wird es mit dem Strahl der anderen Hand.

**Mitspieler.** An den uebrigen Plaetzen sitzen Figuren, die wirklich
mitspielen: Sie setzen selbst, bekommen reihum Karten und ziehen nach Basic
Strategy. Ihre Eigenart ("solide", "vorsichtig", "draufgaenger",
"aberglaeubisch") veraendert nur Einsatzhoehe und Bedenkzeit, nie die
Spielstaerke - sonst wuerden sie sich beim Zuschauen sichtbar dumm verhalten.

Die Figuren sind vollstaendig prozedural: Grundkoerper mit Vertexfarben,
zusammengefuegt zu drei Meshes je Person (Rumpf, Kopf, rechte Hand) mit einem
gemeinsamen Material, rund 1600 Dreiecke pro Figur. Sie atmen, schauen dorthin,
wo gerade gespielt wird, klopfen beim Ziehen auf den Filz, wischen beim Stehen
flach zur Seite und lehnen sich nach dem Ergebnis kurz vor oder zurueck. Ein
Namensschild liegt flach auf dem Filz und zeigt Name, Handwert und Einsatz.

**Desktop-Fallback**

| Taste / Maus  | Wirkung                                  |
| ------------- | ---------------------------------------- |
| Maus ziehen   | Umsehen (OrbitControls)                  |
| Mausrad       | Zoom                                     |
| Linksklick    | Knopf am Bedienfeld druecken             |
| `Leertaste`   | Geben                                    |
| `H` / `S`     | Karte / Stehen                           |
| `D` / `T`     | Verdoppeln / Teilen                      |
| `Y` / `N`     | Versicherung annehmen / ablehnen         |
| `B`           | 500 Jetons kaufen                        |
| `E` / `Q`     | Jeton 25 setzen / Einsatz zuruecknehmen  |
| `M`           | Armmenue auf/zu                          |
| `P`           | Performance-Overlay ein/aus              |
| `R`           | Recenter                                 |
| `1`-`5`       | Sitzplatz wechseln                       |

Entwicklungs-Shortcut: `https://localhost:5173/#scene` ueberspringt den
Startbildschirm und blendet das Performance-Overlay direkt ein.

## Spielregeln

Voreingestellt ist ein uebliches 6-Deck-Shoe-Spiel; alles steht in
`core/rules.ts` und laesst sich dort aendern.

| Regel                  | Voreinstellung    |
| ---------------------- | ----------------- |
| Decks                  | 6, Cut Card bei ~75 % |
| Dealer auf Soft 17     | steht (S17)       |
| Blackjack zahlt        | 3:2               |
| Double After Split     | erlaubt           |
| Splits                 | bis zu 4 Haende   |
| Gesplittete Asse       | genau eine Karte  |
| Versicherung           | angeboten, zahlt 2:1 |
| Surrender              | aus               |
| Einsatz                | 5 bis 500         |

Der Tipp-Knopf zeigt den Zug der Basic Strategy fuer die aktuelle Hand.

## Architektur

Strikte Trennung von Logik und Darstellung. `/src/core` bleibt frei von
Three.js, damit die Spiellogik headless testbar ist und später unverändert
vom autoritativen Server benutzt werden kann.

```
/src
  /core        reine Spiellogik (kein Three.js)
  /net         Transport-Layer (lokal / online)        – offen
  /scene       Raum, Tisch, Licht, prozedurale Texturen
  /objects     Karten, Chips, Figuren, Layout auf dem Filz
  /xr          XR-Session, Rig, Fortbewegung, Controller-Input
  /ui          In-World-Panel und Zeigegeraet
  /audio       Spatial Audio                           – offen
  /fx          Tweens, Partikel                        – offen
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
* `core/spots.ts` – ein Platz am Tisch: Kasse, Haende, Eigenart, eigener
  Zufallsgenerator. Mensch und Mitspieler sind dasselbe Datenmodell; nur wer
  entscheidet, unterscheidet sich.
* `core/game.ts` – fuehrt beliebig viele Plaetze. Die bisherige Schnittstelle
  (`hands`, `bet`, `bankroll`, `act`, …) zeigt weiterhin auf den eigenen Platz,
  damit UI und Tests unveraendert bleiben.
* `objects/CharacterBuilder.ts` – baut eine Figur aus Grundkoerpern und faerbt
  sie ueber Vertexfarben. `objects/Companions.ts` belebt sie und zeichnet die
  Namensschilder.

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

## Nächste Schritte

* Spatial Audio: Kartenrascheln, Jetonklirren, Raumton.
* Jetons und Karten wirklich greifen statt ueber Knoepfe setzen.
* Schwebender Videoschirm fuer selbst gehostete Videos (`VideoTexture` auf
  einem greifbaren Quad). YouTube geht in `immersive-vr` nicht: ein
  Cross-Origin-Iframe laesst sich nicht als WebGL-Textur lesen.
* Mehrspieler ueber `/src/net` mit autoritativem Server; der Shoe braucht
  dafuer nur seinen Seed zu uebertragen.
