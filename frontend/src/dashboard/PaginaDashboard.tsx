import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { miaDashboard } from './api'
import type { MiaTask, RiepilogoDashboard } from './api'
import {
  ETICHETTA_ATTIVITA,
  avviaLibero,
  completa,
  conferma,
  durata,
} from '../tempo/api'
import type { SituazioneTempo } from '../tempo/api'
import { elencoLavori } from '../lavoro/api'
import type { RigaLavoro } from '../lavoro/api'
import { testo } from '../api/http'
import type { UtenteCorrente } from '../autenticazione/api'
import { ha } from '../autenticazione/permessi'
import { apertaTask } from '../stato/stati'
import { breve, dataDiOggi, saluto } from './orario'
import { MINUTI_PREVISTI, ORE_PREVISTE } from '../tempo/orario'
import type { ManicoSettimana } from '../tempo/CalendarioSettimanale'
import PannelloFatto from './PannelloFatto'
import PannelloMieTask from './PannelloMieTask'
import type { Filtro } from './PannelloMieTask'
import PannelloMieRichieste, { PannelloDaApprovare } from './PannelloRichieste'

/**
 * «Registrate 5h 30m», la pillola bianca in testata.
 *
 * È il contatore che stava nelle azioni del pannello del calendario. Il design
 * system lo mette accanto al saluto, e ha ragione: dice se c'è ancora
 * qualcosa da scrivere prima di andare a casa, ed è la prima cosa che si
 * guarda entrando — non una proprietà di un riquadro fra i quattro.
 *
 * Conta i minuti **chiusi** di oggi, che sono quelli che il server dichiara
 * registrati. La sessione che sta scorrendo adesso non entra nel numero —
 * crescerebbe mentre si guarda, e il contatore direbbe una cosa diversa a
 * ogni ridisegno — ma la sua presenza si dice accanto: senza, a chi ha il
 * timer avviato il totale sembrerebbe fermo per sbaglio.
 *
 * Verde solo da giornata piena: un contatore che si colora a metà strada
 * smette di dire «fatto» e comincia a dire «stai andando», che è una cosa che
 * il numero già dice da sé.
 */
function OreDiOggi({ tempo }: { tempo: SituazioneTempo }) {
  const completa = tempo.minutiOggi >= MINUTI_PREVISTI

  return (
    <span className={completa ? 'ore-di-oggi completa' : 'ore-di-oggi'}>
      <span className="nota">Registrate</span>
      <strong>{durata(tempo.minutiOggi)}</strong>
      <span className="nota">/ {ORE_PREVISTE}h</span>
      {tempo.inCorso !== null && (
        <span className="nota" title="Più la sessione che sta scorrendo adesso">
          +
        </span>
      )}
    </span>
  )
}

/**
 * La giornata, su una schermata sola.
 *
 * **Due colonne e quattro pannelli**, al posto della colonna unica in cui
 * tutto stava in fila: a sinistra i due calendari — il pianificato e il
 * registrato, la stessa scala oraria — e a destra le task e le richieste. La
 * colonna destra parte alla stessa altezza del primo calendario, così
 * l'agenda e le task del giorno si leggono insieme senza scorrere. Prima, per
 * arrivare alle task bisognava passare oltre due calendari, e i lati dello
 * schermo restavano vuoti.
 *
 * **I quattro contatori non sono spariti**: le card che occupavano una riga
 * intera sopra i calendari sono diventate i contatori nell'intestazione di
 * «Le mie task», che è l'elenco che filtrano.
 *
 * **Ogni pannello carica da sé quello che mostra.** I due di destra hanno le
 * loro rotte e i loro stati, così un errore in uno non spegne gli altri tre;
 * questa pagina tiene solo ciò che è condiviso — il riepilogo delle task, che
 * serve a due pannelli, e i lavori per la tendina del registro.
 */
