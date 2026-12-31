// Wie in Whenly hat ein Ort einen Namen, einen Kartenlink oder beides.

/** Ohne eigenen Kartenlink sucht Google Maps nach dem Namen. */
export const suchlink = (ort: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ort)}`;

export function istKartenlink(text: string): boolean {
  return /^https:\/\/[^\s/]\S*$/.test(text) && URL.canParse(text);
}

/** Google hat für fast jedes Land eine Adresse, etwa google.de und google.co.uk. */
function istGoogleMaps({ protocol, host, pathname }: URL): boolean {
  const google = /^(www\.|maps\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(host);
  return (
    protocol === 'https:' && google && (host.startsWith('maps.') || /^\/maps(\/|$)/.test(pathname))
  );
}

/**
 * Liest den Namen aus einem ausführlichen Google-Maps-Link. Kurzlinks (maps.app.goo.gl) verraten
 * ihn erst, wenn ein Server ihnen folgt, das geht also erst in Schritt 2.
 */
export function nameAusLink(link: string): string | undefined {
  const url = URL.parse(link);
  if (!url || !istGoogleMaps(url)) return undefined;
  const imPfad = /^\/maps\/place\/([^/]+)/.exec(url.pathname)?.[1];
  let name = url.searchParams.get('q') ?? url.searchParams.get('query') ?? '';
  try {
    if (imPfad) name = decodeURIComponent(imPfad.replaceAll('+', ' '));
  } catch {
    return undefined;
  }
  name = name.trim();
  // Nur Koordinaten oder eine Kennung sind kein Name.
  return /^([-+\d\s.,°'"′″NESW]*$|@|(loc|place_id|cid):)/.test(name) ? undefined : name;
}
