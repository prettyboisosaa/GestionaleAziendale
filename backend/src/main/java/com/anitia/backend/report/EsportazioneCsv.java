package com.anitia.backend.report;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * I consuntivi come tabella, per chi deve lavorarci sopra.
 *
 * <p>È il gemello pratico del PDF: quello è il documento che si archivia e si
 * manda, questo è il dato che si apre in un foglio di calcolo per sommarlo,
 * filtrarlo o incollarlo altrove. Per questo qui non ci sono né intestazione
 * né totali: <strong>una riga di totale in fondo rompe l'ordinamento</strong>
 * e un preambolo rompe le colonne, e chi ha aperto il file per sommare le ore
 * si ritrova a cancellare righe prima di cominciare.
 *
 * <p>Quello che il preambolo direbbe sta <strong>in ogni riga</strong>: il
 * periodo è nelle prime due colonne, ripetuto. È la forma con cui una tabella
 * si descrive da sé — il file resta leggibile anche se qualcuno lo rinomina o
 * ne incolla un pezzo in un altro foglio, cosa che con i metadati in testa non
 * succede.
 *
 * <p><strong>Il dialetto è quello di Excel italiano</strong>, ed è una scelta
 * su chi legge: punto e virgola, virgola decimale e UTF-8 con BOM. Un CSV
 * «standard» — virgola e punto — in un Excel configurato in italiano finisce
 * tutto in una colonna sola, e i cognomi con l'accento diventano simboli. Il
 * file lo apre una persona, non un programma.
 */
final class EsportazioneCsv {

    /**
     * I tre byte che dicono a Excel «questo file è UTF-8».
     *
     * <p>Senza, Excel legge i byte con la codifica di sistema e «Niccolò»
     * diventa «NiccolÃ²». È l'unico modo di dirglielo: il CSV non ha un posto
     * dove dichiarare la propria codifica, e Excel non la indovina.
     */
    private static final String BOM = "﻿";

    private static final String SEPARATORE = ";";
    private static final String A_CAPO = "\r\n";

    private EsportazioneCsv() {
    }

