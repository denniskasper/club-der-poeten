import { Link } from '@tanstack/react-router';
import { CircleAlert, Wallet } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Fotobild } from '@/chat/Foto';
import { Abspieler } from '@/chat/Sprache';
import { Aktionen, Eingabe, Reaktionen, Zitat } from '@/chat/teile';
import { useNachrichten, type Verlauf } from '@/chat/nachrichten';
import { sendeErneut, verwirf } from '@/chat/postausgang';
import { useChat, type Chat as ChatStand } from '@/chat/useChat';
import { uhrzeit, wannText } from '@cdp/regeln/datum';
import { anteile, euroText } from '@cdp/regeln/geld';
import { mitglied, useMitglieder } from '@/domain/mitglieder';
import { useAusgaben } from '@/domain/ausgaben';
import { useTermine } from '@/domain/termine';
import { useZahlungen } from '@/domain/zahlungen';
import { useZugriff } from '@/server/schluessel';
import { SERVER_FEHLT } from '@/server/zugang';
import { antwortVon, festgelegterZeitraum, hatOffeneAntwort } from '@cdp/regeln/termine';
import type { Ausgabe, Nachricht, Termin, Zahlung } from '@cdp/regeln/typen';
import {
  Abstimmung,
  Antwortknoepfe,
  Ausgabentitel,
  Bild,
  farbeVon,
  Ort,
  Rueckmeldung,
} from './bausteine';
import { IM_TERMIN, SICHTBAR } from './bereiche';
import { useBreit } from './breit';
import { SoBekommstDuDenCode } from './Geraet';
import { useIch } from './ich';
import { KlaerungKarte } from './Klaerung';
import { TermineSpalte } from './Start';

export function Chat() {
  const breit = useBreit();
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center border-b border-line px-5">
          <h1 className="text-xl font-bold tracking-tight">Chat</h1>
        </header>
        <Inhalt />
      </div>
      {breit && SICHTBAR.termine && <TermineSpalte />}
    </div>
  );
}

function Inhalt() {
  const zugriff = useZugriff();
  if (zugriff.data) return zugriff.data.schluessel ? <Geladen /> : <OhneZugang />;
  return zugriff.isError ? <Getrennt /> : null;
}

/**
 * Karte und Termin laden getrennt, ebenso Zeile und Ausgabe oder Zahlung. Beide zusammen zu zeigen,
 * hält den Verlauf unten. Auf Ausgaben und Zahlungen wartet der Chat nicht, solange fehlen nur ihre
 * Zeilen. Fehlt noch etwas, gilt nichts als gelesen, sonst wäre es auch das, was noch niemand sieht.
 */
function mitKarten(
  verlauf: Verlauf,
  termine: Termin[],
  ausgaben: Ausgabe[] = [],
  zahlungen: Zahlung[] = [],
) {
  const ids = new Set([...termine, ...ausgaben, ...zahlungen].map((x) => x.id));
  const da = verlauf.nachrichten.filter((n) => {
    const id = n.terminId ?? n.ausgabeId ?? n.zahlungId;
    return !id || n.geloescht || ids.has(id);
  });
  if (da.length === verlauf.nachrichten.length) return { verlauf, vollstaendig: true };
  const ungelesen = { anzahl: 0, ab: null };
  return { verlauf: { ...verlauf, nachrichten: da, ungelesen }, vollstaendig: false };
}

function Geladen() {
  const nachrichten = useNachrichten();
  const termine = useTermine();
  const ausgaben = useAusgaben();
  const zahlungen = useZahlungen();
  const daten = useMemo(
    () =>
      nachrichten.data &&
      termine.data &&
      mitKarten(nachrichten.data, termine.data, ausgaben.data, zahlungen.data),
    [nachrichten.data, termine.data, ausgaben.data, zahlungen.data],
  );
  if (daten && termine.data) {
    const { isError, isFetching, isPaused } = nachrichten;
    const frisch = daten.vollstaendig && !isFetching && !isPaused && !isError;
    return (
      <Gespraech
        daten={daten.verlauf}
        termine={termine.data}
        ausgaben={ausgaben.data ?? []}
        frisch={frisch}
      />
    );
  }
  return [nachrichten, termine].some((a) => !a.data && (a.isError || a.isPaused)) ? (
    <Getrennt />
  ) : null;
}

