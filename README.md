# Edobingo

Bingo delle frasi tipiche di un amico, con asta a buste chiuse. Pagina statica (GitHub Pages) + Firestore.

1. **Setup**: frasi (una per riga), giocatori, crediti a testa, misura cartella, max cartelle per frase. "Blocca" e non si cambia più.
2. **Asta**: ognuno sceglie il suo nome e distribuisce i crediti sulle frasi. Le puntate più alte vincono per prime; ogni frase va al massimo a K giocatori, ognuno vince al massimo size² frasi. A parità vince chi ha consegnato prima.
3. **Partita**: "Detta!" quando la dice. Bingo = riga/colonna/diagonale, poi cartella piena. Punti = volte in cui ha detto le tue frasi.

Partite separate: aggiungi `?g=nome` al link.

Regole Firestore: vedi `firestore.rules` (incollale in Firestore > Regole).