    /** Una riga per persona: chi, quante ore, quante ancora da confermare. */
    static byte[] persone(ReportPersone report) {
        StringBuilder csv = new StringBuilder(BOM);
        riga(csv, "Dal", "Al", "ID persona", "Cognome", "Nome", "Stato", "Ore",
                "Ore da confermare");

        for (RiepilogoPersona persona : report.persone()) {
            riga(csv,
                    Esportazione.GIORNO.format(report.da()),
                    Esportazione.GIORNO.format(report.a()),
                    String.valueOf(persona.utenteId()),
                    persona.cognome(),
                    persona.nome(),
                    // Lo stato dell'utenza, non della persona: chi non lavora
                    // più qui ha comunque registrato ore in quel periodo, e
                    // toglierle dal consuntivo le farebbe sparire dal conto
                    // del lavoro su cui sono state fatte.
                    persona.attivo() ? "Attivo" : "Chiuso",
                    numero(persona.minutiTotali()),
                    numero(persona.minutiNonConfermati()));
        }

        return csv.toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * Una riga per voce: su che cosa sono andate le ore di una persona.
     *
     * <p>L'albero del report — lavoro, poi task o attività — si appiattisce in
     * righe tutte uguali, e il lavoro si ripete su ciascuna. È il contrario di
     * come si legge a schermo, e di proposito: un foglio di calcolo raggruppa
     * da sé con una tabella pivot, mentre righe annidate con le celle vuote da
     * riempire a mano non si raggruppano affatto.
     *
     * <p>Le ore <em>da confermare</em> non ci sono, a differenza del riepilogo:
     * il report le conta per lavoro e non per singola voce, e spalmarle sulle
     * righe vorrebbe dire inventare una ripartizione che nessuno ha calcolato.
     * Dove quel numero conta — il totale della persona — c'è il PDF.
     */
    static byte[] persona(ReportPersona report) {
        StringBuilder csv = new StringBuilder(BOM);
        riga(csv, "Dal", "Al", "ID persona", "Cognome", "Nome", "Codice lavoro",
                "Lavoro", "Genere", "Voce", "Ore");

        String dal = Esportazione.GIORNO.format(report.da());
        String al = Esportazione.GIORNO.format(report.a());
        String id = String.valueOf(report.utenteId());

        for (VoceLavoro lavoro : report.lavori()) {
            // `codice` e `nome` possono mancare: il join sul lavoro è esterno,
            // e una riga può citare un lavoro che non c'è più. Si scrive
            // l'identificativo invece di una cella vuota, così quelle ore
            // restano riconducibili a qualcosa.
            String codice = lavoro.codice() == null
                    ? "#" + lavoro.lavoroId()
                    : lavoro.codice();
            String nome = lavoro.nome() == null ? "" : lavoro.nome();

            for (VoceTask task : lavoro.task()) {
                riga(csv, dal, al, id, report.cognome(), report.nome(), codice, nome,
                        "Task", task.titolo(), numero(task.minuti()));
            }
            for (VoceAttivita attivita : lavoro.attivitaDirette()) {
                riga(csv, dal, al, id, report.cognome(), report.nome(), codice, nome,
                        "Attività", attivita.etichetta(), numero(attivita.minuti()));
            }

            // Un lavoro con ore ma senza nessuna voce sotto non dovrebbe
            // esistere — le sue ore vengono dalle sue task e dalle sue
            // attività, e sommarle è come si ottiene il totale. Se succede
            // lo stesso, quelle ore devono uscire comunque: un file che ne
            // perde per strada è peggio di uno con una riga strana, perché
            // chi somma la colonna trova un totale che non torna e non sa
            // dove sia finito il resto.
            if (lavoro.task().isEmpty() && lavoro.attivitaDirette().isEmpty()
                    && lavoro.minuti() != 0) {
                riga(csv, dal, al, id, report.cognome(), report.nome(), codice, nome,
                        "Lavoro", nome.isEmpty() ? codice : nome,
                        numero(lavoro.minuti()));
            }
        }

        // Le ore che non stanno sotto nessun lavoro: una riunione, una
        // formazione, la manutenzione dei sistemi interni. Le due colonne del
        // lavoro restano vuote perché un lavoro davvero non c'è, e riempirle
        // con un trattino farebbe sembrare che il dato manchi.
        for (VoceAttivita attivita : report.senzaLavoro()) {
            riga(csv, dal, al, id, report.cognome(), report.nome(), "", "",
                    "Attività", attivita.etichetta(), numero(attivita.minuti()));
        }

        return csv.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static void riga(StringBuilder csv, String... celle) {
        for (int i = 0; i < celle.length; i++) {
            if (i > 0) {
                csv.append(SEPARATORE);
            }
            csv.append(cella(celle[i]));
        }
        csv.append(A_CAPO);
    }

    /**
     * Una cella come il CSV la vuole: fra virgolette se contiene qualcosa che
     * romperebbe la tabella, e con le virgolette interne raddoppiate.
     *
     * <p>Serve davvero e non per scrupolo: il titolo di una task lo scrive una
     * persona, e prima o poi ci mette un punto e virgola. Senza questa riga
     * quella task spezzerebbe la propria riga in due colonne, e il foglio
     * sarebbe sfalsato da lì in giù senza che nessun errore lo dica.
     */
    private static String cella(String grezza) {
        if (grezza == null) {
            return "";
        }
        if (grezza.indexOf(';') < 0 && grezza.indexOf('"') < 0
                && grezza.indexOf('\n') < 0 && grezza.indexOf('\r') < 0) {
            return grezza;
        }
        return '"' + grezza.replace("\"", "\"\"") + '"';
    }

    /** Le ore con la virgola decimale, che è quella che Excel italiano legge. */
    private static String numero(long minuti) {
        return String.format(Locale.ITALY, "%.2f", Esportazione.ore(minuti));
    }
}