const Getrennt = () => (
  <p role="alert" className="p-5 text-[17px] text-soft">
    {SERVER_FEHLT}
  </p>
);

/** Angemeldet, aber ohne Schlüssel: Statt eines leeren Chats steht hier der Weg hinein. */
function OhneZugang() {
  return (
    <div className="verlauf px-5 pt-8 pb-10 lg:pr-[calc(100%-32rem)] lg:pl-10">
      <h2 className="text-3xl font-bold tracking-tight text-balance">
        Dieses Gerät kann den Chat noch nicht lesen
      </h2>
      <p className="mt-3 text-[17px] text-soft">
        Nachrichten sind verschlüsselt. Mit einem Code von einem anderen Gerät siehst du alle, auch
        die alten.
      </p>
      <SoBekommstDuDenCode />
      <Link
        to="/geraet"
        className="mt-8 grid h-13 w-full place-items-center rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98]"
      >
        Code scannen
      </Link>
      <Link
        to="/wiederherstellung"
        className="mt-3 grid min-h-11 place-items-center font-semibold text-accent"
      >
        Wiederherstellungscode eingeben
      </Link>
    </div>
  );
}

function Gespraech({
  daten,
  termine,
  ausgaben,
  frisch,
}: {
  daten: Verlauf;
  termine: Termin[];
  ausgaben: Ausgabe[];
  frisch: boolean;
}) {
  const ich = useIch();
  // Kommt jemand Neues erst nach seiner Nachricht an, steht dann doch der Name da.
  useMitglieder();
  const chat = useChat(ich, daten, frisch);
  return (
    <>
      <div
        ref={chat.verlauf}
        role="log"
        aria-label="Chat"
        tabIndex={0}
        className="verlauf px-4 pb-5 [overflow-anchor:none] focus-visible:-outline-offset-2 lg:px-5"
        onScroll={chat.beimScrollen}
      >
        {chat.aeltere && (
          <div className="grid h-13 place-items-center text-[15px] text-soft">
            {chat.aeltere.stand === 'fehler' ? (
              <button className="h-11 font-semibold text-accent" onClick={chat.aeltere.lade}>
                Ältere Nachrichten laden
              </button>
            ) : (
              chat.aeltere.stand && 'Ältere Nachrichten werden geladen …'
            )}
          </div>
        )}
        {!chat.eintraege.length && !chat.aeltere && (
          <p className="pt-7 text-center text-[17px] text-soft">
            Noch keine Nachrichten. Schreib die erste.
          </p>
        )}
        {chat.eintraege.map((e) => {
          if (e.typ === 'tag')
            return (
              <p key={e.id} className="pt-7 pb-1 text-center text-[15px] font-semibold text-soft">
                {e.text}
              </p>
            );
          if (e.typ === 'neu')
            return (
              <p
                key={e.id}
                data-neu={e.weiterOben ? undefined : ''}
                className="mt-6 flex items-center gap-3 text-[15px] font-semibold text-accent before:h-px before:flex-1 before:bg-accent after:h-px after:flex-1 after:bg-accent"
              >
                {e.text}
              </p>
            );
          const n = e.nachricht;
          const m = mitglied(n.von);
          const termin = termine.find((t) => t.id === n.terminId);
          if (termin)
            return (
              <div key={e.id} data-nachricht={n.id} className="pt-6 pb-1 lg:max-w-[30rem]">
                <Karte termin={termin} von={n.von === ich ? 'Du' : m.name} />
              </div>
            );
          if (n.ausgabeId)
            return (
              <div key={e.id} data-nachricht={n.id} className="pt-5 lg:max-w-[30rem]">
                <Ausgabezeile ausgabe={ausgaben.find((a) => a.id === n.ausgabeId)} />
              </div>
            );
          if (n.zahlungId)
            return (
              <div key={e.id} data-nachricht={n.id} className="pt-6 pb-1 lg:max-w-[30rem]">
                <KlaerungKarte zahlungId={n.zahlungId} von={n.von} />
              </div>
            );
          const eigene = n.von === ich;
          return (
            <div
              key={e.id}
              data-nachricht={n.id}
              className={`flex gap-2.5 ${e.anfang ? 'pt-5' : 'pt-1'} ${eigene ? 'justify-end' : ''}`}
            >
              {!eigene &&
                (e.anfang ? <Bild m={m} /> : <span className="w-9 shrink-0" aria-hidden />)}
              <div
                className={`relative flex max-w-[82%] min-w-0 flex-col lg:max-w-[min(82%,30rem)] ${eigene ? 'items-end' : 'items-start'}`}
              >
                {e.anfang && (
                  <p className="flex items-baseline gap-2 px-1 pb-1 text-[15px]">
                    {!eigene && (
                      <span className="font-bold" style={{ color: farbeVon(m.id) }}>
                        {m.name}
                      </span>
                    )}
                    <span className="text-[13px] text-soft tabular-nums">{uhrzeit(n.zeit)}</span>
                  </p>
                )}
                <div
                  className={`max-w-full overflow-hidden rounded-[18px] ${e.ungesendet === 'unterwegs' ? 'opacity-60' : ''} ${eigene ? 'bg-eigene' : 'bg-surface'} ${e.anfang ? (eigene ? 'rounded-tr-md' : 'rounded-tl-md') : ''}`}
                >
                  <Zitat
                    chat={chat}
                    n={n}
                    className="border-b border-ink/10 px-4 py-2 text-[15px] text-soft focus-visible:-outline-offset-2"
                  />
                  {n.sprache ? (
                    <Abspieler
                      sprache={n.sprache}
                      inhalt={e.datei}
                      gesperrt={chat.nimmtAuf}
                      fest={!!e.ungesendet}
                      offen={chat.aktiv === n.id}
                      umschalten={() => chat.umschalten(n.id)}
                    />
                  ) : (
                    <Blase chat={chat} n={n} fest={!!e.ungesendet}>
                      {n.geloescht && (
                        <span className="block px-4 py-2.5 text-soft italic">
                          {eigene
                            ? 'Du hast diese Nachricht gelöscht'
                            : 'Diese Nachricht wurde gelöscht'}
                        </span>
                      )}
                      {n.unlesbar && (
                        <span className="block px-4 py-2.5 text-soft italic">
                          Dieses Gerät kann diese Nachricht nicht lesen
                        </span>
                      )}
                      {n.foto && (
                        <Fotobild foto={n.foto} inhalt={e.datei} name={`Foto von ${m.name}`} />
                      )}
                      {n.text && (
                        // Unter einem Foto wird der Text nie breiter als das Foto.
                        <span
                          className={`block px-4 py-2.5 text-[17px] leading-[1.45] wrap-anywhere whitespace-pre-wrap ${n.foto ? 'w-0 min-w-full' : ''}`}
                        >
                          {n.text}
                        </span>
                      )}
                    </Blase>
                  )}
                </div>
                {e.ungesendet === 'unterwegs' &&
                  (n.foto || n.sprache ? (
                    <p role="status" className="px-1 pt-1 text-sm text-soft">
                      {n.foto ? 'Foto' : 'Sprachnachricht'} wird gesendet …
                    </p>
                  ) : (
                    <span className="sr-only">Wird gesendet</span>
                  ))}
                {e.ungesendet === 'gescheitert' && <NichtGesendet id={n.id} />}
                <Reaktionen
                  chat={chat}
                  n={n}
                  className="mt-1.5"
                  knopf="h-8 rounded-full bg-surface px-2.5"
                  eigene="font-semibold aria-pressed:bg-eigene"
                />
                <Aktionen
                  chat={chat}
                  n={n}
                  className={`rounded-2xl bg-ground shadow-xl ring-1 ring-line ${eigene ? 'right-0' : 'left-0'}`}
                />
              </div>
            </div>
          );
        })}
      </div>
      <Eingabe
        chat={chat}
        className="px-3 py-2 lg:py-3"
        feld="rounded-[22px] bg-surface px-4 py-2.5"
        knopf="rounded-full text-accent"
        senden="rounded-full bg-accent text-on-accent"
      />
    </>
  );
}

