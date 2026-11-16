-- Il timer parte senza dire su che cosa: l'attività si attribuisce dopo.
--
-- Fino alla V25 il tempo si misurava solo *partendo da una task*: il pulsante
-- «Avvia» stava sulla riga della task, e una sessione nasceva per forza
-- `LAVORO_TASK`. Chi cominciava a lavorare doveva prima decidere a che cosa
-- stava lavorando, e per tutto ciò che una task non è — una manutenzione, un
-- lavoro interno, mezz'ora su cui ci si mette d'accordo dopo — il timer non
-- partiva affatto: quelle ore si scrivevano a mano la sera, o si perdevano.
--
-- Da qui il timer apre una registrazione **senza appartenenza**: ore vere,
-- misurate, che dicono di sé soltanto di non essere ancora state classificate.
-- L'appartenenza — una task assegnata oppure un tipo di attività — arriva
-- dopo, da `POST /api/mio-tempo/sessioni/{id}/attribuisci`.


-- --- il valore nuovo --------------------------------------------------------
--
-- `DA_ATTRIBUIRE` **non è una categoria di lavoro**: è l'assenza di una
-- categoria. Per questo non si riusa `ALTRO`, che pure sembrerebbe pronto:
-- «altro» è una scelta che una persona ha fatto — ha guardato l'elenco e
-- nessuna voce andava bene — mentre questo è il posto vuoto lasciato da chi
-- non ha ancora scelto. Confonderli vorrebbe dire non poter più distinguere le
-- ore classificate male da quelle non ancora classificate, cioè non poter più
-- chiedere a nessuno di sistemarle.
--
-- Un CHECK di MySQL non si modifica: si elimina e si ricrea. È la stessa
-- trappola che hanno già incontrato la V5, la V8 e la V18 (vedi SVILUPPO.md
-- §4), e l'elenco va riscritto per intero perché un CHECK non si estende.
ALTER TABLE sessione_task DROP CHECK ck_sessione_attivita;

ALTER TABLE sessione_task
    ADD CONSTRAINT ck_sessione_attivita CHECK (tipo_attivita IN (
        'LAVORO_TASK', 'MANUTENZIONE_CLIENTE', 'MANUTENZIONE_INTERNA', 'SUPPORTO',
        'SOPRALLUOGO', 'RIUNIONE', 'FORMAZIONE', 'AMMINISTRAZIONE', 'TRASFERTA',
        'ALTRO', 'DA_ATTRIBUIRE'));


-- --- quello che NON cambia --------------------------------------------------
--
-- Nessun backfill: il valore nuovo nasce da qui in avanti, e nessuna riga
-- esistente lo vuole. Tutte le sessioni già scritte un'appartenenza ce l'hanno,
-- perché finora era impossibile scriverne una senza.
--
-- `ck_sessione_ancora` (`task_id IS NOT NULL OR tipo_attivita <> 'LAVORO_TASK'`)
-- **resta esattamente com'è**, e basta: una sessione `DA_ATTRIBUIRE` senza task
-- lo soddisfa già. Il vincolo diceva «LAVORO_TASK senza task non vuol dire
-- niente», e continua a dirlo — il timer libero non scrive `LAVORO_TASK`, e
-- quando qualcuno attribuirà quelle ore a una task, la task ci sarà.
--
-- `uk_sessione_in_corso` continua a garantire una sola sessione aperta per
-- persona: la colonna generata `in_corso` guarda `chiusa_il`, `annullata_il` e
-- `utente_id`, e nessuna delle tre sa che cosa sia un'attribuzione.
--
-- `idx_sessione_attivita (utente_id, tipo_attivita)` serve già, senza
-- modifiche, la domanda che questa migrazione rende quotidiana: quali ore di
-- questa persona sono rimaste senza nome.
--
-- ⚠️ Le ore non attribuite **non consumano il monte ore di nessun lavoro**, e
-- non per una regola nuova: le somme del consuntivo
-- (`TaskRepository.sommaOreConsumate` e sorelle) fanno `JOIN task ON t.id =
-- s.task_id`, e una sessione senza task ne resta fuori da sé. Entrano invece
-- nei totali della persona, che sommano i minuti di tutte le sue sessioni — le
-- ore ci sono, è il lavoro a cui appartengono che non si sa ancora. Appena
-- qualcuno le attribuisce a una task, entrano nel consuntivo di quel lavoro
-- senza che nessun codice debba accorgersene: è la 2.4 di ARCHITETTURA.md, i
-- totali non si salvano mai.
--
-- Nessun permesso nuovo. `TASK_AGGIORNA_STATO` copriva già avviare il timer e
-- registrare un'attività: avviarlo senza dire subito su che cosa non è un
-- potere in più, è lo stesso gesto rimandato di un'ora.
