import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tagIso, verlaufTagText } from '@cdp/regeln/datum';
import { useZustand } from '@/domain/store';
import { letzteLuecke } from '@/server/verbindung';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import { markiereGelesen, setzeImChat, zeigeUngelesen } from './gelesen';
import { ladeAeltere, vergissAeltere, type Verlauf } from './nachrichten';
import { useUngesendete } from './postausgang';

export type Eintrag =
  | { typ: 'tag'; id: string; text: string }
  /** `weiterOben`: Die erste ungelesene Nachricht ist noch nicht geladen. */
  | { typ: 'neu'; id: string; text: string; weiterOben?: boolean }
  | {
      typ: 'nachricht';
      id: string;
      nachricht: Nachricht;
      /** Beginnt einen neuen Block desselben Absenders. */
      anfang: boolean;
      /** Fehlt, sobald der Server die Nachricht hat. */
      ungesendet?: 'unterwegs' | 'gescheitert';
    };

const minuten = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000;

/** `frisch`: Der Verlauf ist auf dem Stand des Servers, und das Laden ist weder nötig noch gescheitert. */
export function useChat(ich: MitgliedId, daten: Verlauf, frisch: boolean) {
  const { nachrichten, ungelesen } = daten;
  const { versteckt } = useZustand();
  const verlauf = useRef<HTMLDivElement>(null);
  const [aktiv, setAktiv] = useState<string>();
  const [antwortAuf, setAntwortAuf] = useState<Nachricht>();
  const ungesendete = useUngesendete(ich, nachrichten);

  /** Wo die Trennlinie steht. Sie bleibt auch nach dem Lesen, bis wieder etwas ungelesen ist. */
  const [neu, setNeu] = useState<{ ab: string; anzahl: number }>();
  const [aeltere, setAeltere] = useState<'laedt' | 'fehler'>();

  const amEnde = useRef(true);
  /** Die oberste sichtbare Nachricht. Sie bleibt an ihrem Platz, wenn sich darüber etwas ändert. */
  const anker = useRef<{ id: string; unten: number }>(undefined);
  const zurLinie = useRef(false);
  /** Wann zuletzt entschieden wurde, was davon neu ist. 0 bis zum ersten Mal nach dem Öffnen. */
  const geprueft = useRef(0);
  const gezeigt = useRef(ungelesen);
  const letzte = useRef<string>(undefined);

  const untenVon = (nachricht: Element) =>
    nachricht.getBoundingClientRect().bottom - verlauf.current!.getBoundingClientRect().top;

  const merkeStelle = () => {
    const el = verlauf.current;
    if (!el) return;
    amEnde.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    for (const n of el.querySelectorAll<HTMLElement>('[data-nachricht]')) {
      const unten = untenVon(n);
      if (unten <= 0) continue;
      anker.current = { id: n.dataset.nachricht!, unten };
      return;
    }
  };

  /** Gelesen ist alles, sobald man das Ende sieht. */
  const lies = () => {
    const bis = nachrichten.at(-1)?.id;
    if (geprueft.current && bis && ungelesen.anzahl && amEnde.current && !document.hidden)
      markiereGelesen(bis);
  };

  const ladeMehr = () => {
    setAeltere('laedt');
    ladeAeltere().then(
      () => setAeltere(undefined),
      () => setAeltere('fehler'),
    );
  };
  /** Schon bevor man oben ankommt, damit es beim Blättern keine Pause gibt. */
  const ladeBeiBedarf = () => {
    const el = verlauf.current;
    if (el && daten.aeltere && !aeltere && el.scrollTop < 1.5 * el.clientHeight) ladeMehr();
  };

  useLayoutEffect(() => {
    const el = verlauf.current;
    if (!el) return;

    if (frisch) {
      // Beim Öffnen und nach einer Unterbrechung ist alles Ungelesene verpasst. Sonst hat man es
      // gerade ankommen sehen, außer man war woanders.
      const verpasst = geprueft.current <= letzteLuecke() || !geprueft.current;
      const { ab, anzahl } = ungelesen;
      const weg = verpasst || document.hidden;
      if (ab && (weg || !amEnde.current) && (neu?.ab !== ab || neu.anzahl !== anzahl)) {
        zurLinie.current = weg && amEnde.current;
        // Danach läuft dieser Effekt noch einmal, dann mit der Linie.
        return setNeu({ ab, anzahl });
      }
      if (verpasst) setAeltere((a) => (a === 'fehler' ? undefined : a));
      if (!geprueft.current || gezeigt.current !== ungelesen) zeigeUngelesen(ungelesen);
      gezeigt.current = ungelesen;
      geprueft.current = performance.now();
    }

    const unterste = ungesendete.at(-1)?.nachricht ?? nachrichten.at(-1);
    const eigeneNeu = unterste?.von === ich && unterste.id !== letzte.current;
    letzte.current = unterste?.id;
    const linie = zurLinie.current ? el.querySelector('[data-neu]') : null;
    const fest =
      anker.current && el.querySelector(`[data-nachricht="${CSS.escape(anker.current.id)}"]`);
    if (linie)
      el.scrollTop += linie.getBoundingClientRect().top - el.getBoundingClientRect().top - 72;
    else if (amEnde.current || eigeneNeu) el.scrollTop = el.scrollHeight;
    else if (fest) {
      // Wer weiter oben liest, bleibt dort, egal ob davor oder danach etwas dazukommt.
      const versatz = untenVon(fest) - anker.current!.unten;
      if (versatz) el.scrollTop += versatz;
    }
    zurLinie.current = false;
    merkeStelle();
    lies();
    ladeBeiBedarf();
    // Nur wenn sich am Verlauf etwas ändert, nicht bei jedem Neuzeichnen.
  }, [daten, frisch, neu, ungesendete.map((u) => u.nachricht.id + u.gescheitert).join()]);

  // Mit Tastatur oder Hinweis wird der Verlauf niedriger. Wer unten war, bleibt unten.
  useEffect(() => {
    const el = verlauf.current!;
    const beobachter = new ResizeObserver(() => {
      if (amEnde.current) el.scrollTop = el.scrollHeight;
    });
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);

  useEffect(() => {
    document.addEventListener('visibilitychange', lies);
    return () => document.removeEventListener('visibilitychange', lies);
  });

  useEffect(() => {
    setzeImChat(true);
    return () => {
      setzeImChat(false);
      // Im Entwicklungsmodus hängt React die Seite sofort wieder ein.
      queueMicrotask(() => {
        if (!verlauf.current) vergissAeltere();
      });
    };
  }, []);

  const eintraege: Eintrag[] = [];
  let vorher: Nachricht | undefined;
  const neuText = neu?.anzahl === 1 ? '1 neue Nachricht' : `${neu?.anzahl} neue Nachrichten`;
  if (neu && daten.aeltere && !nachrichten.some((n) => n.id === neu.ab)) {
    const text = `${neuText}, sie beginnen weiter oben`;
    eintraege.push({ typ: 'neu', id: 'neu', text, weiterOben: true });
  }
  const reiheEin = (n: Nachricht, ungesendet?: 'unterwegs' | 'gescheitert') => {
    const tag = n.zeit.slice(0, 10);
    const neuerTag = vorher?.zeit.slice(0, 10) !== tag;
    if (neuerTag) eintraege.push({ typ: 'tag', id: `tag-${tag}`, text: verlaufTagText(tag) });
    if (n.id === neu?.ab) eintraege.push({ typ: 'neu', id: 'neu', text: neuText });
    const anfang =
      neuerTag ||
      n.id === neu?.ab ||
      vorher?.von !== n.von ||
      !!(vorher.terminId ?? vorher.ausgabeId ?? vorher.zahlungId) ||
      !!(n.terminId ?? n.ausgabeId ?? n.zahlungId) ||
      minuten(vorher.zeit, n.zeit) > 10;
    eintraege.push({ typ: 'nachricht', id: n.id, nachricht: n, anfang, ungesendet });
    vorher = n;
  };
  for (const n of nachrichten) if (!versteckt[ich]?.includes(n.id)) reiheEin(n);
  // Ungesendetes steht immer unten, auch wenn es älter ist als das, was andere geschrieben haben.
  for (const { nachricht: n, gescheitert } of ungesendete) {
    const zeit = vorher && vorher.zeit > n.zeit ? vorher.zeit : n.zeit;
    reiheEin({ ...n, zeit }, gescheitert ? 'gescheitert' : 'unterwegs');
  }

  return {
    ich,
    verlauf,
    beimScrollen: () => {
      merkeStelle();
      lies();
      ladeBeiBedarf();
    },
    /** Was über der ersten Nachricht steht, solange es davor noch ältere gibt. */
    aeltere: daten.aeltere && { stand: aeltere, lade: ladeMehr },
    eintraege,
    heute: tagIso(new Date()),
    aktiv,
    umschalten: (id: string) => setAktiv((a) => (a === id ? undefined : id)),
    schliessen: () => setAktiv(undefined),
    antwortAuf,
    setAntwortAuf,
    finde: (id?: string) => nachrichten.find((n) => n.id === id),
    springeZu: (id: string) =>
      verlauf.current
        ?.querySelector(`[data-nachricht="${id}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
  };
}

export type Chat = ReturnType<typeof useChat>;
