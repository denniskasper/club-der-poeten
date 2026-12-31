type Bereich = 'termine' | 'chat' | 'geld' | 'profil' | 'geraet';

/**
 * Welche Bereiche mit dem Server verbunden sind. Nur diese zeigt die App: Die anderen fehlen in der
 * Navigation, und ihre Adressen führen zum Start. Wer einen Bereich anbindet, schaltet ihn hier ein.
 */
export const SICHTBAR: Record<Bereich, boolean> = {
  // Start mit Terminen, Terminseite und „Termin anlegen“
  termine: false,

  // Chat
  chat: false,

  // Geld und „Ausgabe eintragen“
  geld: false,

  // Profil
  profil: false,

  // „Gerät hinzufügen“
  geraet: false,
};
