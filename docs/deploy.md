# Automatisch auf den Server bringen

Ist `main` nach einem Merge grün, baut GitHub die Images und Dokploy startet genau diese auf dem
Server. Der Server baut nichts selbst. Alles in `<…>` ersetzt du. Echte Werte stehen nur in GitHub,
Tailscale und Dokploy, nie im Repo, in Issues oder in kopierten Protokollen.

Ohne Dokploy läuft die App auch, siehe [betrieb.md](betrieb.md). Nimm auf einem Server nur einen der
beiden Wege.

## Was bei einem Merge passiert

1. `pruefung.yml` prüft den Commit und baut drei Images: `app`, `server` und `sicherung`. Sie liegen in
   der GitHub Container Registry, mit dem Commit als Tag.
2. Der Job `deploy` tritt für seine Dauer dem Tailscale-Netz bei und gibt Dokploy
   `packages/betrieb/compose.dokploy.yaml` mit den Digests dieser Images. Andere Einstellungen in
   Dokploy ändert er nicht.
3. Dokploy lädt die Images, hält den alten Server an, sichert Datenbank und Dateien und startet den
   neuen. Er führt dabei neue Migrationen aus. In diesen Sekunden ist die App nicht erreichbar.
4. Der Job wartet darauf und fragt dann `https://<DOMAIN>/api/zustand`, ob die neue Fassung antwortet.

Es läuft immer nur ein Deploy, weitere warten. Steht in Dokploy schon ein neuerer Stand, wird der
ältere übersprungen.

## Version

Beim Bauen berechnet `packages/betrieb/version.ts` die Version der App, zum Beispiel `0.2.1`.
Ausgangspunkt ist `version` in der `package.json` im Hauptordner. Der Commit auf `main`, der sie
zuletzt geändert hat, hat genau diese Version. Jeder weitere erhöht sie nach seinem Titel:

| Commit                                     | Vor `1.0.0`       | Ab `1.0.0`        |
| ------------------------------------------ | ----------------- | ----------------- |
| bricht etwas (`!` oder `BREAKING CHANGE:`) | `0.1.3` → `0.2.0` | `1.4.2` → `2.0.0` |
| `feat`                                     | `0.1.3` → `0.2.0` | `1.4.2` → `1.5.0` |
| alles andere                               | `0.1.3` → `0.1.4` | `1.4.2` → `1.4.3` |

Zu pflegen ist nichts. Nur `1.0.0` kommt nie von selbst: Dafür trägt ein Pull Request die Zahl in die
`package.json` ein. Der Deploy und `/api/zustand` arbeiten weiter mit dem vollen Commit.

## Einmal einrichten

Bis zum letzten Schritt überspringt GitHub den Job `deploy`, und `main` bleibt grün.

### Server und Dokploy

