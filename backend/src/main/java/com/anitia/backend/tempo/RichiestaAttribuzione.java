package com.anitia.backend.tempo;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * A che cosa appartenevano ore che il timer ha misurato senza dirlo.
 *
 * <p><strong>Non ci sono gli orari, ed è il contrario di
 * {@link RichiestaCorrezione}.</strong> Là si mandano i due istanti e non la
 * task, perché correggere è riscrivere una misura e la task non si sposta; qui
 * si manda la task e non gli istanti, perché attribuire non tocca il tempo —
 * lo nomina. Le due richieste sono complementari di proposito: insieme
 * direbbero che una sessione si può spostare su un'altra task riscrivendone
 * gli orari, che è esattamente la cosa che il gestionale non fa.
 *
 * <p>{@code taskId} e {@code lavoroId} sono facoltativi e si escludono: con
 * una task il lavoro è il suo, senza task il lavoro si cita (e
 * «Manutenzione cliente» lo pretende). Le regole sono quelle di sempre, su
 * {@link TipoAttivita}, e le verifica il servizio con lo stesso controllo che
 * usa per una registrazione scritta a mano.
 *
 * <p>La descrizione <strong>sostituisce</strong>, come nella correzione: qui
 * però parte sempre da vuota, perché una registrazione non attribuita non ne
 * ha una.
 */
public record RichiestaAttribuzione(@NotNull(message = "Serve il tipo di attività")
                                    TipoAttivita tipoAttivita,
                                    /** La task su cui si è lavorato, se era una task. */
                                    Long taskId,
                                    /** Il lavoro citato, per un'attività senza task. */
                                    Long lavoroId,
                                    @Size(max = 500,
                                          message = "La descrizione non può superare i 500 caratteri")
                                    String descrizione) {
}
