package com.anitia.backend.report;

import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Il consuntivo del tempo: su cosa ha lavorato ciascuno, e in che proporzione.
 *
 * <p><strong>Nessun permesso nuovo.</strong> Entrambe le rotte stanno su
 * {@code TEMPO_VISUALIZZA_TUTTI}, che dice già «vedi il tempo registrato da
 * tutti»: {@code /api/tempo/utente/{id}} espone a chi lo ha le stesse sessioni
 * con lavoro e task dentro, e questo report ne è il riassunto. Un permesso in
 * più costerebbe una migrazione e una riga nell'editor dei ruoli per
 * esprimere, in cambio, combinazioni che nessuno vuole — il totale senza il
 * dettaglio. È lo stesso ragionamento che {@code TempoController} fa per non
 * inventarsi un permesso sul timer.
 *
 * <p>A differenza di {@code /api/tempo/utente/{id}} qui non si accetta
 * {@code TEMPO_VISUALIZZA_LAVORO}: quel permesso autorizza a vedere il tempo
 * di chi lavora ai propri lavori, mentre questo report è <em>globale</em> per
 * costruzione — somma anche le ore andate sui lavori di cui chi guarda non sa
 * niente. Limitarlo vorrebbe dire ricalcolare ogni percentuale su un
 * denominatore parziale, cioè un report che risponde a una domanda diversa da
 * quella scritta sopra.
 *
 * <p><strong>Due rotte e non un albero unico.</strong> La panoramica deve
 * restare leggera anche su un anno, e la ripartizione completa di tutte le
 * persone sarebbe quasi sempre tempo speso per righe che nessuno apre. Si
 * scende di un livello alla volta: una chiamata per persona espansa. Le task
 * invece arrivano già dentro i lavori, perché sono poche e il terzo livello
 * deve aprirsi senza attesa.
 */
@RestController
@RequestMapping("/api/report")
public class ReportController {

    private final ServizioReport servizio;

    ReportController(ServizioReport servizio) {
        this.servizio = servizio;
    }

    /**
     * Quanto ha registrato ciascuno fra due date, estremi compresi.
     *
     * <p>Le date sono obbligatorie e non hanno un valore di ripiego: un
     * consuntivo senza periodo non vuol dire niente, e un periodo scelto dal
     * server sarebbe un numero che chi legge crede di avere chiesto. Se
     * mancano, Spring risponde 400.
     */
    @GetMapping("/persone")
    @PreAuthorize("hasAuthority('TEMPO_VISUALIZZA_TUTTI')")
    public ReportPersone persone(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate da,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate a) {
        return servizio.persone(da, a);
    }

    /** Su che cosa è andato il tempo di una persona, lavoro per lavoro. */
    @GetMapping("/persone/{utenteId}")
    @PreAuthorize("hasAuthority('TEMPO_VISUALIZZA_TUTTI')")
    public ReportPersona persona(
            @PathVariable Long utenteId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate da,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate a) {
        return servizio.persona(utenteId, da, a);
    }

    // --- l'esportazione -----------------------------------------------------
    //
    // Quattro rotte e non una con un parametro `formato`: il formato è nel
    // percorso perché **fa parte di che cosa si sta chiedendo**, e un indirizzo
    // che finisce in `.pdf` è quello che un browser, un segnalibro e un log
    // sanno leggere senza spiegazioni. Un `?formato=PDF` costringerebbe anche
    // a decidere che cosa risponde un valore che non esiste.
    //
    // Il formato sta **dopo** il nome e non attaccato all'identificativo della
    // persona (`/persone/3.pdf`): lì il numero e l'estensione finirebbero nello
    // stesso segmento, e quale pezzo sia la variabile lo deciderebbe una regola
    // di confronto invece del percorso.
    //
    // Lo stesso permesso delle due rotte qui sopra, ed è tutto quello che
    // serve: scaricare un consuntivo non è un potere in più di guardarlo: è
    // lo stesso dato, in un file invece che a schermo. Un permesso nuovo
    // renderebbe esprimibile «può leggere il report ma non portarselo via»,
    // che è una distinzione che non si può far rispettare — chi legge può
    // sempre copiare — e che quindi mentirebbe a chi la configura.

    /** Il riepilogo di tutti come tabella, da aprire in un foglio di calcolo. */
    @GetMapping("/persone/esportazione.csv")
    @PreAuthorize("hasAuthority('TEMPO_VISUALIZZA_TUTTI')")
    public ResponseEntity<byte[]> personeCsv(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate da,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate a) {
        return servizio.personeInCsv(da, a).risposta();
    }

    /** Il riepilogo di tutti come documento, da archiviare o allegare. */
    @GetMapping("/persone/esportazione.pdf")
    @PreAuthorize("hasAuthority('TEMPO_VISUALIZZA_TUTTI')")
    public ResponseEntity<byte[]> personePdf(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate da,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate a,
            @AuthenticationPrincipal UserDetails utente) {
        return servizio.personeInPdf(utente, da, a).risposta();
    }

    /** Il dettaglio di una persona come tabella. */
    @GetMapping("/persone/{utenteId}/esportazione.csv")
    @PreAuthorize("hasAuthority('TEMPO_VISUALIZZA_TUTTI')")
    public ResponseEntity<byte[]> personaCsv(
            @PathVariable Long utenteId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate da,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate a) {
        return servizio.personaInCsv(utenteId, da, a).risposta();
    }

    /** Il dettaglio di una persona come documento. */
    @GetMapping("/persone/{utenteId}/esportazione.pdf")
    @PreAuthorize("hasAuthority('TEMPO_VISUALIZZA_TUTTI')")
    public ResponseEntity<byte[]> personaPdf(
            @PathVariable Long utenteId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate da,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate a,
            @AuthenticationPrincipal UserDetails utente) {
        return servizio.personaInPdf(utente, utenteId, da, a).risposta();
    }
}
