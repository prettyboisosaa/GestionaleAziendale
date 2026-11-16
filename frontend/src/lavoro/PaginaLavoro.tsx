import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { andamentoLavoro, cambiaMonteOre, dettaglioLavoro, kpiLavoro } from './api'
import type { AndamentoLavoro, KpiLavoro, RigaLavoro } from './api'
import { GraficoOre, GraficoTask } from './GraficiLavoro'
import PannelloKpi, { AvvisoLavoro } from './PannelloKpi'
import {
  assegna,
  assegnabili as caricaAssegnabili,
  cambiaStatoTask,
  creaTask,
  ETICHETTA_URGENZA,
  rimuoviAssegnazione,
  taskDelLavoro,
  TINTA_URGENZA,
} from '../task/api'
import type { Assegnatario, RigaTask, StatoTask, UrgenzaTask } from '../task/api'
import { completa as completaTempo } from '../tempo/api'
import type { SituazioneTempo } from '../tempo/api'
import {
  allocaOre,
  apriRichiestaOre,
  movimenti as caricaMovimenti,
  richiesteDelLavoro,
} from '../ore/api'
import type { RigaMovimento, RigaRichiestaOre } from '../ore/api'
import { testo } from '../api/http'
import type { UtenteCorrente } from '../autenticazione/api'
import { ha } from '../autenticazione/permessi'
import { Pillola } from '../componenti/Stato'
import SelettoreData from '../componenti/SelettoreData'
import Tendina from '../componenti/Tendina'
import {
  apertaTask,
  ETICHETTA_LAVORO,
  ETICHETTA_TASK,
  PASSAGGI_TASK,
  tinta,
} from '../stato/stati'

const STATI_RICHIESTA: Record<RigaRichiestaOre['stato'], string> = {
  IN_ATTESA: 'In attesa',
  APPROVATA: 'Approvata',
  APPROVATA_PARZIALE: 'Approvata in parte',
  RIFIUTATA: 'Rifiutata',
}

/**
 * I livelli di urgenza nell'ordine in cui la tendina li offre: dal meno al
 * più urgente, così si legge come una scala invece che come un elenco.
 *
 * L'array sta qui e non accanto al tipo, come fanno `MOTIVI` e `TIPI` in
 * `PaginaMieAssenze`: l'ordine delle opzioni è una scelta di questa schermata,
 * non una proprietà dell'enum.
 */
const URGENZE: UrgenzaTask[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']

/** Il livello di partenza del form: ogni task ne ha uno, anche senza pensarci. */
const URGENZA_INIZIALE: UrgenzaTask = 'MEDIUM'

/**
 * Come si restringe l'elenco delle task: aperte, chiuse, tutte.
 *
 * Non sono i quattro stati dell'enum uno per uno. Chi guarda le task di un
 * lavoro ha due domande sole — «che cosa resta da fare» e «che cosa è stato
 * fatto» — e la differenza fra una task attiva e una in corso non ne cambia
 * nessuna delle due. Le annullate stanno fra le chiuse: non c'è più niente da
 * farci, ed è l'unica cosa che il filtro deve sapere.
 */
type FiltroTask = 'TUTTE' | 'APERTE' | 'COMPLETATE'

const FILTRI_TASK: { valore: FiltroTask; nome: string }[] = [
  { valore: 'TUTTE', nome: 'Tutte' },
  { valore: 'APERTE', nome: 'Aperte' },
  { valore: 'COMPLETATE', nome: 'Completate' },
]

const TIPI_MOVIMENTO: Record<RigaMovimento['tipo'], string> = {
  MONTE_INIZIALE: 'Monte ore iniziale',
  MODIFICA_MONTE: 'Monte ore modificato',
  ALLOCAZIONE: 'Ore allocate',
  RILASCIO: 'Ore rilasciate',
}

// Le etichette e i passaggi vengono da `stato/stati`, dove stanno insieme ai
// colori: tre schermate mostrano gli stessi stati, e tre mappe scritte a mano
// sono tre occasioni di rinominarne due su tre.
const STATI_TASK = ETICHETTA_TASK
const STATI_LAVORO = ETICHETTA_LAVORO
const PASSAGGI = PASSAGGI_TASK

function data(iso: string): string {
  return new Date(iso).toLocaleDateString('it-IT')
}

/** «13 nov»: la data dentro una riga, dove l'anno è quasi sempre quello. */
function giorno(iso: string): string {
  return new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })
}

/**
 * Vero se la scadenza è passata.
 *
 * Si confrontano **date e non istanti**: una task che scade oggi non è in
 * ritardo fino a mezzanotte, e un confronto fra `Date.now()` e la mezzanotte
 * di oggi la direbbe scaduta dalle 00:01.
 */
function inRitardo(scadenzaIso: string): boolean {
  const oggi = new Date()
  const zero = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate())
  return new Date(`${scadenzaIso}T00:00:00`) < zero
}

/**
 * La riga sotto il titolo di una task: una frase sola, quella che conta.
 *
 * L'ordine non è casuale — il ritardo viene prima di tutto, perché è l'unica
 * cosa che chiede di fare qualcosa oggi; poi la chiusura, che spiega perché
 * la riga è barrata; poi la scadenza con chi ci lavora, che è il caso
 * normale. Mettere tutto insieme su ogni riga darebbe venti righe lunghe
 * uguali, in cui le due che contano non si distinguono.
 */
function meta(singola: RigaTask, ritardo: boolean): string {
  const persone = singola.assegnatari
    .map((persona) => `${persona.nome} ${persona.cognome}`)
    .join(', ')

  if (ritardo) {
    return `In ritardo · scadeva il ${giorno(singola.scadenza)}`
  }
  if (singola.stato === 'ANNULLATO') {
    return 'Annullata'
  }
  if (singola.stato === 'COMPLETATO') {
    // La data di completamento manca sulle task chiuse prima della V21: lì si
    // dice solo che è completata, invece di inventare un giorno.
    return singola.completatoIl === null
      ? 'Completata'
      : `Completata il ${giorno(singola.completatoIl)}`
  }
  return persone === ''
    ? `Scadenza ${giorno(singola.scadenza)}`
    : `Scadenza ${giorno(singola.scadenza)} · ${persone}`
}

