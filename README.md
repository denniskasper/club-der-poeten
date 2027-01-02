# Club der Poeten

Private App, in der sich eine kleine Freundesgruppe unterhält und verabredet. Die Begriffe stehen in
[GLOSSARY.md](GLOSSARY.md).

## Entwickeln

Voraussetzungen: Node 22.18 oder neuer, pnpm und Docker mit Compose.

```sh
pnpm install
pnpm dev
```

`pnpm dev` startet Datenbank, Server und App und nennt die Adresse. Jede Arbeitskopie bekommt eigene
Ports und eine eigene Datenbank, mehrere können also gleichzeitig laufen. Die Datenbank läuft nach
dem Beenden weiter: `docker compose ls` zeigt sie, `docker compose -p <NAME> down -v` löscht sie
samt Daten.

Das erste Mitglied legst du an, alle weiteren kommen über einen Einladungslink aus dem Profil:

```sh
pnpm einrichten --name Merle --email merle@example.org
```

In der Entwicklung verschickt der Server keine E-Mails. Der Code zum Anmelden steht in der Ausgabe
von `pnpm dev`. Wie das erste Mitglied im Betrieb dazukommt, steht in [docs/betrieb.md](docs/betrieb.md).

Steht `DATABASE_URL` in der Umgebung oder in `.env`, nutzen `pnpm dev` und die Tests statt Docker
dieses PostgreSQL und legen dort eigene Datenbanken an. Für die Tests zählt nur die Umgebung. Alle
Einstellungen erklärt [.env.example](.env.example).

## Aufbau

| Ordner              | Inhalt                                                             |
| ------------------- | ------------------------------------------------------------------ |
| `apps/web`          | Die App. `src/app/bereiche.ts` sagt, welche Bereiche sichtbar sind |
| `apps/server`       | Der Server, ein Router je Bereich in `src/bereiche`                |
| `packages/regeln`   | Regeln für Termine und Geld, Verschlüsselung, Schnittstelle        |
| `packages/werkzeug` | Startet alles für Entwicklung und Tests                            |
| `packages/betrieb`  | Docker Compose, Sicherung und Deploy für den eigenen Server        |

Hat sich etwas geändert, ruft der Server nach dem Speichern `aenderungen.melde('<bereich>')` auf. Die
App lädt dann alle Abfragen neu, deren `queryKey` mit diesem Bereich beginnt. `chat/gelesen` meint
darin nur `['chat', 'gelesen']`. Was andere nicht erfahren sollen, geht mit `aenderungen.meldeNur(…)`
allein an die Geräte eines Mitglieds.

`GET /api/nachrichten` liefert nur den neuesten Teil des Chats, bei viel Ungelesenem bis zu 500
Nachrichten. Ältere kommen beim Hochscrollen dazu und beim Sprung zu einem Zitat. Meldet der Server
eine Änderung, lädt die App alles Geladene neu, denn auch weiter oben kann jemand reagieren oder
löschen. In Playwright legt `server.schreibeAls(…)` auch tausende auf einmal an.

Eigene Nachrichten gehen über `src/chat/postausgang.ts` hinaus. Bis der Server sie bestätigt, liegen
sie verschlüsselt auf dem Gerät, Fotos und Aufnahmen daneben in `src/geraet/dateiablage.ts`. Beim
Abmelden und beim Verlassen der Gruppe verschwinden sie.
Ausgaben, Terminkarten und Zahlungen im Chat zählen beim Ungelesenen mit. Solange davon etwas noch
nicht geladen ist, gilt nichts als gelesen.

Zeitabhängiges im Server fragt `uhr.jetzt()`, nie `new Date()`. In Playwright stellt
`server.stelleUhr(…)` diese Uhr, in Servertests `PUT /api/test/uhr`.

Was der Server nach `nurMitglieder` einhängt, ist nur mit Sitzung erreichbar, und `sitzung(res).ich`
sagt, wer fragt. In Servertests legt `mitglied('Merle')` ein angemeldetes Mitglied an. In Playwright
ist `page` als Merle angemeldet.

Wer die Gruppe verlassen hat, steht weiter in der Liste der Mitglieder, mit `ausgeschieden`. Name und
Farbe bleiben so erhalten. Wo es um Neues geht, etwa um offene Antworten, Abstimmungen und neue
Ausgaben, zählt dieses Mitglied nicht. Seine Termine dürfen dann alle ändern und absagen, siehe
`darfOrganisieren`. Seine Schulden bleiben.

Ein Termin steht mit einer eigenen Zeile in `nachrichten` im Chat. Sie trägt statt eines
verschlüsselten Inhalts nur die Kennung des Termins, und die Terminkarte zeigt immer dessen
aktuellen Stand. Genauso stehen darin jede neue Ausgabe und jede Zahlung, zu der jemand die Gruppe
um Hilfe bittet. In Playwright holt `neuesMitglied(…)` aus `e2e/gruppe.ts` weitere Mitglieder dazu,
deren Gerät den Chat schon lesen kann.

