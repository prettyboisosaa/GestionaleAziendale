import { chiedi, postJson, putJson } from '../api/http'

/**
 * Il tempo lavorato: avvia, pausa, completa.
 *
 * Ha preso il posto della dichiarazione giornaliera. Lì gli indirizzi erano
 * indicizzati sulla data, perché la domanda era «la mia giornata di ieri»; qui
 * non c'è nessuna giornata da compilare, e gli indirizzi seguono le task — è
 * la task che si avvia, e il tempo viene dietro.
 *
 * Tutte le scritture rispondono con la **situazione intera** di chi chiede:
 * che cosa sta scorrendo, i minuti di oggi, le sessioni da confermare. È
 * quello che la barra in testata e la dashboard ridisegnano, e averlo nella
 * risposta evita una seconda chiamata dopo ogni clic.
 */

/**
 * Da dove viene una sessione: misurata dal timer, dedotta dal tetto,
 * importata dal vecchio modello, o scritta a mano.
 *
 * Non è un dettaglio tecnico: dice **quanto quel dato è stato misurato**, e la
 * griglia settimanale ci si appoggia per tratteggiare i blocchi la cui ora del
 * giorno non l'ha scelta un orologio. Chi legge un consuntivo ha diritto di
 * sapere quanta parte di quelle ore è misura e quanta è ricordo.
 */
export type OrigineSessione = 'TIMER' | 'AUTOMATICA' | 'IMPORTATA' | 'MANUALE'

/**
 * Che genere di attività è stata registrata.
 *
 * Non è `OrigineSessione`: quella dice **quanto il dato è stato misurato**,
 * questa dice **che cosa si stava facendo**. Sono due domande indipendenti —
 * una riunione può essere cronometrata col timer o scritta a mano la sera.
 *
 * Il tipo sta qui, nell'`api.ts` del dominio, e non in `stato/stati`: là
 * vivono gli stati di lavori e task, che compaiono in cinque schermate. È la
 * stessa collocazione di `UrgenzaTask` in `task/api.ts`, per la stessa
 * ragione.
 */
export type TipoAttivita =
  | 'LAVORO_TASK'
  | 'MANUTENZIONE_CLIENTE'
  | 'MANUTENZIONE_INTERNA'
  | 'SUPPORTO'
  | 'SOPRALLUOGO'
  | 'RIUNIONE'
  | 'FORMAZIONE'
  | 'AMMINISTRAZIONE'
  | 'TRASFERTA'
  | 'ALTRO'
  /**
   * Ore misurate dal timer che nessuno ha ancora classificato.
   *
   * Non è una categoria di lavoro ma l'assenza di una categoria: la scrive il
   * timer libero della testata, e la toglie `attribuisci`. Per questo **non
   * sta in `ATTIVITA`** e non compare in nessuna tendina — il server
   * rifiuterebbe comunque di riceverla.
   */
  | 'DA_ATTRIBUIRE'

/**
 * L'ordine della **tendina**, che non è quello dell'enum sul server.
 *
 * Il lavoro su task è primo perché è il caso quotidiano, le manutenzioni
 * subito dopo perché sono la ragione per cui questo campo esiste, e `ALTRO`
 * ultimo perché è il ripiego: metterlo in mezzo lo farebbe scegliere a chi
 * non ha letto il resto.
 *
 * **`DA_ATTRIBUIRE` non c'è, e non è una dimenticanza**: è quello che resta
 * quando non si è scelto, non una cosa da scegliere. Offrirlo vorrebbe dire
 * permettere di svuotare a mano un'appartenenza, che non è correggere una
 * registrazione ma lasciarla a metà — per disfarla c'è «Annulla». Il server
 * lo rifiuta con `TIPO_NON_SCEGLIBILE`, e questa lista è il motivo per cui
 * quel rifiuto non si vede mai.
 */
export const ATTIVITA: TipoAttivita[] = [
  'LAVORO_TASK',
  'MANUTENZIONE_CLIENTE',
  'MANUTENZIONE_INTERNA',
  'SUPPORTO',
  'SOPRALLUOGO',
  'RIUNIONE',
  'FORMAZIONE',
  'AMMINISTRAZIONE',
  'TRASFERTA',
  'ALTRO',
]

