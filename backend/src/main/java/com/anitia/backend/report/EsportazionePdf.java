package com.anitia.backend.report;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;

/**
 * Il consuntivo come documento: quello che si stampa, si allega e si archivia.
 *
 * <p><strong>Lo standard di questo gestionale sta scritto qui</strong>, ed è
 * una pagina sola di regole:
 *
 * <ul>
 *   <li>in testa la <strong>ragione sociale</strong>, perché un foglio di ore
 *       che gira fuori dall'applicazione deve dire di chi è;</li>
 *   <li>sotto <strong>che cosa riporta</strong> e <strong>per quale
 *       periodo</strong>, in lettere e non in sigle: «dal 01/11/2026 al
 *       30/11/2026» non si può fraintendere, «11/2026» sì;</li>
 *   <li>poi <strong>chi l'ha estratto e quando</strong>. È la riga che
 *       trasforma un tabulato in un documento: le ore cambiano — una
 *       correzione, una conferma — e senza l'istante dell'estrazione due copie
 *       dello stesso mese che non coincidono sembrano un errore invece che due
 *       fotografie di momenti diversi;</li>
 *   <li>le <strong>ore in decimali</strong> con due cifre, le stesse del CSV e
 *       delle schermate;</li>
 *   <li>il <strong>totale in fondo</strong>, staccato da una riga;</li>
 *   <li>in ogni piede <strong>«Pagina X di Y»</strong>, perché di un documento
 *       che contiene le ore delle persone si deve poter dire se è completo.</li>
 * </ul>
 *
 * <p>Niente logo e niente colori: il documento esce uguale da qualunque
 * installazione, e un'immagine da caricare sarebbe una cosa in più che può
 * mancare proprio il giorno in cui il rapporto serve.
 *
 * <p>Disegnato a coordinate e non da un modello HTML: un motore di
 * impaginazione sarebbe una dipendenza grossa per sei righe di intestazione e
 * una tabella, e il controllo su dove va a capo una pagina qui lo si vuole
 * esplicito.
 */
final class EsportazionePdf {

    private static final DateTimeFormatter ISTANTE =
            DateTimeFormatter.ofPattern("dd/MM/yyyy 'alle' HH:mm");

    /** I margini, in punti tipografici: A4 è 595 × 842. */
    private static final float MARGINE = 50;
    private static final float ALTO = PDRectangle.A4.getHeight() - MARGINE;
    private static final float BASSO = MARGINE + 24;
    private static final float LARGHEZZA = PDRectangle.A4.getWidth() - 2 * MARGINE;

    private static final float RIGA = 14;

