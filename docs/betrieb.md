# Betrieb

So läuft die App auf einem eigenen Server. Alle Befehle gelten im Ordner `packages/betrieb`, alles in
`<…>` ersetzt du. Echte Werte stehen nur in `.env` auf dem Server, nie im Repo, in Issues oder in
kopierten Protokollen.

Mit Dokploy kommt jeder grüne Stand von `main` von selbst auf den Server. Dann gilt für Einrichten,
Aktualisieren und Wiederherstellen [deploy.md](deploy.md).

## Einrichten

Du brauchst einen Linux-Server mit Git und Docker ab 27 samt Compose ab 2.24, eine Domain, die auf
ihn zeigt, offene Ports 80 und 443 und einen Zugang zum Verschicken von E-Mails.

```sh
git clone <REPO_URL> <ORDNER>
cd <ORDNER>/packages/betrieb
cp .env.example .env
chmod 600 .env
```

Trage in `.env` deine Werte ein. Die Datei erklärt jeden. Dann:

```sh
./betrieb.sh start
./betrieb.sh einrichten --name <NAME> --email <E-MAIL>
```

`start` baut alles, startet Datenbank, Server und App und wartet, bis der Server antwortet.
`einrichten` legt das erste Mitglied an. Es meldet sich unter `https://<DOMAIN>` an und lädt alle
weiteren ein.

Steht vor dem Server schon ein eigener Webserver mit HTTPS, setze `ADRESSE=':80'` und die beiden Ports
wie in `.env.example`, und leite dort alles samt WebSocket an `127.0.0.1:8080` weiter. Ohne HTTPS
funktioniert die Anmeldung nicht. Der Webserver muss Anfragen bis 5 MB durchlassen, bei nginx
mit `client_max_body_size 5m;`. Sonst kommen große Fotos nicht an.

Setze dann auch `PROXY='<PROXY_ADDRESS>'`: `private_ranges`, wenn der Webserver auf demselben Rechner
läuft, sonst seine IP-Adresse. Er muss in der Kopfzeile `X-Forwarded-For` die Adresse des Besuchers
schicken und ersetzen, was schon darin steht, bei nginx mit
`proxy_set_header X-Forwarded-For $remote_addr;`. Der Server begrenzt, wie viele Codes ein Absender
anfordert. Ohne diese Angaben zählen alle Besucher als einer, und wer viele Codes anfordert, sperrt
alle anderen aus.

## Aktualisieren

```sh
./betrieb.sh aktualisieren
```

Das holt die neueste Fassung, baut sie, hält den Server an, sichert Datenbank und Dateien und startet
neu. Migrationen laufen beim Start des Servers. Scheitert die Sicherung, startet die bisherige Fassung
wieder und nichts wird migriert.

Nimm auch nach einer Änderung in `.env` immer `./betrieb.sh start`. `docker compose up` allein
startet zwar, sichert aber vorher nicht.

Startet die neue Fassung nicht, geh zur vorigen zurück, mit der Sicherung von eben:

```sh
git log --oneline
git switch --detach <COMMIT>
./betrieb.sh wiederherstellen <SICHERUNG>
```

Vor dem nächsten Aktualisieren: `git switch main`.

Hat sich in `compose.yaml` das Netz geändert und meldet Docker dazu einen Fehler, hilft einmal
`docker compose down` und danach `./betrieb.sh start`. Die Daten bleiben dabei erhalten.

Alte Images bleiben liegen. `docker image prune` räumt sie weg, aber für alles auf diesem Rechner.

Hier baut der Server die App ohne die Geschichte des Repos. In der Seitenleiste und im Profil fehlt
deshalb die Version.

## Prüfen, ob alles läuft

`https://<DOMAIN>/api/zustand` ist ohne Anmeldung erreichbar, nennt die laufende Fassung und
verrät nichts über die Gruppe:

| Antwort         | Bedeutung                             |
| --------------- | ------------------------------------- |
| 200             | Server und Datenbank laufen           |
| 503             | Der Server läuft, die Datenbank nicht |
| 502 oder nichts | Der Server läuft nicht                |

Auf dem Server zeigen `docker compose ps` den Stand und `docker compose logs <DIENST>` die Protokolle
von `app`, `server`, `db` und `sicherung`. Darin stehen keine Inhalte, Codes, Schlüssel und
E-Mail-Adressen und auch nicht, von wo jemand zugreift. Die Adressen von Absendern hält der Server
höchstens eine Stunde im Arbeitsspeicher, nie in Datenbank oder Sicherung. Zugriffe werden nicht
protokolliert. Zu Fehlern stehen dort nur Art, Code und Stelle.

## Sichern

Jeden Tag kurz nach Mitternacht (UTC) entsteht eine Sicherung in `sicherungen/<ZEITPUNKT>`, außer es
gibt für den Tag schon eine. Vor jedem Start, Aktualisieren und Wiederherstellen kommt eine dazu.
Nach 14 Tagen werden sie gelöscht. So lange steht darin auch noch, was in der App gelöscht wurde.
Von Hand geht es jederzeit:

```sh
./betrieb.sh sichern
sudo ls sicherungen
```

Auch der Schlüssel, mit dem sich der Server bei den Pushdiensten ausweist, liegt in der Datenbank und
damit in der Sicherung. Der Server erzeugt ihn beim ersten Start selbst. Ohne ihn müssten alle
Mitglieder Push noch einmal einschalten.

Sieh ab und zu nach, ob die letzte Sicherung frisch ist. Warum eine fehlt, steht in
`docker compose logs sicherung`.

Die Sicherungen liegen auf demselben Server. Kopiere sie regelmäßig auf einen anderen Rechner, sonst
sind sie bei einem Defekt mit weg. Sie enthalten E-Mail-Adressen, Termine und Beträge lesbar und
gehören deshalb an einen verschlüsselten Ort. Auch `.env` brauchst du dort, sie ist nicht Teil der
Sicherung.

## Wiederherstellen

```sh
./betrieb.sh wiederherstellen <SICHERUNG>
```

`<SICHERUNG>` ist der Name des Ordners, etwa `2030-01-31T00-00-00Z`. Der Befehl sichert erst den
jetzigen Stand und ersetzt ihn dann. Scheitert das, etwa an einer beschädigten Sicherung, bleibt der
jetzige Stand. Reißt dabei die Verbindung ab oder geht der Server aus, führe den Befehl noch einmal aus.

Auf einem neuen Server: richte ihn ein wie oben, aber ohne `start` und `einrichten`. Kopiere die
Sicherung stattdessen nach `sicherungen/<SICHERUNG>` und stelle sie wieder her. Behalte das Original,
denn auch kopierte Sicherungen werden nach 14 Tagen gelöscht.

Danach gilt der Stand von damals. Was später kam, fehlt, und was später beendet wurde, gilt wieder:
Seitdem abgemeldete Geräte sind wieder angemeldet, wer die Gruppe verlassen hat, ist wieder Mitglied,
und zurückgezogene Einladungslinks sind wieder offen. Melde solche Geräte noch einmal ab, zieh die Links
noch einmal zurück und bitte Ausgeschiedene, die Gruppe noch einmal zu verlassen.

## Proben

Bei jedem Pull Request stellt ein Test eine Sicherung in einer leeren Umgebung wieder her, und ein
zweiter spielt Start, Aktualisieren, Sichern und Wiederherstellen in Docker durch. Probe es trotzdem
einmal mit einer echten Sicherung auf einem anderen Rechner, bevor du sie brauchst.