/** Il tipo con cui il modulo parte: il caso normale di gran lunga. */
export const ATTIVITA_INIZIALE: TipoAttivita = 'LAVORO_TASK'

export const ETICHETTA_ATTIVITA: Record<TipoAttivita, string> = {
  LAVORO_TASK: 'Lavoro su task',
  MANUTENZIONE_CLIENTE: 'Manutenzione cliente',
  MANUTENZIONE_INTERNA: 'Manutenzione interna',
  SUPPORTO: 'Supporto e assistenza',
  SOPRALLUOGO: 'Sopralluogo',
  RIUNIONE: 'Riunione',
  FORMAZIONE: 'Formazione',
  AMMINISTRAZIONE: 'Amministrazione',
  TRASFERTA: 'Trasferta',
  ALTRO: 'Altro',
  DA_ATTRIBUIRE: 'Da attribuire',
}

/**
 * Il modificatore di colore del blocco sulla griglia, per tipo.
 *
 * Come `TINTA_URGENZA` in `task/api.ts` e `tinta()` in `stato/stati`: qui
 * stanno i **nomi delle classi**, i colori stanno in `index.css`.
 *
 * `LAVORO_TASK` non ha una tinta sua, e non è una dimenticanza: quei blocchi
 * prendono il colore del **loro lavoro**, che è il colpo d'occhio che la
 * griglia esiste per dare. Una tinta per il tipo lo cancellerebbe proprio nel
 * caso in cui serve.
 */
export const TINTA_ATTIVITA: Record<TipoAttivita, string | null> = {
  LAVORO_TASK: null,
  MANUTENZIONE_CLIENTE: 'attivita-manutenzione',
  MANUTENZIONE_INTERNA: 'attivita-interna',
  SUPPORTO: 'attivita-supporto',
  SOPRALLUOGO: 'attivita-sopralluogo',
  RIUNIONE: 'attivita-riunione',
  FORMAZIONE: 'attivita-formazione',
  AMMINISTRAZIONE: 'attivita-amministrazione',
  TRASFERTA: 'attivita-trasferta',
  ALTRO: 'attivita-altro',
  // Non una decima tinta accanto alle altre: un blocco così **manca** di
  // qualcosa, e si deve vedere a colpo d'occhio che manca.
  DA_ATTRIBUIRE: 'attivita-da-attribuire',
}

/**
 * Il colore vero di un tipo, per chi deve tingere qualcosa che non è un
 * blocco del calendario — la pastiglia nella tendina di scelta.
 *
 * Restituisce il **riferimento alla variabile**, non il valore: `index.css`
 * resta l'unico posto in cui quei colori sono scritti, e questa funzione non
 * diventa una seconda copia della tavolozza da tenere allineata.
 *
 * `null` per `LAVORO_TASK` per la stessa ragione di `TINTA_ATTIVITA`: quei
 * blocchi prendono il colore del loro lavoro, che qui non si conosce ancora —
 * la task la si sceglie nel campo dopo.
 */
export function coloreAttivita(tipo: TipoAttivita): string | undefined {
  const classe = TINTA_ATTIVITA[tipo]
  return classe === null ? undefined : `var(--${classe})`
}

/**
 * La riga sotto il nome, nella tendina di scelta.
 *
 * Non è decorazione: questo campo esiste perché metà del tempo di chi lavora
 * **non sta su una task**, e la differenza fra «Manutenzione cliente» e
 * «Supporto» decide se quelle ore finiscono su un lavoro o no. Chi compila il
 * modulo non ha un glossario accanto, e senza queste righe sceglie per
 * assonanza — che è il modo in cui un consuntivo si riempie di «Altro».
 */