function NichtGesendet({ id }: { id: string }) {
  return (
    <p className="flex w-max max-w-[calc(100vw-2rem)] flex-wrap items-center justify-end gap-x-3 px-1 text-sm">
      <span className="flex items-center gap-1.5 font-semibold text-aufnahme">
        <CircleAlert size={16} aria-hidden />
        Nicht gesendet
      </span>
      <button className="h-11 font-semibold text-accent" onClick={() => sendeErneut(id)}>
        Erneut senden
      </button>
      <button className="h-11 text-soft" onClick={() => verwirf(id)}>
        Verwerfen
      </button>
    </p>
  );
}

/** Antippen öffnet die Aktionen. */
function Blase({
  chat,
  n,
  fest,
  children,
}: {
  chat: ChatStand;
  n: Nachricht;
  /** Noch nicht gesendet, dann gibt es darauf auch keine Aktionen. */
  fest: boolean;
  children: ReactNode;
}) {
  return (
    // Immer derselbe Knopf. Sonst verschwände ein Foto kurz, sobald es gesendet ist.
    <button
      className="block w-full text-left focus-visible:-outline-offset-2 enabled:hover:bg-tint/8"
      disabled={fest}
      aria-haspopup={fest ? undefined : 'dialog'}
      aria-expanded={fest ? undefined : chat.aktiv === n.id}
      onClick={() => chat.umschalten(n.id)}
    >
      {children}
    </button>
  );
}

