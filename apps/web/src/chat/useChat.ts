import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tagIso, verlaufTagText } from '@cdp/regeln/datum';
import { allesGelesen, leseZustand, ungelesene } from '@/domain/store';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';
import { ladeVerlauf } from './nachrichten';

export type Eintrag =
  | { typ: 'tag'; id: string; text: string }
  | { typ: 'neu'; id: string; text: string }
  /** `anfang`: beginnt einen neuen Block desselben Absenders. */
  | { typ: 'nachricht'; id: string; nachricht: Nachricht; anfang: boolean };

const minuten = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000;

export function useChat(ich: MitgliedId, nachrichten: Nachricht[]) {
  const verlauf = useRef<HTMLDivElement>(null);
  const [aktiv, setAktiv] = useState<string>();
  const [antwortAuf, setAntwortAuf] = useState<string>();
  const [fehler, setFehler] = useState('');
  const [nimmtAuf, setNimmtAuf] = useState(false);
  /** Dorthin geht es, sobald die Nachricht im Verlauf steht. */
  const [ziel, setZiel] = useState<string>();

  // Die Trennlinie bleibt stehen, obwohl beim Öffnen alles als gelesen gilt.
  const [neu] = useState(() => {
    const liste = ungelesene(leseZustand(), ich);
    return { ab: liste[0]?.id, anzahl: liste.length };
  });
  useEffect(() => allesGelesen(ich), [ich]);

  const anfangsLaenge = useRef(nachrichten.length);
  const amEnde = useRef(true);
  useLayoutEffect(() => {
    const el = verlauf.current;
    if (!el) return;
    // Wer weiter oben liest, bleibt dort, wenn jemand anderes schreibt.
    if (!amEnde.current && nachrichten.at(-1)?.von !== ich) return;
    const linie =
      nachrichten.length === anfangsLaenge.current
        ? el.querySelector<HTMLElement>('[data-neu]')
        : null;
    const oben = linie
      ? linie.getBoundingClientRect().top - el.getBoundingClientRect().top - 72
      : el.scrollHeight;
    el.scrollTop += oben;
    // Nur wenn etwas dazukommt, nicht bei jedem Neuzeichnen.
  }, [nachrichten.length]);

  // Mit Tastatur oder Navigation wird der Verlauf niedriger. Wer unten war, bleibt unten.
  const hoehe = useRef(0);
  const springt = useRef(0);
  useEffect(() => {
    const el = verlauf.current!;
    const beobachter = new ResizeObserver(() => {
      hoehe.current = el.clientHeight;
      // Beim Sprung zu einem Zitat schließt sich die Tastatur. Das darf ihn nicht abbrechen.
      if (amEnde.current && performance.now() > springt.current) el.scrollTop = el.scrollHeight;
    });
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);

  // Eine Reaktion unter der letzten Nachricht soll nicht unter dem Rand verschwinden.
  const vorige = useRef(nachrichten);
  useLayoutEffect(() => {
    const el = verlauf.current;
    const gleichViele = vorige.current.length === nachrichten.length;
    if (el && vorige.current !== nachrichten && gleichViele && amEnde.current)
      el.scrollTop = el.scrollHeight;
    vorige.current = nachrichten;
  }, [nachrichten]);

  useEffect(() => {
    const el = ziel && verlauf.current?.querySelector(`[data-nachricht="${ziel}"]`);
    if (!el) return;
    setZiel(undefined);
    springt.current = performance.now() + 1000;
    const ruhig = matchMedia('(prefers-reduced-motion: reduce)').matches;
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

  const eintraege: Eintrag[] = [];
  let vorher: Nachricht | undefined;
  for (const n of nachrichten) {
    if (n.versteckt) continue;
    const tag = n.zeit.slice(0, 10);
    const neuerTag = vorher?.zeit.slice(0, 10) !== tag;
    if (neuerTag) eintraege.push({ typ: 'tag', id: `tag-${tag}`, text: verlaufTagText(tag) });
    if (n.id === neu.ab) {
      const text = neu.anzahl === 1 ? '1 neue Nachricht' : `${neu.anzahl} neue Nachrichten`;
      eintraege.push({ typ: 'neu', id: 'neu', text });
    }
    const anfang =
      neuerTag ||
      n.id === neu.ab ||
      vorher?.von !== n.von ||
      !!(vorher.terminId ?? vorher.ausgabeId ?? vorher.zahlungId) ||
      !!(n.terminId ?? n.ausgabeId ?? n.zahlungId) ||
      minuten(vorher.zeit, n.zeit) > 10;
    eintraege.push({ typ: 'nachricht', id: n.id, nachricht: n, anfang });
    vorher = n;
  }

  return {
    ich,
    verlauf,
    beimScrollen: () => {
      const el = verlauf.current;
      // Hat sich die Höhe gerade geändert, ist niemand weggescrollt.
      if (el?.clientHeight === hoehe.current)
        amEnde.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    },
    eintraege,
    heute: tagIso(new Date()),
    aktiv,
    umschalten: (id: string) => setAktiv((a) => (a === id ? undefined : id)),
    schliessen: () => setAktiv(undefined),
    /** Immer auf dem neuesten Stand, auch wenn sie inzwischen jemand gelöscht hat. */
    antwortAuf: finde(antwortAuf),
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
      const geladen = ladeVerlauf();
      versuche(geladen);
      // Sonst spränge der Chat irgendwann später von selbst.
      geladen.catch(() => setZiel(undefined));
    },
  };
}

export type Chat = ReturnType<typeof useChat>;
