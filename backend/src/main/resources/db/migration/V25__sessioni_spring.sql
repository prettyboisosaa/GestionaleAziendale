-- =====================================================================
-- V25 - Le sessioni HTTP nel database, non nella memoria del processo
--
-- Fino a qui la sessione viveva in Tomcat, e un riavvio o un redeploy
-- del backend faceva ricadere il login a tutti i collegati. Era scritto
-- come lacuna aperta in resources/RILASCIO.md, sezione 7, e detto alle
-- persone in CONSEGNA.md. Da qui la sessione vive in queste due tabelle.
--
-- Non e' un passaggio a token: era stato valutato e scartato. Il cookie
-- resta, e restano HttpOnly, SameSite=Strict e il CSRF disattivato che
-- su quel SameSite si appoggia.
--
-- ATTENZIONE, due parole che in questo schema significano cose diverse:
-- `sessione_task` e le tabelle della V15, della V18 e della V20 sono il
-- TRACCIAMENTO DEL LAVORO delle persone, cioe' quanto hanno lavorato e
-- su che cosa. Non hanno niente a che vedere con le sessioni HTTP di
-- questo file, che sono «chi e' collegato adesso». Chi cerca «sessione»
-- fra le migrazioni trova sei file e due mondi.
--
-- ---------------------------------------------------------------------
-- QUESTO SCHEMA NON E' NOSTRO
-- ---------------------------------------------------------------------
-- Nomi di tabelle, di colonne e di indici sono quelli che
-- JdbcIndexedSessionRepository di Spring Session scrive nelle sue
-- query: non sono liberi. Rinominare una colonna per farla assomigliare
-- al resto dello schema - minuscole, prefissi, italiano - rompe
-- l'applicazione a tempo di ESECUZIONE e non di avvio, cioe' nel modo
-- piu' scomodo. Il maiuscolo va tenuto: su Linux MySQL gira con
-- lower_case_table_names=0 e `spring_session` non e' `SPRING_SESSION`.
--
-- E' la traduzione a MySQL di
-- classpath:org/springframework/session/jdbc/schema-mysql.sql
-- (Spring Session 4.1.1).
--
-- ---------------------------------------------------------------------
-- PERCHE' QUI, E NON LASCIATA FARE A SPRING
-- ---------------------------------------------------------------------
-- Spring Session saprebbe creare queste tabelle da se'. Ma lo farebbe
-- con l'utenza dell'applicazione, `gestionale`, che ha soltanto SELECT,
-- INSERT, UPDATE e DELETE e NON ha CREATE - di proposito, vedi
-- db-init/10-utenze.sh. L'avvio morirebbe con
-- «CREATE command denied to user 'gestionale'».
--
-- Lo schema lo cambia solo Flyway, con `gestionale_flyway`, qui come per
-- tutto il resto. Il divieto all'applicazione di provarci e' la riga
-- spring.session.jdbc.initialize-schema=never di application.properties:
-- le due cose vanno insieme, e togliere quella riga rimette in piedi il
-- problema che questo commento descrive.
--
-- Non sono entita' JPA e non devono diventarlo. ddl-auto=validate
-- confronta le entita' mappate con lo schema e non guarda le tabelle che
-- nessuna entita' dichiara, esattamente come non guarda
-- flyway_schema_history.
--
-- Nessun GRANT da aggiungere: i privilegi dell'utenza applicativa sono
-- concessi sull'intero schema, quindi coprono anche queste due tabelle
-- appena nascono.
-- =====================================================================


