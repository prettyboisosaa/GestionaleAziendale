package com.anitia.backend.tempo;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface SessioneTaskRepository extends JpaRepository<SessioneTask, Long> {

    /**
     * La sessione che sta scorrendo per questa persona, se ce n'è una.
     *
     * <p>Può essere una sola: lo garantisce {@code uk_sessione_in_corso}, non
     * questa query. Per questo torna un {@code Optional} e non una lista — se
     * un giorno ne trovasse due, il vincolo sarebbe stato tolto e la cosa
     * giusta è accorgersene qui.
     *
     * <p>⚠️ I join sono <strong>esterni</strong>, e devono restarlo. Qui c'era
     * un join interno, con scritto accanto che una sessione aperta ha sempre
     * una task perché la apre solo il timer e il timer parte da una task: dal
     * timer libero non è più vero. Una sessione aperta senza task esiste, e
     * con un join interno questa query non la troverebbe — il timer
     * risulterebbe fermo mentre sta scorrendo, la testata non mostrerebbe
     * niente da fermare, e il tetto delle ore non la chiuderebbe mai perché
     * {@code chiudiSeOltreIlTetto} parte proprio da qui.
     */
    @Query("SELECT s FROM SessioneTask s LEFT JOIN FETCH s.task t LEFT JOIN FETCH t.lavoro "
         + "LEFT JOIN FETCH s.lavoro "
         + "WHERE s.utente.id = :utenteId AND s.chiusaIl IS NULL AND s.annullataIl IS NULL")
    Optional<SessioneTask> trovaInCorso(@Param("utenteId") Long utenteId);

    /**
     * La sessione in corso su una task precisa, per chiuderla quando la task
     * si chiude. Interroga la task, quindi le attività senza task non la
     * riguardano: nessuna di loro è mai aperta.
     */
    @Query("SELECT s FROM SessioneTask s WHERE s.task.id = :taskId "
         + "AND s.chiusaIl IS NULL AND s.annullataIl IS NULL")
    List<SessioneTask> trovaInCorsoDellaTask(@Param("taskId") Long taskId);

    /**
     * Le sessioni di una persona in un intervallo, dalla più recente.
     *
     * <p>Il filtro è su {@code avviataIl}: una sessione appartiene al giorno in
     * cui è cominciata, anche se è stata chiusa dopo la mezzanotte. Metterla a
     * cavallo di due giorni vorrebbe dire spezzarla, e spezzarla vorrebbe dire
     * inventare l'istante in cui tagliarla.
     *
     * <p>⚠️ I join sono <strong>esterni</strong> e devono restarlo. Una
     * sessione può non avere una task — una riunione, una manutenzione
     * interna — e con un join interno quelle righe spariscono dalla settimana
     * senza che nessun errore lo dica: la griglia mostrerebbe un giorno
     * mezzo vuoto e il totale non tornerebbe. Lo stesso vale per
     * {@code s.lavoro}, che è popolato solo quando la task manca.
     */
    @Query("SELECT s FROM SessioneTask s LEFT JOIN FETCH s.task t LEFT JOIN FETCH t.lavoro "
         + "LEFT JOIN FETCH s.lavoro "
         + "WHERE s.utente.id = :utenteId AND s.annullataIl IS NULL "
         + "AND s.avviataIl >= :da AND s.avviataIl < :a "
         + "ORDER BY s.avviataIl DESC")
    List<SessioneTask> trovaDelPeriodo(@Param("utenteId") Long utenteId,
                                       @Param("da") LocalDateTime da,
                                       @Param("a") LocalDateTime a);

    /**
     * Le sessioni di una persona che coprono un pezzo dell'intervallo dato.
     *
     * <p>Serve a tenere in piedi la proprietà su cui si appoggia tutto il
     * resto: le ore di una persona non si sovrappongono, quindi si possono
     * sommare senza chiedersi quale sia quella vera.
     * {@code uk_sessione_in_corso} garantisce una sola sessione <em>aperta</em>
     * e non si occupa di quelle chiuse — finora non serviva, perché scriveva
     * solo il timer e il timer chiude la precedente quando ne apre un'altra.
     *
     * <p>{@code escludi} è la sessione che si sta correggendo: senza, si
     * troverebbe sempre sovrapposta a sé stessa. Con {@code null} non esclude
     * nulla, ed è il caso dell'inserimento.
     *
     * <p>Due intervalli si sovrappongono se ciascuno comincia prima che
     * l'altro finisca. Una sessione <strong>aperta</strong> conta come se si
     * estendesse all'infinito: è un filo severo, ma l'alternativa sarebbe
     * decidere dentro la query fino a quando arriva «adesso», e una sessione
     * che sta scorrendo è esattamente quella su cui non si deve scrivere.
     *
     * <p>⚠️ Anche qui i join sono <strong>esterni</strong>, e qui il danno di
     * un join interno sarebbe peggiore che altrove: le attività senza task non
     * farebbero da ostacolo a niente, e si potrebbero scrivere due ore sopra
     * una riunione già registrata. Le ore di una persona si sommano solo
     * perché non si sovrappongono.
     */
    @Query("SELECT s FROM SessioneTask s LEFT JOIN FETCH s.task t LEFT JOIN FETCH t.lavoro "
         + "LEFT JOIN FETCH s.lavoro "
         + "WHERE s.utente.id = :utenteId AND s.annullataIl IS NULL "
         + "AND (:escludi IS NULL OR s.id <> :escludi) "
         + "AND s.avviataIl < :a AND (s.chiusaIl IS NULL OR s.chiusaIl > :da) "
         + "ORDER BY s.avviataIl")
    List<SessioneTask> trovaSovrapposte(@Param("utenteId") Long utenteId,
                                        @Param("da") LocalDateTime da,
                                        @Param("a") LocalDateTime a,
                                        @Param("escludi") Long escludi);

    /** Le chiusure d'ufficio che questa persona non ha ancora guardato. */
    @Query("SELECT s FROM SessioneTask s LEFT JOIN FETCH s.task t LEFT JOIN FETCH t.lavoro "
         + "LEFT JOIN FETCH s.lavoro "
         + "WHERE s.utente.id = :utenteId AND s.annullataIl IS NULL "
         + "AND s.confermata = FALSE ORDER BY s.avviataIl")
    List<SessioneTask> trovaDaConfermare(@Param("utenteId") Long utenteId);

    /**
     * Le registrazioni di questa persona rimaste senza appartenenza.
     *
     * <p>Non ha una finestra temporale, al contrario di tutto il resto del
     * tempo: un'attribuzione si può fare sempre, finché manca. Quelle ore sono
     * già scritte e già contate nel totale della persona — impedire di
     * classificarle dopo la settimana le lascerebbe senza nome per sempre, che
     * è il solo esito peggiore di una classificazione tardiva.
     *
     * <p>È anche il solo modo di <strong>raggiungere</strong> una
     * registrazione vuota più vecchia della settimana che il calendario
     * mostra: senza questo elenco, chi se ne dimentica per otto giorni non ha
     * più nessuna schermata da cui trovarla.
     *
     * <p>Dalla più recente, come {@code trovaDelPeriodo} e al contrario di
     * {@code trovaDaConfermare}: non è una coda da smaltire in ordine ma un
     * elenco in cui ci si riconosce, e di ieri ci si ricorda meglio.
     */
    @Query("SELECT s FROM SessioneTask s LEFT JOIN FETCH s.task t LEFT JOIN FETCH t.lavoro "
         + "LEFT JOIN FETCH s.lavoro "
         + "WHERE s.utente.id = :utenteId AND s.annullataIl IS NULL "
         + "AND s.tipoAttivita = com.anitia.backend.tempo.TipoAttivita.DA_ATTRIBUIRE "
         + "ORDER BY s.avviataIl DESC")
    List<SessioneTask> trovaDaAttribuire(@Param("utenteId") Long utenteId);

    /**
     * Quante chiusure d'ufficio sono in attesa, per persona.
     *
     * <p>È quello che un amministratore guarda per sapere a chi chiedere: non
     * può correggerle lui, quindi la sola cosa che gli serve è l'elenco di chi
     * deve farlo.
     */
    @Query(value = "SELECT s.utente_id AS utenteId, COUNT(*) AS quante "
                 + "FROM sessione_task s "
                 + "WHERE s.annullata_il IS NULL AND s.confermata = FALSE "
                 + "GROUP BY s.utente_id",
            nativeQuery = true)
    List<DaConfermare> contaDaConfermare();

    interface DaConfermare {
        Long getUtenteId();

        long getQuante();
    }

    /**
     * Chiude d'ufficio tutte le sessioni ancora aperte sulle task di un lavoro.
     *
     * <p>Serve ad {@code annulla} di un lavoro, che porta le sue task ad
     * {@code ANNULLATO} con una UPDATE di massa <strong>scavalcando</strong>
     * {@code ServizioTask.cambiaStato}: senza questa, le sessioni aperte su
     * quelle task resterebbero aperte per sempre, e la persona non riuscirebbe
     * più ad avviarne un'altra perché il vincolo di unicità glielo
     * impedirebbe.
     *
     * <p>Le chiude ad adesso e non al tetto: la sessione finisce nel momento
     * in cui il lavoro viene annullato, che è un istante noto e vero.
     *
     * <p><strong>L'istante arriva da fuori, e non è un dettaglio di stile.</strong>
     * Qui c'era {@code NOW()}, cioè l'orologio di MySQL, mentre
     * {@code avviata_il} la scrive la JVM ({@code LocalDateTime.now()} in
     * {@link SessioneTask}). Finché i due processi stanno sullo stesso fuso la
     * differenza non si vede; in container no — l'immagine del backend non
     * dichiara {@code TZ} e parte in UTC, il container di MySQL ha
     * {@code TZ=Europe/Rome}. La colonna generata
     * {@code minuti = TIMESTAMPDIFF(MINUTE, avviata_il, chiusa_il)} calcolava
     * allora la distanza fra due orologi diversi, e ogni sessione chiusa
     * annullando un lavoro guadagnava un'ora (due in estate) di lavoro mai
     * svolto, che finiva nei totali del monte ore.
     *
     * <p>Passando l'istante dal chiamante, i due estremi vengono dallo stesso
     * orologio per costruzione: il fuso del container resta una cosa da
     * configurare bene (e lo è, nel compose), ma non è più questa riga a
     * dipenderne.
     *
     * <p>Il {@code JOIN} sulla task resta interno e non guarda
     * {@code s.lavoro_id}: le attività che citano un lavoro senza averne una
     * task nascono già chiuse, quindi non ce n'è mai una da chiudere qui.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = "UPDATE sessione_task s "
                 + "JOIN task t ON t.id = s.task_id "
                 + "SET s.chiusa_il = :quando, s.origine = 'AUTOMATICA', s.confermata = FALSE "
                 + "WHERE t.lavoro_id = :lavoroId "
                 + "AND s.chiusa_il IS NULL AND s.annullata_il IS NULL",
            nativeQuery = true)
    int chiudiTutteDelLavoro(@Param("lavoroId") Long lavoroId,
                             @Param("quando") LocalDateTime quando);
}