Was bei einer Zahlung in welchem Stand geht und für wen, steht in `@cdp/regeln/zahlungen`. Der Server
führt es aus, sperrt dabei die Zahlung und lehnt alles andere ab. Hat eine der beiden Personen die
Gruppe verlassen, entscheidet die andere allein und stellt nichts mehr in den Chat. Was dort schon
steht, bleibt samt Nachweis für alle sichtbar. Gelöschte Zahlungen bleiben als leere Zeile, damit ein
wiederholtes Senden sie nicht zurückbringt.

Push-Nachrichten verschickt der Server mit `push.sendeAnAlleAusser(…)` oder `push.sendeAn(…)`, wie
`melde` erst nach dem Speichern. Was sie sagen, steht allein in `src/push/anlaesse.ts`: Mitglied und
Anlass, nie etwas Verschlüsseltes. Hinaus gehen sie nur im Betrieb, über `Pushversand` in
`src/push/versand.ts`. In Tests holt `GET /api/test/push` sie ab, in Playwright `server.pushAn(…)`. In
der App liegt alles zum Gerät in `src/geraet/push.ts`, und der Service Worker zeigt sie an.

Erinnerungen verschickt `src/erinnerungen.ts` jede Minute, von 9 bis 21 Uhr in der Zeit der Gruppe. Was
aussteht, liest der Server dabei jedes Mal neu aus der Datenbank. Ausgeschiedene erinnert er nicht, und
beim Abstimmen wartet er nicht auf sie. Ist der Organisator gegangen, erinnert er alle ans Festlegen. In
`erinnerungen` vermerkt er vor dem Versand, woran er erinnert, damit nichts doppelt kommt. Stellt ein
Test die Uhr, ist danach alles verschickt, was bis dahin fällig war.

Den Service Worker gibt es nur in der gebauten App, nicht mit `pnpm dev`. Er speichert allein die
Dateien der App, nie eine Antwort des Servers. Für eine neue Version lädt die Seite von selbst
neu, beim Verlassen der App oder beim Wechsel der Seite, aber nur, wenn nichts offen ist. Was beim
Neuladen verloren ginge und nicht in einem Textfeld steht, braucht deshalb `data-entwurf`, solange
es offen ist.

