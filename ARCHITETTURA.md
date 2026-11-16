# Architettura

Le scelte di struttura del gestionale, le rotte che espone e l'infrastruttura
che lo esegue. Dice **perché** il sistema è fatto così; il *come si avvia* sta
in [SVILUPPO.md](SVILUPPO.md). Il rilascio è da rifare: vedi §4.

Dove una scelta ha una conseguenza scomoda, è scritta qui accanto alla scelta.
Una decisione di cui si ricorda solo il beneficio è una decisione che prima o
poi qualcuno disfa per sbaglio.

---

## 1. La forma del sistema

Tre livelli, e **un solo ingresso pubblico**. Il backend e il database non
pubblicano porte: ci si arriva solo dalla rete interna del compose.

```
browser ──80──▶ frontend            nginx + la SPA compilata
                   │                 proxy_pass /api ──▶ backend
                   ▼
                backend             Spring Boot, porta 8080, non pubblicata
                   │                 JDBC
                   ▼
                db                  MySQL 8.4, nessuna porta pubblicata
```

Il browser vede **una sola origine**, e non è una comodità: il cookie di
sessione è `SameSite=Strict`, quindi da un'origine diversa il browser non lo
allegherebbe e nessuno riuscirebbe ad autenticarsi. È la ragione per cui in
sviluppo le chiamate passano dal proxy di Vite e in produzione da quello di
nginx, invece di parlare al backend direttamente.

In sviluppo lo schema cambia solo nel primo anello: Vite serve la SPA sulla
5173 e inoltra `/api` alla 8080. Il resto è identico.

---

## 2. Le scelte architetturali

### 2.1 L'autenticazione sta in un cookie di sessione, non in un token

`SESSION`, `HttpOnly`, `SameSite=Strict`, scadenza a 30 minuti di
inattività. Nessun JWT, nessun segreto di firma da custodire o ruotare, nessuna
revoca da inventare: il logout è la sessione che muore.

I token sono stati valutati e scartati, e la ragione è nel §2.2: i permessi
sono *server-authoritative*, riletti dal database a ogni richiesta per avere la
revoca immediata. Un token autoportante è il paradigma opposto — mettere i
permessi nei claim vuol dire tornare alla fotografia scattata al login, e
tenerli fuori vuol dire pagare le stesse query senza nessun guadagno. In un
browser, inoltre, costringe a scegliere fra perdere `HttpOnly` (token leggibile
da JavaScript, quindi esfiltrabile con un XSS) e riaccendere il CSRF.

**I token CSRF sono disattivati di proposito** (`ConfigurazioneSicurezza`), e
la difesa è `SameSite=Strict`: un sito terzo non può far partire una richiesta
che porti con sé il cookie. Le due cose vanno insieme — chi un giorno
allentasse il `SameSite` deve riaccendere il CSRF nello stesso commit.
Dalla V25 quell'attributo non lo scrive più il contenitore servlet ma il bean
di `ConfigurazioneSessione`: è lì che la difesa viene garantita, e un controllo
in `ci.yml` guarda l'intestazione vera, perché una regressione su questo punto
non produrrebbe nessun errore.

**Dove vivono le sessioni:** nelle tabelle `SPRING_SESSION` e
`SPRING_SESSION_ATTRIBUTES` dello stesso MySQL (Spring Session JDBC, V25), non
più nella memoria del processo. Un riavvio o un redeploy del backend **non fa
più ricadere il login a nessuno**.

Il costo è una lettura e una scrittura in più per richiesta, sulla stessa
connessione che la richiesta usa già: trascurabile a questa scala. La
conseguenza vera è un'altra, e va detta: l'autenticazione ora dipende dal
database. Se MySQL è giù non è più solo «i dati non si leggono», è «nessuno è
autenticato» — in pratica indifferente, perché senza database il gestionale non
serve a niente comunque.

Il backend gira comunque in **una sola istanza**, ma non è più questo il
vincolo: l'archivio condiviso ora c'è. Restano due ragioni, e il deploy nuovo
dovrà tenerne conto prima di mettere in piedi una seconda copia: Flyway parte
all'avvio di **ogni** processo, e il rate limit dei tentativi di accesso è
ancora stato in memoria — due istanze vorrebbero dire il doppio dei tentativi
prima di bloccare.