export const DESCRIZIONE_ATTIVITA: Record<TipoAttivita, string> = {
  LAVORO_TASK: 'Ore su una task assegnata: consumano il monte ore',
  MANUTENZIONE_CLIENTE: 'Su un lavoro già consegnato, fuori dal suo budget',
  MANUTENZIONE_INTERNA: 'Macchine, reti e strumenti dell’azienda',
  SUPPORTO: 'Assistenza a un collega o a un cliente',
  SOPRALLUOGO: 'Visita in cantiere o dal cliente',
  RIUNIONE: 'Riunioni, call, appuntamenti',
  FORMAZIONE: 'Corsi seguiti o tenuti',
  AMMINISTRAZIONE: 'Pratiche, rapportini, gestione interna',
  TRASFERTA: 'Tempo di viaggio',
  ALTRO: 'Quando nessuna delle altre descrive quelle ore',
  DA_ATTRIBUIRE: 'Ore misurate dal timer, ancora senza appartenenza',
}

/**
 * I tipi che **pretendono** la task, e quelli che pretendono il lavoro.
 *
 * Le due regole le fa valere il server (`TipoAttivita.richiedeTask()` e
 * `richiedeLavoro()`), e stanno anche qui perché decidono quale tendina
 * mostrare: un modulo che si apre per far ricevere un 400 ha mentito a chi
 * l'ha compilato. Due liste e non `includes` sparsi, così la regola si legge
 * in un posto.
 */
export const RICHIEDE_TASK: TipoAttivita[] = ['LAVORO_TASK']
export const RICHIEDE_LAVORO: TipoAttivita[] = ['MANUTENZIONE_CLIENTE']

/**
 * Una sessione registrata: di solito su una task, a volte un'altra attività.
 *
 * **Quattro campi possono essere null** — `taskId`, `task`, `lavoroId`,
 * `codiceLavoro` — perché una riunione o una manutenzione interna non stanno
 * sotto nessuna task né riguardano un lavoro. Quello che c'è sempre è
 * `tipoAttivita`: senza task è la sola cosa che dica di quelle ore che cosa
 * sono state.
 */
export type RigaSessione = {
  id: number
  /** Null per un'attività che non è una task. */
  taskId: number | null
  /** Il titolo della task, null se non c'è una task. */
  task: string | null
  /** Il lavoro della task, o quello citato dall'attività. Null se nessuno. */
  lavoroId: number | null
  codiceLavoro: string | null
  tipoAttivita: TipoAttivita
  /** Cosa si è fatto, a parole. Null se nessuno l'ha scritto. */
  descrizione: string | null
  avviataIl: string
  /** Null se sta ancora scorrendo. */
  chiusaIl: string | null
  /**
   * La durata in **minuti**, non in ore: è la misura con cui la sessione è
   * stata registrata. Le ore sono un totale, e i totali li fa il server.
   */
  minuti: number
  origine: OrigineSessione
  /**
   * Falso solo per una chiusura d'ufficio che non è ancora stata guardata.
   * Quelle ore contano comunque nei conti del lavoro: non contarle farebbe
   * sparire lavoro vero. Qui il flag serve a chiederne conferma.
   */
  confermata: boolean
}

/**
 * La registrazione su cui il timer sta scorrendo adesso.
 *
 * **Quattro campi possono essere null** — `taskId`, `task`, `lavoroId`,
 * `codiceLavoro` — perché il timer parte anche senza dire su che cosa: finché
 * quelle ore non sono attribuite, di loro si sa solo che stanno scorrendo.
 * Quello che c'è sempre è `tipoAttivita`, che in quel caso vale
 * `DA_ATTRIBUIRE` ed è la sola cosa da scrivere al posto del titolo.
 */
export type SessioneInCorso = {
  id: number
  taskId: number | null
  task: string | null
  lavoroId: number | null
  codiceLavoro: string | null
  /** Che genere di attività è. Non è mai null. */
  tipoAttivita: TipoAttivita
  /**
   * L'istante di avvio. Il tempo che scorre lo conta il browser da qui: un
   * numero calcolato dal server sarebbe vecchio di un secondo appena
   * arrivato.
   */
  avviataIl: string
  minutiFinora: number
}