export default function PaginaDashboard({
  utente,
  tempo,
  onTempo,
}: {
  utente: UtenteCorrente
  tempo: SituazioneTempo | null
  onTempo: (situazione: SituazioneTempo) => void
}) {
  /**
   * Il manico della griglia settimanale, per il pulsante «Registra ore».
   *
   * Il design system mette quel pulsante **in testata alla pagina**, lontano
   * dal calendario che apre. Un ref invece di sollevare qui lo stato del
   * pannello: aprire una registrazione è un fatto della griglia, e questa
   * pagina non deve sapere com'è fatto.
   */
  const settimana = useRef<ManicoSettimana>(null)
  const dove = useLocation()
  const naviga = useNavigate()
  const [riepilogo, setRiepilogo] = useState<RiepilogoDashboard | null>(null)
  const [errore, setErrore] = useState<string | null>(null)
  const [erroreTask, setErroreTask] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<Filtro>('TUTTE')
  const [mostraCompletate, setMostraCompletate] = useState(false)
  /** L'id della task su cui è in corso il cambio di stato, per spegnerne i pulsanti. */
  const [inAggiornamento, setInAggiornamento] = useState<number | null>(null)
  /** La chiusura d'ufficio che si sta confermando, per id di **sessione**. */
  const [inConferma, setInConferma] = useState<number | null>(null)
  /** Vero mentre il pulsante della testata sta avviando o fermando il timer. */
  const [inTimer, setInTimer] = useState(false)
  /**
   * I lavori visibili, per le attività del calendario che citano un lavoro
   * senza averne una task — la manutenzione per il cliente X.
   *
   * Si chiedono con `elencoLavori`, che vuole `LAVORI_VISUALIZZA_PROPRI`: è
   * un permesso **base** dalla V14, quindi ogni dipendente ce l'ha e la
   * chiamata non va messa dietro un controllo. Un elenco vuoto non è un
   * errore: vuol dire che non si è coinvolti in nessun lavoro, e le attività
   * che non ne citano uno si registrano comunque.
   */
  const [lavori, setLavori] = useState<RigaLavoro[]>([])

  const puoAggiornare = ha(utente, 'TASK_AGGIORNA_STATO')
  /**
   * Se si possono leggere le **proprie** richieste di ore.
   *
   * Sono i tre permessi del `@PreAuthorize` su `GET /api/richieste-ore`, e
   * nessuno dei tre è di base: chiedere quella rotta a chi non li ha vuol
   * dire un 403, e nel pannello un 403 su un ramo farebbe cadere anche
   * l'altro.
   */
  const puoOre = ha(
    utente,
    'ORE_RICHIEDI',
    'ORE_RICHIESTE_GESTISCI',
    'LAVORI_VISUALIZZA_TUTTI',
  )
  const puoApprovareOre = ha(utente, 'ORE_RICHIESTE_GESTISCI')
  const puoApprovareAssenze = ha(utente, 'ASSENZE_GESTISCI')
  const approva = puoApprovareOre || puoApprovareAssenze

  const caricaRiepilogo = useCallback(() => miaDashboard().then(setRiepilogo), [])

  useEffect(() => {
    let annullato = false

    miaDashboard()
      .then((dati) => {
        if (!annullato) {
          setRiepilogo(dati)
          setErroreTask(null)
        }
      })
      .catch((motivo: unknown) => {
        if (!annullato) {
          // L'errore del riepilogo sta **dentro** il pannello delle task, che
          // è quello che non può disegnarsi: in cima alla pagina direbbe che
          // tutta la dashboard è rotta mentre i calendari funzionano.
          setErroreTask(testo(motivo))
        }
      })

    // I lavori servono solo a una tendina del pannello del registro: un
    // errore qui non deve coprire la dashboard di chi la stava guardando.
    elencoLavori()
      .then((elenco) => {
        if (!annullato) {
          setLavori(elenco)
        }
      })
      .catch(() => {
        if (!annullato) {
          setLavori([])
        }
      })

    return () => {
      annullato = true
    }
  }, [])

  /**
   * L'attribuzione chiesta dalla scheda del timer, in barra laterale.
   *
   * Quel pulsante sta fuori dalla dashboard e non può raggiungere la griglia,
   * quindi porta qui e lascia detto su quale registrazione: il viaggio sta
   * nello `state` della navigazione e non nell'indirizzo, perché non è un
   * posto a cui tornare — è un gesto appena fatto, e un indirizzo che lo
   * contiene riaprirebbe il pannello a ogni ricarica della pagina.
   *
   * Lo si cancella subito dopo averlo raccolto, per la stessa ragione: tornare
   * indietro con il browser non deve rifare da solo una cosa che qualcuno ha
   * chiesto una volta.
   */
  useEffect(() => {
    const chiesta = dove.state as { attribuisci?: number; giorno?: string } | null
    if (chiesta?.attribuisci === undefined || chiesta.giorno === undefined) {
      return
    }
    settimana.current?.attribuisci(chiesta.attribuisci, chiesta.giorno)
    void naviga('/dashboard', { replace: true, state: null })
  }, [dove.state, naviga])

  /**
   * Avvia il timer, dalla testata. Fermarlo si fa dall'isola.
   *
   * Non passa da `agisci`, che tiene l'attesa su un **id di task**: qui una
   * task non c'è — è esattamente il punto del timer libero — e non ci sarebbe
   * niente da mettere in attesa.
   */
  async function timer() {
    setInTimer(true)
    setErrore(null)
    try {
      // Niente ricarico del riepilogo: avviare il timer **non tocca nessuna
      // task** — è tutto il senso dell'attribuzione differita — quindi
      // rileggerlo sarebbe un giro di rete per riscrivere gli stessi dati.
      // Il calendario qui sotto si aggiorna da sé, perché dipende da `tempo`.
      onTempo(await avviaLibero())
    } catch (motivo) {
      setErrore(testo(motivo))
    } finally {
      setInTimer(false)
    }
  }

  async function agisci(taskId: number, azione: () => Promise<SituazioneTempo>) {
    setInAggiornamento(taskId)
    setErrore(null)
    try {
      onTempo(await azione())
      await caricaRiepilogo()
    } catch (motivo) {
      setErrore(testo(motivo))
    } finally {
      setInAggiornamento(null)
    }
  }

  /**
   * Accetta una chiusura d'ufficio così com'è.
   *
   * Non passa da `agisci`, che tiene l'attesa su un **id di task**: confermare
   * riguarda una sessione, e due chiusure sulla stessa task spegnerebbero
   * entrambi i bottoni. Da quando una sessione può non avere una task — una
   * riunione, una manutenzione interna — quell'id poteva anche non esserci.
   */
  async function confermo(idSessione: number) {
    setInConferma(idSessione)
    setErrore(null)
    try {
      onTempo(await conferma(idSessione))
      await caricaRiepilogo()
    } catch (motivo) {
      setErrore(testo(motivo))
    } finally {
      setInConferma(null)
    }
  }

  const tutte = riepilogo === null ? [] : riepilogo.task
  const conflitti = new Set(riepilogo === null ? [] : riepilogo.taskInConflitto)

  const visibili = tutte.filter((task) => {
    switch (filtro) {
      case 'URGENTI':
        return apertaTask(task.stato) && task.urgenzaTask === 'CRITICAL'
      case 'OGGI':
        return apertaTask(task.stato) && task.giorniAllaScadenza <= 0
      case 'SETTIMANA':
        return apertaTask(task.stato) && task.giorniAllaScadenza <= 7
      case 'IN_CORSO':
        return task.stato === 'IN_CORSO'
      default:
        // Le annullate non compaiono mai: sono storia, e non c'è niente da
        // farci. Le completate seguono l'interruttore del pannello.
        return (
          task.stato !== 'ANNULLATO'
          && (mostraCompletate || task.stato !== 'COMPLETATO')
        )
    }
  })

  return (
    <main className="pagina-dashboard">
      {/* La data **sopra** il saluto, non accanto: è il modo in cui il design
          system apre ogni schermata, e mette il nome dove l'occhio cade. A
          destra le due cose che riguardano adesso — quante ore si sono
          registrate oggi, e il gesto per registrarne altre. */}
      <div className="testata testata-dashboard">
        <div>
          <span className="nota testata-data">{dataDiOggi()}</span>
          <h1>{saluto(utente.nome)}</h1>
        </div>

        <div className="testata-azioni">
          {tempo !== null && <OreDiOggi tempo={tempo} />}

          {/* Il timer, che stava sulla riga di ogni task e adesso sta qui.

              **Questo pulsante avvia e basta.** Fermare si fa dall'isola, che
              compare appena il timer parte e resta sopra ogni schermata: due
              posti per fermare la stessa cosa vorrebbero dire chiedersi ogni
              volta quale dei due stia dicendo la verità. Mentre l'isola è in
              pagina questo resta visibile ma spento, e lo dice: «Timer attivo».
              Sparire sarebbe peggio — la testata cambierebbe forma a ogni
              avvio, e chi cerca il pulsante dove l'aveva lasciato non lo
              troverebbe più.

              Accanto al contatore perché è il gesto che lo fa salire: «ho
              registrato tanto» e «sto registrando adesso» sono la stessa cosa
              detta in due tempi. «Registra ore» resta a destra, per il tempo
              che il timer non ha misurato. */}
          <button
            type="button"
            className="azione-timer"
            disabled={inTimer || tempo === null || tempo.inCorso !== null}
            onClick={() => void timer()}
            title={
              tempo?.inCorso != null
                ? 'Il timer sta già andando: si ferma dall’isola qui sopra'
                : 'Avvia il timer: dirai dopo a che cosa appartengono queste ore'
            }
          >
            <span className="azione-timer-freccia" aria-hidden="true" />
            {tempo?.inCorso != null ? 'Timer attivo' : 'Avvia timer'}
          </button>

          <button
            type="button"
            className="azione-piena"
            onClick={() => settimana.current?.nuovaRegistrazione()}
          >
            + Registra ore
          </button>
        </div>
      </div>

      {errore !== null && (
        <p className="errore" role="alert">
          {errore}
        </p>
      )}

      {/* Le chiusure d'ufficio da guardare.

          Sta in cima e non in un pannello suo: una sessione chiusa dal sistema
          e' l'unica cosa che il tracciamento automatico chiede al dipendente,
          e chiederla dove passa comunque e' il modo di non trasformarla in un
          adempimento. Non ci sono notifiche in questo gestionale: cio' che una
          notifica annuncerebbe si mette in evidenza nelle schermate. */}
      {tempo !== null && tempo.daConfermare.length > 0 && (
        <div className="avviso">
          <p>
            {tempo.daConfermare.length === 1
              ? 'Una sessione è stata chiusa dal sistema perché era rimasta aperta troppo a lungo. Controlla che le ore siano giuste.'
              : `${tempo.daConfermare.length} sessioni sono state chiuse dal sistema perché erano rimaste aperte troppo a lungo. Controlla che le ore siano giuste.`}
          </p>
          <ul className="elenco-conferme">
            {tempo.daConfermare.map((sessione) => (
              <li key={sessione.id}>
                {/* Senza task la riga si nomina con l'attività: è la sola
                    cosa che la descriva, e un posto vuoto farebbe sembrare
                    che il dato manchi. */}
                <span className="codice-permesso">
                  {sessione.task ?? ETICHETTA_ATTIVITA[sessione.tipoAttivita]}
                </span>
                <span className="nota">
                  {sessione.codiceLavoro !== null && `${sessione.codiceLavoro} · `}
                  {breve(sessione.avviataIl.slice(0, 10))} · {durata(sessione.minuti)}
                </span>
                <button
                  type="button"
                  className="minuscolo"
                  disabled={inConferma === sessione.id}
                  onClick={() => void confermo(sessione.id)}
                >
                  Confermo
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Le registrazioni del timer rimaste senza appartenenza.

          Sta accanto alle chiusure d'ufficio e per lo stesso motivo: non ci
          sono notifiche in questo gestionale, quindi ciò che una notifica
          annuncerebbe si mette in evidenza dove la gente passa comunque.

          **Senza questo avviso, mezz'ora dimenticata non sarebbe più
          raggiungibile**: il calendario qui sotto mostra una settimana, e
          un'attribuzione si può fare sempre proprio perché quelle ore non sono
          ancora entrate in nessun consuntivo. Premendo «Attribuisci» la
          griglia si sposta sulla settimana giusta e apre il pannello. */}
      {tempo !== null && tempo.daAttribuire.length > 0 && (
        <div className="avviso">
          <p>
            {tempo.daAttribuire.length === 1
              ? 'Hai delle ore registrate col timer che non dicono ancora a che cosa appartengono. Dillo adesso, finché te lo ricordi.'
              : `${tempo.daAttribuire.length} registrazioni del timer non dicono ancora a che cosa appartengono. Dillo adesso, finché te lo ricordi.`}
          </p>
          <ul className="elenco-conferme">
            {tempo.daAttribuire.map((sessione) => (
              <li key={sessione.id}>
                <span className="codice-permesso">
                  {breve(sessione.avviataIl.slice(0, 10))}
                </span>
                <span className="nota">
                  {sessione.avviataIl.slice(11, 16)}
                  {sessione.chiusaIl !== null && `–${sessione.chiusaIl.slice(11, 16)}`} ·{' '}
                  {durata(sessione.minuti)}
                </span>
                <button
                  type="button"
                  className="minuscolo"
                  onClick={() =>
                    settimana.current?.attribuisci(
                      sessione.id,
                      sessione.avviataIl.slice(0, 10),
                    )
                  }
                >
                  Attribuisci
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Le due zone. Sotto i 1200px la destra scende sotto il calendario: due
          colonne da mezza larghezza non reggono né una griglia di sette
          giorni né una riga di task.

          A sinistra c'era anche «Da fare oggi», una griglia a fasce orarie del
          giorno: è stata tolta perché in questo modello una task ha una
          data d'inizio e una scadenza, non una fascia oraria, quindi quella
          griglia non aveva niente da disegnare e restava vuota. Lo spazio è
          andato al calendario del registrato, che invece ha dei dati per ogni
          ora. Che cosa c'è da fare lo dicono «Le mie task» e i suoi contatori,
          nella colonna a destra. */}
      <div className="griglia-dashboard">
        <div className="colonna-calendari">
          <PannelloFatto
            manico={settimana}
            tempo={tempo}
            // Le task su cui si può scrivere sono quelle a cui si è assegnati
            // e ancora aperte: il riepilogo le ha già, e non serve una rotta
            // per richiederle. Le chiuse restano fuori perché il server le
            // rifiuterebbe — su una task completata le ore residue sono già
            // tornate nel pool del lavoro.
            task={tutte.filter((una) => apertaTask(una.stato))}
            // I lavori che un'attività può citare. Gli annullati restano
            // fuori — `elencoLavori` li esclude di suo — perché non si fa
            // manutenzione su un lavoro che non si farà.
            lavori={lavori}
            onErrore={setErrore}
            onScritto={(situazione) => {
              onTempo(situazione)
              caricaRiepilogo().catch((motivo: unknown) => setErrore(testo(motivo)))
            }}
          />
        </div>

        <div className="colonna-laterale">
          <PannelloMieTask
            task={visibili}
            contatori={riepilogo?.contatori ?? null}
            conflitti={conflitti}
            carico={riepilogo === null && erroreTask === null}
            errore={erroreTask}
            filtro={filtro}
            onFiltro={setFiltro}
            mostraCompletate={mostraCompletate}
            onMostraCompletate={setMostraCompletate}
            puoAggiornare={puoAggiornare}
            inAggiornamento={inAggiornamento}
            onCompleta={(task: MiaTask) =>
              void agisci(task.taskId, () => completa(task.lavoroId, task.taskId))
            }
          />

          <PannelloMieRichieste puoOre={puoOre} />

          {/* Chi approva vede **anche** la coda degli altri, sotto le proprie:
              le due cose non si fondono, perché su una si aspetta e sull'altra
              si decide. */}
          {approva && (
            <PannelloDaApprovare
              puoOre={puoApprovareOre}
              puoAssenze={puoApprovareAssenze}
            />
          )}
        </div>
      </div>
    </main>
  )
}
