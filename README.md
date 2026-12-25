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
   **Touren und Strava:** Ganze Touren (GPX, TCX, FIT) oder der Strava-Komplettexport (ZIP, nicht entpacken) erscheinen als pinke Linien. Aus dem Export merkt sich der Planer nur Fahrten im Umkreis von 25 km.
   **Segmente:** „Segment anlegen“, dann auf der pinken Linie Start und Ziel anklicken. Alle Durchfahrten dazwischen werden gemittelt. Jedes Segment (höchstens 5 km) behält seine eigene Planung, „Segmente sichern“ und „Segmente laden“ übertragen alle Segmente samt Planung in einer kleinen Datei auf ein anderes Gerät. Bei doppelten Segmenten gewinnt die zuletzt geänderte Fassung.
2. **Oder Gegend laden:** Ort oder Koordinaten eingeben und die Linie selbst zeichnen, auf der Karte oder direkt im 3D-Gelände. Ausschnitte gehen bis 5 km Kantenlänge. Je größer, desto gröber: „Feines Gelände um den Trail laden“ holt danach die volle Genauigkeit rund um die Linie. Zum Suchen zeigt der Planer eine schnelle Vorschau. „Ausschnitt scharf laden“ holt die volle Schärfe für das, was gerade zu sehen ist. Wie groß der scharfe Bereich ist, legt „Scharfer Bereich“ fest, die ungefähre Datenmenge steht auf dem Knopf. Schiebt man die Ansicht über den Rand hinaus, lädt „Diesen Ausschnitt laden“ das Gelände dort nach. „Umkreis 20 km“ zeigt die ganze Gegend in 3D, ein Tipp auf eine Stelle lädt dort das feine Gelände. Mit dem Ort im Link (`…/trail-planer/#Musterstadt`) startet der Planer direkt in dieser Übersicht. Wer ein eigenes Geländemodell hat, lädt es als `.asc` oder `.xyz` in UTM-Koordinaten (mehrere Kacheln möglich, ohne Zonen-Prefix wird Zone 32 angenommen, bis eine GPX-Fahrt etwas anderes zeigt).
3. **Linie korrigieren:** Punkte ziehen, einfügen, löschen.
4. **Sprünge setzen:** Table, Double, Drop oder Roller mit gemessenen Maßen. „Weite ans Tempo anpassen“ sucht die passende Länge.
5. **Abgleichen:** „Reibung an GPS-Tempo anpassen“ stellt den Rollwiderstand nach der gemessenen Fahrt ein.
6. **Exportieren:** Projektdatei (JSON), Absteckliste (CSV), Route mit Wegpunkten fürs Handy (GPX), Achse und Ränder (DXF), Achse, Profil und Oberfläche für Baumaschinen (LandXML 1.2), 3D-Modell (OBJ). „Planmappe drucken“ erzeugt einen Bericht, den der Druckdialog als PDF sichert.
7. **Prüfen:** Fahrersicht in 3D, Querschnitt an jeder Stelle, Wasserläufe und Senken.

„Knapp“ heißt: Der Sprung klappt nur in einem Bereich von weniger als 4 km/h. Höhere Landung, flacherer Absprung oder kürzere Weite schaffen mehr Spielraum.

## Mehrere Geräte

Unter „Auf allen Geräten nutzen“ verbindet sich der Planer mit einem **privaten** GitHub-Repo (z. B. `trail-daten`). Nötig ist ein fein abgestufter Zugriffsschlüssel nur für dieses Repo mit „Contents: Read and write“. Weitere Geräte koppelt ein QR-Code. Abgeglichen werden Trails und Segmente samt Planung sowie die Fahrten (höchstens 3 Millionen Punkte, neueste zuerst). Bei Änderungen am selben Trail gewinnt die spätere. Der Schlüssel liegt im Browser jedes gekoppelten Geräts. Geht eines verloren, den Schlüssel auf GitHub löschen.

## Online-Karten

