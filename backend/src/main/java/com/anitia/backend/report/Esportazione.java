package com.anitia.backend.report;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;

/**
 * Le convenzioni che ogni file esportato da questo gestionale rispetta.
 *
 * <p>Esiste perché un rapporto ore che esce dall'applicazione — stampato,
 * allegato a una mail, messo in un archivio — <strong>è un atto
 * aziendale</strong>: tiene le ore di ogni persona, e chi lo riceve non ha
 * modo di controllarle. Un documento del genere deve uscire sempre uguale,
 * altrimenti due estrazioni dello stesso mese che non si somigliano
 * costringono chi legge a chiedersi quale sia quella buona.
 *
 * <p>Qui stanno le regole comuni ai due formati, scritte una volta sola perché
 * una seconda copia prima o poi arrotonderebbe le ore in un modo nel CSV e in
 * un altro nel PDF — e sarebbe il peggiore dei difetti possibili in un
 * consuntivo, perché non si vede.
 */
final class Esportazione {

    /** Come si scrive un giorno in un documento italiano. */
    static final DateTimeFormatter GIORNO = DateTimeFormatter.ofPattern("dd/MM/yyyy");

    /** Come si scrive un giorno dentro il nome di un file: ordinabile. */
    static final DateTimeFormatter GIORNO_FILE = DateTimeFormatter.ISO_LOCAL_DATE;

    private Esportazione() {
    }

    /**
     * I minuti come ore decimali, con due cifre.
     *
     * <p>Due cifre e arrotondamento a mezzo in su: <strong>sono gli stessi
     * della lettura</strong>, cioè di {@code ROUND(SUM(minuti) / 60, 2)} che
     * le query native del consuntivo fanno dire al database. Se qui si
     * arrotondasse diversamente, il totale di un lavoro letto a schermo e
     * quello letto nel file esportato non coinciderebbero per pochi centesimi
     * — e nessuno saprebbe spiegare quale dei due è sbagliato.
     *
     * <p>Decimali e non «ore e minuti»: queste cifre si sommano, e un foglio
     * di calcolo non somma «7h 30m». La forma leggibile — quella con la h —
     * resta nelle schermate, dove i numeri si guardano e non si sommano.
     */
    static BigDecimal ore(long minuti) {
        return BigDecimal.valueOf(minuti).divide(BigDecimal.valueOf(60), 2,
                RoundingMode.HALF_UP);
    }

    /**
     * Il nome del file: {@code ore_<cosa>_<dal>_<al>.<estensione>}.
     *
     * <p>Comincia sempre con {@code ore} e porta il periodo in forma ISO,
     * quindi in una cartella i rapporti si ordinano da sé per data e si
     * riconoscono senza aprirli. È la sola parte dello standard che vive fuori
     * dal documento, ed è quella che conta quando il file viene inoltrato: il
     * nome sopravvive al passaggio, l'intestazione la legge solo chi apre.
     *
     * <p>{@code cosa} è «persone» per il riepilogo di tutti, oppure il cognome
     * e il nome di chi è riportato. Tutto in minuscolo e senza spazi, perché
     * un nome di file attraversa sistemi che sugli spazi e sugli accenti non
     * vanno d'accordo.
     */
    static String nomeFile(String cosa, LocalDate da, LocalDate a, String estensione) {
        return "ore_" + ripulito(cosa)
                + "_" + GIORNO_FILE.format(da)
                + "_" + GIORNO_FILE.format(a)
                + "." + estensione;
    }

    /**
     * Un pezzo di nome proprio ridotto a lettere, cifre e trattini.
     *
     * <p>Gli accenti si sciolgono nella lettera sotto — «Niccolò» diventa
     * «niccolo» — invece di sparire: un cognome mutilato in un nome di file è
     * peggio di uno traslitterato, perché chi cerca «Niccolò» non trova
     * «niccol».
     */
    private static String ripulito(String grezzo) {
        String piatto = java.text.Normalizer.normalize(grezzo, java.text.Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "");
        return piatto.toLowerCase(java.util.Locale.ITALIAN)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("(^-|-$)", "");
    }

    /** «Rossi Mario», come si nomina una persona in un documento. */
    static String persona(String cognome, String nome) {
        return cognome + " " + nome;
    }
}
