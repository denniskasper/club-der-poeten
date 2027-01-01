type Bereich = 'termine' | 'chat' | 'geld' | 'profil' | 'geraet';

/**
 * Welche Bereiche mit dem Server verbunden sind. Nur diese zeigt die App: Die anderen fehlen in der
 * Navigation, und ihre Adressen führen zum Start. Wer einen Bereich anbindet, schaltet ihn hier ein.
 */
export const SICHTBAR: Record<Bereich, boolean> = {
  // Start mit Terminen, Terminseite und „Termin anlegen“
  termine: true,

  // Chat
  chat: true,

  // Geld und „Ausgabe eintragen“
  geld: true,

  // Profil und „Leute einladen“
  profil: true,

  // „Gerät hinzufügen“ und Wiederherstellungscode
  geraet: true,
};

/** Was Termine schon können. Auch hier folgt der Rest dem Prototyp. */
export const IM_TERMIN: Record<'ausflug' | 'abstimmen' | 'kommentare', boolean> = {
  ausflug: false,
  // Ein Treffen mit mehreren Daten zur Wahl
  abstimmen: false,
  kommentare: false,
};

/** Was unter „Geld“ schon geht. Auch hier folgt der Rest dem Prototyp. */
export const IM_GELD: Record<'begleichen' | 'belege', boolean> = {
  begleichen: false,
  belege: false,
};

/** Was der Chat schon kann. Der Rest folgt dem Prototyp, ist aber noch nicht mit dem Server verbunden. */
export const IM_CHAT: Record<'fotos' | 'sprache', boolean> = {
  fotos: false,
  sprache: false,
};
