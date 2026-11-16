# Gestionale Anitia

[![ci](https://github.com/prettyboisosaa/GestionaleAziendale/actions/workflows/ci.yml/badge.svg)](https://github.com/prettyboisosaa/GestionaleAziendale/actions/workflows/ci.yml)

Gestionale interno per l'assegnazione di lavori e task ai dipendenti, con
gestione del **monte ore**: ogni progetto ha un budget di ore che si
distribuisce fra le sue task, i dipendenti registrano le ore lavorate giorno
per giorno, e quando le ore non bastano c'è un percorso tracciato per ottenerne
altre.

| | |
|---|---|
| **Backend** | Spring Boot 4.1 su Java 25, MySQL 8.4, Flyway, Spring Security con autenticazione a sessione |
| **Frontend** | React 19 + TypeScript + Vite, senza librerie di UI |
| **Esecuzione** | Docker Compose su un host solo; i manifest Kubernetes esistono ma non sono mai stati eseguiti |

---

## Avvio rapido

Servono **Docker Desktop** e un **JDK 25+**; Node 22+ per il frontend.

```bash
cd backend && ./mvnw spring-boot:run      # il database lo avvia da sé
cd frontend && npm install && npm run dev # in un altro terminale
```

L'applicazione è su **<http://localhost:5173>**. Su Windows, se `./mvnw` si
lamenta di `JAVA_HOME`, c'è `backend\avvia.ps1`.

Utenti di prova, indirizzi dei servizi e diagnostica: **[SVILUPPO.md](SVILUPPO.md)**.

---

## La documentazione

| documento | risponde a |
|---|---|
| **[SVILUPPO.md](SVILUPPO.md)** | come lo avvio, con che utenti entro, perché non parte, come scrivo una migrazione |
| **[ARCHITETTURA.md](ARCHITETTURA.md)** | perché è fatto così, quali rotte espone e con quali permessi, come è composta l'infrastruttura |
| [`MD files/`](resources/MD%20files/) · [`design system/`](resources/design%20system/) · [calendario.md](resources/calendario.md) | i documenti di progetto per singola funzionalità |

---

## Le due idee che tengono insieme tutto

**I permessi, non i ruoli, decidono.** Cosa può fare un utente dipende solo dai
permessi effettivi — la vista `permesso_effettivo` combina ruolo, scostamenti
per singola persona e stato dell'utente, e un utente disattivato non ha nessun
permesso. I permessi sono riletti a ogni richiesta, quindi una revoca ha effetto
immediato. Dettaglio in [ARCHITETTURA §2.2](ARCHITETTURA.md#22-i-permessi-non-i-ruoli-decidono).

**I totali non si salvano mai.**

```
ore libere del lavoro     = monte_ore − SUM(task.ore_allocate)
ore consumate di una task = SUM(sessione_task.minuti) / 60
task in sforamento        = ore consumate > ore allocate
```

Si calcolano al volo, quindi lo sforamento di una task compare da sé appena il
tempo misurato supera il budget: nessun codice deve ricordarsi di marcarla. Ciò
che si salva è la **storia** — `movimento_ore` registra ogni variazione con
autore, data e motivo, e nessuna riga si cancella.

Il percorso completo: l'amministratore crea il lavoro e ne fissa il monte ore →
il responsabile crea le task e alloca le ore → il dipendente avvia, mette in
pausa e completa, e il tempo si registra da sé → se il pool non basta il
responsabile apre una **richiesta di ore**, che l'amministratore valuta con
tutti i numeri davanti. Il resoconto è in
[`MD files/monte_ore_report.md`](resources/MD%20files/done/monte_ore_report.md).

---

## Le rotte

La fonte autorevole è **Swagger**, su <http://localhost:8080/swagger-ui.html>
(in produzione è spento di proposito). Il riassunto navigabile di tutte le
rotte, **con il permesso che ciascuna pretende**, è in
[ARCHITETTURA §3](ARCHITETTURA.md#3-le-rotte): autenticazione, giornata di
lavoro, lavori, task, monte ore e richieste, assenze, consuntivi, utenti e
ruoli.

---

## In produzione

**Non c'è ancora un modo di rilasciare.** Quello che c'era — un host in LAN con
`compose.prod.yml`, le utenze create da `db-init/`, il profilo `prod` e le sue
procedure — è stato tolto: descriveva un'installazione che non è in linea con il
modo in cui l'organizzazione rilascia (repository nell'organizzazione, CI
condivisa, stack su Portainer, un nome DNS dietro il proxy aziendale).

Si ricostruisce come «deploy nuovo» quando saranno noti il registry delle
immagini, dove vive il database e come si aggancia la CI condivisa. Quello che
il deploy nuovo dovrà rispettare — e che vale ancora, perché riguarda
l'applicazione e non l'infrastruttura — è elencato in
[ARCHITETTURA §4](ARCHITETTURA.md#4-linfrastruttura).

> ⚠️ Nel frattempo si avvia **solo in sviluppo**. Il profilo `prod` non esiste
> più: avviare con `SPRING_PROFILES_ACTIVE=prod` non fallisce, trova solo le
> proprietà di sviluppo — Hibernate che riscrive lo schema e i dati di prova.
> Su un database vero è il guasto peggiore, perché non somiglia a un errore.

Quello che si può recuperare dalla storia, quando servirà:
`git log --diff-filter=D -- compose.prod.yml db-init k8s resources/RILASCIO.md`.

---

## Struttura

```
GestionaleAziendale/
├── backend/              Spring Boot — un pacchetto per dominio
│   └── src/main/
│       ├── java/com/anitia/backend/
│       │   ├── assenza/ autenticazione/ dashboard/ impostazione/
│       │   ├── lavoro/ ore/ permesso/ report/ ruolo/
│       │   ├── sicurezza/ task/ tempo/ utente/
│       └── resources/db/
│           ├── migration/        lo schema, versionato
│           └── dev/              dati di prova, esclusi dal jar
├── frontend/             React + Vite — stessi domini del backend
│   └── src/
│       ├── api/          il wrapper di fetch e la traduzione degli errori
│       ├── componenti/   barra superiore e rotte protette
│       └── stato/        lo stato condiviso
├── resources/            documentazione e materiale di progetto
│   ├── calendario.md     il calendario lavorativo
│   ├── MD files/         i documenti per singola funzionalità
│   ├── design system/    le tavole del disegno
│   └── postman/          collezioni per provare le API a mano
└── docker-compose.yml    lo sviluppo
```

Nomi di classi, campi, tabelle e classi CSS sono **in italiano**, e i commenti
spiegano il *perché* delle scelte, non il *cosa*. È una convenzione del
progetto: conviene seguirla.