| Quelle | Wofür | Hinweis |
|---|---|---|
| [Mapterhorn](https://mapterhorn.com) | Höhen | je nach Gegend bis etwa 1 m, sonst gröber. Die Auflösung steht im Planer. |
| [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Ersatz für Höhen | zu grob für die Sprungplanung |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Kartenbild, Ortssuche | nur über einen Server |
| [Esri World Imagery](https://goto.arcgisonline.com/maps/World_Imagery) | Satellitenbild weltweit, Standard | nur für nicht kommerzielle Nutzung gedacht, Bedingungen bei Esri beachten |
| [Geobasis NRW](https://www.bezreg-koeln.nrw.de/geobasis-nrw) | Luftbild und topografische Karte | nur NRW. Das Luftbild ersetzt dort das Satellitenbild, sobald es geladen ist. |
| [basemap.de](https://basemap.de) | Kartenbild | nur Deutschland, wird in der Projektdatei mitgespeichert |

„Waldboden aus Laserdaten“ zeigt das Gelände ohne Bäume: Wege, Gräben und Kanten im Wald, Mulden bläulich. Voreingestellt ist das einheitliche, sehr scharfe Luftbild von etwa Juni 2021 aus dem Esri-Archiv. „Winterbild“ zeigt den Wald ohne Laub, „Satellit aktuell“ die neueste Aufnahme mit Datum. Wichtig für Flächen mit Borkenkäferschäden: Dort hat sich seit 2021 viel verändert.

**Hybridansicht:** „Wege“ legt Forstwege, Pfade, Bäche, Schutzgebiete und Namen aus OpenStreetMap über jedes Kartenbild. Antwortet der Dienst (Overpass) nicht, erscheint die normale OpenStreetMap-Karte halb durchsichtig.

Kommt das NRW-Luftbild nicht von allein, öffnet „NRW-Luftbild öffnen“ den passenden Ausschnitt beim Landesdienst. Das gespeicherte Bild lässt sich danach in den Planer laden und bleibt im Projekt.

Beim Laden erfahren diese Dienste, welche Gegend du ansiehst. Die GPX-Datei selbst verlässt den Browser nicht, Strecken werden nur dort gespeichert. Ist nichts erreichbar, nimmt der Planer GPS-Höhen. Das reicht zum Ausprobieren, nicht zum Bauen.

## Was gerechnet wird

- Fahrer als Punktmasse mit Rollwiderstand, Luftwiderstand Tretleistung und Höchsttempo. Bremsen an Einzelstellen, Abziehen und Pumpen fehlen.
- Flugbahn mit Luftwiderstand, geradeaus entlang der Linie.
- Fallhöhe = äquivalente Fallhöhe: Höhe eines senkrechten Falls auf ebenen Boden mit gleicher Härte.
- Höhen und Winkel der Bauwerke gelten relativ zur geglätteten Grundlinie, nicht zur Waagerechten.
- Erdmassen aus Querprofilen mit Anliegern und Böschung 1:1,25, ohne Auflockerung oder Verdichtung.
- Eigene Anlieger: innen eben, ab der Mitte steigt die Wand mit der eingestellten Neigung bis zur Krone. „Trägt bis“ rechnet mit Neigung plus 15° Reifenhalt. Die Fahrlinie bleibt rechnerisch in der Mitte.
- Anlieger, automatisch: nötige Schräglage beim berechneten Tempo minus 15°, begrenzt durch die Vorgabe. Auf Sprüngen bleibt die Bahn eben.
- Landung nach Flugbahn: Die Fläche folgt so der Flugrichtung, dass jede Weite in der Landezone mit derselben Fallhöhe aufkommt (Vorgabe 0,3 m, das gibt mehr Tempo-Spielraum als 0,1 m, ohne Luftwiderstand hergeleitet). Darunter folgt ein Auslauf mit etwa 5 m Radius.
- Weiche Kurvenübergänge: gleitende Mittelung der Lage, keine echten Klothoiden.
- Rohre: Fließzeitverfahren mit Abflussbeiwert 0,3, Wellrohr nach Manning mit 3 % Gefälle, mindestens DN 300.
- Erosion: Sediment-Transport-Index aus Zufluss und Hangneigung. Steile Abschnitte: über 15 % oder über der halben Hangneigung.
- Wasser: D8-Fließwege mit Priority-Flood auf dem heutigen Gelände, ab 500 m² Einzugsgebiet. Zuflüsse von außerhalb des geladenen Ausschnitts, Boden und Regenmenge fehlen.

Die Ergebnisse sind eine Planungshilfe und ersetzen keine Prüfung vor Ort.

## Dateien

| Datei | Inhalt |
|---|---|
| `core.js` | Gelände, Linie, Bauformen, Physik, Massen |
| `gpx.js` | GPX lesen, UTM-Umrechnung, Fahrten mitteln |
| `maps.js` | Höhen und Kartenbilder aus dem Internet |
| `rides.js` | Strava-Export, FIT und TCX lesen |
| `sync.js` | Abgleich zwischen Geräten über GitHub |
| `qrcode.js` | QR-Code-Bibliothek von Kazuhiko Arase, MIT-Lizenz |
| `osm.js` | Wege aus OpenStreetMap für die Hybridansicht |
| `view3d.js` | 3D-Ansicht (WebGL) |
| `app.js` | Oberfläche, Import und Export |

Tests: `node --test core.test.js gpx.test.js maps.test.js rides.test.js osm.test.js sync.test.js`
