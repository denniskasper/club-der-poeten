import { createContext, useContext } from 'react';

/** Wer die App gerade bedient. Im Designtest wählt das die Testleiste. */
export const IchKontext = createContext('jonte');
export const useIch = () => useContext(IchKontext);