Unten in der Seitenleiste und im Profil steht die Version der App auf diesem Gerät. Sie steigt mit
jedem Merge auf `main` nach dem Titel des Commits, [docs/deploy.md](docs/deploy.md#version) erklärt
wie. In der Entwicklung steht dort der kurze Commit.

Fehler schreibt der Server nur über `beschreibe(…)` ins Protokoll, nie mit ihrer Meldung. Die kann
Inhalte und E-Mail-Adressen enthalten.

## Verschlüsseln

Texte, Fotos, Sprachnachrichten und Reaktionen im Chat, Kommentare, Titel und Belege von Ausgaben,
Nachweise und den Freitext zur Zahlungsart kann der Server nicht lesen. Der Schlüssel entsteht in der
App des ersten Mitglieds, liegt in `src/geraet/schluesselspeicher.ts` und wandert als QR-Code auf
andere Geräte. Der Server kennt davon Version und Kennung.

Der QR-Code für ein anderes Mitglied enthält nur den Schlüssel. Der für ein eigenes Gerät, der
Gerätecode, trägt daneben ein Geheimnis, das es auch anmeldet. Nur dieses Geheimnis geht an
`POST /api/sitzung/geraetecode`, und der Server speichert davon nur einen Hash. Ob es noch gilt,
entscheidet er in `src/zugang/geraetecode.ts`: einmal, 60 Sekunden, nur der neueste je Mitglied und
nur, solange das zeigende Gerät angemeldet ist und der Schlüssel für Neues gilt.

Wird ein Gerät abgemeldet oder verlässt jemand die Gruppe, sperrt der Server den Schlüssel für alles
Weitere. Ein verbleibendes Gerät erzeugt dann von selbst den nächsten und legt ihn für jedes andere
Gerät und jeden Wiederherstellungscode in einen eigenen Umschlag. Den hebt der Server auf, bis das
Gerät wieder da ist. Einen Umschlag bekommt nur, wer mit dem bisherigen Schlüssel einen Ausweis
ausgestellt hat, also nie ein Gerät, das bloß angemeldet ist. Wurde ein Gerät entfernt, stellt bis zum
Wechsel nur noch einen aus, wer schon vorher angemeldet war. Der bisherige Schlüssel liegt mit dem
neuen verschlüsselt daneben, deshalb bleibt Älteres lesbar. Das alles steht in
`@cdp/regeln/schluesselwechsel`.

Für jedes Mitglied bewahrt der Server außerdem den Schlüssel auf, verschlüsselt mit dessen
Wiederherstellungscode. Den Code erzeugt und prüft `@cdp/regeln/wiederherstellung` auf dem Gerät, der
Server bekommt ihn nie. Nach einem Wechsel gilt derselbe Code weiter.

Wer ein anderes eigenes Gerät abmeldet, hat es vielleicht verloren. Deshalb werden dabei die offenen
Einladungslinks des Mitglieds ungültig, und ein neuer Wiederherstellungscode ersetzt den bisherigen.
Hat das abmeldende Gerät selbst keinen Zugang oder gelingt der neue Code nicht, gilt der bisherige
weiter. Dieses Gerät merkt sich schon vor dem Abmelden dessen Kennung und rät danach zu einem neuen, bis
er ersetzt ist.

Wer weder ein Gerät noch einen Wiederherstellungscode mit Ausweis hat, braucht nach einem Wechsel einen
QR-Code. `GET /api/schluessel/ohne-ausweis` nennt diese Mitglieder für die Rückfragen. Lehnt der Server
den Ausweis eines Geräts ab, weil es erst nach dem Entfernen eines anderen dazukam, steht in `useZugriff`
`abgelehnt`, und die App zeigt den Weg heraus.

Für einen weiteren verschlüsselten Inhalt verschlüsselt die App mit `verschluessle` aus
`@cdp/regeln/verschluesselung` und sendet ihn in `mitSchluessel(…)`, das nach einem Wechsel den neuen
Schlüssel holt. Der Server prüft ihn mit `Verschluesselt(…)`, fragt im selben Vorgang
`giltFuerNeues(…)`, antwortet sonst mit 409 und speichert Version und Daten. Was er dabei nie sehen
darf, prüft `apps/server/test/chat.test.ts`. Beim Laden nennt `schluesselFuer(…)` die Schlüssel und
holt einen fehlenden nach. Gibt es nur wenige mögliche Inhalte, verrät sie schon
ihre Länge. `alsReaktion` füllt sie deshalb auf.

Fotos und andere Dateien gehen verschlüsselt und getrennt vom Inhalt zum Server, jede mit höchstens
`DATEI_HOECHSTENS` Bytes. Sprachnachrichten, Belege und Nachweise nehmen denselben Weg:

1. Die App verschlüsselt mit `packe(schluessel, id, blob)` aus `src/server/dateien.ts` und lädt das
   Paket mit `ladeHoch(…)` hoch, beides im selben `mitSchluessel(…)` wie das Senden des Inhalts.
   Wechselt der Schlüssel dazwischen, geht so auch die Datei noch einmal mit dem neuen hinaus. Den `Dateiverweis` daraus legt sie in den verschlüsselten Inhalt. Daneben
   nennt sie dem Server die `id`.
2. Der Bereich im Server hat dafür eine Spalte, die auf `dateien` zeigt. Er ruft beim Speichern
   `dateien.benutze(…)` mit der Version des Inhalts auf und beim Löschen `dateien.loesche(…)`, beides in seiner Transaktion.
3. Angezeigt wird sie mit `useDatei(…)` und `useAdresse(…)`. Ist der Inhalt gelöscht, entfernt
   `vergissDatei(id)` sie aus dem Speicher des Geräts.

Wer eine Datei bekommt, entscheidet `sichtbarFuer` in `src/bereiche/dateien.ts`: alle Mitglieder,
einen Nachweis aber nur die beiden Beteiligten, bis die Zahlung im Chat steht.

Was nach einem Tag zu keinem Inhalt gehört, löscht der Server beim nächsten Hochladen. Die Dateien
liegen im Ordner `DATEIEN`, bei `pnpm dev` in `apps/server/dateien`.

Web Crypto und Kamera gibt es im Browser nur über HTTPS oder auf `localhost`.

## Betreiben

Einrichten, Aktualisieren und Wiederherstellen auf dem eigenen Server beschreibt
[docs/betrieb.md](docs/betrieb.md). Wie jeder grüne Stand von `main` von selbst auf einen Server mit
Dokploy kommt und wie eine frühere Fassung wieder startet, steht in [docs/deploy.md](docs/deploy.md).

## Prüfen

```sh
pnpm typecheck
pnpm format:check
pnpm test       # Regeln, Server, Werkzeug, Sicherung und Deploy
pnpm test:e2e   # die ganze App mit echtem Server, in Handy- und Desktopgröße
```

Die Tests der Sicherung brauchen Linux und `pg_dump` 18, sonst werden sie übersprungen. Den ganzen
Betrieb in Docker prüft `BETRIEB_IN_DOCKER=1 pnpm --filter @cdp/betrieb test`. Bei jedem Pull Request
läuft beides.

Vor dem ersten `pnpm test:e2e`: `pnpm --filter @cdp/web exec playwright install chromium`.

## Datenbank ändern

`apps/server/src/db/schema.ts` ändern, `pnpm db:generate` ausführen und die neuen Dateien in
`apps/server/drizzle` committen. Der Server führt neue Migrationen beim Start aus.

Haben zwei Zweige je eine Migration, gibt es beim Zusammenführen einen Konflikt in `drizzle/meta`.
Dann den Stand von `main` für `drizzle/` übernehmen, die eigene Migration löschen und
`pnpm db:generate` noch einmal ausführen.

## Prototyp

Der Tag `prototyp` hält den freigegebenen Prototyp fest, die Vorlage für Aussehen, Texte und Abläufe:

```sh
git worktree add ../prototyp prototyp
cd ../prototyp && pnpm install && pnpm dev
```