    private static final PDType1Font NORMALE =
            new PDType1Font(Standard14Fonts.FontName.HELVETICA);
    private static final PDType1Font GRASSETTO =
            new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD);

    private EsportazionePdf() {
    }

    /** Il riepilogo di tutti: una riga per persona, e il totale dell'azienda. */
    static byte[] persone(ReportPersone report, String azienda, String estrattoDa) {
        Foglio foglio = new Foglio(azienda, "Rapporto ore · Persone",
                report.da(), report.a(), estrattoDa);

        foglio.intestazioneTabella(new String[] {"Cognome e nome", "Stato", "Ore",
                "Da confermare"}, COLONNE_PERSONE);

        long totale = 0;
        long daConfermare = 0;
        for (RiepilogoPersona persona : report.persone()) {
            totale += persona.minutiTotali();
            daConfermare += persona.minutiNonConfermati();
            foglio.riga(new String[] {
                    Esportazione.persona(persona.cognome(), persona.nome()),
                    persona.attivo() ? "Attivo" : "Chiuso",
                    ore(persona.minutiTotali()),
                    persona.minutiNonConfermati() == 0 ? "" : ore(persona.minutiNonConfermati()),
            }, COLONNE_PERSONE);
        }

        foglio.totale(new String[] {"Totale", "", ore(totale),
                daConfermare == 0 ? "" : ore(daConfermare)}, COLONNE_PERSONE);

        return foglio.chiudi();
    }

    /** Il dettaglio di una persona: su che cosa sono andate le sue ore. */
    static byte[] persona(ReportPersona report, String azienda, String estrattoDa) {
        Foglio foglio = new Foglio(azienda,
                "Rapporto ore · " + Esportazione.persona(report.cognome(), report.nome()),
                report.da(), report.a(), estrattoDa);

        foglio.intestazioneTabella(new String[] {"Lavoro, task e attività", "Ore"},
                COLONNE_PERSONA);

        for (VoceLavoro lavoro : report.lavori()) {
            // Il lavoro in grassetto con il suo totale, le sue voci rientrate
            // sotto: è l'unica gerarchia del documento, e si legge senza che
            // serva una legenda.
            String titolo = lavoro.codice() == null
                    ? "#" + lavoro.lavoroId()
                    : lavoro.codice();
            if (lavoro.nome() != null) {
                titolo = titolo + " · " + lavoro.nome();
            }
            foglio.sezione(titolo, ore(lavoro.minuti()), COLONNE_PERSONA);

            for (VoceTask task : lavoro.task()) {
                foglio.riga(new String[] {"    " + task.titolo(), ore(task.minuti())},
                        COLONNE_PERSONA);
            }
            for (VoceAttivita attivita : lavoro.attivitaDirette()) {
                foglio.riga(new String[] {"    " + attivita.etichetta(),
                        ore(attivita.minuti())}, COLONNE_PERSONA);
            }
        }

        if (!report.senzaLavoro().isEmpty()) {
            // Le ore che non stanno sotto nessun lavoro stanno in fondo e non
            // in mezzo: sono tempo vero dell'azienda, ma non consumano il
            // monte ore di niente, e mescolarle ai lavori farebbe leggere un
            // consuntivo più carico di quello che è.
            foglio.sezione("Senza lavoro", "", COLONNE_PERSONA);
            for (VoceAttivita attivita : report.senzaLavoro()) {
                foglio.riga(new String[] {"    " + attivita.etichetta(),
                        ore(attivita.minuti())}, COLONNE_PERSONA);
            }
        }

        foglio.totale(new String[] {
                report.minutiNonConfermati() == 0
                        ? "Totale del periodo"
                        : "Totale del periodo (di cui " + ore(report.minutiNonConfermati())
                                + " da confermare)",
                ore(report.minutiTotali()),
        }, COLONNE_PERSONA);

        return foglio.chiudi();
    }

    /** Dove comincia ogni colonna, in punti dal margine sinistro. */
    private static final float[] COLONNE_PERSONE = {0, 300, 390, 470};
    private static final float[] COLONNE_PERSONA = {0, 430};

    private static String ore(long minuti) {
        return String.format(Locale.ITALY, "%.2f", Esportazione.ore(minuti));
    }

    /**
     * Il foglio su cui si scrive, che sa andare a capo pagina.
     *
     * <p>Tiene il filo che manca a PDFBox: dove è arrivato a scrivere, quando
     * la pagina è finita, e come ricominciarne una. Senza, ogni documento
     * riscriverebbe la stessa contabilità delle coordinate, e il secondo la
     * riscriverebbe appena diversa.
     */
    private static final class Foglio {

        private final PDDocument documento = new PDDocument();
        private final String azienda;
        private PDPageContentStream flusso;
        private float y;

        private Foglio(String azienda, String titolo, java.time.LocalDate da,
                       java.time.LocalDate a, String estrattoDa) {
            this.azienda = azienda;
            nuovaPagina();

            scrivi(GRASSETTO, 16, 0, azienda);
            y -= 6;
            scrivi(GRASSETTO, 12, 0, titolo);
            scrivi(NORMALE, 10, 0, "Periodo: dal " + Esportazione.GIORNO.format(da)
                    + " al " + Esportazione.GIORNO.format(a));
            scrivi(NORMALE, 9, 0, "Estratto da " + estrattoDa + " il "
                    + ISTANTE.format(LocalDateTime.now()));
            y -= 6;
            linea();
            y -= 10;
        }

        private void nuovaPagina() {
            try {
                if (flusso != null) {
                    flusso.close();
                }
                PDPage pagina = new PDPage(PDRectangle.A4);
                documento.addPage(pagina);
                flusso = new PDPageContentStream(documento, pagina);
                y = ALTO;
            } catch (IOException eccezione) {
                throw new UncheckedIOException(eccezione);
            }
        }

        /** Se la riga che sta per arrivare non ci sta più, si cambia pagina. */
        private void spazioPer(float quanto) {
            if (y - quanto < BASSO) {
                nuovaPagina();
            }
        }

        private void intestazioneTabella(String[] celle, float[] colonne) {
            spazioPer(RIGA * 2);
            for (int i = 0; i < celle.length; i++) {
                scrivi(GRASSETTO, 9, colonne[i], celle[i], i < celle.length - 1);
            }
            y -= RIGA - 4;
            linea();
            y -= 8;
        }

        private void riga(String[] celle, float[] colonne) {
            spazioPer(RIGA);
            for (int i = 0; i < celle.length; i++) {
                scrivi(NORMALE, 9, colonne[i], celle[i], i < celle.length - 1);
            }
            y -= RIGA;
        }

        private void sezione(String titolo, String ore, float[] colonne) {
            // Un filo d'aria sopra ogni lavoro, e la riga non si separa mai
            // dalla prima voce che le sta sotto: un titolo in fondo a una
            // pagina con le sue righe nella successiva è il modo di far
            // leggere ore a un lavoro che non è il loro.
            spazioPer(RIGA * 3);
            y -= 4;
            scrivi(GRASSETTO, 9, colonne[0], titolo, true);
            scrivi(GRASSETTO, 9, colonne[1], ore, false);
            y -= RIGA;
        }

        private void totale(String[] celle, float[] colonne) {
            spazioPer(RIGA * 2);
            y -= 4;
            linea();
            y -= RIGA;
            for (int i = 0; i < celle.length; i++) {
                scrivi(GRASSETTO, 10, colonne[i], celle[i], i < celle.length - 1);
            }
            y -= RIGA;
        }

        private void scrivi(PDType1Font carattere, float corpo, float x, String testo) {
            scrivi(carattere, corpo, x, testo, false);
        }

        private void scrivi(PDType1Font carattere, float corpo, float x, String testo,
                            boolean restaSullaRiga) {
            try {
                flusso.beginText();
                flusso.setFont(carattere, corpo);
                flusso.newLineAtOffset(MARGINE + x, y);
                flusso.showText(sicuro(testo));
                flusso.endText();
            } catch (IOException eccezione) {
                throw new UncheckedIOException(eccezione);
            }
            if (!restaSullaRiga) {
                y -= RIGA + corpo / 4;
            }
        }

        private void linea() {
            try {
                flusso.moveTo(MARGINE, y);
                flusso.lineTo(MARGINE + LARGHEZZA, y);
                flusso.stroke();
            } catch (IOException eccezione) {
                throw new UncheckedIOException(eccezione);
            }
        }

        /**
         * Chiude il documento, dopo aver scritto i piedi di pagina.
         *
         * <p>I piedi si scrivono <strong>alla fine</strong> e non via via,
         * perché «Pagina 1 di 3» richiede di sapere quante sono, e quante sono
         * si sa solo quando non se ne aggiungono più.
         */
        private byte[] chiudi() {
            try {
                flusso.close();
                flusso = null;

                int quante = documento.getNumberOfPages();
                for (int i = 0; i < quante; i++) {
                    try (PDPageContentStream piede = new PDPageContentStream(documento,
                            documento.getPage(i),
                            PDPageContentStream.AppendMode.APPEND, true)) {
                        piede.beginText();
                        piede.setFont(NORMALE, 8);
                        piede.newLineAtOffset(MARGINE, MARGINE - 10);
                        piede.showText(sicuro(azienda + " · documento generato dal gestionale"));
                        piede.endText();

                        piede.beginText();
                        piede.setFont(NORMALE, 8);
                        piede.newLineAtOffset(MARGINE + LARGHEZZA - 70, MARGINE - 10);
                        piede.showText("Pagina " + (i + 1) + " di " + quante);
                        piede.endText();
                    }
                }

                ByteArrayOutputStream fuori = new ByteArrayOutputStream();
                documento.save(fuori);
                documento.close();
                return fuori.toByteArray();
            } catch (IOException eccezione) {
                throw new UncheckedIOException(eccezione);
            }
        }
    }

    /**
     * Il testo ridotto a ciò che i caratteri standard del PDF sanno scrivere.
     *
     * <p>I quattordici caratteri base di un PDF coprono l'alfabeto latino
     * esteso e poco altro: a uno al di fuori — un nome in cirillico, un
     * ideogramma — PDFBox risponde con un'eccezione, e un consuntivo che non
     * esce perché una persona si chiama in un altro alfabeto sarebbe un
     * guasto peggiore del nome scritto male.
     *
     * <p>Un carattere incorporato risolverebbe il problema alla radice, ma
     * vorrebbe dire aggiungere un file di font al jar e scegliere quale: una
     * decisione che si prende quando serve davvero, non per un caso che questo
     * gestionale non ha ancora visto. Il punto interrogativo dice che lì c'era
     * qualcosa, invece di far sparire una lettera in silenzio.
     */
    private static String sicuro(String testo) {
        // Prima i segni tipografici che un copia-incolla produce senza che
        // nessuno li abbia scelti: lineette lunghe, apostrofi e virgolette
        // «belle», puntini di sospensione. Hanno tutti un equivalente che vuol
        // dire la stessa cosa, e tradurli è meglio che bucarli.
        String tradotto = testo
                .replace('–', '-').replace('—', '-')
                .replace('‘', '\'').replace('’', '\'')
                .replace('“', '"').replace('”', '"')
                .replace("…", "...");

        StringBuilder pulito = new StringBuilder(tradotto.length());
        for (char lettera : tradotto.toCharArray()) {
            // Latino base e latino esteso, saltando l'intervallo 127-159: lì
            // la codifica dei PDF mette glifi propri, che non sono i caratteri
            // che quei numeri valgono in Unicode.
            if ((lettera >= 32 && lettera <= 126) || (lettera >= 160 && lettera <= 255)) {
                pulito.append(lettera);
            } else {
                pulito.append('?');
            }
        }
        return pulito.toString();
    }
}
