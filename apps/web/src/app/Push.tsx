import { Link } from '@tanstack/react-router';
import { Bell, ChevronRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { push } from '@/geraet/push';
import { schaltePushAus, schaltePushEin, usePush } from '@/server/push';
import { SERVER_FEHLT } from '@/server/zugang';
import { Fehler } from './bausteine';

const NAME = 'Push-Nachrichten';
const GESPERRT =
  'Dieses Gerät lässt keine Push-Nachrichten zu. Erlaube „Club der Poeten“ in den Einstellungen die Mitteilungen und versuche es noch einmal.';
const GEHT_NICHT = 'Push ließ sich nicht umschalten. Versuche es gleich noch einmal.';

const zeile = 'flex min-h-14 w-full items-center gap-3 py-2.5 text-left';
const Text = ({ id, children }: { id?: string; children: string }) => (
  <span className="min-w-0 flex-1 leading-snug">
    <span className="block font-semibold">{NAME}</span>
    <span id={id} className="block text-[15px] text-soft">
      {children}
    </span>
  </span>
);

/** Die Zeile im Profil. Sie gilt nur für dieses Gerät. */
export function PushZeile() {
  const geht = push.geht();
  const glocke = <Bell size={22} className="shrink-0 text-accent" />;
  if (geht === 'nurInstalliert')
    return (
      <Link to="/installieren" className={zeile}>
        {glocke}
        <Text>Auf iPhone und iPad nur in der App auf dem Startbildschirm</Text>
        <ChevronRight size={20} className="shrink-0 text-soft" />
      </Link>
    );
  if (geht === 'nein')
    return (
      <p className={zeile}>
        {glocke}
        <Text>Dieser Browser kann sie nicht empfangen</Text>
      </p>
    );
  return <Schalter glocke={glocke} />;
}

function Schalter({ glocke }: { glocke: ReactNode }) {
  const { data, isError } = usePush();
  const [laeuft, setLaeuft] = useState(false);
  /** `an`: Wie der Schalter dabei stand. Steht er inzwischen anders, hat es doch geklappt. */
  const [misslungen, setMisslungen] = useState<{ text: string; an: boolean }>();
  const hinweis = useId();
  const an = !!data?.an;
  const fehler = misslungen?.an === an ? misslungen.text : '';

  async function schalteUm() {
    if (!data || laeuft) return;
    setLaeuft(true);
    setMisslungen(undefined);
    try {
      if (an) await schaltePushAus();
      else if ((await schaltePushEin(data.schluessel)) === 'gesperrt')
        setMisslungen({ text: GESPERRT, an });
    } catch {
      setMisslungen({ text: GEHT_NICHT, an });
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <div>
      <button
        role="switch"
        aria-checked={an}
        aria-label={NAME}
        aria-describedby={hinweis}
        disabled={!data || laeuft}
        className={`group ${zeile}`}
        onClick={() => void schalteUm()}
      >
        {glocke}
        <Text id={hinweis}>Gilt nur für dieses Gerät</Text>
        <span
          aria-hidden
          className="flex h-8 w-13 shrink-0 rounded-full bg-tint/25 p-1 transition-colors group-disabled:opacity-60 group-aria-checked:bg-accent"
        >
          <span className="size-6 rounded-full bg-ground transition-transform group-aria-checked:translate-x-5" />
        </span>
      </button>
      {(fehler || (isError && !data)) && <Fehler className="mb-4">{fehler || SERVER_FEHLT}</Fehler>}
    </div>
  );
}