### 2.2 I permessi, non i ruoli, decidono

Cosa può fare un utente dipende **solo dai permessi effettivi**. Il nome del
ruolo non compare in nessun controllo.

- Il **catalogo dei permessi** è fisso: si estende solo con una migrazione.
- I **ruoli** si creano e si modificano dall'applicazione. Il ruolo *protetto*
  ha sempre tutti i permessi, quindi ogni migrazione che aggiunge un permesso
  deve concederlo anche a lui.
- `utente_permesso` tiene gli **scostamenti per singola persona**, nelle due
  direzioni: un permesso dato a uno solo, o tolto a uno solo nonostante il
  ruolo glielo dia.
- La vista `permesso_effettivo` risolve ruolo + scostamenti + stato
  dell'utente. **Un utente disattivato non ha nessun permesso**, e questo è
  provato da un test (`UtenteRepositoryTest`).

I permessi sono **riletti dal database a ogni richiesta**: togliere un permesso
ha effetto immediato, senza aspettare la scadenza della sessione. Si paga una
query per richiesta e si guadagna che una revoca sia davvero una revoca.

Il controllo è a **due livelli**, e servono entrambi:

| livello | cosa decide | esempio |
|---|---|---|
| `@PreAuthorize` sulla rotta | hai il permesso in assoluto? | `TASK_GESTISCI_PROPRI` |
| il servizio | su *questo* dato? | «*propri* lavori», «le task a cui sei assegnato» |

Il secondo non si esprime in un'annotazione, quindi non ci si prova: le rotte
dichiarano il requisito minimo e il servizio rifinisce.

