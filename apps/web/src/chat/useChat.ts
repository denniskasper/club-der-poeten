import { useRouterState } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tagIso, verlaufTagText } from '@cdp/regeln/datum';
import { letzteLuecke } from '@/server/verbindung';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import { markiereGelesen, setzeImChat, zeigeUngelesen } from './gelesen';
import { ladeAeltere, ladeBis, useZitierte, vergissAeltere, type Verlauf } from './nachrichten';
import { useUngesendete, zuletztGeschrieben } from './postausgang';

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
      /** Foto oder Aufnahme, solange sie nur auf diesem Gerät liegen. */
      datei?: Blob;
    };

const minuten = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000;

/** Scrollt so, dass über der Trennlinie noch etwas Gelesenes zu sehen ist. */
function zeigeLinie(verlauf: Element, linie: Element) {
  const abstand = linie.getBoundingClientRect().top - verlauf.getBoundingClientRect().top;
  verlauf.scrollTop += abstand - 72;
}

/** `frisch`: Der Verlauf ist auf dem Stand des Servers, und das Laden ist weder nötig noch gescheitert. */
export function useChat(ich: MitgliedId, daten: Verlauf, frisch: boolean) {
  const { nachrichten, ungelesen } = daten;
  const verlauf = useRef<HTMLDivElement>(null);
  const [aktiv, setAktiv] = useState<string>();
  const [antwortAuf, setAntwortAuf] = useState<string>();
  const [fehler, setFehler] = useState('');
  const [nimmtAuf, setNimmtAuf] = useState(false);
  /** Dorthin geht es, sobald die Nachricht im Verlauf steht. */
  const [ziel, setZiel] = useState<string>();
  const ungesendete = useUngesendete(ich, nachrichten);

  /** Wo die Trennlinie steht. Sie bleibt auch nach dem Lesen, bis wieder etwas ungelesen ist. */
  const [neu, setNeu] = useState<{ ab: string; anzahl: number }>();
  const [aeltere, setAeltere] = useState<'laedt' | 'fehler'>();

  const amEnde = useRef(true);
  /** Die oberste sichtbare Nachricht. Sie bleibt an ihrem Platz, wenn sich darüber etwas ändert. */
  const anker = useRef<{ id: string; unten: number; oben: number }>(undefined);
  const zurLinie = useRef(false);
  /** Wann zuletzt entschieden wurde, was davon neu ist. 0 bis zum ersten Mal nach dem Öffnen. */
  const geprueft = useRef(0);
  const gezeigt = useRef(ungelesen);
  /** Was davor geschrieben wurde, auch vor einem Neustart, ist beim Öffnen nicht neu. */
  const geschrieben = useRef(zuletztGeschrieben());
  /** Wie hoch der Verlauf zuletzt war. */
  const hoehe = useRef(0);
  /** Der laufende Sprung zu einem Zitat. */
  const sprung = useRef({ id: '', bis: 0 });
  const offen = useRef(true);

  const findeElement = (id: string) =>
    verlauf.current?.querySelector(`[data-nachricht="${CSS.escape(id)}"]`);
  const springtZu = () =>
    performance.now() < sprung.current.bis ? findeElement(sprung.current.id) : undefined;

  const untenVon = (nachricht: Element) =>
    nachricht.getBoundingClientRect().bottom - verlauf.current!.getBoundingClientRect().top;

  const merkeStelle = () => {
    const el = verlauf.current;
    if (!el) return;
    amEnde.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    for (const n of el.querySelectorAll<HTMLElement>('[data-nachricht]')) {
      const unten = untenVon(n);
      if (unten <= 0) continue;
      anker.current = { id: n.dataset.nachricht!, unten, oben: el.scrollTop };
      return;
    }
  };

  /** Gelesen ist alles, sobald man das Ende sieht. */
  const lies = () => {
    const bis = nachrichten.at(-1)?.id;
    if (geprueft.current && bis && ungelesen.anzahl && amEnde.current && !document.hidden)
      markiereGelesen(bis);
  };

  const liesJetzt = useRef(lies);
  liesJetzt.current = lies;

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

    const eigeneNeu = zuletztGeschrieben() !== geschrieben.current;
    geschrieben.current = zuletztGeschrieben();
    const linie = zurLinie.current ? el.querySelector('[data-neu]') : null;
    const fest = anker.current && findeElement(anker.current.id);
    if (linie || eigeneNeu) sprung.current.bis = 0;
    const sprungziel = springtZu();
    if (linie) zeigeLinie(el, linie);
    // Kommt während des Sprungs etwas dazu, geht es sofort ans Ziel. Sonst käme er woanders an.
    else if (sprungziel) sprungziel.scrollIntoView({ block: 'center' });
    else if (amEnde.current || eigeneNeu) el.scrollTop = el.scrollHeight;
    else if (fest) {
      // Wer weiter oben liest, bleibt dort, egal ob davor oder danach etwas dazukommt.
      // Hat man gerade gescrollt und das Ereignis dazu fehlt noch, zählt das mit.
      const { unten, oben } = anker.current!;
      const gescrollt = el.scrollTop - Math.min(oben, el.scrollHeight - el.clientHeight);
      const versatz = untenVon(fest) + gescrollt - unten;
      if (versatz) el.scrollTop += versatz;
    }
    zurLinie.current = false;
    merkeStelle();
    lies();
    ladeBeiBedarf();
    // Nur wenn sich am Verlauf etwas ändert, nicht bei jedem Neuzeichnen.
  }, [daten, frisch, neu, ungesendete.map((u) => u.nachricht.id + u.gescheitert).join()]);

  useEffect(() => {
    document.addEventListener('visibilitychange', lies);
    return () => document.removeEventListener('visibilitychange', lies);
  });

  // Jemand hat eine Push-Nachricht angetippt, während der Chat schon offen ist. Dann geht es zum
  // Neuen, egal wo er gerade steht. Beim Öffnen beginnt er ohnehin dort.
  const angetippt = useRouterState({ select: (s) => s.location.hash });
  const zuletztAngetippt = useRef(angetippt);
  useEffect(() => {
    if (zuletztAngetippt.current === angetippt) return;
    zuletztAngetippt.current = angetippt;
    const el = verlauf.current;
    if (!angetippt || !el) return;
    sprung.current.bis = 0;
    const linie = ungelesen.anzahl ? el.querySelector('[data-neu]') : null;
    if (linie) zeigeLinie(el, linie);
    else el.scrollTop = el.scrollHeight;
    merkeStelle();
    lies();
  }, [angetippt]);

  useEffect(() => {
    setzeImChat(true);
    offen.current = true;
    return () => {
      setzeImChat(false);
      offen.current = false;
      // Im Entwicklungsmodus hängt React die Seite sofort wieder ein.
      queueMicrotask(() => {
        if (!verlauf.current) vergissAeltere();
      });
    };
  }, []);

  // Mit Tastatur, Navigation oder Hinweis wird der Verlauf niedriger. Wer unten war, bleibt unten.
  useEffect(() => {
    const el = verlauf.current!;
    const beobachter = new ResizeObserver(() => {
      // Vielleicht ist man gerade erst dort angekommen, und das Scroll-Ereignis fehlt noch.
      const warAmEnde = el.scrollHeight - el.scrollTop - hoehe.current < 80;
      hoehe.current = el.clientHeight;
      // Beim Sprung zu einem Zitat schließt sich die Tastatur. Das darf ihn nicht abbrechen.
      if ((amEnde.current || warAmEnde) && !springtZu()) el.scrollTop = el.scrollHeight;
      merkeStelle();
      liesJetzt.current();
    });
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);

  useEffect(() => {
    const el = ziel && findeElement(ziel);
    if (!el) return;
    setZiel(undefined);
    sprung.current = { id: ziel, bis: performance.now() + 1000 };
    // Weite Wege dauerten so lange, dass unterwegs etwas dazukäme und der Sprung woanders endete.
    const hoch = verlauf.current!.clientHeight;
    const weit = Math.abs(untenVon(el)) > 5 * hoch;
    const ruhig = weit || matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Mit Tastatur und Screenreader geht es dort weiter.
    el.querySelector<HTMLElement>('[aria-haspopup]')?.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center', behavior: ruhig ? 'auto' : 'smooth' });
  }, [ziel, nachrichten]);

  /** Sagt im Chat Bescheid, wenn der Server nicht erreichbar war oder abgelehnt hat. */
  const versuche = (aktion: Promise<unknown>) => {
    setFehler('');
    aktion.catch(() => setFehler('Das hat nicht geklappt. Versuche es gleich noch einmal.'));
  };
  const finde = (id?: string) => nachrichten.find((n) => n.id === id);
  const beantwortete = finde(antwortAuf);
  // Kam sehr viel dazu, steht sie vielleicht nicht mehr im geladenen Verlauf.
  const nachgeladen = useZitierte(antwortAuf, !beantwortete);

  const eintraege: Eintrag[] = [];
  let vorher: Nachricht | undefined;
  const neuText = neu?.anzahl === 1 ? '1 neue Nachricht' : `${neu?.anzahl} neue Nachrichten`;
  if (neu && daten.aeltere && !nachrichten.some((n) => n.id === neu.ab)) {
    const text = `${neuText}, sie beginnen weiter oben`;
    eintraege.push({ typ: 'neu', id: 'neu', text, weiterOben: true });
  }
  /** Ist die erste neue für dieses Mitglied gelöscht, steht die Linie vor der nächsten. */
  let linieFehlt = false;
  const reiheEin = (n: Nachricht, ungesendet?: 'unterwegs' | 'gescheitert', datei?: Blob) => {
    const tag = n.zeit.slice(0, 10);
    const neuerTag = vorher?.zeit.slice(0, 10) !== tag;
    if (neuerTag) eintraege.push({ typ: 'tag', id: `tag-${tag}`, text: verlaufTagText(tag) });
    const neuAb = linieFehlt;
    linieFehlt = false;
    if (neuAb) eintraege.push({ typ: 'neu', id: 'neu', text: neuText });
    const anfang =
      neuerTag ||
      neuAb ||
      vorher?.von !== n.von ||
      !!(vorher.terminId ?? vorher.ausgabeId ?? vorher.zahlungId) ||
      !!(n.terminId ?? n.ausgabeId ?? n.zahlungId) ||
      minuten(vorher.zeit, n.zeit) > 10;
    eintraege.push({ typ: 'nachricht', id: n.id, nachricht: n, anfang, ungesendet, datei });
    vorher = n;
  };
  for (const n of nachrichten) {
    if (n.id === neu?.ab) linieFehlt = true;
    if (!n.versteckt) reiheEin(n);
  }
  linieFehlt = false;
  // Ungesendetes steht immer unten, auch wenn es älter ist als das, was andere geschrieben haben.
  for (const { nachricht: n, gescheitert, foto, ton } of ungesendete) {
    const zeit = vorher && vorher.zeit > n.zeit ? vorher.zeit : n.zeit;
    reiheEin({ ...n, zeit }, gescheitert ? 'gescheitert' : 'unterwegs', (foto ?? ton)?.blob);
  }

  return {
    ich,
    verlauf,
    beimScrollen: () => {
      // Hat sich die Höhe gerade geändert, ist niemand weggescrollt.
      if (verlauf.current?.clientHeight !== hoehe.current) return;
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
    /** Immer auf dem neuesten Stand, auch wenn sie inzwischen jemand gelöscht hat. */
    antwortAuf: beantwortete ?? nachgeladen,
    setAntwortAuf,
    /** Das Mikrofon ist an. Solange spielt nichts ab, sonst wäre es mit auf der Aufnahme. */
    nimmtAuf,
    setNimmtAuf,
    fehler,
    versuche,
    vergissFehler: () => setFehler(''),
    finde,
    springeZu: (id: string) => {
      setZiel(id);
      if (finde(id)) return;
      const geladen = ladeBis(id, () => offen.current);
      versuche(geladen);
      // Sonst spränge der Chat irgendwann später von selbst.
      geladen.catch(() => setZiel(undefined));
    },
  };
}

export type Chat = ReturnType<typeof useChat>;
