#!/usr/bin/env bash
# Bedient die App auf dem eigenen Server. Die Anleitung steht in docs/betrieb.md.
set -euo pipefail
cd "$(dirname "$0")"

hilfe() {
  cat <<'TEXT'
./betrieb.sh start                       baut, sichert den bisherigen Stand und startet alles
./betrieb.sh aktualisieren               holt die neueste Fassung und startet sie wie oben
./betrieb.sh einrichten --name <NAME> --email <E-MAIL>
                                         legt das erste Mitglied an
./betrieb.sh sichern                     sichert Datenbank und Dateien
./betrieb.sh wiederherstellen <SICHERUNG>
                                         sichert, was da ist, und ersetzt es durch die Sicherung
TEXT
}

skript() { docker compose run --rm -T sicherung "$@"; }

# Hält alles an, was schreibt, und führt die Schritte aus. Scheitert einer oder bricht jemand ab,
# läuft die bisherige Fassung weiter: Ihre Container gibt es dann noch.
bei_stillstand() {
  docker compose up --detach --wait db
  trap laufe_weiter EXIT
  docker compose stop server sicherung
  "$@"
  trap - EXIT
}

laufe_weiter() {
  # Ist das Terminal weg, scheitert schon die Ausgabe.
  echo 'Gescheitert. Der bisherige Stand läuft weiter, falls es einen gab.' >&2 || true
  docker compose start server sicherung || true
}

ersetze() { skript sichern && skript wiederherstellen "$1"; }

# Migrationen führt der Server beim Start aus. Vorher steht er still, damit in der Sicherung nichts fehlt.
start() {
  docker compose build
  bei_stillstand skript sichern
  docker compose up --detach --wait
}

case ${1:-} in
  start) start ;;
  aktualisieren)
    git pull --ff-only
    docker compose pull db
    docker compose build --pull
    # Ab hier gilt die neue Fassung dieses Skripts.
    exec ./betrieb.sh start
    ;;
  einrichten)
    shift
    docker compose exec -T server node src/einrichten.ts "$@"
    ;;
  sichern) skript sichern ;;
  wiederherstellen)
    [ $# -eq 2 ] || { hilfe >&2; exit 1; }
    docker compose build
    bei_stillstand ersetze "$2"
    docker compose up --detach --wait
    ;;
  *)
    hilfe >&2
    exit 1
    ;;
esac
