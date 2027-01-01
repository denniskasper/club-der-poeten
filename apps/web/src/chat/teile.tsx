import { ArrowUp, Camera, Copy, ImagePlus, Mic, Reply, Trash2, X } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import { TEXT_HOECHSTENS } from '@cdp/regeln/schnittstelle';
import { IM_CHAT } from '@/app/bereiche';
import { mitglied } from '@/domain/mitglieder';
import type { Nachricht } from '@cdp/regeln/typen';
import { FOTO_FEHLER, verkleinere, type Bilddatei } from '@/foto';
import { Vorschau } from './Foto';
import {
  EMOJIS,
  loescheFuerAlle,
  loescheFuerMich,
  reagiere,
  sendeNachricht,
  useZitierte,
} from './nachrichten';
import { Aufnahmeleiste, halteAlleAn } from './Sprache';
import { useAufnahme } from './useAufnahme';
import type { Chat } from './useChat';

export const kurzfassung = (n: Nachricht) =>
  n.geloescht
    ? 'Gelöschte Nachricht'
    : n.unlesbar
      ? 'Nicht lesbare Nachricht'
      : (n.text ?? (n.foto ? 'Foto' : n.sprache ? 'Sprachnachricht' : 'Termin'));

/** Verschwindet der Knopf mit dem Fokus, geht es an seiner Nachricht weiter. */
const fokussiereNachricht = (knopf: Element) =>
  knopf
    .closest('[data-nachricht]')
    ?.querySelector<HTMLElement>('[aria-haspopup]')
    ?.focus({ preventScroll: true });

/** Schwebt über dem Verlauf, damit sich beim Öffnen nichts verschiebt. */
export function Aktionen({ chat, n, className }: { chat: Chat; n: Nachricht; className: string }) {
  return chat.aktiv === n.id ? <Auswahl chat={chat} n={n} className={className} /> : null;
}

