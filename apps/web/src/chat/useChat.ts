import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tagIso, verlaufTagText } from '@cdp/regeln/datum';
import { allesGelesen, leseZustand, ungelesene, useZustand } from '@/domain/store';
import type { MitgliedId, Nachricht } from '@cdp/regeln/typen';

export type Eintrag =
  | { typ: 'tag'; id: string; text: string }
  | { typ: 'neu'; id: string; text: string }
  /** `anfang`: beginnt einen neuen Block desselben Absenders. */
  | { typ: 'nachricht'; id: string; nachricht: Nachricht; anfang: boolean };

const minuten = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000;

export function useChat(ich: MitgliedId, nachrichten: Nachricht[]) {
  const { versteckt } = useZustand();
  const verlauf = useRef<HTMLDivElement>(null);
  const [aktiv, setAktiv] = useState<string>();
  const [antwortAuf, setAntwortAuf] = useState<Nachricht>();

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
  useEffect(() => {
    const el = verlauf.current!;
    const beobachter = new ResizeObserver(() => {
      hoehe.current = el.clientHeight;
      if (amEnde.current) el.scrollTop = el.scrollHeight;
    });
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);

  const eintraege: Eintrag[] = [];
  let vorher: Nachricht | undefined;
  for (const n of nachrichten) {
    if (versteckt[ich]?.includes(n.id)) continue;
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
