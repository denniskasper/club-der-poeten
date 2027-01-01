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
App lädt dann alle Abfragen neu, deren `queryKey` mit diesem Bereich beginnt.

Zeitabhängiges im Server fragt `uhr.jetzt()`, nie `new Date()`. In Playwright stellt
`server.stelleUhr(…)` diese Uhr, in Servertests `PUT /api/test/uhr`.

Was der Server nach `nurMitglieder` einhängt, ist nur mit Sitzung erreichbar, und `sitzung(res).ich`
sagt, wer fragt. In Servertests legt `mitglied('Merle')` ein angemeldetes Mitglied an. In Playwright
ist `page` als Merle angemeldet.

Wer die Gruppe verlassen hat, steht weiter in der Liste der Mitglieder, mit `ausgeschieden`. Name und
Farbe bleiben so erhalten. Wo es um Neues geht, etwa um offene Antworten und Abstimmungen, zählt dieses Mitglied nicht.

Ein Termin steht mit einer eigenen Zeile in `nachrichten` im Chat. Sie trägt statt eines
verschlüsselten Inhalts nur die Kennung des Termins, und die Terminkarte zeigt immer dessen aktuellen
Stand. In Playwright holt `neuesMitglied(…)` aus `e2e/gruppe.ts` weitere Mitglieder dazu, deren Gerät
den Chat schon lesen kann.

Den Service Worker gibt es nur in der gebauten App, nicht mit `pnpm dev`. Er speichert allein die
Dateien der App, nie eine Antwort des Servers. Für eine neue Version lädt die Seite von selbst
neu, beim Verlassen der App oder beim Wechsel der Seite, aber nur, wenn nichts offen ist. Was beim
Neuladen verloren ginge und nicht in einem Textfeld steht, braucht deshalb `data-entwurf`, solange
es offen ist.

Fehler schreibt der Server nur über `beschreibe(…)` ins Protokoll, nie mit ihrer Meldung. Die kann
Inhalte und E-Mail-Adressen enthalten.

## Verschlüsseln

Texte und Reaktionen im Chat kann der Server nicht lesen. Der Schlüssel entsteht in der App des
ersten Mitglieds, liegt in `src/geraet/schluesselspeicher.ts` und wandert als QR-Code auf andere
Geräte. Der Server kennt davon Version und Kennung.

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
Hat das abmeldende Gerät selbst keinen Zugang, kann es keinen neuen erstellen, und der bisherige gilt
weiter.

Für einen weiteren verschlüsselten Inhalt verschlüsselt die App mit `verschluessle` aus
`@cdp/regeln/verschluesselung` und sendet ihn in `mitSchluessel(…)`, das nach einem Wechsel den neuen
Schlüssel holt. Der Server prüft ihn mit `Verschluesselt(…)`, fragt im selben Vorgang
`giltFuerNeues(…)`, antwortet sonst mit 409 und speichert Version und Daten. Was er dabei nie sehen
darf, prüft `apps/server/test/chat.test.ts`. Gibt es nur wenige mögliche Inhalte, verrät sie schon
ihre Länge. `alsReaktion` füllt sie deshalb auf.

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