-- --- La sessione ------------------------------------------------------
--
-- PRIMARY_ID e SESSION_ID sono due cose diverse e servono entrambe.
-- SESSION_ID e' il valore che viaggia nel cookie, e CAMBIA a ogni
-- changeSessionId(): e' la difesa dal session fixation che
-- AutenticazioneController fa al login. PRIMARY_ID e' l'identita'
-- stabile della riga, quella a cui si agganciano gli attributi. Fossero
-- una sola colonna, il cambio di identificativo al login dovrebbe
-- riscrivere anche le righe figlie.
--
-- I tempi sono BIGINT di millisecondi e non DATETIME perche' li scrive
-- System.currentTimeMillis() lato Java. Farli passare da un tipo
-- temporale del database vorrebbe dire far dipendere la scadenza delle
-- sessioni dal fuso orario del server.
--
-- PRINCIPAL_NAME e' l'email di chi e' collegato, e la scrive Spring
-- Session leggendola dal contesto di sicurezza. Serve a
-- findByPrincipalName(), che e' la via per «chiudi tutte le sessioni di
-- questa persona»: nel gestionale non la usa nessuno - chi disattiva un
-- utente conta su FiltroUtenteAggiornato - ma l'indice fa parte dello
-- schema che la libreria si aspetta.
CREATE TABLE SPRING_SESSION (
    PRIMARY_ID            CHAR(36)     NOT NULL,
    SESSION_ID            CHAR(36)     NOT NULL,
    CREATION_TIME         BIGINT       NOT NULL,
    LAST_ACCESS_TIME      BIGINT       NOT NULL,
    MAX_INACTIVE_INTERVAL INT          NOT NULL,   -- secondi di INATTIVITA': 1800, da server.servlet.session.timeout
    EXPIRY_TIME           BIGINT       NOT NULL,
    PRINCIPAL_NAME        VARCHAR(100) NULL,       -- l'email di chi e' collegato

    CONSTRAINT SPRING_SESSION_PK PRIMARY KEY (PRIMARY_ID)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- IX1 e' UNIQUE perche' e' la ricerca che si fa a OGNI richiesta,
-- partendo dal valore del cookie. IX2 serve al solo job di pulizia, che
-- ogni minuto cancella le sessioni scadute: senza, quella DELETE
-- scansionerebbe la tabella intera ogni sessanta secondi.
CREATE UNIQUE INDEX SPRING_SESSION_IX1 ON SPRING_SESSION (SESSION_ID);
CREATE INDEX SPRING_SESSION_IX2 ON SPRING_SESSION (EXPIRY_TIME);
CREATE INDEX SPRING_SESSION_IX3 ON SPRING_SESSION (PRINCIPAL_NAME);


-- --- Il contenuto della sessione --------------------------------------
--
-- Una riga per attributo. Nel gestionale ce n'e' UNO SOLO,
-- SPRING_SECURITY_CONTEXT, con dentro il principale UtenteCollegato:
-- nessun controller e nessun servizio mette niente in sessione, non
-- esiste un setAttribute() ne' un @SessionAttributes in tutto
-- backend/src/main.
--
-- BLOB e non LONGBLOB: il contesto di sicurezza serializzato sta in
-- qualche kilobyte, e i 64 KB del BLOB sono abbondanti. Un LONGBLOB
-- inviterebbe a usare la sessione come deposito, che e' il modo di
-- trasformare una riga per utente collegato in un problema. Se un giorno
-- servisse davvero, e' un ALTER.
--
-- La serializzazione e' quella nativa di Java, quindi questi byte li
-- scrive una compilazione e li rilegge quella dopo: e' per questo che
-- UtenteCollegato dichiara un serialVersionUID fissato a mano.
--
-- ROW_FORMAT=DYNAMIC e' obbligatorio, non estetico: la chiave primaria
-- composta misura 36*4 + 200*4 = 944 byte in utf8mb4, e con
-- ROW_FORMAT=COMPACT il limite di prefisso di InnoDB e' 767 - la CREATE
-- TABLE fallirebbe con «Specified key was too long». MySQL 8.4 ha gia'
-- innodb_default_row_format=dynamic, quindi passerebbe anche tacendo; si
-- dichiara perche' una variabile di server cambiata altrove non deve
-- poter rompere una migrazione.
--
-- ON DELETE CASCADE: cancellare la sessione - al logout, alla
-- invalidate() di FiltroUtenteAggiornato quando un utente viene
-- disattivato, al passaggio del job di pulizia - deve portarsi via il
-- suo contenuto. Senza, resterebbero orfani i byte di un contesto di
-- sicurezza.
CREATE TABLE SPRING_SESSION_ATTRIBUTES (
    SESSION_PRIMARY_ID CHAR(36)     NOT NULL,
    ATTRIBUTE_NAME     VARCHAR(200) NOT NULL,   -- nel gestionale sempre SPRING_SECURITY_CONTEXT
    ATTRIBUTE_BYTES    BLOB         NOT NULL,   -- serializzazione Java del SecurityContext

    CONSTRAINT SPRING_SESSION_ATTRIBUTES_PK
        PRIMARY KEY (SESSION_PRIMARY_ID, ATTRIBUTE_NAME),
    CONSTRAINT SPRING_SESSION_ATTRIBUTES_FK
        FOREIGN KEY (SESSION_PRIMARY_ID) REFERENCES SPRING_SESSION (PRIMARY_ID)
        ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