Dalla **V24** la vista è `SQL SECURITY INVOKER` e non `DEFINER`: con due utenze
di database una vista legata al proprio creatore si rompe al ripristino di un
dump su un'altra installazione (`ERROR 1449: The user specified as a definer
does not exist`).

### 2.3 Niente si cancella

Un lavoro si *annulla*, una task si *annulla*, un'assegnazione si rimuove
valorizzando `rimossa_il`, una sessione sbagliata esce dai conti con
`annullata_il` ma **la riga resta**. Nessuna eccezione.

**Perché:** una cancellazione fisica porterebbe via le ore registrate, cioè la
traccia del lavoro svolto da una persona. In un gestionale di ore quella
traccia è il prodotto, non un effetto collaterale.

### 2.4 I totali non si salvano mai

```
ore libere del lavoro     = monte_ore − SUM(task.ore_allocate)
ore consumate di una task = SUM(sessione_task.minuti) / 60
task in sforamento        = ore consumate > ore allocate
```

Tutto calcolato al volo. **La conseguenza utile:** lo sforamento compare da sé
appena il tempo misurato supera il budget — mentre qualcuno ci sta lavorando,
non la sera in cui se ne ricorda. Nessun codice deve marcare niente, quindi
nessun codice può dimenticarsene.

Ciò che si salva è la **storia**: `movimento_ore` registra ogni variazione con
autore, data e motivo, e nessuna riga si cancella. È per questo che cambiare il
monte ore non distrugge la stima iniziale e a fine progetto preventivo e
consuntivo si confrontano.

**Il costo:** gli elenchi non possono fare una query per riga. I repository
usano `JOIN FETCH` e aggregazioni raggruppate — vedi 2.7.

### 2.5 Le ore sono `DECIMAL` / `BigDecimal`

Mai virgola mobile. Sono numeri destinati a essere sommati molte volte, e
`double` accumulerebbe errori che in un consuntivo si vedono.

### 2.6 Il fuso orario è `Europe/Rome`, dichiarato nelle immagini

Non nel solo compose: `ENV TZ=Europe/Rome` sta nel `Dockerfile` del backend, e
vale comunque lo si avvii.

**Perché:** senza, la JVM in container parte in **UTC** mentre il container di
MySQL sta su `Europe/Rome`, e nelle stesse tabelle finiscono due orologi a
un'ora di distanza (due in estate). `creato_il` e `aggiornato_il` li scrive
MySQL con `DEFAULT CURRENT_TIMESTAMP`; `avviata_il`, `chiusa_il` e
`stato_aggiornato_il` li scrive la JVM. Con UTC, fra mezzanotte e l'una
italiana «oggi» è ieri, e una sessione avviata alle 00:30 finisce nel giorno
sbagliato.

Chi installasse fuori dall'Italia lo sovrascrive con `-e TZ=...`.

### 2.7 `open-in-view` è disattivato

Le relazioni lazy non si possono leggere fuori dalla transazione. È una scelta
che costa lavoro in scrittura — `JOIN FETCH` espliciti nei repository — e lo
restituisce togliendo di mezzo la classe di guasti in cui una pagina esegue
cinquanta query senza che si veda nel codice.

### 2.8 Flyway è l'unica autorità sullo schema

In produzione `spring.jpa.hibernate.ddl-auto` va messo a `validate`: entità e
tabelle devono concordare, altrimenti **il backend non parte**. In sviluppo
resta `update`, perché lì è il modo di lavorare.

⚠️ Quella riga stava nel profilo `prod`, che è uscito insieme al deploy
vecchio: **oggi non c'è più nessun posto che la imposti**, ed è la prima cosa
che il deploy nuovo deve rimettere.

Ma una property è una promessa, e una variabile d'ambiente sbagliata la
rimette a `update`: **è già successo il 9 novembre 2026**, con Hibernate che ha
ricreato le tabelle eliminate dalla V17. Per questo in produzione servono
**due utenze di database** — le creava `db-init/10-utenze.sh` alla nascita del
volume, e il deploy nuovo dovrà ricrearle nel modo che l'organizzazione usa:

| utenza | privilegi | chi la usa |
|---|---|---|
| `gestionale` | `SELECT, INSERT, UPDATE, DELETE` | il processo raggiungibile dalla rete |
| `gestionale_flyway` | anche `CREATE, DROP, ALTER, INDEX, REFERENCES, CREATE VIEW, SHOW VIEW` | solo Flyway, una volta per avvio |

**I privilegi sono un vincolo, una property è una promessa**: con il DDL tolto
all'utenza applicativa, la stessa distrazione produce un errore all'avvio
invece di uno schema riscritto sotto i dati.

Non protegge i *dati* — con `SELECT` e `UPDATE` si leggono e si falsificano
tutte le ore e le assenze di tutti. Protegge lo **schema**. È contenimento del
danno, non prevenzione.

Il seed di sviluppo è escluso dal profilo `prod` (`spring.flyway.locations`) e
**anche dall'artefatto** (`maven-jar-plugin`, `db/dev/**`): prima l'unica
difesa era la riga delle properties, e dimenticare `SPRING_PROFILES_ACTIVE=prod`
su un database vuoto seminava sette utenti con una password nota, uno dei quali
amministratore. Una difesa che si disarma per distrazione non è una difesa.

### 2.9 Nessuna email, nessuna notifica

Il gestionale non ha infrastruttura di posta. **Le conseguenze, tutte
deliberate:**

- non c'è «password dimenticata»: una nuova password la assegna chi ha
  `UTENTI_RESET_PASSWORD`, dall'elenco utenti, e la comunica a voce;
- non c'è registrazione pubblica, quindi un database di produzione vuoto non ha
  **nessun** utente — il primo amministratore nasce da
  `GESTIONALE_AMMINISTRATOREINIZIALE_*` e solo se la tabella `utente` è vuota;
- ciò che una notifica annuncerebbe è messo in evidenza nelle schermate.

### 2.10 Gli errori sono `ProblemDetail`

`spring.mvc.problemdetails.enabled=true`: gli errori escono nel formato
RFC 7807, con `status`, `title` e `detail`. Il frontend li traduce in un punto
solo (`frontend/src/api/http.ts`), e lì sta anche la regola sulla sessione
scaduta: ogni **401** che non arrivi da `/login` o da `/io` riporta alla
schermata di accesso con la spiegazione, invece di lasciare una pagina che non
si aggiorna più.

### 2.11 Il tema scuro è rinviato, non escluso

`color-scheme: light`, ma i token CSS sono già strutturati per accoglierlo. La
**palette è fissa**: si aggiungono solo derivati, mai tinte nuove. Rinviare una
funzionalità lasciando la strada aperta costa poco; riaprirla dopo che
cinquanta componenti hanno scritto colori a mano costa molto.

### 2.12 I file esportati hanno uno standard, e sta in un posto solo

Un consuntivo che esce dal gestionale — stampato, allegato a una mail, messo in
un archivio — **è un atto aziendale**: tiene le ore di ogni persona, e chi lo
riceve non ha modo di controllarle. Deve uscire sempre uguale, altrimenti due
estrazioni dello stesso mese che non si somigliano costringono chi legge a
chiedersi quale sia quella buona.

Lo standard sta in `report/EsportazionePdf` e `report/EsportazioneCsv`, e le
regole comuni ai due in `report/Esportazione`:

| | **PDF** — il documento | **CSV** — il dato |
|---|---|---|
| a che serve | si archivia, si allega, si stampa | si apre in un foglio di calcolo |
| intestazione | ragione sociale, che cosa riporta, periodo in lettere, chi ha estratto e quando | nessuna: romperebbe le colonne |
| totali | in fondo, staccati da una riga | nessuno: una riga di totale rompe l'ordinamento |
| il periodo | nell'intestazione | **in ogni riga**, nelle prime due colonne |
| pagine | «Pagina X di Y» in ogni piede | — |

**Le ore sono decimali con due cifre in tutti e due**, arrotondate a mezzo in
su: sono le stesse di `ROUND(SUM(minuti) / 60, 2)` che le query del consuntivo
fanno dire al database. Arrotondare diversamente qui farebbe divergere di
centesimi il totale letto a schermo da quello letto nel file, e nessuno
saprebbe dire quale dei due è sbagliato.

**Il CSV parla il dialetto di Excel italiano**: punto e virgola, virgola
decimale, UTF-8 con il BOM. Non è trascuratezza verso lo standard — è una
scelta su chi legge: con la virgola e il punto, in un Excel configurato in
italiano finisce tutto in una colonna sola e i cognomi con l'accento diventano
simboli. Quel file lo apre una persona, non un programma.

**Il nome del file lo decide il server** — `ore_<cosa>_<dal>_<al>.<est>`, date
in ISO — ed è la sola parte dello standard che vive fuori dal documento: è
quella che conta quando il file viene inoltrato, perché il nome sopravvive al
passaggio mentre l'intestazione la legge solo chi apre.

La ragione sociale è l'impostazione `azienda.nome` (`V27`), non una costante:
è il solo dato di questo gestionale che cambia con chi lo installa.

**Nessun permesso nuovo**: l'esportazione sta su `TEMPO_VISUALIZZA_TUTTI`, lo
stesso del report a schermo. Un permesso separato renderebbe esprimibile «può
leggere il consuntivo ma non portarselo via», che non si può far rispettare —
chi legge può sempre copiare — e che quindi mentirebbe a chi lo configura.

### 2.13 I nomi sono in italiano

Classi, campi, tabelle, pacchetti, classi CSS. I commenti spiegano il
**perché**, non il *cosa*. È una convenzione del progetto e conviene seguirla:
mezzo codice in italiano e mezzo in inglese è peggio di entrambe le scelte.

---

## 3. Le rotte

La fonte autorevole è **Swagger**, generato da springdoc dalle annotazioni:

| | |
|---|---|
| pagina | <http://localhost:8080/swagger-ui.html> |
| documento OpenAPI | <http://localhost:8080/v3/api-docs> |

In **produzione sono spenti** (`springdoc.*.enabled=false` nel profilo `prod`):
l'elenco completo delle rotte, dei corpi accettati e dei codici d'errore è la
mappa di come attaccare il gestionale. Il job `stack-di-produzione` della CI
verifica che `/v3/api-docs` risponda 404 *dall'interno* del container, perché
da fuori nginx risponderebbe 200 con la pagina della SPA a qualunque percorso
sconosciuto — e quel 200 somiglierebbe a un api-docs acceso.

La tabella qui sotto è il riassunto navigabile, con il **permesso** che ogni
rotta pretende. Dove ci sono più permessi vale «almeno uno»
(`hasAnyAuthority`); il servizio rifinisce poi sul dato, come in 2.2.

### Autenticazione — `AutenticazioneController`

| | rotta | permesso |
|---|---|---|
| `POST` | `/api/autenticazione/login` | — (`permitAll`) |
| `GET` | `/api/autenticazione/io` | sessione valida |
| `POST` | `/api/autenticazione/cambio-password` | sessione valida |

Le uniche rotte raggiungibili senza autenticazione in tutto il sistema sono il
login, `/error`, il gruppo `/actuator/health` e — **solo in sviluppo** — le tre
di Swagger. Tutto il resto è `authenticated()`.

### La giornata di chi lavora — `DashboardController`, `MieTaskController`, `TempoController`

| | rotta | permesso |
|---|---|---|
| `GET` | `/api/mia-dashboard` | `TASK_VISUALIZZA_ASSEGNATE` |
| `GET` | `/api/mio-calendario` | `TASK_VISUALIZZA_ASSEGNATE` |
| `GET` | `/api/mie-task` | `TASK_VISUALIZZA_ASSEGNATE` |
| `GET` | `/api/mio-tempo` | `TASK_AGGIORNA_STATO` |
| `GET` | `/api/mio-tempo/settimana` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/mio-tempo/avvia` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/lavori/{l}/task/{t}/avvia` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/mio-tempo/pausa` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/lavori/{l}/task/{t}/completa` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/lavori/{l}/task/{t}/sessioni` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/mio-tempo/sessioni` | `TASK_AGGIORNA_STATO` |
| `PUT` | `/api/mio-tempo/sessioni/{id}` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/mio-tempo/sessioni/{id}/conferma` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/mio-tempo/sessioni/{id}/attribuisci` | `TASK_AGGIORNA_STATO` |
| `POST` | `/api/mio-tempo/sessioni/{id}/annulla` | `TASK_AGGIORNA_STATO` |

### Lavori — `LavoriController`

| | rotta | permesso |
|---|---|---|
| `GET` | `/api/lavori` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `GET` | `/api/lavori/{id}` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `GET` | `/api/lavori/{id}/kpi` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `GET` | `/api/lavori/{id}/andamento` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `GET` | `/api/lavori/{id}/movimenti` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `GET` | `/api/lavori/responsabili` | `LAVORI_ASSEGNA_RESPONSABILE` |
| `POST` | `/api/lavori` | `LAVORI_CREA` |
| `POST` | `/api/lavori/{id}/monte-ore` | `ORE_MONTE_GESTISCI` |
| `POST` | `/api/lavori/{id}/annulla` | `LAVORI_MODIFICA_TUTTI` / `_PROPRI` |
| `DELETE` | `/api/lavori/{id}` | `LAVORI_MODIFICA_TUTTI` |

### Task — `TaskController`

| | rotta | permesso |
|---|---|---|
| `GET` | `/api/lavori/{l}/task` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `GET` | `/api/lavori/{l}/task/assegnabili` | `TASK_GESTISCI_TUTTI` / `_PROPRI` |
| `POST` | `/api/lavori/{l}/task` | `TASK_GESTISCI_TUTTI` / `_PROPRI` |
| `POST` | `/api/lavori/{l}/task/{t}/stato` | `TASK_AGGIORNA_STATO`, `TASK_GESTISCI_TUTTI` / `_PROPRI` |
| `POST` | `/api/lavori/{l}/task/{t}/assegnazioni` | `TASK_GESTISCI_TUTTI` / `_PROPRI` |
| `DELETE` | `/api/lavori/{l}/task/{t}/assegnazioni/{utenteId}` | `TASK_GESTISCI_TUTTI` / `_PROPRI` |

`assegnabili` esiste per via dei team: `TASK_GESTISCI_PROPRI` lascia assegnare
solo ai dipendenti del proprio team, quindi il menu di assegnazione non mostra
tutti gli utenti. È un esempio del secondo livello di 2.2.

### Monte ore e richieste — `OreController`, `RichiesteOreController`

| | rotta | permesso |
|---|---|---|
| `GET` | `/api/lavori/{l}/ore` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `POST` | `/api/lavori/{l}/task/{t}/ore` | `ORE_ALLOCA_TUTTI` / `_PROPRI` |
| `GET` | `/api/lavori/{l}/richieste-ore` | `LAVORI_VISUALIZZA_TUTTI` / `_PROPRI` |
| `POST` | `/api/lavori/{l}/richieste-ore` | `ORE_RICHIEDI`, `ORE_ALLOCA_TUTTI`, `ORE_RICHIESTE_GESTISCI` |
| `GET` | `/api/richieste-ore` | `ORE_RICHIEDI`, `ORE_RICHIESTE_GESTISCI`, `LAVORI_VISUALIZZA_TUTTI` |
| `GET` | `/api/richieste-ore/in-attesa` | `ORE_RICHIESTE_GESTISCI` |
| `GET` | `/api/richieste-ore/{id}/contesto` | `ORE_RICHIESTE_GESTISCI` |
| `POST` | `/api/richieste-ore/{id}/gestisci` | `ORE_RICHIESTE_GESTISCI` |

`/contesto` serve a decidere: restituisce i numeri del lavoro attorno alla
richiesta, così chi approva non deve aprire tre schermate per capire se ha
senso. `gestisci` approva, approva in parte o rifiuta, e l'approvazione alza il
monte ore scrivendo un `movimento_ore` (2.4).

### Assenze — `AssenzeController`

| | rotta | permesso |
|---|---|---|
| `GET` | `/api/mie-assenze` | `ASSENZE_RICHIEDI` |
| `POST` | `/api/mie-assenze` | `ASSENZE_RICHIEDI` |
| `PUT` | `/api/mie-assenze/{id}` | `ASSENZE_RICHIEDI` |
| `POST` | `/api/mie-assenze/{id}/ritira` | `ASSENZE_RICHIEDI` |
| `GET` | `/api/assenze` | `ASSENZE_GESTISCI` |
| `GET` | `/api/assenze/calendario` | `ASSENZE_GESTISCI` |
| `POST` | `/api/assenze/{id}/approva` | `ASSENZE_GESTISCI` |
| `POST` | `/api/assenze/{id}/rifiuta` | `ASSENZE_GESTISCI` |

### Consuntivi — `ReportController`, `TempoController`

| | rotta | permesso |
|---|---|---|
| `GET` | `/api/report/persone` | `TEMPO_VISUALIZZA_TUTTI` |
| `GET` | `/api/report/persone/{utenteId}` | `TEMPO_VISUALIZZA_TUTTI` |
| `GET` | `/api/report/persone/esportazione.csv` | `TEMPO_VISUALIZZA_TUTTI` |
| `GET` | `/api/report/persone/esportazione.pdf` | `TEMPO_VISUALIZZA_TUTTI` |
| `GET` | `/api/report/persone/{utenteId}/esportazione.csv` | `TEMPO_VISUALIZZA_TUTTI` |
| `GET` | `/api/report/persone/{utenteId}/esportazione.pdf` | `TEMPO_VISUALIZZA_TUTTI` |
| `GET` | `/api/tempo/utente/{utenteId}` | `TEMPO_VISUALIZZA_TUTTI`, `TEMPO_VISUALIZZA_LAVORO` |
| `GET` | `/api/tempo/da-confermare` | `TEMPO_VISUALIZZA_TUTTI` |

### Utenti, ruoli, permessi — `UtentiController`, `RuoliController`

| | rotta | permesso |
|---|---|---|
| `GET` | `/api/utenti` | `UTENTI_VISUALIZZA` |
| `POST` | `/api/utenti` | `UTENTI_CREA` **e** `RUOLI_ASSEGNA` |
| `PATCH` | `/api/utenti/{id}` | `UTENTI_DISATTIVA` |
| `PUT` | `/api/utenti/{id}/password` | `UTENTI_RESET_PASSWORD` |
| `GET` | `/api/utenti/{id}/permessi` | `UTENTI_VISUALIZZA` **e** `RUOLI_ASSEGNA` |
| `PUT` | `/api/utenti/{id}/permessi/{codice}` | `RUOLI_ASSEGNA` |
| `DELETE` | `/api/utenti/{id}/permessi/{codice}` | `RUOLI_ASSEGNA` |
| `GET` | `/api/ruoli` | `RUOLI_ASSEGNA`, `RUOLI_GESTISCI` |

Le due rotte con **`and`** e non `hasAnyAuthority` sono volute: creare un utente
significa assegnargli un ruolo, e vedere i permessi di qualcuno serve solo a chi
li può cambiare. `PUT` e `DELETE` su `/permessi/{codice}` sono i due versi degli
scostamenti di 2.2.

---

## 4. L'infrastruttura

> **Il deploy è da rifare.** Tutto quello che riguardava il rilascio —
> `compose.prod.yml`, `db-init/`, `k8s/`, il profilo `prod`
> dell'applicazione, RILASCIO.md e CONSEGNA.md — descriveva un'installazione
> su **un server singolo in LAN**, e non è in linea con il modo in cui
> l'organizzazione rilascia: repository nell'organizzazione, CI condivisa,
> stack su Portainer, un nome DNS dietro il proxy aziendale. È stato tolto
> invece di essere lasciato lì a dire una cosa che non vale più, e si
> ricostruisce quando saranno noti registry, database e aggancio alla CI
> condivisa. La storia di git lo tiene: `git log -- compose.prod.yml`.
>
> ⚠️ **Finché non è rifatto, il profilo `prod` non esiste.** Avviare il
> backend con `SPRING_PROFILES_ACTIVE=prod` non fallisce: semplicemente non
> trova nessuna proprietà da sovrascrivere, quindi resta con quelle di
> sviluppo — Hibernate che riscrive lo schema e il seed dei dati di prova.
> Su un database vero è il guasto peggiore di tutti, perché non somiglia a un
> errore. Da qui in avanti si avvia **solo in sviluppo**.

| file | a cosa serve | stato |
|---|---|---|
| `docker-compose.yml` | sviluppo: `db` + `phpmyadmin`, più `backend`/`frontend` sotto il profilo `app` | in uso |
| `frontend/nginx.conf` | proxy `/api`, ripiego sull'indice, intestazioni di sicurezza | dentro l'immagine |
| `.github/workflows/ci.yml` | test con MySQL vero, tipi e build del frontend | in uso |

Quello che **resta valido** e che il deploy nuovo dovrà rispettare, perché
sono scelte dell'applicazione e non dell'infrastruttura:

- il cookie di sessione dietro HTTPS vuole `COOKIE_SECURE=true` — è il
  valore predefinito, e serve non sovrascriverlo (§2.1);
- la catena proxy → nginx → backend è già corretta:
  `server.forward-headers-strategy=framework` e la mappa `$proto_originale`
  in `nginx.conf`;
- lo schema lo costruisce **Flyway all'avvio**, mai Hibernate e mai a mano
  (§2.8);
- l'utenza dell'applicazione non deve poter toccare lo schema: è la
  separazione in due utenze descritta in §2.8, che il deploy nuovo dovrà
  ricreare nel modo che l'organizzazione usa;
- il seed di sviluppo è escluso dall'artefatto dal `maven-jar-plugin`, e
  quella riga non dipende da nessun file di deploy.


## 5. Dove continuare

| | |
|---|---|
| avviare in locale, dati di prova, diagnostica | [SVILUPPO.md](SVILUPPO.md) |
| il monte ore in dettaglio | [`MD files/monte_ore_report.md`](resources/MD%20files/done/monte_ore_report.md) |
| il calendario lavorativo | [calendario.md](resources/calendario.md) |
