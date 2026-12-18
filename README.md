# Edobingo

Bingo delle frasi tipiche di un amico. Pagina statica (GitHub Pages) + Firestore.

1. **Setup**: frasi (una per riga), giocatori, misura cartella. "Blocca" e ognuno riceve una cartella pescata a caso dal pool (frasi diverse nella stessa cartella, distribuite in modo equo tra le cartelle).
2. **Partita**: "Detta!" quando la dice. Bingo = riga/colonna/diagonale, poi cartella piena. Punti = volte in cui ha detto le frasi della tua cartella.

Partite separate: aggiungi `?g=nome` al link.

Regole Firestore: vedi `firestore.rules` (incollale in Firestore > Regole).
