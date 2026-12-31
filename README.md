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

Steht `DATABASE_URL` in der Umgebung oder in `.env`, nutzen `pnpm dev` und die Tests statt Docker
dieses PostgreSQL und legen dort eigene Datenbanken an. Für die Tests zählt nur die Umgebung. Alle
Einstellungen erklärt [.env.example](.env.example).

## Aufbau

| Ordner              | Inhalt                                                             |
| ------------------- | ------------------------------------------------------------------ |
| `apps/web`          | Die App. `src/app/bereiche.ts` sagt, welche Bereiche sichtbar sind |
| `apps/server`       | Der Server, ein Router je Bereich in `src/bereiche`                |
| `packages/regeln`   | Regeln für Termine und Geld, für App und Server                    |
| `packages/werkzeug` | Startet alles für Entwicklung und Tests                            |

Hat sich etwas geändert, ruft der Server nach dem Speichern `aenderungen.melde('<bereich>')` auf. Die
App lädt dann alle Abfragen neu, deren `queryKey` mit diesem Bereich beginnt.

Zeitabhängiges im Server fragt `uhr.jetzt()`, nie `new Date()`. In Playwright stellt
`server.stelleUhr(…)` diese Uhr, in Servertests `PUT /api/test/uhr`.

## Prüfen

```sh
pnpm typecheck
pnpm format:check
pnpm test       # Regeln, Server und Werkzeug
pnpm test:e2e   # die ganze App mit echtem Server, in Handy- und Desktopgröße
```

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
