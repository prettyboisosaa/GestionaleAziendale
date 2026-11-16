-- Il nome dell'azienda, per i documenti che escono dal gestionale.
--
-- Nasce con l'esportazione dei consuntivi: un rapporto ore che gira fuori
-- dall'applicazione — stampato, allegato a una mail, messo in un archivio —
-- deve dire di chi è, e fino a qui il nome dell'azienda stava solo nel titolo
-- della pagina del browser, che su un PDF non c'è.
--
-- È un'impostazione e non una costante nel codice perché è il solo dato di
-- questo gestionale che **cambia con chi lo installa**: la ragione sociale si
-- scrive una volta e non si ricompila niente.
--
-- Il valore di ripiego sta anche in `ServizioReport`, come per ogni altra
-- impostazione: una riga cancellata a mano non deve far uscire un documento
-- senza intestazione.
INSERT INTO impostazione (chiave, valore, descrizione)
VALUES ('azienda.nome', 'Anitia',
        'La ragione sociale che compare in testa ai documenti esportati.');