export type SituazioneTempo = {
  /** Null se adesso non sta lavorando a niente. */
  inCorso: SessioneInCorso | null
  /** Minuti già chiusi di oggi, la sessione in corso esclusa. */
  minutiOggi: number
  daConfermare: RigaSessione[]
  /**
   * Le registrazioni del timer rimaste senza appartenenza.
   *
   * Non si fonde con `daConfermare` in un elenco unico di «cose da
   * sistemare»: una chiusura d'ufficio chiede di guardare un numero dedotto,
   * questa chiede di dire a che cosa appartengono ore misurate bene. Due
   * domande diverse con due risposte diverse.
   *
   * La sessione in corso non c'è, anche quando è da attribuire: sta già in
   * `inCorso`, e vederla anche qui sembrerebbe un arretrato che non è.
   */
  daAttribuire: RigaSessione[]
}

/**
 * Una settimana di lavoro, da lunedì a domenica, come la manda il server.
 *
 * Gli estremi arrivano da lì invece di essere calcolati qui: il lunedì di una
 * data dipende da dove si fa cominciare la settimana, e due definizioni —
 * una nel browser e una nel servizio — sposterebbero di un giorno il confine
 * fra una settimana e l'altra.
 */
export type SettimanaDiTempo = {
  /** Il lunedì, in ISO. */
  inizio: string
  /** La domenica, compresa. */
  fine: string
  /** La somma dei minuti delle sessioni non annullate. */
  minutiTotali: number
  /**
   * Vero se è la settimana corrente, cioè se qui si può ancora scrivere.
   *
   * Lo dice il server invece di lasciarlo dedurre a chi disegna la griglia: la
   * regola della finestra sta in `ServizioTempo`, e una seconda copia qui
   * prima o poi direbbe un'altra cosa. Una griglia che si apre per ricevere un
   * 409 ha mentito a chi l'ha cliccata.
   */
  modificabile: boolean
  sessioni: RigaSessione[]
}

export function mioTempo(): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>('/api/mio-tempo')
}

/**
 * La mia settimana, da lunedì a domenica.
 *
 * `giorno` è un giorno **qualunque** della settimana voluta, non il suo
 * lunedì: il calendario manda il primo giorno che ha in mano e il server
 * risale alla settimana. Omesso, è quella di oggi.
 *
 * Non si usa `/api/tempo/utente/{id}`, che restituirebbe le stesse sessioni:
 * quella chiede `TEMPO_VISUALIZZA_TUTTI` o `_LAVORO`, permessi che un
 * dipendente non ha. Guardare le proprie ore sta sul pavimento.
 */
export function miaSettimana(giorno?: string): Promise<SettimanaDiTempo> {
  const query = giorno === undefined ? '' : `?giorno=${giorno}`
  return chiedi<SettimanaDiTempo>(`/api/mio-tempo/settimana${query}`)
}

/**
 * Fa partire il timer senza dire su che cosa.
 *
 * È il pulsante della testata della dashboard, che ha preso il posto
 * dell'«Avvia» sulla riga di ogni task. Nel calendario compare subito un
 * blocco vuoto che cresce; a che cosa appartengono quelle ore lo dice dopo
 * `attribuisci`, anche mentre il timer sta ancora scorrendo.
 *
 * Se un'altra sessione stava scorrendo, il server **la chiude**. Non c'è un
 * 409 «stai già lavorando a»: senza una task non esiste una sessione «stessa»
 * da riconoscere.
 */
export function avviaLibero(): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>('/api/mio-tempo/avvia', { method: 'POST' })
}

/**
 * Comincia a lavorare su una task, nominandola.
 *
 * Avvia e attribuisce in un colpo solo. Nell'interfaccia non c'è più un
 * pulsante che la chiami — il timer parte dalla testata — ma resta il modo di
 * avviare una task per nome.
 *
 * Se un'altra stava scorrendo, il server **la chiude** senza chiedere niente:
 * passare da una task all'altra è un clic. Se la task era ancora da iniziare,
 * passa anche in corso.
 */
export function avvia(idLavoro: number, idTask: number): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>(`/api/lavori/${idLavoro}/task/${idTask}/avvia`, {
    method: 'POST',
  })
}

