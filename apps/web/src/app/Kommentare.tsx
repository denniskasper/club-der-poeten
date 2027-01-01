import { uhrzeit, verlaufTagText } from '@cdp/regeln/datum';
import { TEXT_HOECHSTENS } from '@cdp/regeln/schnittstelle';
import { Link } from '@tanstack/react-router';
import { ArrowUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { kommentiere, useKommentare } from '@/domain/kommentare';
import { mitglied } from '@/domain/mitglieder';
import { useZugriff } from '@/server/schluessel';
import { SERVER_FEHLT } from '@/server/zugang';
import { Bild, farbeVon, Fehler } from './bausteine';
import { useIch } from './ich';

/** Steht am Computer neben den Angaben zum Termin, am Handy darunter. */
export function Kommentare({ termin }: { termin: string }) {
  const zugriff = useZugriff();
  return (
    <section
      aria-labelledby="kommentare"
      className="mt-14 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-5"
    >
      <h2 id="kommentare" className="mb-4 text-2xl font-bold tracking-tight">
        Kommentare
      </h2>
      {zugriff.data ? (
        zugriff.data.schluessel ? (
          <>
            <Liste termin={termin} />
            <Eingabe termin={termin} />
          </>
        ) : (
          <OhneZugang />
        )
      ) : (
        zugriff.isError && <p className="text-soft">{SERVER_FEHLT}</p>
      )}
    </section>
  );
}

function OhneZugang() {
  return (
    <>
      <p className="text-soft">
        Dieses Gerät kann die Kommentare noch nicht lesen. Mit einem Code von einem anderen Gerät
        siehst du alle.
      </p>
      <Link to="/geraet" className="flex h-11 w-fit items-center font-semibold text-accent">
        Code scannen
      </Link>
    </>
  );
}

function Liste({ termin }: { termin: string }) {
  const { data: kommentare, isError } = useKommentare(termin);
  if (!kommentare) return isError && <p className="text-soft">{SERVER_FEHLT}</p>;
  if (!kommentare.length)
    return (
      <p className="text-soft">Noch keine. Hier passt alles hin, was nur diesen Termin betrifft.</p>
    );
  return (
    <ul className="space-y-5">
      {kommentare.map((k) => (
        <li key={k.id} className="flex gap-2.5">
          <Bild m={mitglied(k.von)} />
          <div className="min-w-0">
            <p className="flex items-baseline gap-2 text-[15px]">
              <span className="font-bold" style={{ color: farbeVon(k.von) }}>
                {mitglied(k.von).name}
              </span>
              <span className="text-[13px] text-soft">
                {verlaufTagText(k.zeit)}, {uhrzeit(k.zeit)}
              </span>
            </p>
            {k.text === undefined ? (
              <p className="text-[17px] leading-[1.45] text-soft italic">
                Dieses Gerät kann diesen Kommentar nicht lesen
              </p>
            ) : (
              <p className="text-[17px] leading-[1.45] wrap-anywhere">{k.text}</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Eingabe({ termin }: { termin: string }) {
  const ich = useIch();
  const [text, setText] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState(false);
  /** Was zuletzt nicht ankam. Vielleicht fehlte nur die Antwort, dann hat der Server es schon. */
  const gescheitert = useRef<{ id: string; text: string }>(undefined);

  async function abschicken() {
    const neu = text.trim();
    if (!neu || laeuft) return;
    const id = gescheitert.current?.text === neu ? gescheitert.current.id : crypto.randomUUID();
    setLaeuft(true);
    setFehler(false);
    try {
      await kommentiere(termin, ich, id, neu);
      gescheitert.current = undefined;
      setText('');
    } catch {
      gescheitert.current = { id, text: neu };
      setFehler(true);
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <form
      className="mt-5"
      data-entwurf={!!text || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void abschicken();
      }}
    >
      {fehler && (
        <Fehler className="mb-3">
          Der Kommentar wurde nicht gesendet. Versuche es gleich noch einmal.
        </Fehler>
      )}
      <div className="flex gap-2">
        {/* Bis der Kommentar angekommen ist, bleibt er unverändert stehen. */}
        <input
          value={text}
          readOnly={laeuft}
          maxLength={TEXT_HOECHSTENS}
          onChange={(e) => setText(e.target.value)}
          placeholder="Kommentar"
          aria-label="Kommentar"
          className="h-11 min-w-0 flex-1 rounded-full bg-surface px-4 placeholder:text-soft"
        />
        <button
          disabled={!text.trim()}
          aria-label="Kommentar senden"
          className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent disabled:opacity-35"
        >
          <ArrowUp size={20} />
        </button>
      </div>
    </form>
  );
}