function Ausgabezeile({ ausgabe: a }: { ausgabe?: Ausgabe }) {
  const ich = useIch();
  if (!a) return <p className="text-center text-[15px] text-soft">Ausgabe gelöscht</p>;
  const meins = anteile(a).find((t) => t.id === ich);
  return (
    <Link
      to="/geld"
      className="flex min-h-12 items-center gap-3 rounded-2xl border border-line px-4 py-2.5 leading-snug"
    >
      <Wallet size={20} className="shrink-0 text-accent" />
      <span className="min-w-0 wrap-anywhere">
        {a.bezahltVon === ich ? 'Du hast' : `${mitglied(a.bezahltVon).name} hat`}{' '}
        <span className="font-semibold">{euroText(a.betrag)}</span> bezahlt:{' '}
        <Ausgabentitel ausgabe={a} />
        {meins && (
          <span className="block text-[15px] text-soft">Dein Anteil: {euroText(meins.betrag)}</span>
        )}
      </span>
    </Link>
  );
}

const STIMME_TEXT = { ja: 'Ja', zurNot: 'Zur Not', nein: 'Nein' };

/** Nach der eigenen Antwort klappt die Karte zusammen, damit der Verlauf lesbar bleibt. */
function Karte({ termin, von }: { termin: Termin; von: string }) {
  const ich = useIch();
  const [offen, setOffen] = useState(() => hatOffeneAntwort(termin, ich));
  const zeitraum = festgelegterZeitraum(termin);
  const meine = zeitraum
    ? antwortVon(termin, ich) === 'dabei'
      ? 'Du bist dabei'
      : 'Du bist nicht dabei'
    : `Deine Stimmen: ${termin.zeitraeume.map((z) => STIMME_TEXT[z.stimmen[ich] ?? 'nein']).join(', ')}`;
  const link = { to: '/termin/$id', params: { id: termin.id } } as const;
  const kommentare = termin.kommentare;
  return (
    <section className="space-y-4 rounded-3xl border border-line p-5">
      <Link {...link} className="block">
        <span className="block text-[15px] text-soft">
          {von === 'Du' ? 'Du planst' : `${von} plant`}{' '}
          {termin.art === 'ausflug' ? 'einen Ausflug' : 'ein Treffen'}
        </span>
        <span className="mt-0.5 block text-2xl font-bold tracking-tight wrap-anywhere">
          {termin.titel}
        </span>
        {zeitraum && <span className="block font-semibold text-accent">{wannText(zeitraum)}</span>}
      </Link>
      <Ort termin={termin} />
      {termin.abgesagt ? (
        <p className="font-semibold">Abgesagt</p>
      ) : offen || hatOffeneAntwort(termin, ich) ? (
        zeitraum ? (
          <>
            <Rueckmeldung termin={termin} />
            <Antwortknoepfe termin={termin} />
          </>
        ) : (
          <Abstimmung termin={termin} hoechstens={3}>
            {termin.zeitraeume.length > 3 && (
              <Link {...link} className="block font-semibold text-accent">
                Alle ansehen
              </Link>
            )}
          </Abstimmung>
        )
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p>{meine}</p>
          <button className="h-11 font-semibold text-accent" onClick={() => setOffen(true)}>
            Ändern
          </button>
        </div>
      )}
      {IM_TERMIN.kommentare && (
        <Link {...link} className="block text-[15px] font-semibold text-soft">
          {kommentare === 0
            ? 'Kommentieren'
            : kommentare === 1
              ? '1 Kommentar'
              : `${kommentare} Kommentare`}
        </Link>
      )}
    </section>
  );
}
