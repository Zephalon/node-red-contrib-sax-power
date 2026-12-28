# SAX Power für Node-RED

Liest Batteriespeicher von SAX Power: Ladezustand, Akku-, Netz- und Solarleistung, Hausverbrauch, Ladezyklen und Fehler.

![Node „SAX Power“ in Node-RED, daneben die Messwerte mit ihrer Herkunft](docs/editor.png)

- **Modbus zuerst:** Die Werte kommen direkt aus dem Heimnetz. Das Webportal ergänzt auf Wunsch, was dort fehlt.
- **Leistungen aus einem Guss:** Solar, Akku und Netz stammen immer aus derselben Quelle, damit der Hausverbrauch stimmt.
- **Liest nur:** Die Node verstellt nichts am Speicher und nichts im Portal.
- **Schont den Speicher:** Alle Nodes teilen sich eine einzige, dauerhafte Verbindung.
- **Sagt, woher ein Wert kommt** und wann er gemessen wurde.

Inoffizielles Projekt, es steht in keiner Verbindung zum Hersteller.

## Installation

Noch nicht auf npm. In einer Kopie dieses Ordners packen:

```bash
npm pack
```

Die `.tgz` dann in Node-RED unter *Palette verwalten → Installieren → Hochladen* auswählen.

## Einrichten

Die Node *SAX Power* in den Flow ziehen und den Speicher anlegen:

| Einstellung | Bedeutung |
| --- | --- |
| IP-Adresse, Port | Steht auf dem Display des Speichers. Am besten im Router fest vergeben. Leer lassen, wenn nur das Portal genutzt wird |
| Erweitert | Mehr Werte per Modbus. Erst ab Firmware Master V61 / Gateway V54 einschalten, ältere Speicher antworten auf diese Abfrage nicht |
| E-Mail, Passwort | Zugang zum Webportal, optional |
| Seriennummer | Nur nötig, wenn mehrere Speicher im Portal stehen |
| Alle … Sekunden | Abstand der Messungen, mindestens 10, üblich 60. Das Portal wird höchstens einmal pro Minute gefragt |

Zugangsdaten und Seriennummer speichert Node-RED verschlüsselt, sie sind nicht Teil eines Exports.

## Werte

`msg.payload`, Leistungen in W, positiv = Fluss ins Haus:

| Wert | Bedeutung | Modbus | Portal |
| --- | --- | --- | --- |
| `soc` | Ladezustand in % | ja | ja |
| `battery` | positiv: entlädt, negativ: lädt | ja | ja, Vorrang ohne `solar` per Modbus |
| `grid` | positiv: Bezug, negativ: Einspeisung | ja | ja, Vorrang ohne `solar` per Modbus |
| `status`, `statusCode` | Aus (1), Ein (2), Verbunden (3), Standby (4) | ja | ja |
| `solar` | Erzeugung | erweitert, mit Smartmeter ADW200 | ja |
| `errors` | Liste der Fehler, leer = alles in Ordnung | erweitert | ja |
| `cycles` | Ladezyklen | nein | ja |
| `temperature`, `gridFrequency`, `gridL1` bis `gridL3`, `capacity`, `chargeAvailable`, `dischargeAvailable`, `socMin`, `socMax`, `cellVoltage`, `firmware` | °C, Hz, W, Wh, W, W, %, %, mV | erweitert | nein |
| `house` | Verbrauch: `solar` + `battery` + `grid` | berechnet | berechnet |
| `updated` | Zeit der Messung. Vom Portal: letzte Meldung des Speichers (auch in `portalUpdated`) | | |
| `sources` | Herkunft von `soc`, `solar`, `battery`, `grid`, `temperature` und `cycles`: `Modbus` oder `Portal` | | |

- **`solar`, `battery` und `grid` kommen nie gemischt.** Das Portal hinkt Modbus hinterher, bei wechselnder Sonne wäre `house` sonst um Tausende Watt falsch. Liefert Modbus kein `solar`, stammen alle drei aus der letzten Meldung ans Portal (`portalUpdated`), `updated` bleibt die Zeit der Modbus-Messung. Ist diese Meldung unvollständig oder älter als 5 Minuten, kommen `battery` und `grid` per Modbus, `solar` und `house` sind `null`.
- `solar`, `battery`, `grid` und `house` sind `null`, solange sie unbekannt sind.
- Eine Nachricht am Eingang liefert die letzten Werte noch einmal, ohne neue Abfrage.
- Antwortet niemand, sendet die Node nichts und meldet den Ausfall einmal an *Catch*-Nodes.
- Die Werte passen ohne Umbau in die Karte [node-red-dashboard-2-energy-flow](https://github.com/Zephalon/node-red-dashboard-2-energy-flow), siehe Beispiel *energie-karte*.

## Gut zu wissen

- **Der Speicher verträgt nur wenige Verbindungen** und schließt beendete auf seiner Seite nicht. Andere Modbus-Abfragen am besten auf diese Node umstellen.
- **Balkonkraftwerke misst der Speicher nicht.** Sie fehlen in `solar`, und `house` fällt zu klein aus, an sonnigen Tagen bis auf 0. Wer ihre Leistung kennt, etwa über eine Messsteckdose, addiert sie im Flow zu `solar` und berechnet `house` neu (`solar` + `battery` + `grid`), weil `house` nie unter 0 fällt. Die Energie-Karte rechnet den Hausverbrauch selbst, dort genügt `solar`.
- **Die Schnittstelle des Portals ist inoffiziell** und kann sich jederzeit ändern. Nach einer abgelehnten Anmeldung wartet die Node eine Stunde, damit das Konto nicht gesperrt wird.
- **Die erweiterten Werte sind ungeprüft:** Sie folgen der Anleitung von SAX, liefen aber noch an keinem Speicher mit neuer Firmware. Die übrigen Modbus-Werte sind an einem echten Speicher getestet.

## Entwicklung

```bash
npm test
```

Die Tests laufen gegen einen simulierten Speicher und ein simuliertes Portal (`test/simulation.js`). Es gibt keine Abhängigkeiten und keinen Build.

## Lizenz

[MIT](LICENSE)
