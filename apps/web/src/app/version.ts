import { nichtAufbewahrt } from '@/chat/postausgang';
import { sendetGerade } from '@/server/anfrage';

const FELDER = 'textarea, input:not([type=checkbox], [type=radio], [type=hidden])';

/** Ob beim Neuladen etwas verloren ginge. `form.verlauf` und `data-entwurf` wie in `styles.css`. */
const etwasOffen = () =>
  sendetGerade() ||
  nichtAufbewahrt() ||
  !!document.querySelector('form.verlauf, [data-entwurf]') ||
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FELDER)].some(
    (feld) => !feld.readOnly && feld.value !== '',
  ) ||
  [...document.querySelectorAll('audio')].some((ton) => !ton.paused);

/**
 * Hält die App aktuell. Der Browser holt eine neue Version im Hintergrund, und die Seite lädt dafür
 * neu, wenn es niemanden stört: beim Verlassen der App oder beim Wechsel der Seite, aber nie,
 * solange etwas offen ist. Die zurückgegebene Funktion meldet einen Wechsel der Seite.
 */
export function starteVersionswechsel(): () => void {
  if (!('serviceWorker' in navigator)) return () => {};
  const { serviceWorker } = navigator;
  let veraltet = false;
  // Beim allerersten Mal übernimmt der Service Worker eine Seite, die schon aktuell ist. Das kann
  // geschehen, bevor `getRegistration` antwortet, deshalb steht es von Anfang an fest.
  let ersterFehlt = !serviceWorker.controller;

  const ladeWennFrei = () => {
    if (veraltet && !etwasOffen()) location.reload();
  };
  serviceWorker.addEventListener('controllerchange', () => {
    veraltet = !ersterFehlt;
    ersterFehlt = false;
    if (document.hidden) ladeWennFrei();
  });

  // Ohne Netz oder ohne Erlaubnis bleibt alles, wie es ist.
  const registriert = serviceWorker
    .getRegistration()
    .then((bisher) => {
      // Nach einem erzwungenen Neuladen fehlt nur `controller`, einen fertigen Service Worker gibt es
      // dann schon. Einer, der noch startet, steht auch in `active`, übernimmt die Seite aber erst.
      if (!serviceWorker.controller && bisher?.active?.state === 'activated') ersterFehlt = false;
      return serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    })
    .catch(() => undefined);
  const suche = () => void registriert.then((dienst) => dienst?.update()).catch(() => {});
  // Auf dem Startbildschirm bleibt die App oft tagelang offen, ohne neu zu laden.
  setInterval(suche, 3_600_000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) ladeWennFrei();
    else suche();
  });
  return ladeWennFrei;
}
