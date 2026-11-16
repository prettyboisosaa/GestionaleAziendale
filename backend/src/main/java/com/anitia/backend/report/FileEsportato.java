package com.anitia.backend.report;

import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

/**
 * Un file pronto da scaricare: come si chiama, che cos'è, e i suoi byte.
 *
 * <p>Esiste per tenere il <strong>nome</strong> attaccato al contenuto fino
 * alla risposta HTTP. Il nome fa parte dello standard quanto l'intestazione
 * del documento — è la sola cosa che sopravvive quando il file viene inoltrato
 * — e calcolarlo nel controller vorrebbe dire due posti che sanno come si
 * chiamano i rapporti di questo gestionale.
 */
record FileEsportato(String nome, MediaType tipo, byte[] contenuto) {

    /**
     * La risposta da mandare al browser.
     *
     * <p>{@code attachment} e non {@code inline}: un consuntivo si scarica e
     * si archivia, e aprirlo dentro la scheda del gestionale lo farebbe
     * perdere al primo clic su «indietro».
     *
     * <p>Il nome viaggia in due forme, e non è ridondanza: {@code filename}
     * con i soli caratteri ASCII per i client vecchi, {@code filename*} con la
     * codifica che regge gli accenti. {@link ContentDisposition} le scrive
     * tutte e due da sé, e scriverle a mano è il modo classico di vedersi
     * arrivare un file che si chiama «_____.pdf».
     */
    ResponseEntity<byte[]> risposta() {
        return ResponseEntity.ok()
                .contentType(tipo)
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(nome).build().toString())
                .body(contenuto);
    }
}
