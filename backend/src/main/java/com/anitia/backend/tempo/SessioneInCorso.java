package com.anitia.backend.tempo;

import com.anitia.backend.lavoro.Lavoro;
import com.anitia.backend.task.Task;
import java.time.Duration;
import java.time.LocalDateTime;

/**
 * La sessione che sta scorrendo adesso, per la barra in testata.
 *
 * <p>Porta {@code avviataIl} e <strong>non</strong> i minuti trascorsi: il
 * tempo che scorre lo conta il browser dall'istante di avvio, e un numero
 * calcolato dal server sarebbe vecchio di un secondo appena arrivato.
 * {@code minutiFinora} c'è comunque, per chi mostra la pagina senza far
 * scorrere niente.
 *
 * <p><strong>Quattro campi sono nullable</strong> da quando il timer parte
 * anche senza dire su che cosa: {@code taskId}, {@code task}, {@code lavoroId}
 * e {@code codiceLavoro} mancano tutti insieme, finché quelle ore non vengono
 * attribuite. Chi disegna la testata guarda {@code tipoAttivita}, che invece
 * c'è sempre — su una registrazione così vale «Da attribuire», ed è la sola
 * cosa che si possa scrivere al posto del titolo di una task.
 */
public record SessioneInCorso(Long id,
                              /** Null finché queste ore non sono attribuite. */
                              Long taskId,
                              /** Il titolo della task, null se non c'è una task. */
                              String task,
                              /** Il lavoro della task, o quello citato dall'attività. */
                              Long lavoroId,
                              String codiceLavoro,
                              /** Che genere di attività è. Non è mai null. */
                              TipoAttivita tipoAttivita,
                              LocalDateTime avviataIl,
                              long minutiFinora) {

    static SessioneInCorso da(SessioneTask sessione, LocalDateTime adesso) {
        Task task = sessione.getTask();
        // `lavoroCitato()` e non `task.getLavoro()`: la task può non esserci, e
        // dove manca il lavoro sta nella colonna sua. È lo stesso modo in cui
        // `RigaSessione.da` legge il riferimento, e due modi diversi di
        // leggerlo prima o poi direbbero due cose.
        Lavoro lavoro = sessione.lavoroCitato();
        return new SessioneInCorso(sessione.getId(),
                task == null ? null : task.getId(),
                task == null ? null : task.getTitolo(),
                lavoro == null ? null : lavoro.getId(),
                lavoro == null ? null : lavoro.getCodice(),
                sessione.getTipoAttivita(),
                sessione.getAvviataIl(),
                Duration.between(sessione.getAvviataIl(), adesso).toMinutes());
    }
}
