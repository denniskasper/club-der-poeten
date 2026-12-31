import type { Einladungsstand } from '@cdp/regeln/schnittstelle';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { abfragen } from '@/server/anfrage';
import { useAngemeldet, useEinladungsstand } from '@/server/zugang';
import { TEXTE } from './Verbindung';
import { Tuer, Zugang } from './Zugang';

const TITEL: Record<Exclude<Einladungsstand, 'gueltig'>, string> = {
  abgelaufen: 'Dieser Link ist abgelaufen',
  benutzt: 'Dieser Link wurde schon benutzt',
  zurueckgezogen: 'Dieser Link wurde zurückgezogen',
  unbekannt: 'Dieser Link stimmt nicht',
};

const verweis = 'flex min-h-11 w-fit items-center font-semibold text-accent';

/** Öffnet einen Einladungslink. Sein Geheimnis steht hinter dem #, das kein Browser verschickt. */
export function Beitreten() {
  const token = useRouterState({ select: (s) => s.location.hash });
  const { data: ich } = useAngemeldet();
  return ich ? <SchonDabei /> : <Eingeladen key={token} token={token} />;
}

function SchonDabei() {
  return (
    <Tuer titel="Du bist schon dabei">
      <p className="mb-6 text-soft">
        Du brauchst diesen Link nicht. Er ist für die Person, die noch dazukommen soll.
      </p>
      <Link to="/" className={verweis}>
        Zum Start
      </Link>
    </Tuer>
  );
}

function Eingeladen({ token }: { token: string }) {
  const navigate = useNavigate();
  const { data, isError } = useEinladungsstand(token);
  if (!data) {
    if (!isError) return null;
    return (
      <Tuer titel={TEXTE.getrennt.titel}>
        <p className="text-soft">Lade die Seite gleich noch einmal.</p>
      </Tuer>
    );
  }
  if (data.stand === 'gueltig')
    return (
      <Zugang
        einladung={{
          token,
          giltNicht: (stand) => abfragen.setQueryData(['einladung', token], { stand }),
          drin: () => void navigate({ to: '/', replace: true }),
        }}
      />
    );
  return (
    <Tuer titel={TITEL[data.stand]}>
      <p className="mb-6 text-soft">
        Bitte die Person, die ihn dir geschickt hat, um einen neuen. Jeder Link gilt sieben Tage und
        nur für eine Person.
      </p>
      <Link to="/" className={verweis}>
        Schon dabei? Hier anmelden
      </Link>
    </Tuer>
  );
}