/** Le classi della riga: barrata se chiusa, velata di corallo se in ritardo. */
function classeRiga(stato: StatoTask, ritardo: boolean): string {
  if (stato === 'COMPLETATO' || stato === 'ANNULLATO') {
    return 'riga-task-chiusa'
  }
  return ritardo ? 'riga-task-ritardo' : ''
}

/**
 * Le task aperte prima, quelle chiuse sotto, e dentro i due gruppi l'ordine
 * che arriva dal server — data di inizio.
 *
 * Le chiuse non si nascondono: una task completata ieri deve restare visibile
 * oggi, e un'annullata racconta perché il lavoro si è fermato. Ma non devono
 * stare in mezzo a quelle su cui c'è ancora da fare qualcosa.
 *
 * `toSorted` e non `sort`: l'elenco arriva dallo stato di React, e ordinarlo
 * sul posto lo muterebbe.
 */
function ordinaTask(elenco: RigaTask[]): RigaTask[] {
  return elenco.toSorted(
    (uno, altro) => Number(!apertaTask(uno.stato)) - Number(!apertaTask(altro.stato)),
  )
}

/**
 * Le ore con due decimali solo quando servono: «8» invece di «8,00», ma
 * «7,5» resta «7,5». Un trattino per ciò che non è stato deciso, perché uno
 * zero direbbe un'altra cosa.
 */
function ore(valore: number | null): string {
  if (valore === null) {
    return '—'
  }
  return valore.toLocaleString('it-IT', { maximumFractionDigits: 2 })
}