1. Installiere [Dokploy](https://docs.dokploy.com/docs/core/installation) und Tailscale auf dem Server.
   Gib ihm in Tailscale den Tag `tag:server`.
2. Sperre Port 3000, die Oberfläche von Dokploy, für das Internet, am besten in der Firewall des
   Anbieters. Offen bleiben 80 und 443. Eine Firewall wie `ufw` auf dem Server selbst genügt nicht,
   denn Docker geht mit seinen Ports an ihr vorbei. Gib der Oberfläche in Dokploy auch keine Domain.
   Ohne Tailscale muss `curl --max-time 5 http://<SERVER_IP>:3000` scheitern.
3. Lege in Dokploy ein Projekt an und darin einen Dienst **Compose** vom Typ **Docker Compose**, nicht
   Stack. Wähle als Quelle **Raw** und lass das Feld leer, den Inhalt setzt der Deploy. Lass
   **Auto Deploy**, **Randomize**, **Isolated Deployment** und einen eigenen Befehl aus.
4. Lege unter **Infrastructure → Networks** ein Netz `club-der-poeten-datenbank` an: Driver `overlay`,
   **Internal** und **Attachable** an. Darin sind nur die Datenbank und wer sie braucht.
5. Lege im selben Projekt einen Dienst **Database** vom Typ PostgreSQL an, mit dem Image `postgres:18`,
   Datenbank und Benutzer `cdp`. Nimm als Passwort nur Buchstaben und Ziffern, zum Beispiel aus
   `openssl rand -hex 32`. Stelle vor dem ersten Start ein:

   - **Networking**: das Netz von eben dazu und **Detach from dokploy-network** an. Sonst erreichen auch
     andere Apps auf dem Server die Datenbank.
   - **Public access** bleibt leer.
   - **Image & command**: **Command** bleibt leer. Unter **Arguments** diese sechs, jedes für sich:
     `-c`, `log_min_messages=log`, `-c`, `log_min_error_statement=panic`, `-c`,
     `log_error_verbosity=terse`. Ohne sie wiederholt das Protokoll Inhalte und E-Mail-Adressen.

   Dokploy startet die Datenbank bei einem Deploy der App nicht neu.

6. Trage beim Compose-Dienst unter **Environment** ein. `<DB_HOST>` steht bei der Datenbank unter
   **Connection** als **Host**. Was die Werte bedeuten, erklärt `packages/betrieb/.env.example`:

   ```sh
   DB_HOST=<DB_HOST>
   DB_PASSWORT=<DB_PASSWORD>
   MAIL_URL=smtps://<MAIL_USER>:<MAIL_PASSWORD>@<MAIL_HOST>
   MAIL_VON=<MAIL_ADDRESS>
   ```

7. Lege unter **Domains** an: Dienst `app`, Host `<DOMAIN>`, Port 80, HTTPS mit Let's Encrypt. Die
   Domain muss schon auf den Server zeigen. Kennt Dokploy den Dienst noch nicht, tippe seinen Namen ein.
   WebSockets brauchen keine Einstellung.

   Der Server begrenzt, wie viele Codes ein Internetanschluss anfordert. Dafür muss Traefik die
   Adresse des Besuchers sehen. Lege für die Domain deshalb nur einen A-Eintrag an, keinen
   AAAA-Eintrag: Besucher mit IPv6 reicht Docker sonst alle unter derselben Adresse weiter. Und
   schalte beim DNS-Anbieter keinen Proxy davor, bei Cloudflare heißt das **DNS only**.

8. Erzeuge im Profil einen API-Schlüssel. Er darf alles, was sein Benutzer darf. Nimm deshalb einen
   eigenen Benutzer, der nur dieses Projekt sieht und dort Dienste ändern und deployen darf.

### Tailscale

1. Lass den Runner in den Zugangsregeln nur an den Port von Dokploy. Eine Regel, die allen alles
   erlaubt, muss dafür weg:

   ```json
   {
     "tagOwners": { "tag:server": ["autogroup:admin"], "tag:ci": ["autogroup:admin"] },
     "grants": [
       { "src": ["autogroup:admin"], "dst": ["*"], "ip": ["*"] },
       { "src": ["tag:ci"], "dst": ["tag:server"], "ip": ["tcp:3000"] }
     ]
   }
   ```

2. Lege unter **Trust credentials** eine Zugangsregel für OpenID Connect an, mit dem Aussteller GitHub,
   nur dem Scope `auth_keys` (Schreiben) und dem Tag `tag:ci`. Das Subject ist:

   ```text
   repo:<OWNER>@<OWNER_ID>/<REPO>@<REPO_ID>:environment:production
   ```

   Die IDs nennt `gh api repos/<OWNER>/<REPO> --jq '.owner.id, .id'`. Ohne sie schlägt die Anmeldung
   fehl.

3. Notiere Client ID und Audience. Ein Secret gibt es nicht.

Mehr dazu in der [Anleitung von Tailscale](https://tailscale.com/docs/integrations/github/github-action).

### GitHub

1. Lege unter **Settings → Environments** `production` an. Wähle bei **Deployment branches and tags**
   **Selected branches and tags** und erlaube nur den Branch `main`.
2. Lege in diesem Environment, nicht im Repo, diese Secrets an. Auch die Adressen gehören dazu, denn
   Protokolle sind hier öffentlich, und nur Secrets macht GitHub darin unkenntlich:

   | Secret               | Wert                                             |
   | -------------------- | ------------------------------------------------ |
   | `TS_OAUTH_CLIENT_ID` | Client ID aus Tailscale                          |
   | `TS_AUDIENCE`        | Audience aus Tailscale                           |
   | `DOKPLOY_URL`        | `http://<TAILSCALE_IP>:3000`                     |
   | `DOKPLOY_API_KEY`    | Schlüssel aus Dokploy                            |
   | `DOKPLOY_COMPOSE_ID` | Letzter Teil der Adresse des Dienstes in Dokploy |
   | `APP_URL`            | `https://<DOMAIN>`                               |

3. Nach dem ersten Merge liegen die Images `app`, `server` und `sicherung` unter **Packages**. Stelle
   jedes auf **Public**. Sie enthalten nur, was ohnehin im Repo steht. Sollen sie privat bleiben,
   hinterlege in Dokploy unter **Registry** ein Token mit `read:packages`.
4. Lege unter **Settings → Secrets and variables → Actions → Variables** im Repo, nicht im
   Environment, `DEPLOY` mit dem Wert `an` an. Jeder andere Wert schaltet den Deploy wieder aus.

Starte jetzt die neueste Fassung von Hand, wie unten beschrieben. Lege danach auf dem Server das erste
Mitglied an. `<APP_NAME>` steht in Dokploy beim Dienst:

```sh
docker compose -p <APP_NAME> exec server node src/einrichten.ts --name <NAME> --email <E-MAIL>
```

## Eine frühere Fassung starten

Unter **Actions → Fassung starten → Run workflow** den Commit eintragen, oder:

```sh
gh workflow run deploy.yml -f commit=<COMMIT>
```

Es geht jeder Commit auf `main`, zu dem es Images gibt. Der nächste Merge bringt wieder den neuesten
Stand. Mach den Fehler also vorher auf `main` rückgängig. Oder setze `DEPLOY` auf `aus`, aber erst,
wenn die frühere Fassung läuft: Der Schalter überspringt auch den Start von Hand.

Starte danach keinen alten Lauf von `Prüfung` noch einmal. Ist sein Commit neuer als die frühere
Fassung, geht er sonst online.

**Nicht vor den Umzug der Datenbank.** In älteren Fassungen gehört die Datenbank noch zum
Compose-Dienst. Sie starten mit dem alten oder einem leeren Stand, siehe
[unten](#datenbank-in-einen-eigenen-dienst-umziehen). Welche das sind, zeigt dieser Befehl, dann nennt er
eine Zeile:

```sh
git show <COMMIT>:packages/betrieb/compose.dokploy.yaml | grep '^  db:'
```

**Migrationen bleiben.** Die frühere Fassung läuft mit der Datenbank, wie sie jetzt ist. Welche
Migrationen dazwischen liegen, zeigt:

```sh
git diff --stat <FRÜHERER_COMMIT> <JETZIGER_COMMIT> -- apps/server/drizzle
```

- Keine oder nur neue Tabellen und Spalten, die leer bleiben dürfen: Die frühere Fassung kommt damit
  zurecht.
- Etwas umbenannt, gelöscht oder zur Pflicht gemacht: Stelle erst die Sicherung von vor dem Deploy
  wieder her, aber ohne den letzten Befehl, und starte dann die frühere Fassung. Was seit der
  Sicherung dazukam, fehlt danach.

## Sichern und wiederherstellen

Vor jedem Deploy und einmal am Tag entsteht eine Sicherung. Dokploy leert bei jedem Deploy den Ordner
der Compose-Datei. Deshalb liegen Dateien und Sicherungen in benannten Volumes, die davon unberührt
bleiben. Lösche weder diesen Dienst noch die Datenbank samt Volumes, und nimm bei der Datenbank nie
**Rebuild database**: Das löscht alles darin.

Alles hier läuft auf dem Server:

```sh
docker compose -p <APP_NAME> exec sicherung ls /sicherungen
docker compose -p <APP_NAME> exec sicherung sichern
docker compose -p <APP_NAME> cp sicherung:/sicherungen/<SICHERUNG> <ORDNER>
```

Zum Wiederherstellen einen Befehl nach dem anderen, den nächsten nur, wenn der vorige gelang:

```sh
docker compose -p <APP_NAME> stop server
docker compose -p <APP_NAME> exec sicherung sichern
docker compose -p <APP_NAME> exec sicherung wiederherstellen <SICHERUNG>
docker compose -p <APP_NAME> start server
```

Wie lange Sicherungen bleiben, wohin du sie kopierst und was nach dem Wiederherstellen gilt, steht in
[betrieb.md](betrieb.md#sichern).

## Datenbank in einen eigenen Dienst umziehen

Nur für Server, auf denen die Datenbank noch als `db` zum Compose-Dienst gehört. Die App ist dabei
einige Minuten nicht erreichbar.

1. Setze `DEPLOY` auf `aus`, bevor du die Fassung mit dem Umzug mergst, und warte, bis `main` grün ist.
2. Lege Netz und Datenbank an wie oben, mit demselben Passwort wie bisher, und ergänze `DB_HOST` unter
   **Environment**. Deploye die App noch nicht.
3. Sichere und spiele die Sicherung in die neue Datenbank ein. Jeden Befehl nur, wenn der vorige gelang:

   ```sh
   docker compose -p <APP_NAME> stop server
   docker compose -p <APP_NAME> exec sicherung sichern
   docker network connect club-der-poeten-datenbank <APP_NAME>-sicherung-1
   docker compose -p <APP_NAME> exec -e PGHOST=<DB_HOST> sicherung wiederherstellen <SICHERUNG>
   ```

4. Setze `DEPLOY` auf `an` und starte die neue Fassung von Hand wie oben.

Das alte Volume `<APP_NAME>_datenbank` bleibt liegen. Lösche es erst, wenn alles läuft.

## Wenn ein Deploy scheitert

Der Job nennt den Grund, aber keine Einzelheiten, denn sein Protokoll ist öffentlich. Die stehen in
Dokploy beim Dienst unter **Deployments**.

| Meldung                           | Was zu tun ist                                                        |
| --------------------------------- | --------------------------------------------------------------------- |
| Dokploy antwortet nicht           | Tailscale, Zugangsregeln und `DOKPLOY_URL` prüfen                     |
| Dokploy lehnt … ab: 401 oder 403  | API-Schlüssel und Rechte seines Benutzers prüfen                      |
| Es gibt kein Image                | War der Commit grün? Sonst den Job `images` noch einmal starten       |
| Dokploy meldet einen Fehler       | Siehe unten                                                           |
| Dokploy braucht zu lange          | In Dokploy nachsehen, ob der Deploy noch läuft                        |
| … nennt nicht die neue Fassung    | Domain und Zertifikat in Dokploy prüfen                               |
| Der Commit … fehlt in diesem Repo | Die Geschichte von `main` hat sich geändert: Fassung von Hand starten |

Ließ sich ein Image nicht laden, läuft die alte Fassung weiter. Scheiterte die Sicherung, steht der
Server: Die alte Fassung ist schon angehalten, die neue startet nicht, und nichts wurde migriert. Oft
ist die Platte voll oder die Datenbank läuft nicht. Den Grund nennt
`docker compose -p <APP_NAME> logs sicherung-vorher`. Behebe ihn und starte den Job `deploy` noch
einmal. Auch eine frühere Fassung startet erst, wenn das Sichern wieder gelingt.

Alte Images bleiben auf dem Server liegen. Dokploy kann sie regelmäßig löschen und lädt sie bei Bedarf
wieder aus GitHub.