/** Smette di lavorare. Non serve dire a quale task: ce n'è una sola aperta. */
export function pausa(): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>('/api/mio-tempo/pausa', { method: 'POST' })
}

/**
 * Ha finito: chiude la sessione e poi la task.
 *
 * Dopo questa chiamata le ore allocate e non consumate tornano nel pool del
 * lavoro, quindi il riepilogo delle ore va ricaricato.
 */
export function completa(idLavoro: number, idTask: number): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>(`/api/lavori/${idLavoro}/task/${idTask}/completa`, {
    method: 'POST',
  })
}

/** Quello che si manda per registrare un'attività già fatta. */
export type NuovaAttivita = {
  tipoAttivita: TipoAttivita
  /** Richiesto se il tipo lo pretende, altrimenti null. */
  taskId: number | null
  /** Richiesto per la manutenzione cliente, ammesso altrove, null se nessuno. */
  lavoroId: number | null
  /** Sempre facoltativa: nessuno la impone. Al massimo 500 caratteri. */
  descrizione: string | null
  avviataIl: string
  chiusaIl: string
}

/**
 * Registra a mano un'attività già fatta: due istanti, un tipo, e quello che
 * quel tipo pretende.
 *
 * È la rete per chi si dimentica di premere avvia, e insieme il modo di
 * registrare quello che non è una task — una riunione, una manutenzione, una
 * trasferta. Non è un ritorno alla dichiarazione giornaliera: lì si compilava
 * ogni sera una giornata intera, qui si riempie un buco su un calendario che
 * per il resto si riempie da sé.
 *
 * **L'indirizzo non nomina la task**, al contrario di `avvia` e `completa`: la
 * task può non esserci, e un indirizzo non sa nominare una cosa facoltativa.
 * Sta quindi sotto `/api/mio-tempo/`, con la task nel corpo.
 *
 * Il server rifiuta un intervallo nel futuro, fuori dalla settimana corrente,
 * su una task non propria, che si accavalla a un'altra sessione, o che non
 * dice quello che il suo tipo pretende (`TASK_RICHIESTA`, `LAVORO_RICHIESTO`).
 */
export function registraAttivita(attivita: NuovaAttivita): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>('/api/mio-tempo/sessioni', postJson(attivita))
}

/** Quello che si manda per dire a che cosa appartenevano delle ore. */
export type NuovaAttribuzione = {
  tipoAttivita: TipoAttivita
  /** Richiesto se il tipo lo pretende, altrimenti null. */
  taskId: number | null
  /** Richiesto per la manutenzione cliente, ammesso altrove, null se nessuno. */
  lavoroId: number | null
  /** Sempre facoltativa. Al massimo 500 caratteri. */
  descrizione: string | null
}

/**
 * Dice a che cosa appartenevano ore che il timer ha misurato senza chiederlo.
 *
 * **Non ci sono gli orari, ed è il contrario di `correggi`**: là si mandano i
 * due istanti e non la task, perché una sessione non si sposta da una task
 * all'altra; qui si manda la task e non gli istanti, perché attribuire non
 * tocca il tempo — lo nomina.
 *
 * Si può chiamare anche su una sessione ancora in corso, e senza limiti di
 * tempo su una già chiusa: le ore ci sono già e in nessun consuntivo sono
 * ancora entrate. Ma **una volta sola**: su una registrazione già attribuita
 * il server risponde 409 (`GIA_ATTRIBUITA`), e la strada per cambiarla è
 * annullarla e riscriverla.
 */
export function attribuisci(
  idSessione: number,
  attribuzione: NuovaAttribuzione,
): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>(
    `/api/mio-tempo/sessioni/${idSessione}/attribuisci`,
    postJson(attribuzione),
  )
}

/** Accetta una chiusura d'ufficio così com'è. */
export function conferma(idSessione: number): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>(`/api/mio-tempo/sessioni/${idSessione}/conferma`, {
    method: 'POST',
  })
}