export default function PaginaLavoro({
  utente,
  onTempo,
}: {
  utente: UtenteCorrente
  /**
   * La situazione del tempo non arriva più: questa pagina non ha più pulsanti
   * che dipendano da quale sessione stia scorrendo — il timer vive in testata
   * alla dashboard. Resta `onTempo`, perché completare una task chiude
   * l'eventuale sessione aperta su di essa, e la barra laterale deve
   * accorgersene senza rileggere niente.
   */
  onTempo: (situazione: SituazioneTempo) => void
}) {
  const parametri = useParams()
  const id = Number(parametri.id)

  const puoFissareMonteOre = ha(utente, 'ORE_MONTE_GESTISCI')
  const puoChiedereOre = ha(utente, 'ORE_RICHIEDI', 'ORE_RICHIESTE_GESTISCI')

  const [lavoro, setLavoro] = useState<RigaLavoro | null>(null)
  const [task, setTask] = useState<RigaTask[] | null>(null)
  const [richieste, setRichieste] = useState<RigaRichiestaOre[]>([])
  /**
   * Gli indicatori, con il loro errore a parte.
   *
   * Non entrano nel `Promise.all` del caricamento principale: costano una
   * query aggregata in più, e se quella fallisse si porterebbe via anche il
   * lavoro, le task e le richieste. Il pannello dell'avanzamento è la cosa
   * meno importante della pagina, e non deve poter spegnere il resto.
   */
  const [kpi, setKpi] = useState<KpiLavoro | null>(null)
  const [erroreKpi, setErroreKpi] = useState<string | null>(null)
  /**
   * L'andamento settimanale dei due grafici, con il suo errore a parte e per
   * la stessa ragione dei KPI: è una serie che può essere lunga decine di
   * righe, ed è la cosa meno importante della pagina. Se non arriva, restano
   * i numeri in cima e le task.
   */
  const [andamento, setAndamento] = useState<AndamentoLavoro | null>(null)
  const [erroreAndamento, setErroreAndamento] = useState<string | null>(null)
  const [storico, setStorico] = useState<RigaMovimento[] | null>(null)
  const [candidati, setCandidati] = useState<Assegnatario[]>([])
  const [errore, setErrore] = useState<string | null>(null)
  const [avviso, setAvviso] = useState<string | null>(null)
  const [inCorso, setInCorso] = useState(false)
  const [mostraForm, setMostraForm] = useState(false)
  const [filtroTask, setFiltroTask] = useState<FiltroTask>('TUTTE')

  // Gestire le task e distribuirne il budget sono due cose diverse, con due
  // permessi diversi, e ciascuno esiste in due versioni: su tutti i lavori o
  // solo sui propri. Qui si decide cosa mostrare — il controllo vero è sul
  // server — ma la condizione va scritta come la scrive lui, altrimenti si
  // offre un pulsante che risponderà 403.
  //
  // Per questo entrano nel conto `responsabileId` e l'id di chi guarda: i
  // permessi `_PROPRI` valgono solo sui lavori di cui si è responsabili, ed è
  // la stessa cosa che il servizio verifica con `eResponsabile`.
  const sonoResponsabile = lavoro !== null && lavoro.responsabileId === utente.id
  const puoGestire =
    ha(utente, 'TASK_GESTISCI_TUTTI') ||
    (ha(utente, 'TASK_GESTISCI_PROPRI') && sonoResponsabile)
  const puoAllocare =
    ha(utente, 'ORE_ALLOCA_TUTTI') ||
    (ha(utente, 'ORE_ALLOCA_PROPRI') && sonoResponsabile)

  /**
   * Vero se la task è assegnata a chi guarda.
   *
   * `TASK_AGGIORNA_STATO` è un permesso di base, quindi ce l'hanno tutti: la
   * condizione che decide è l'assegnazione, ed è esattamente quella che
   * `vietaSeNonPuoCambiareStato` verifica sul server. Senza, la tendina dello
   * stato comparirebbe su ogni task del lavoro e risponderebbe 403 su quelle
   * di qualcun altro.
   */
  const miaTask = (singola: RigaTask) =>
    singola.assegnatari.some((persona) => persona.utenteId === utente.id)

  const [titolo, setTitolo] = useState('')
  const [descrizione, setDescrizione] = useState('')
  const [dataInizio, setDataInizio] = useState('')
  const [scadenza, setScadenza] = useState('')
  const [stimaOre, setStimaOre] = useState('')
  // Tipizzato e non `string`: è quello che impedisce di mandare al server un
  // valore che il suo enum non conosce.
  const [urgenza, setUrgenza] = useState<UrgenzaTask>(URGENZA_INIZIALE)

  // Il monte ore
  const [mostraMonteOre, setMostraMonteOre] = useState(false)
  const [nuovoMonteOre, setNuovoMonteOre] = useState('')
  const [motivoMonteOre, setMotivoMonteOre] = useState('')

  // L'allocazione, aperta su una task alla volta
  const [allocaPer, setAllocaPer] = useState<number | null>(null)
  const [oreDaAllocare, setOreDaAllocare] = useState('')
  const [motivoAllocazione, setMotivoAllocazione] = useState('')

  // La richiesta di ore. `oreMancanti` arriva dal tentativo di allocazione
  // andato a vuoto: la differenza fra quello che servirebbe e le ore libere.
  const [mostraRichiesta, setMostraRichiesta] = useState(false)
  const [taskRichiesta, setTaskRichiesta] = useState('')
  const [oreRichieste, setOreRichieste] = useState('')
  const [motivoRichiesta, setMotivoRichiesta] = useState('')

  const ricarica = useCallback(async () => {
    const [dettaglio, elenco, loro] = await Promise.all([
      dettaglioLavoro(id),
      taskDelLavoro(id),
      richiesteDelLavoro(id),
    ])
    setLavoro(dettaglio)
    setTask(elenco)
    setRichieste(loro)
    // Gli indicatori si rileggono con il resto: chiudere una task o allocare
    // ore li cambia tutti e quattro, e lasciarli vecchi accanto a una tabella
    // nuova sarebbe peggio di non mostrarli. Un errore qui non ferma la
    // ricarica di ciò che conta.
    kpiLavoro(id)
      .then((numeri) => {
        setKpi(numeri)
        setErroreKpi(null)
      })
      .catch((motivo: unknown) => setErroreKpi(testo(motivo)))

    // Anche l'andamento: chiudere una task sposta una barra, e registrare ore
    // alza la curva. Lasciare i grafici di prima accanto a una tabella nuova
    // sarebbe peggio di non mostrarli.
    andamentoLavoro(id)
      .then((serie) => {
        setAndamento(serie)
        setErroreAndamento(null)
      })
      .catch((motivo: unknown) => setErroreAndamento(testo(motivo)))
  }, [id])

  // Il primo caricamento chiama le API direttamente invece di passare da
  // `ricarica`: una funzione che scrive stato, invocata dentro un effect,
  // innesca un secondo render prima che il primo sia finito. `ricarica` resta
  // per i gestori degli eventi, dove il render in più è quello che si vuole.
  useEffect(() => {
    let annullato = false

    Promise.all([dettaglioLavoro(id), taskDelLavoro(id), richiesteDelLavoro(id)])
      .then(([dettaglio, elenco, loro]) => {
        if (annullato) {
          return
        }
        setLavoro(dettaglio)
        setTask(elenco)
        setRichieste(loro)
      })
      .catch((motivo: unknown) => {
        if (!annullato) {
          setErrore(testo(motivo))
        }
      })

    return () => {
      annullato = true
    }
  }, [id])

  // Gli indicatori in un effetto loro, per la stessa ragione per cui hanno un
  // errore loro: sono un'aggiunta alla pagina, non una sua precondizione.
  useEffect(() => {
    let annullato = false

    kpiLavoro(id)
      .then((numeri) => {
        if (!annullato) {
          setKpi(numeri)
        }
      })
      .catch((motivo: unknown) => {
        if (!annullato) {
          setErroreKpi(testo(motivo))
        }
      })

    return () => {
      annullato = true
    }
  }, [id])

  // L'andamento: stesso schema, effetto suo. Due rotte separate e non una
  // sola che mandi tutto, perché sono due query aggregate diverse e chi
  // guarda i riquadri non deve aspettare la serie delle settimane.
  useEffect(() => {
    let annullato = false

    andamentoLavoro(id)
      .then((serie) => {
        if (!annullato) {
          setAndamento(serie)
        }
      })
      .catch((motivo: unknown) => {
        if (!annullato) {
          setErroreAndamento(testo(motivo))
        }
      })

    return () => {
      annullato = true
    }
  }, [id])

  // I candidati li sa solo chi può assegnare: la rotta risponde 403 agli altri.
  useEffect(() => {
    if (!puoGestire) {
      return
    }
    let annullato = false

    caricaAssegnabili(id)
      .then((elenco) => {
        if (!annullato) {
          setCandidati(elenco)
        }
      })
      .catch(() => {
        // Non è un errore da mostrare: senza candidati i menu restano vuoti.
      })

    return () => {
      annullato = true
    }
  }, [id, puoGestire])

  /**
   * Esegue l'azione e ricarica tutto. Ricarica anche le ore, non solo le
   * task: allocare, chiudere una task o concedere ore cambia il budget del
   * lavoro, e mostrare un totale vecchio accanto a una task nuova sarebbe
   * peggio di non mostrarlo.
   */
  async function agisci(azione: () => Promise<unknown>) {
    setInCorso(true)
    setErrore(null)
    setAvviso(null)
    try {
      await azione()
      await ricarica()
      if (storico !== null) {
        setStorico(await caricaMovimenti(id))
      }
      return true
    } catch (motivo) {
      setErrore(testo(motivo))
      return false
    } finally {
      setInCorso(false)
    }
  }

  /**
   * Come {@link agisci}, ma per le azioni del timer: la risposta e' la
   * situazione del tempo e va passata in alto, perche' la barra in testata la
   * mostri. Il resto si ricarica comunque — avviare una task ne cambia lo
   * stato, completarla restituisce ore al pool del lavoro.
   */
  async function agisciTempo(azione: () => Promise<SituazioneTempo>) {
    await agisci(async () => {
      onTempo(await azione())
    })
  }

  async function inviaNuovaTask(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    const riuscita = await agisci(() =>
      creaTask(id, {
        titolo,
        descrizione: descrizione.trim() === '' ? null : descrizione,
        dataInizio,
        scadenza,
        stimaOre: stimaOre.trim() === '' ? null : Number(stimaOre),
        urgenzaTask: urgenza,
      }),
    )
    if (riuscita) {
      setTitolo('')
      setDescrizione('')
      setDataInizio('')
      setScadenza('')
      setStimaOre('')
      // Torna al livello di partenza e non all'ultimo scelto: altrimenti la
      // task dopo erediterebbe un'urgenza che nessuno ha deciso per lei.
      setUrgenza(URGENZA_INIZIALE)
      setMostraForm(false)
    }
  }

  async function inviaMonteOre(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    const riuscita = await agisci(() =>
      cambiaMonteOre(id, Number(nuovoMonteOre), motivoMonteOre),
    )
    if (riuscita) {
      setNuovoMonteOre('')
      setMotivoMonteOre('')
      setMostraMonteOre(false)
    }
  }

  /**
   * Alloca ore a una task. Se il pool non basta il server risponde 409, e qui
   * si apre la richiesta all'amministratore **precompilata con la
   * differenza**: non si legge il numero dal messaggio d'errore, si calcola
   * da `oreLibere`, che è già sulla pagina.
   */
  async function inviaAllocazione(evento: FormEvent<HTMLFormElement>, idTask: number) {
    evento.preventDefault()
    const chieste = Number(oreDaAllocare)

    setInCorso(true)
    setErrore(null)
    setAvviso(null)
    try {
      await allocaOre(id, idTask, chieste, motivoAllocazione)
      await ricarica()
      if (storico !== null) {
        setStorico(await caricaMovimenti(id))
      }
      setOreDaAllocare('')
      setMotivoAllocazione('')
      setAllocaPer(null)
    } catch (motivo) {
      setErrore(testo(motivo))

      const libere = lavoro?.oreLibere ?? 0
      if (puoChiedereOre && chieste > libere) {
        const mancanti = chieste - libere
        setTaskRichiesta(String(idTask))
        setOreRichieste(String(mancanti))
        setMotivoRichiesta(
          motivoAllocazione.trim() === ''
            ? `Servono ${ore(mancanti)} ore in più di quelle libere sul lavoro.`
            : motivoAllocazione,
        )
        setMostraRichiesta(true)
        setAvviso(
          `Il pool non basta: ${ore(libere)} ore libere su ${ore(chieste)} richieste. ` +
            `Alloca quelle che restano, e chiedi all'amministratore le ${ore(mancanti)} ` +
            `che mancano — la richiesta è già compilata qui sotto.`,
        )
      }
    } finally {
      setInCorso(false)
    }
  }

  async function inviaRichiesta(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    const riuscita = await agisci(() =>
      apriRichiestaOre(id, {
        taskId: taskRichiesta === '' ? null : Number(taskRichiesta),
        oreRichieste: Number(oreRichieste),
        motivo: motivoRichiesta,
      }),
    )
    if (riuscita) {
      setTaskRichiesta('')
      setOreRichieste('')
      setMotivoRichiesta('')
      setMostraRichiesta(false)
    }
  }

  async function apriStorico() {
    setErrore(null)
    try {
      setStorico(await caricaMovimenti(id))
    } catch (motivo) {
      setErrore(testo(motivo))
    }
  }

  const inAttesa = richieste.filter((richiesta) => richiesta.stato === 'IN_ATTESA')

  // I tre gruppi dei chip, calcolati una volta: servono sia a filtrare sia a
  // scrivere il contatore accanto al nome di ciascuno. Il contatore non è
  // decorazione — dice quanto c'è dietro un filtro prima di premerlo.
  const ordinate = ordinaTask(task ?? [])
  const gruppiTask: Record<FiltroTask, RigaTask[]> = {
    TUTTE: ordinate,
    APERTE: ordinate.filter((singola) => apertaTask(singola.stato)),
    COMPLETATE: ordinate.filter((singola) => singola.stato === 'COMPLETATO'),
  }
  const taskVisibili = gruppiTask[filtroTask]

  return (
    <main className="pagina-larga">
      {/* Il ritorno all'elenco sta **sopra** il titolo e non accanto: è la
          prima cosa che si incontra scendendo dalla barra, e in una pagina
          lunga come questa un collegamento in alto a destra si perde fra le
          azioni. */}
      <Link to="/lavori" className="ritorno">
        <span aria-hidden="true">‹</span> Tutti i lavori
      </Link>

      {lavoro !== null && (
        <p className="occhiello">
          {lavoro.codice}
          {lavoro.responsabile !== null && ` · ${lavoro.responsabile}`}
        </p>
      )}

      <div className="testata testata-lavoro">
        <h1>{lavoro === null ? 'Lavoro' : lavoro.nome}</h1>
        {lavoro !== null && (
          <div className="testata-segni">
            <Pillola tinta={tinta(lavoro.stato)}>{STATI_LAVORO[lavoro.stato]}</Pillola>
            {/* Le facce di chi ci lavora, prese dalle assegnazioni delle task:
                il lavoro non ha una squadra sua, ce l'hanno le sue task, ed è
                la somma di quelle assegnazioni a dire chi c'è dentro. */}
            <Squadra task={task ?? []} />
          </div>
        )}
      </div>

      {lavoro?.descrizione != null && <p className="sommario">{lavoro.descrizione}</p>}

      {errore !== null && (
        <p className="errore" role="alert">
          {errore}
        </p>
      )}

      {avviso !== null && (
        <p className="avviso" role="status">
          {avviso}
        </p>
      )}

      {lavoro !== null && <AvvisoLavoro lavoro={lavoro} />}

      {/* I cinque numeri di oggi. Non aspettano i KPI del server:
          l'avanzamento sulle task e le ore arrivano già con il lavoro, e i
          due indicatori di qualità sono una riga in fondo al pannello — se la
          loro rotta fallisce, i riquadri restano. */}
      {lavoro !== null && <PannelloKpi lavoro={lavoro} kpi={kpi} />}
      {erroreKpi !== null && (
        <p className="nota" role="alert">
          Gli indicatori di qualità non si sono caricati: {erroreKpi}
        </p>
      )}

      {/* I due grafici, affiancati: a sinistra le ore nel tempo, a destra il
          ritmo di chiusura. Caricano per conto loro come i KPI — una serie di
          cinquanta righe che non arriva non deve portare via la pagina. */}
      <div className="griglia-grafici">
        {andamento === null && erroreAndamento === null && (
          <p className="sommario" role="status">
            Carico l'andamento…
          </p>
        )}
        {erroreAndamento !== null && (
          <p className="nota" role="alert">
            L'andamento non si è caricato: {erroreAndamento}
          </p>
        )}
        {andamento !== null && (
          <>
            <section className="scheda-grafico">
              <GraficoOre andamento={andamento} />
            </section>
            <section className="scheda-grafico">
              <GraficoTask andamento={andamento} />
            </section>
          </>
        )}
      </div>

      {/* Il monte ore. Le ore libere sono in evidenza perché sono il numero su
          cui si decide: tutto il resto è contesto. */}
      {lavoro !== null && (
        <section className="scheda-ore">
          <div className="testata">
            <h2>Monte ore</h2>
            {puoFissareMonteOre && !mostraMonteOre && (
              <button
                type="button"
                className="secondario"
                onClick={() => {
                  setNuovoMonteOre(lavoro.monteOre === null ? '' : String(lavoro.monteOre))
                  setMostraMonteOre(true)
                }}
              >
                {lavoro.monteOre === null ? 'Fissa il monte ore' : 'Modifica'}
              </button>
            )}
          </div>

          {lavoro.monteOre === null ? (
            <p className="sommario">
              Il monte ore non è ancora stato fissato: finché manca, non si possono
              distribuire ore alle task.
            </p>
          ) : (
            <div className="cifre">
              <p className="cifra">
                <span className="cifra-etichetta">Monte ore</span>
                <span className="cifra-valore">{ore(lavoro.monteOre)}</span>
              </p>
              <p className="cifra">
                <span className="cifra-etichetta">Allocate</span>
                <span className="cifra-valore">{ore(lavoro.oreAllocate)}</span>
              </p>
              <p className="cifra">
                <span className="cifra-etichetta">Consumate</span>
                <span className="cifra-valore">{ore(lavoro.oreConsumate)}</span>
              </p>
              <p className="cifra cifra-forte">
                <span className="cifra-etichetta">Libere</span>
                <span className="cifra-valore">{ore(lavoro.oreLibere)}</span>
              </p>
            </div>
          )}

          {puoFissareMonteOre && mostraMonteOre && (
            <form className="modulo" onSubmit={inviaMonteOre}>
              <div className="campo">
                <label htmlFor="monteOre">Monte ore</label>
                <input
                  id="monteOre"
                  type="number"
                  min="0"
                  step="0.25"
                  required
                  value={nuovoMonteOre}
                  onChange={(evento) => setNuovoMonteOre(evento.target.value)}
                  disabled={inCorso}
                />
                <p className="nota">
                  Non può scendere sotto le {ore(lavoro.oreAllocate)} ore già allocate alle
                  task.
                </p>
              </div>
              <div className="campo">
                <label htmlFor="motivoMonteOre">Motivo</label>
                <input
                  id="motivoMonteOre"
                  required
                  maxLength={500}
                  value={motivoMonteOre}
                  onChange={(evento) => setMotivoMonteOre(evento.target.value)}
                  disabled={inCorso}
                />
                <p className="nota">
                  Resta scritto nello storico: è il motivo per cui a fine lavoro si può
                  spiegare la differenza dal preventivo.
                </p>
              </div>
              <div className="azioni">
                <button type="submit" disabled={inCorso}>
                  {inCorso ? 'Salvo…' : 'Salva'}
                </button>
                <button
                  type="button"
                  className="secondario"
                  disabled={inCorso}
                  onClick={() => setMostraMonteOre(false)}
                >
                  Annulla
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Le richieste in attesa in evidenza: il gestionale non ha notifiche,
          quindi è qui che una richiesta aperta si fa notare. */}
      {inAttesa.length > 0 && (
        <p className="avviso" role="status">
          {inAttesa.length === 1
            ? 'Una richiesta di ore è in attesa di risposta.'
            : `${inAttesa.length} richieste di ore sono in attesa di risposta.`}
        </p>
      )}

      {/* Le task: l'elenco è il cuore della pagina, e dal design system
          arriva come una lista e non come una tabella. Una tabella chiede di
          leggere per colonne — periodo, ore, stato, assegnatari, urgenza —
          mentre qui si scorre cercando *una* task: il titolo in grande, sotto
          la riga che dice quando scade e di chi è, e a destra i pochi numeri
          che la riguardano. */}
      <section className="scheda-task">
        <div className="testata testata-task">
          <h2>Task del lavoro</h2>
          <div className="chip-filtri" role="group" aria-label="Filtra le task">
            {FILTRI_TASK.map((uno) => (
              <button
                key={uno.valore}
                type="button"
                className={filtroTask === uno.valore ? 'chip chip-scelto' : 'chip'}
                aria-pressed={filtroTask === uno.valore}
                onClick={() => setFiltroTask(uno.valore)}
              >
                {uno.nome} · {gruppiTask[uno.valore].length}
              </button>
            ))}
          </div>
        </div>

        {/* Il budget in una riga sola, sopra le task: è il contesto di ogni
            allocazione che si farà qui sotto, e andarlo a cercare nella
            sezione «Monte ore» a fondo pagina vorrebbe dire decidere a
            memoria. La sezione resta, perché è lì che il monte ore si
            cambia. */}
        {lavoro !== null && lavoro.monteOre !== null && (
          <p className="nota riga-budget">
            Monte ore {ore(lavoro.monteOre)} h · allocate alle task{' '}
            {ore(lavoro.oreAllocate)} h · riserva {ore(lavoro.oreLibere)} h
          </p>
        )}

        {puoGestire && (
          <div className="nuova-task">
            <div className="testata-nuova-task">
              <span className="riquadro-etichetta">Nuova task</span>
              {!mostraForm && (
                <button
                  type="button"
                  className="secondario"
                  onClick={() => setMostraForm(true)}
                >
                  Aggiungi una task
                </button>
              )}
            </div>

            {mostraForm && (
              <form className="modulo modulo-riga" onSubmit={inviaNuovaTask}>
                <div className="campo">
                  <label htmlFor="titolo">Titolo</label>
                  <input
                    id="titolo"
                    required
                    maxLength={200}
                    placeholder="Nome della task"
                    value={titolo}
                    onChange={(evento) => setTitolo(evento.target.value)}
                    disabled={inCorso}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="descrizione">Descrizione</label>
                  <input
                    id="descrizione"
                    value={descrizione}
                    onChange={(evento) => setDescrizione(evento.target.value)}
                    disabled={inCorso}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="inizio">Inizio</label>
                  <SelettoreData
                    id="inizio"
                    obbligatorio
                    valore={dataInizio}
                    onCambia={setDataInizio}
                    disabilitato={inCorso}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="scadenza">Scadenza</label>
                  <SelettoreData
                    id="scadenza"
                    obbligatorio
                    min={dataInizio === '' ? undefined : dataInizio}
                    valore={scadenza}
                    onCambia={setScadenza}
                    disabilitato={inCorso}
                  />
                </div>
                {/* Fra la scadenza e la stima, così il form si legge come una
                    domanda sola: che cosa, entro quando, quanto viene prima,
                    quanto è lunga. Niente opzione vuota — il campo parte
                    compilato, e un valore vuoto sarebbe un quinto livello che
                    l'enum non ha. */}
                <div className="campo">
                  <label htmlFor="urgenza">Urgenza</label>
                  {/* Una `Tendina` e non un `<select>`: fra «Alta» e
                      «Urgente» la differenza la dice il **colore** prima
                      della parola — è lo stesso colore della pillola che
                      comparirà nell'elenco delle task — e sceglierla da un
                      elenco di parole significa scoprirlo dopo aver salvato.

                      I primi due livelli restano nell'argento, ed è voluto:
                      la maggior parte delle task è «media», e una colonna in
                      cui ogni riga accende un colore diventa rumore invece
                      che segnale. Qui quella scala si vede tutta insieme, che
                      è il momento in cui serve capirla. */}
                  <Tendina
                    id="urgenza"
                    voci={URGENZE.map((una) => ({
                      valore: una,
                      nome: ETICHETTA_URGENZA[una],
                      colore: `var(--${TINTA_URGENZA[una]})`,
                    }))}
                    valore={urgenza}
                    onCambia={setUrgenza}
                    disabilitata={inCorso}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="stima">Stima in ore</label>
                  <input
                    id="stima"
                    type="number"
                    min="0.25"
                    step="0.25"
                    placeholder="Ore"
                    value={stimaOre}
                    onChange={(evento) => setStimaOre(evento.target.value)}
                    disabled={inCorso}
                  />
                </div>
                <div className="azioni">
                  <button type="submit" disabled={inCorso}>
                    {inCorso ? 'Creo…' : 'Aggiungi'}
                  </button>
                  <button
                    type="button"
                    className="secondario"
                    disabled={inCorso}
                    onClick={() => setMostraForm(false)}
                  >
                    Annulla
                  </button>
                </div>
                <p className="nota">
                  La stima è facoltativa e non alloca niente: le ore si prendono dal
                  monte ore dopo, task per task.
                </p>
              </form>
            )}
          </div>
        )}

        {errore === null && task === null && (
          <p className="sommario" role="status">
            Carico le task…
          </p>
        )}

        {task !== null && task.length === 0 && (
          <p className="sommario">Nessuna task da mostrare.</p>
        )}

        {task !== null && task.length > 0 && taskVisibili.length === 0 && (
          <p className="sommario">
            Nessuna task in questo gruppo.{' '}
            <button
              type="button"
              className="minuscolo"
              onClick={() => setFiltroTask('TUTTE')}
            >
              Mostra tutte
            </button>
          </p>
        )}

        {taskVisibili.length > 0 && (
          <ul className="elenco-task">
            {taskVisibili.map((singola) => {
              const aperta = apertaTask(singola.stato)
              const ritardo = aperta && inRitardo(singola.scadenza)
              const mia = miaTask(singola)
              // Chi può chiudere la task può anche spuntarla: è lo stesso
              // permesso che il server verifica sul cambio di stato, quindi
              // la casella compare dove non prenderà 403.
              const spuntabile = (puoGestire || mia) && aperta

              return (
                <li
                  key={singola.id}
                  className={classeRiga(singola.stato, ritardo)}
                >
                  <div className="riga-task">
                    {/* La casella completa la task, e non è una scorciatoia
                        per la tendina accanto: chiudere è il gesto che si fa
                        cento volte, e farlo costare l'apertura di un menu è
                        il motivo per cui le task restano aperte quando non lo
                        sono più. Gli altri passaggi — in corso, annullata —
                        restano nella tendina. */}
                    <input
                      type="checkbox"
                      className="spunta-task"
                      checked={singola.stato === 'COMPLETATO'}
                      disabled={!spuntabile || inCorso}
                      aria-label={`Completa ${singola.titolo}`}
                      onChange={() =>
                        void agisci(() => cambiaStatoTask(id, singola.id, 'COMPLETATO'))
                      }
                    />

                    <div className="riga-task-corpo">
                      <span className="riga-task-titolo">{singola.titolo}</span>
                      <span className="riga-task-meta">{meta(singola, ritardo)}</span>
                      {singola.descrizione !== null && (
                        <span className="nota">{singola.descrizione}</span>
                      )}
                    </div>

                    {/* Le ore della task: consumate su allocate. Lo sforamento
                        non ha bisogno di una parola in più — il primo numero
                        più grande del secondo lo dice, e il colore lo fa
                        notare. */}
                    <span
                      className={
                        singola.sforamento ? 'riga-task-ore riga-task-sfora' : 'riga-task-ore'
                      }
                      title={`${ore(singola.oreConsumate)} ore registrate su ${ore(
                        singola.oreAllocate,
                      )} allocate${
                        singola.stimaOre === null
                          ? ''
                          : `, ${ore(singola.stimaOre)} stimate`
                      }`}
                    >
                      {ore(singola.oreConsumate)} / {ore(singola.oreAllocate)} h
                    </span>

                    {/* Niente pillola se l'urgenza non c'è: le task create
                        prima della V19 non ne hanno una, e scrivere «media»
                        al posto del vuoto sarebbe attribuire al PM una
                        decisione che non ha preso. */}
                    {singola.urgenzaTask !== null && (
                      <Pillola tinta={TINTA_URGENZA[singola.urgenzaTask]}>
                        {ETICHETTA_URGENZA[singola.urgenzaTask]}
                      </Pillola>
                    )}

                    <div className="riga-task-persone">
                      {singola.assegnatari.map((persona) => (
                        <span
                          key={persona.utenteId}
                          className={`gettone gettone-${persona.utenteId % 5}`}
                          title={`${persona.nome} ${persona.cognome}`}
                        >
                          <span aria-hidden="true">
                            {persona.nome.charAt(0)}
                            {persona.cognome.charAt(0)}
                          </span>
                          <span className="solo-lettori">
                            {persona.nome} {persona.cognome}
                          </span>
                          {puoGestire && (
                            <button
                              type="button"
                              className="togli"
                              aria-label={`Rimuovi ${persona.cognome}`}
                              disabled={inCorso}
                              onClick={() =>
                                void agisci(() =>
                                  rimuoviAssegnazione(id, singola.id, persona.utenteId),
                                )
                              }
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* I comandi stanno su una riga loro, sotto la task e non
                      dentro di essa: sono cinque controlli che riguardano
                      pochi — chi dirige il lavoro e chi ci sta lavorando — e
                      in mezzo al titolo renderebbero illeggibili le altre
                      venti righe. */}
                  {(puoGestire || mia) && aperta && (
                    <div className="riga-task-comandi">
                      {(puoGestire || mia) && (
                        <select
                          aria-label={`Stato di ${singola.titolo}`}
                          value={singola.stato}
                          disabled={inCorso}
                          onChange={(evento) =>
                            void agisci(() =>
                              cambiaStatoTask(id, singola.id, evento.target.value as StatoTask),
                            )
                          }
                        >
                          {PASSAGGI.map((stato) => (
                            <option key={stato} value={stato}>
                              {STATI_TASK[stato]}
                            </option>
                          ))}
                        </select>
                      )}

                      {puoGestire && candidati.length > 0 && (
                        <select
                          aria-label={`Assegna una persona a ${singola.titolo}`}
                          value=""
                          disabled={inCorso}
                          onChange={(evento) => {
                            const scelto = Number(evento.target.value)
                            if (scelto > 0) {
                              void agisci(() => assegna(id, singola.id, scelto))
                            }
                          }}
                        >
                          <option value="">Assegna…</option>
                          {candidati.map((persona) => (
                            <option key={persona.utenteId} value={persona.utenteId}>
                              {persona.cognome} {persona.nome}
                            </option>
                          ))}
                        </select>
                      )}

                      {puoAllocare && allocaPer !== singola.id && (
                        <button
                          type="button"
                          className="minuscolo"
                          disabled={inCorso}
                          onClick={() => {
                            setAllocaPer(singola.id)
                            setOreDaAllocare('')
                            setMotivoAllocazione('')
                          }}
                        >
                          Alloca ore
                        </button>
                      )}

                      {/* Chiudere la task, per chi ci lavora.

                          «Avvia» e «Pausa» non ci sono più: il timer non parte
                          da una task ma dalla testata della dashboard, e a che
                          cosa appartengono quelle ore si dice dopo. Tenerli
                          qui vorrebbe dire due modi di fare la stessa cosa,
                          con la differenza che questo pretende di decidere
                          prima di cominciare — che è proprio ciò che si è
                          tolto di mezzo.

                          «Completa» resta perché non è un'operazione del
                          tempo: è lo stato della task, e chiuderla restituisce
                          al lavoro le ore allocate e non consumate. Chiude
                          anche l'eventuale sessione aperta su questa task, se
                          ce n'è una. */}
                      {mia && (
                        <button
                          type="button"
                          className="minuscolo"
                          disabled={inCorso}
                          onClick={() => void agisciTempo(() => completaTempo(id, singola.id))}
                        >
                          Completa
                        </button>
                      )}
                    </div>
                  )}

                  {/* Il modulo dell'allocazione sta dentro la riga della task,
                      non in un riquadro staccato: così resta chiaro a quale
                      task si stanno dando le ore. */}
                  {allocaPer === singola.id && (
                    <form
                      className="modulo modulo-riga"
                      onSubmit={(evento) => void inviaAllocazione(evento, singola.id)}
                    >
                      <div className="campo">
                        <label htmlFor={`ore-${singola.id}`}>Ore da allocare</label>
                        <input
                          id={`ore-${singola.id}`}
                          type="number"
                          min="0.25"
                          step="0.25"
                          required
                          value={oreDaAllocare}
                          onChange={(evento) => setOreDaAllocare(evento.target.value)}
                          disabled={inCorso}
                        />
                        <p className="nota">
                          Libere sul lavoro: {ore(lavoro?.oreLibere ?? null)}.
                        </p>
                      </div>
                      <div className="campo">
                        <label htmlFor={`motivo-${singola.id}`}>Motivo</label>
                        <input
                          id={`motivo-${singola.id}`}
                          required
                          maxLength={500}
                          value={motivoAllocazione}
                          onChange={(evento) => setMotivoAllocazione(evento.target.value)}
                          disabled={inCorso}
                        />
                      </div>
                      <div className="azioni">
                        <button type="submit" disabled={inCorso}>
                          {inCorso ? 'Alloco…' : 'Alloca'}
                        </button>
                        <button
                          type="button"
                          className="secondario"
                          disabled={inCorso}
                          onClick={() => setAllocaPer(null)}
                        >
                          Annulla
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* Le richieste di ore */}
      <section className="gruppo-permessi">
        <div className="testata">
          <h2>Richieste di ore</h2>
          {puoChiedereOre && !mostraRichiesta && (
            <button
              type="button"
              className="secondario"
              onClick={() => setMostraRichiesta(true)}
            >
              Chiedi ore
            </button>
          )}
        </div>

        {puoChiedereOre && mostraRichiesta && (
          <form className="modulo" onSubmit={inviaRichiesta}>
            <div className="campo">
              <label htmlFor="taskRichiesta">Task</label>
              <select
                id="taskRichiesta"
                value={taskRichiesta}
                onChange={(evento) => setTaskRichiesta(evento.target.value)}
                disabled={inCorso}
              >
                <option value="">Nessuna — le ore restano nel pool</option>
                {(task ?? [])
                  .filter((singola) => apertaTask(singola.stato))
                  .map((singola) => (
                    <option key={singola.id} value={singola.id}>
                      {singola.titolo}
                    </option>
                  ))}
              </select>
              <p className="nota">
                Indicando una task, le ore concesse le vengono allocate direttamente:
                è la garanzia che non finiscano altrove.
              </p>
            </div>
            <div className="campo">
              <label htmlFor="oreRichieste">Ore richieste</label>
              <input
                id="oreRichieste"
                type="number"
                min="0.25"
                step="0.25"
                required
                value={oreRichieste}
                onChange={(evento) => setOreRichieste(evento.target.value)}
                disabled={inCorso}
              />
            </div>
            <div className="campo">
              <label htmlFor="motivoRichiesta">Motivo</label>
              <textarea
                id="motivoRichiesta"
                rows={3}
                required
                maxLength={500}
                value={motivoRichiesta}
                onChange={(evento) => setMotivoRichiesta(evento.target.value)}
                disabled={inCorso}
              />
              <p className="nota">
                È quello su cui l'amministratore decide, insieme ai numeri del lavoro.
              </p>
            </div>
            <div className="azioni">
              <button type="submit" disabled={inCorso}>
                {inCorso ? 'Invio…' : 'Invia richiesta'}
              </button>
              <button
                type="button"
                className="secondario"
                disabled={inCorso}
                onClick={() => setMostraRichiesta(false)}
              >
                Annulla
              </button>
            </div>
          </form>
        )}

        {richieste.length === 0 ? (
          <p className="sommario">Nessuna richiesta di ore per questo lavoro.</p>
        ) : (
          <div className="scheda-tabella">
            <table className="tabella">
              <thead>
                <tr>
                  <th>Aperta il</th>
                  <th>Task</th>
                  <th>Chieste</th>
                  <th>Concesse</th>
                  <th>Stato</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {richieste.map((richiesta) => (
                  <tr key={richiesta.id}>
                    <td>{data(richiesta.creataIl)}</td>
                    <td>{richiesta.task ?? '— pool del lavoro'}</td>
                    <td>{ore(richiesta.oreRichieste)}</td>
                    <td>{ore(richiesta.oreConcesse)}</td>
                    <td>
                      <span
                        className={
                          richiesta.stato === 'IN_ATTESA'
                            ? 'origine origine-attesa'
                            : richiesta.stato === 'RIFIUTATA'
                              ? 'origine origine-sforamento'
                              : 'origine origine-aggiunto'
                        }
                      >
                        {STATI_RICHIESTA[richiesta.stato]}
                      </span>
                      {richiesta.gestitaDa !== null && (
                        <span className="nota">{richiesta.gestitaDa}</span>
                      )}
                    </td>
                    <td>
                      <span className="nota">{richiesta.motivo}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Lo storico: si carica su richiesta, perché è la cosa più lunga della
          pagina e la si consulta solo quando serve capire un numero. */}
      <section className="gruppo-permessi">
        <div className="testata">
          <h2>Storico delle ore</h2>
          {storico === null && (
            <button type="button" className="secondario" onClick={() => void apriStorico()}>
              Mostra
            </button>
          )}
        </div>

        {storico !== null && storico.length === 0 && (
          <p className="sommario">Nessun movimento di ore su questo lavoro.</p>
        )}

        {storico !== null && storico.length > 0 && (
          <div className="scheda-tabella">
            <table className="tabella">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Cosa</th>
                  <th>Ore</th>
                  <th>Task</th>
                  <th>Chi</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {storico.map((movimento) => (
                  <tr key={movimento.id}>
                    <td>{data(movimento.creatoIl)}</td>
                    <td>{TIPI_MOVIMENTO[movimento.tipo]}</td>
                    <td className={movimento.ore < 0 ? 'ore-uscita' : 'ore-entrata'}>
                      {movimento.ore > 0 ? '+' : ''}
                      {ore(movimento.ore)}
                    </td>
                    <td>{movimento.task ?? '—'}</td>
                    <td>{movimento.autore}</td>
                    <td>
                      <span className="nota">{movimento.motivo ?? '—'}</span>
                      {movimento.richiestaId !== null && (
                        <span className="nota">
                          dalla richiesta #{movimento.richiestaId}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  )
}

/**
 * Le facce di chi lavora a questo lavoro: le iniziali delle persone assegnate
 * alle sue task, senza ripetizioni.
 *
 * Le iniziali e non il nome intero: in testata c'è spazio per un simbolo, e
 * il nome per esteso sta accanto a ciascuna task, dove serve a sapere di chi
 * è quella riga. Qui la domanda è un'altra — «chi c'è dentro» — e si risponde
 * a colpo d'occhio. Il nome completo resta leggibile al passaggio del mouse e
 * per i lettori di schermo, che è ciò che impedisce alle iniziali di essere un
 * indovinello.
 *
 * Il colore di ogni pastiglia viene dall'id della persona, quindi la stessa
 * persona ha lo stesso colore in ogni lavoro: è la regola con cui il
 * calendario tinge i blocchi dei lavori, applicata alle persone.
 */
function Squadra({ task }: { task: RigaTask[] }) {
  const persone = new Map<number, Assegnatario>()
  for (const singola of task) {
    for (const persona of singola.assegnatari) {
      persone.set(persona.utenteId, persona)
    }
  }

  if (persone.size === 0) {
    return null
  }

  return (
    <div className="squadra">
      {[...persone.values()].map((persona) => (
        <span
          key={persona.utenteId}
          className={`gettone gettone-${persona.utenteId % 5}`}
          title={`${persona.nome} ${persona.cognome}`}
        >
          <span aria-hidden="true">
            {persona.nome.charAt(0)}
            {persona.cognome.charAt(0)}
          </span>
          <span className="solo-lettori">
            {persona.nome} {persona.cognome}
          </span>
        </span>
      ))}
    </div>
  )
}
