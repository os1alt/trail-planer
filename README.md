# Trail-Planer

Werkzeug zum Aufzeichnen, Nachrechnen und Umplanen von Bike-Trails. Läuft komplett im Browser, ohne Server, Konto oder Build-Schritt.

**Online öffnen, auch am Handy:** https://os1alt.github.io/trail-planer/

**Lokal starten:** `index.html` im Browser öffnen. Für Kartenbilder von OpenStreetMap braucht es einen lokalen Server, weil OpenStreetMap direkt geöffnete Dateien ablehnt:

```bash
python3 -m http.server 8000   # oder: npx serve .
```

Dann `http://localhost:8000` öffnen.

## Ablauf

1. **GPX laden:** eine oder mehrere Fahrten. Anfang und Ende kürzen, Leitfahrt wählen, übernehmen. Fahrten in gleicher Richtung werden gemittelt, der Rückweg nicht. Das passende Gelände lädt der Planer dabei aus dem Internet.
2. **Oder Gegend laden:** Ort oder Koordinaten eingeben und die Linie selbst zeichnen. Wer ein eigenes Geländemodell hat, lädt es als `.asc` oder `.xyz` in UTM-Koordinaten (mehrere Kacheln möglich, ohne Zonen-Prefix wird Zone 32 angenommen, bis eine GPX-Fahrt etwas anderes zeigt).
3. **Linie korrigieren:** Punkte ziehen, einfügen, löschen.
4. **Sprünge setzen:** Table, Double, Drop oder Roller mit gemessenen Maßen. „Weite ans Tempo anpassen“ sucht die passende Länge.
5. **Abgleichen:** „Reibung an GPS-Tempo anpassen“ stellt den Rollwiderstand nach der gemessenen Fahrt ein.
6. **Exportieren:** Projektdatei (JSON), Absteckliste (CSV), Route mit Wegpunkten fürs Handy (GPX), Achse und Ränder (DXF), 3D-Modell (OBJ).
7. **Prüfen:** Fahrersicht in 3D, Querschnitt an jeder Stelle, Wasserläufe und Senken.

## Online-Karten

| Quelle | Wofür | Hinweis |
|---|---|---|
| [Mapterhorn](https://mapterhorn.com) | Höhen | je nach Gegend bis etwa 1 m, sonst gröber. Die Auflösung steht im Planer. |
| [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Ersatz für Höhen | zu grob für die Sprungplanung |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Kartenbild, Ortssuche | nur über einen Server |
| [basemap.de](https://basemap.de) | Kartenbild | nur Deutschland, wird in der Projektdatei mitgespeichert |

Beim Laden erfahren diese Dienste, welche Gegend du ansiehst. Die GPX-Datei selbst verlässt den Browser nicht, Strecken werden nur dort gespeichert. Ist nichts erreichbar, nimmt der Planer GPS-Höhen. Das reicht zum Ausprobieren, nicht zum Bauen.

## Was gerechnet wird

- Fahrer als Punktmasse mit Rollwiderstand, Luftwiderstand Tretleistung und Höchsttempo. Bremsen an Einzelstellen, Abziehen und Pumpen fehlen.
- Flugbahn mit Luftwiderstand, geradeaus entlang der Linie.
- Fallhöhe = äquivalente Fallhöhe: Höhe eines senkrechten Falls auf ebenen Boden mit gleicher Härte.
- Höhen und Winkel der Bauwerke gelten relativ zur geglätteten Grundlinie, nicht zur Waagerechten.
- Erdmassen aus Querprofilen mit Anliegern und Böschung 1:1,25, ohne Auflockerung oder Verdichtung.
- Anlieger: nötige Schräglage beim berechneten Tempo minus 15°, begrenzt durch die Vorgabe. Auf Sprüngen bleibt die Bahn eben.
- Wasser: D8-Fließwege mit Priority-Flood auf dem heutigen Gelände, ab 500 m² Einzugsgebiet. Zuflüsse von außerhalb des geladenen Ausschnitts, Boden und Regenmenge fehlen.

Die Ergebnisse sind eine Planungshilfe und ersetzen keine Prüfung vor Ort.

## Dateien

| Datei | Inhalt |
|---|---|
| `core.js` | Gelände, Linie, Bauformen, Physik, Massen |
| `gpx.js` | GPX lesen, UTM-Umrechnung, Fahrten mitteln |
| `maps.js` | Höhen und Kartenbilder aus dem Internet |
| `view3d.js` | 3D-Ansicht (WebGL) |
| `app.js` | Oberfläche, Import und Export |

Tests: `node --test core.test.js gpx.test.js maps.test.js`