/**
 * Corregge gli estremi di una propria sessione.
 *
 * Si corregge entro la **settimana** in cui si è lavorato; una chiusura
 * d'ufficio da confermare resta correggibile anche dopo, perché quel dato
 * l'ha dedotto il sistema e non la persona. Il server risponde 409 fuori da
 * quella finestra, e 409 anche se gli orari nuovi finirebbero addosso a
 * un'altra sessione: le ore di una persona non si sovrappongono.
 *
 * Si correggono anche **tipo di attività, lavoro citato e descrizione**: non
 * sono misure ma cose scritte da una persona, e chi sbaglia tendina deve poter
 * rimediare senza buttare via la riga. I tre campi **sostituiscono**: si manda
 * sempre quello che il modulo ha in mano, e una descrizione svuotata la
 * cancella.
 *
 * La task invece non si cambia, e la richiesta non la porta. Una sessione è il
 * tempo passato su *quella* task, e spostarlo su un'altra non è correggere un
 * orario — si annulla e si riscrive.
 */
export function correggi(
  idSessione: number,
  correzione: {
    tipoAttivita: TipoAttivita
    lavoroId: number | null
    descrizione: string | null
    avviataIl: string
    chiusaIl: string
  },
): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>(
    `/api/mio-tempo/sessioni/${idSessione}`,
    putJson(correzione),
  )
}

/** Questa sessione non andava registrata. La riga resta, fuori dai conti. */
export function annulla(idSessione: number): Promise<SituazioneTempo> {
  return chiedi<SituazioneTempo>(`/api/mio-tempo/sessioni/${idSessione}/annulla`, {
    method: 'POST',
  })
}

/**
 * Secondi come «00:12:48»: il cronometro del timer, che corre.
 *
 * Due formati e non uno, perché rispondono a due domande. `durata` dice
 * **quanto lavoro è stato fatto** — «3h 20m» si legge di colpo e non pretende
 * una precisione che su un consuntivo non significa niente. Questo dice
 * **che il tempo sta passando adesso**, e per dirlo servono i secondi: un
 * numero che cambia una volta al minuto sembra fermo, e un timer che sembra
 * fermo è un timer che non si sa se sta andando.
 *
 * Le ore ci sono sempre, anche a zero: le cifre non devono ballare da sinistra
 * mentre scorrono, o il numero si sposta sotto gli occhi a ogni ora.
 */
export function cronometro(secondi: number): string {
  const sicuri = Math.max(0, Math.floor(secondi))
  const ore = Math.floor(sicuri / 3600)
  const minuti = Math.floor((sicuri % 3600) / 60)
  const resto = sicuri % 60
  return [ore, minuti, resto].map((uno) => String(uno).padStart(2, '0')).join(':')
}

/** Minuti come «3h 20m», o «20m» se non c'è un'ora intera. */
export function durata(minuti: number): string {
  const ore = Math.floor(minuti / 60)
  const resto = minuti % 60
  if (ore === 0) {
    return `${resto}m`
  }
  return resto === 0 ? `${ore}h` : `${ore}h ${resto}m`
}

/**
 * Un istante nel formato che il server parla: `2026-11-10T09:30:00`, senza
 * fuso.
 *
 * Si compone a mano dai campi **locali** di proposito. `toISOString()`
 * convertirebbe in UTC, e in Italia un orario slitterebbe di un'ora o due —
 * un blocco disegnato alle 8 per del lavoro fatto alle 10, e peggio, ore
 * scritte nel giorno sbagliato. È la stessa trappola che `piuUnGiorno`, nella
 * dashboard, commenta per le date a giornata intera.
 *
 * Sta qui accanto a `durata` perché è il suo opposto: quella formatta per
 * l'occhio, questa per il filo.
 */
export function istanteLocale(quando: Date): string {
  const due = (numero: number) => String(numero).padStart(2, '0')
  return (
    `${quando.getFullYear()}-${due(quando.getMonth() + 1)}-${due(quando.getDate())}`
    + `T${due(quando.getHours())}:${due(quando.getMinutes())}:${due(quando.getSeconds())}`
  )
}