function Auswahl({ chat, n, className }: { chat: Chat; n: Nachricht; className: string }) {
  const menue = useRef<HTMLDivElement>(null);
  const { verlauf, schliessen } = chat;
  const [loeschen, setLoeschen] = useState(false);
  const [kopiert, setKopiert] = useState<'ja' | 'fehler'>();

  // Unter die Nachricht, sonst darüber, sonst an den unteren Rand des sichtbaren Verlaufs.
  useLayoutEffect(() => {
    const el = menue.current;
    const nachricht = el?.offsetParent?.getBoundingClientRect();
    const sichtbar = verlauf.current?.getBoundingClientRect();
    if (!el || !nachricht || !sichtbar) return;
    const abstand = 6;
    const hoehe = el.offsetHeight;
    let oben = nachricht.bottom + abstand;
    if (oben + hoehe > sichtbar.bottom - abstand) oben = nachricht.top - hoehe - abstand;
    if (oben < sichtbar.top + abstand) oben = sichtbar.bottom - hoehe - abstand;
    el.style.top = `${oben - nachricht.top}px`;
  }, [verlauf, loeschen]);

  // Tastatur und Screenreader arbeiten im Menü weiter, auch wenn darin der Knopf verschwindet.
  useEffect(() => menue.current?.focus({ preventScroll: true }), [loeschen]);

  /** Schließt und gibt den Fokus zurück, normalerweise an die Nachricht. */
  const schliesse = (danach?: HTMLElement | null) => {
    const el = menue.current;
    if (el?.contains(document.activeElement)) {
      if (danach) danach.focus({ preventScroll: true });
      else fokussiereNachricht(el);
    }
    schliessen();
  };

  useEffect(() => {
    const tippen = (e: PointerEvent) => {
      const ziel = e.target as Element;
      // Die Nachricht selbst schaltet beim Klick um.
      if (!menue.current?.contains(ziel) && !ziel.closest('[aria-expanded="true"]')) schliessen();
    };
    const taste = (e: KeyboardEvent) => e.key === 'Escape' && schliesse();
    document.addEventListener('pointerdown', tippen);
    document.addEventListener('keydown', taste);
    return () => {
      document.removeEventListener('pointerdown', tippen);
      document.removeEventListener('keydown', taste);
    };
  });

  useEffect(() => {
    if (kopiert !== 'ja') return;
    const t = setTimeout(schliesse, 800);
    return () => clearTimeout(t);
    // Nur nach dem Kopieren, nicht bei jedem Neuzeichnen des Verlaufs.
  }, [kopiert]);

  const meine = (e: string) => !!n.reaktionen[e]?.includes(chat.ich);
  const zeile =
    'flex h-11 w-full items-center gap-3 px-4 text-left hover:bg-tint/8 focus-visible:-outline-offset-2 active:bg-tint/8';
  const entferne = (weg: Promise<void>, danach?: HTMLElement | null) => {
    chat.versuche(weg);
    if (chat.antwortAuf?.id === n.id) chat.setAntwortAuf(undefined);
    schliesse(danach);
  };

  return (
    <div
      ref={menue}
      role="dialog"
      aria-label={`Nachricht von ${mitglied(n.von).name}`}
      tabIndex={-1}
      className={`absolute top-0 z-10 w-max overflow-hidden outline-none ${className}`}
      onBlur={(e) => {
        const neu = e.relatedTarget;
        // Die Nachricht selbst schaltet beim Klick um.
        if (neu && !menue.current?.contains(neu) && !neu.matches('[aria-expanded="true"]'))
          schliessen();
      }}
    >
      {loeschen ? (
        <div className="py-1.5" role="group" aria-label="Nachricht löschen">
          <p className="px-4 py-2 font-semibold">Nachricht löschen?</p>
          {n.von === chat.ich && !n.geloescht && (
            <button className={zeile} onClick={() => entferne(loescheFuerAlle(n.id))}>
              Für alle löschen
            </button>
          )}
          <button
            className={zeile}
            onClick={() => entferne(loescheFuerMich(n.id), verlauf.current)}
          >
            Nur für mich löschen
          </button>
          <button className={`${zeile} text-soft`} onClick={() => schliesse()}>
            Abbrechen
          </button>
        </div>
      ) : (
        <>
          {!n.geloescht && (
            <div className="flex border-b border-line px-2 py-1">
              {EMOJIS.map((e) => (
                <button
                  key={e}
                  className="grid h-11 w-10 place-items-center rounded-full text-xl focus-visible:-outline-offset-2 active:scale-90 aria-pressed:bg-eigene"
                  aria-label={`Mit ${e} reagieren`}
                  aria-pressed={meine(e)}
                  onClick={() => {
                    chat.versuche(reagiere(chat.ich, n.id, e, !meine(e)));
                    schliesse();
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
          )}
          <div className="py-1.5">
            {!n.geloescht && (
              <button
                className={zeile}
                onClick={() => {
                  chat.setAntwortAuf(n.id);
                  schliesse(document.querySelector<HTMLElement>('[data-textfeld]'));
                }}
              >
                <Reply size={18} /> Antworten
              </button>
            )}
            {n.text && (
              <button
                className={zeile}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(n.text!);
                    setKopiert('ja');
                  } catch {
                    setKopiert('fehler');
                  }
                }}
              >
                <Copy size={18} />
                <span aria-live="polite">
                  {kopiert === 'ja'
                    ? 'Kopiert'
                    : kopiert === 'fehler'
                      ? 'Kopieren nicht erlaubt'
                      : 'Text kopieren'}
                </span>
              </button>
            )}
            <button className={zeile} onClick={() => setLoeschen(true)}>
              <Trash2 size={18} /> Löschen
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function Reaktionen({
  chat,
  n,
  className = '',
  knopf,
  eigene,
}: {
  chat: Chat;
  n: Nachricht;
  className?: string;
  knopf: string;
  eigene: string;
}) {
  const liste = Object.entries(n.reaktionen);
  if (!liste.length) return null;
  return (
    <div className={`flex flex-wrap gap-1 ${className}`}>
      {liste.map(([e, wer]) => (
        <button
          key={e}
          className={`relative flex items-center gap-1 text-[13px] tabular-nums after:absolute after:-inset-2 ${knopf} ${wer.includes(chat.ich) ? eigene : ''}`}
          aria-pressed={wer.includes(chat.ich)}
          aria-label={`${e} von ${wer.map((id) => mitglied(id).name).join(', ')}`}
          title={wer.map((id) => mitglied(id).name).join(', ')}
          onClick={(klick) => {
            const meine = wer.includes(chat.ich);
            if (meine && wer.length === 1) fokussiereNachricht(klick.currentTarget);
            chat.versuche(reagiere(chat.ich, n.id, e, !meine));
          }}
        >
          <span>{e}</span>
          <span>{wer.length}</span>
        </button>
      ))}
    </div>
  );
}

export function Zitat({ chat, n, className }: { chat: Chat; n: Nachricht; className: string }) {
  const imVerlauf = chat.finde(n.antwortAuf);
  const zitierte = useZitierte(n.antwortAuf, !imVerlauf);
  const id = n.antwortAuf;
  if (!id) return null;
  const original = imVerlauf ?? zitierte;
  const von = original ? mitglied(original.von).name : 'Frühere Nachricht';
  const text = original ? kurzfassung(original) : '…';
  const inhalt = (
    <>
      <span className="block font-semibold">{von}</span>
      <span className="block truncate">{text}</span>
    </>
  );
  // Was dieses Mitglied für sich gelöscht hat, steht nicht mehr im Verlauf.
  if (original?.versteckt) return <div className={className}>{inhalt}</div>;
  return (
    <button
      className={`block w-full min-w-0 text-left ${className}`}
      aria-label={`Antwort auf ${von}: ${text}`}
      onClick={() => chat.springeZu(id)}
    >
      {inhalt}
    </button>
  );
}

export function Eingabe({
  chat,
  className,
  feld,
  knopf,
  senden,
  sendenInhalt = <ArrowUp size={20} />,
}: {
  chat: Chat;
  className: string;
  feld: string;
  knopf: string;
  senden: string;
  sendenInhalt?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [foto, setFoto] = useState<Bilddatei>();
  /** Auf dem Weg zur Vorschau: Kamera oder Auswahl ist offen, oder das Foto wird noch verkleinert. */
  const [fotoKommt, setFotoKommt] = useState<'auswahl' | 'verkleinern'>();
  const verkleinert = fotoKommt === 'verkleinern';
  const [fehler, setFehler] = useState('');
  const datei = useRef<HTMLInputElement>(null);
  const kamera = useRef<HTMLInputElement>(null);
  const textfeld = useRef<HTMLTextAreaElement>(null);
  const bereit = !!text.trim() || !!foto;
  const aufnahme = useAufnahme();
  const [sendetAufnahme, setSendetAufnahme] = useState(false);
  const mikrofon = useRef<HTMLButtonElement>(null);
  const nimmtAuf = !!aufnahme.stand;
  const nahmAuf = useRef(false);
  useEffect(() => {
    // Die Aufnahmeleiste ist gerade verschwunden, vielleicht mit dem Fokus.
    if (nahmAuf.current && !nimmtAuf && document.activeElement === document.body)
      mikrofon.current?.focus({ preventScroll: true });
    nahmAuf.current = nimmtAuf;
  }, [nimmtAuf]);
  const mikrofonAn = nimmtAuf && !aufnahme.stand?.ende;
  const { setNimmtAuf } = chat;
  useEffect(() => {
    // Während der Frage nach dem Mikrofon ließ sich noch etwas abspielen.
    if (mikrofonAn) halteAlleAn();
    setNimmtAuf(mikrofonAn);
  }, [mikrofonAn, setNimmtAuf]);
  const hinweis = fehler || aufnahme.fehler || chat.fehler;

  const [laeuft, setLaeuft] = useState(false);
  const fotoLaeuft = laeuft && !!foto;
  /** Was zuletzt nicht ankam. Vielleicht fehlte nur die Antwort, dann hat der Server es schon. */
  const gescheitert = useRef<{
    id: string;
    text: string;
    foto?: Bilddatei;
    antwortAuf?: string;
  }>(undefined);

  async function abschicken() {
    if (!bereit || laeuft || verkleinert) return;
    const neu = text.trim();
    const antwortAuf = chat.antwortAuf?.id;
    const alt = gescheitert.current;
    const dasselbe = alt?.text === neu && alt.foto === foto && alt.antwortAuf === antwortAuf;
    const id = dasselbe ? alt.id : crypto.randomUUID();
    setLaeuft(true);
    setFehler('');
    aufnahme.vergissFehler();
    chat.vergissFehler();
    setText('');
    chat.setAntwortAuf(undefined);
    textfeld.current?.focus();
    try {
      await sendeNachricht(chat.ich, id, { text: neu, foto, antwortAuf });
      gescheitert.current = undefined;
      setFoto((f) => (f === foto ? undefined : f));
    } catch {
      gescheitert.current = { id, text: neu, foto, antwortAuf };
      chat.setAntwortAuf((a) => a ?? antwortAuf);
      // Inzwischen Getipptes bleibt darunter stehen.
      setText((t) => [neu, t].filter(Boolean).join('\n'));
      const was = foto ? 'Das Foto' : 'Die Nachricht';
      setFehler(`${was} wurde nicht gesendet. Versuche es gleich noch einmal.`);
    } finally {
      setLaeuft(false);
    }
  }

  async function sendeAufnahme() {
    if (sendetAufnahme) return;
    const antwortAuf = chat.antwortAuf?.id;
    setSendetAufnahme(true);
    setFehler('');
    chat.vergissFehler();
    try {
      const fertig = await aufnahme.beende();
      if (!fertig) return;
      await sendeNachricht(chat.ich, fertig.id, { ton: fertig.ton, antwortAuf });
      aufnahme.verwirf();
      chat.setAntwortAuf((a) => (a === antwortAuf ? undefined : a));
    } catch {
      setFehler('Die Sprachnachricht wurde nicht gesendet. Versuche es gleich noch einmal.');
    } finally {
      setSendetAufnahme(false);
    }
  }

  function oeffne(auswahl: HTMLInputElement) {
    setFotoKommt('auswahl');
    auswahl.oncancel = () => setFotoKommt(undefined);
    auswahl.click();
  }

  async function uebernimm(e: ChangeEvent<HTMLInputElement>) {
    const gewaehlt = e.target.files?.[0];
    e.target.value = '';
    if (!gewaehlt) return setFotoKommt(undefined);
    setFotoKommt('verkleinern');
    try {
      setFoto(await verkleinere(gewaehlt));
      setFehler('');
      // Mit Tastatur geht es beim Text weiter. Am Handy verdeckte sie sonst die Vorschau.
      if (matchMedia('(pointer: fine)').matches) textfeld.current?.focus();
    } catch {
      setFehler(FOTO_FEHLER);
    } finally {
      setFotoKommt(undefined);
    }
  }

  return (
    <form
      className={className}
      data-entwurf={bereit || !!fotoKommt || !!chat.antwortAuf || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void abschicken();
      }}
    >
      {chat.antwortAuf && (
        <div className="flex items-center gap-2 pb-2 text-sm">
          <p className="min-w-0 flex-1 truncate">
            <span className="font-semibold">Antwort an {mitglied(chat.antwortAuf.von).name}: </span>
            <span className="text-soft">{kurzfassung(chat.antwortAuf)}</span>
          </p>
          <button
            type="button"
            className="grid size-9 place-items-center"
            aria-label="Antwort verwerfen"
            onClick={() => {
              chat.setAntwortAuf(undefined);
              textfeld.current?.focus();
            }}
          >
            <X size={18} />
          </button>
        </div>
      )}
      {foto && (
        <Vorschau
          foto={foto}
          sendet={laeuft}
          entferne={() => {
            setFoto(undefined);
            textfeld.current?.focus();
          }}
        />
      )}
      {hinweis && (
        <p role="alert" className="pb-2 text-sm">
          {hinweis}
        </p>
      )}
      {aufnahme.stand && (
        <Aufnahmeleiste
          stand={aufnahme.stand}
          sendet={sendetAufnahme}
          verwirf={() => {
            setFehler('');
            aufnahme.verwirf();
          }}
          sende={sendeAufnahme}
          feld={feld}
          senden={senden}
        />
      )}
      <div className={`relative flex items-end gap-2 ${aufnahme.stand ? 'hidden' : ''}`}>
        {/* Am Handy liegen die Knöpfe im Textfeld und machen beim Schreiben Platz. */}
        {IM_CHAT.fotos && (
          <div
            className={`flex shrink-0 pointer-coarse:absolute pointer-coarse:right-14 pointer-coarse:bottom-0 pointer-coarse:transition-opacity pointer-coarse:duration-150 ${text ? 'pointer-coarse:invisible pointer-coarse:opacity-0' : ''}`}
          >
            <button
              type="button"
              className={`grid size-11 shrink-0 place-items-center pointer-fine:hidden ${knopf}`}
              aria-label="Foto aufnehmen"
              disabled={laeuft || verkleinert}
              onClick={() => oeffne(kamera.current!)}
            >
              <Camera size={22} />
            </button>
            <button
              type="button"
              className={`grid size-11 shrink-0 place-items-center ${knopf}`}
              aria-label="Foto auswählen"
              disabled={laeuft || verkleinert}
              onClick={() => oeffne(datei.current!)}
            >
              <ImagePlus size={22} />
            </button>
          </div>
        )}
        {/* Mit `capture` öffnet das Handy direkt die Kamera, ohne nur die Fotoauswahl. */}
        <input
          ref={kamera}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={uebernimm}
        />
        <input ref={datei} type="file" accept="image/*" hidden onChange={uebernimm} />
        <textarea
          ref={textfeld}
          data-textfeld
          rows={1}
          value={text}
          maxLength={TEXT_HOECHSTENS}
          placeholder="Nachricht"
          aria-label="Nachricht"
          className={`field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 resize-none text-base outline-none placeholder:text-soft ${feld} ${text || !IM_CHAT.fotos ? '' : 'pointer-coarse:pr-24'}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Am Handy macht Enter eine neue Zeile, gesendet wird mit dem Knopf.
            const tastatur = matchMedia('(pointer: fine)').matches;
            if (e.key === 'Enter' && !e.shiftKey && tastatur && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void abschicken();
            }
          }}
        />
        {/* Ohne Text gibt es nichts zu senden, dann nimmt derselbe Platz auf. */}
        {bereit || verkleinert || !IM_CHAT.sprache ? (
          <button
            key="senden"
            type="submit"
            aria-label="Senden"
            disabled={!bereit || fotoLaeuft || verkleinert}
            className={`grid h-11 min-w-11 shrink-0 place-items-center disabled:opacity-40 ${senden}`}
          >
            {sendenInhalt}
          </button>
        ) : (
          <button
            key="aufnehmen"
            ref={mikrofon}
            type="button"
            aria-label="Sprachnachricht aufnehmen"
            className={`grid h-11 min-w-11 shrink-0 place-items-center ${senden}`}
            onClick={() => {
              setFehler('');
              chat.vergissFehler();
              halteAlleAn();
              void aufnahme.starte();
            }}
          >
            <Mic size={20} />
          </button>
        )}
      </div>
    </form>
  );
}
