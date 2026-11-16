package com.anitia.backend.tempo;

import java.util.List;

/**
 * Il tempo di chi sta guardando: quello che serve al dipendente, e niente di
 * più.
 *
 * <p>Non c'è una schermata del tempo e non ci deve essere — il senso del
 * cambiamento è che non ci sia più niente da compilare. Questo record
 * alimenta la barra in testata e l'avviso in cima alla dashboard, che sono i
 * due posti dove il dipendente passa comunque.
 */
public record SituazioneTempo(/** Null se non sta lavorando a niente adesso. */
                              SessioneInCorso inCorso,
                              /** Minuti chiusi di oggi, la sessione in corso esclusa. */
                              long minutiOggi,
                              /**
                               * Le chiusure d'ufficio da guardare. Restano qui
                               * finché non le conferma: sono l'unica cosa che
                               * il tracciamento automatico gli chiede.
                               */
                              List<RigaSessione> daConfermare,
                              /**
                               * Le registrazioni del timer libero rimaste
                               * senza appartenenza.
                               *
                               * <p>Sta accanto a {@code daConfermare} e per lo
                               * stesso motivo: è la seconda — e ultima — cosa
                               * che il tracciamento automatico chiede a chi
                               * lavora, e chiederla dove passa comunque è il
                               * modo di non trasformarla in un adempimento.
                               *
                               * <p>Le due liste non si fondono in una sola
                               * «cose da sistemare»: una chiusura d'ufficio
                               * chiede di <em>guardare un numero dedotto</em>,
                               * questa chiede di <em>dire a che cosa
                               * appartengono ore misurate bene</em>. Sono due
                               * domande diverse con due risposte diverse, e un
                               * elenco unico costringerebbe a distinguerle
                               * riga per riga.
                               *
                               * <p>La sessione in corso non c'è, anche quando
                               * è da attribuire: sta già in {@code inCorso}, e
                               * vederla anche qui sembrerebbe un arretrato che
                               * non è.
                               */
                              List<RigaSessione> daAttribuire) {
}
