import { useEffect, useRef, useState } from 'react'
import {
  ATTIVITA,
  ETICHETTA_ATTIVITA,
  RICHIEDE_LAVORO,
  RICHIEDE_TASK,
  annulla as annullaSessione,
  attribuisci,
  avviaLibero,
  cronometro,
  durata,
  pausa,
} from './api'
import type { SituazioneTempo, TipoAttivita } from './api'
import { mieTask } from '../dashboard/api'
import { elencoLavori } from '../lavoro/api'
import { apertaTask } from '../stato/stati'
import { testo } from '../api/http'
import { useNotifiche } from '../componenti/Notifiche'
import Icona from '../componenti/Icona'

/**
 * Il timer che scorre, come oggetto sopra la pagina.
 *
 * Sta **centrato in alto e sopra tutto**, non dentro una schermata: il timer
 * riguarda la giornata e non la pagina che si sta guardando, e chi avvia dalla
 * dashboard e poi va a leggere un lavoro deve continuare a vederlo. Per questo
 * vive in `App` accanto alla barra laterale, e non dentro la dashboard da cui
 * si avvia.
 *
 * **Due dimensioni.** Compatta è una riga: il pallino, il conteggio, su che
 * cosa, e il tondo per fermare. Espansa è la scheda: il conteggio grande,
 * quando è cominciato, i due campi per dire a che cosa appartengono quelle ore
 * e i due gesti. Un clic espande, la freccia riduce. Nasce compatta perché
 * nove volte su dieci non c'è niente da dire, e il timer deve solo ricordare
 * di sé che sta andando.
 *
 * **Due stati.** In corso, pallino menta e conteggio che sale. In pausa,
 * pallino ambra e conteggio fermo. La pausa non è uno stato del server: là una
 * sessione è aperta o chiusa, e «Pausa» **la chiude**. Riprendere ne apre
 * un'altra, e il conteggio riparte da zero — sono due pezzi di lavoro distinti
 * e nel calendario si vedono come due blocchi, che è la verità su com'è andata
 * la mattina. L'isola resta in pagina nel mezzo perché il gesto non è finito:
 * finirlo è «Ferma e registra».
 *
 * **I due campi sono l'attribuzione.** Il timer parte senza dire su che cosa, e
 * qui lo si dice senza aprire niente.
 *
 * Il primo campo è **una domanda sola con due generi di risposta**: una delle
 * proprie task, oppure il genere di attività — una riunione, una trasferta, la
 * manutenzione dei sistemi interni. Stanno nella stessa tendina, in due gruppi,
 * e non in due campi affiancati: chi ha appena premuto avvia ha in testa una
 * cosa sola, quello che sta facendo, e non sa in anticipo se quella cosa in
 * questo gestionale sia una task o un tipo. Due campi lo costringerebbero a
 * saperlo prima di poter rispondere.
 *
 * Il secondo è il lavoro a cui l'attività si riferisce, e serve solo quando una
 * task non c'è: con una task il lavoro è il suo, e una seconda tendina direbbe
 * che si puo portare altrove.
 *
 * Si dice **una volta sola**: dopo, i campi mostrano quello che si è scelto e
 * non si toccano più, perché spostare ore da una task all'altra non si fa da
 * nessuna parte in questo gestionale. Quello che resta correggibile — il tipo,
 * il lavoro, la descrizione — si corregge dal pannello del calendario a
 * sessione chiusa, che è la strada di sempre.
 */
export default function IsolaTimer({
  tempo,
  onTempo,
}: {
  tempo: SituazioneTempo | null
  onTempo: (situazione: SituazioneTempo) => void
}) {
  const inCorso = tempo?.inCorso ?? null
  const notifiche = useNotifiche()

  /**
   * L'ultima sessione fermata con «Pausa», che tiene l'isola in pagina.
   *
   * Senza, mettere in pausa farebbe sparire l'isola: per il server quella
   * sessione è chiusa e `inCorso` torna null. Ma chi ha premuto «Pausa» non ha
   * finito — ha smesso per cinque minuti — e veder sparire il timer gli direbbe
   * che il lavoro è stato chiuso e registrato, che è quello che fa «Ferma e
   * registra».
   */
  const [inPausa, setInPausa] = useState<
    { id: number; secondi: number; dalle: string } | null
  >(null)
  const [espansa, setEspansa] = useState(false)
  const [inAttesa, setInAttesa] = useState(false)

  /** Le mie task aperte e i lavori visibili, per i due campi. */
  const [task, setTask] = useState<{ id: number; titolo: string; codice: string }[]>([])
  const [lavori, setLavori] = useState<{ id: number; codice: string; nome: string }[]>([])
  /**
   * La risposta alla prima domanda: `task:12` oppure `tipo:RIUNIONE`.
   *
   * Un valore solo con il genere scritto dentro, e non due stati paralleli di
   * cui uno dev'essere sempre vuoto: una tendina ha una scelta sola, e due
   * variabili per rappresentarla sarebbero due occasioni di lasciarne indietro
   * una.
   */
  const [scelta, setScelta] = useState('')
  const [sceltaLavoro, setSceltaLavoro] = useState('')
  /** Chiesti una volta sola, alla prima apparizione dell'isola. */
  const chiesti = useRef(false)

  const visibile = inCorso !== null || inPausa !== null
  const scorre = inCorso !== null

  // La pagina si abbassa per fare posto all'isola invece di lasciarsi coprire
  // la testata. La classe sta sul `body` perché il corpo dell'applicazione è
  // un fratello della barra laterale e non c'è un antenato più vicino che li
  // tenga tutti e due.
  useEffect(() => {
    document.body.classList.toggle('con-isola', visibile)
    return () => document.body.classList.remove('con-isola')
  }, [visibile])

  // Gli elenchi si chiedono **quando l'isola si apre**, non quando compare: da
  // compatta i due campi non ci sono, e nove volte su dieci l'isola resta
  // compatta dall'avvio alla fine. Chiederli prima vorrebbe dire due richieste
  // a ogni avvio del timer per riempire due tendine che nessuno guarderà.
  //
  // Una volta sola per sessione di pagina, e **non** `miaDashboard`, che porta
  // anche i contatori e i conflitti di una schermata che qui non si disegna.
  //
  // Un errore non si annuncia: i due campi restano vuoti e l'attribuzione si fa
  // dal calendario, che è la strada di sempre e c'è comunque.
  useEffect(() => {
    if (!espansa || chiesti.current) {
      return
    }
    chiesti.current = true
    void mieTask()
      .then((elenco) =>
        setTask(
          elenco
            .filter((una) => apertaTask(una.stato))
            .map((una) => ({
              id: una.taskId,
              titolo: una.titolo,
              codice: una.codiceLavoro,
            })),
        ),
      )
      .catch(() => undefined)
    void elencoLavori()
      .then((elenco) =>
        setLavori(
          elenco.map((uno) => ({ id: uno.id, codice: uno.codice, nome: uno.nome })),
        ),
      )
      .catch(() => undefined)
  }, [espansa])

  if (!visibile) {
    return null
  }

  const dalle = scorre ? inCorso.avviataIl.slice(11, 16) : (inPausa?.dalle ?? '')

  /** Vero se queste ore sanno già a che cosa appartengono. */
  const attribuita = scorre && inCorso.tipoAttivita !== 'DA_ATTRIBUIRE'

  async function agisci(azione: () => Promise<SituazioneTempo>) {
    setInAttesa(true)
    try {
      onTempo(await azione())
    } catch (motivo) {
      notifiche.errore(testo(motivo))
    } finally {
      setInAttesa(false)
    }
  }

  /**
   * Dice a che cosa appartengono queste ore, appena lo si sceglie.
   *
   * Niente pulsante «Salva»: i campi sono due tendine, e una tendina che
   * chiede una conferma a parte è un modulo travestito. Si sceglie e la cosa è
   * detta — se si sbaglia, la registrazione si annulla dal calendario, che è la
   * stessa strada di ogni altra attribuzione sbagliata.
   */
  async function attribuisciA(
    tipo: TipoAttivita,
    idTask: number | null,
    idLavoro: number | null,
  ) {
    if (inCorso === null) {
      return
    }
    await agisci(() =>
      attribuisci(inCorso.id, {
        tipoAttivita: tipo,
        taskId: idTask,
        // Con una task il lavoro è il suo: mandarne un altro sarebbe chiedere
        // di spostare la sessione, e questa non è la strada.
        lavoroId: idTask === null ? idLavoro : null,
        descrizione: null,
      }),
    )
  }

  /**
   * Attribuisce appena la risposta è completa, e non prima.
   *
   * Niente pulsante «Salva»: i campi sono due tendine, e una tendina che chiede
   * una conferma a parte è un modulo travestito. Ma completa vuol dire
   * completa: «Manutenzione cliente» senza il lavoro il server la rifiuta, e
   * mandarla per vedersela rifiutare sarebbe un errore rosso per una cosa che
   * si vede guardando i campi. In quel caso si aspetta il secondo.
   */
  function seCompleta(risposta: string, lavoro: string) {
    if (risposta === '') {
      return
    }
    const idLavoro = lavoro === '' ? null : Number(lavoro)

    if (risposta.startsWith('task:')) {
      void attribuisciA('LAVORO_TASK', Number(risposta.slice(5)), null)
      return
    }

    const tipo = risposta.slice(5) as TipoAttivita
    if (RICHIEDE_LAVORO.includes(tipo) && idLavoro === null) {
      return
    }
    void attribuisciA(tipo, null, idLavoro)
  }

  async function metti() {
    if (inCorso === null) {
      return
    }
    const chiusa = { id: inCorso.id, secondi: scorsi(inCorso.avviataIl), dalle }
    await agisci(pausa)
    setInPausa(chiusa)
  }

  async function riprendi() {
    await agisci(avviaLibero)
    setInPausa(null)
    setScelta('')
    setSceltaLavoro('')
  }

  /**
   * Chiude il gesto: la sessione si ferma, l'isola esce, e quelle ore restano
   * scritte nel calendario di oggi.
   *
   * L'avviso porta «Annulla», che non è un ripensamento sul gesto ma la via
   * d'uscita da un timer dimenticato acceso: chi se ne accorge adesso toglie
   * quelle ore dai conti senza dover cercare il blocco nella griglia. La riga
   * resta, annullata, come ogni cosa in questo gestionale.
   */
  async function fermaERegistra() {
    // L'avviso nomina **l'ultimo pezzo di lavoro**, che fermando da fermo è
    // quello chiuso dalla pausa: «Annulla» deve poter togliere dai conti anche
    // quelle ore, altrimenti chi si accorge adesso di aver lasciato andare il
    // timer dovrebbe cercarsi il blocco nella griglia.
    const daAnnullare = inCorso?.id ?? inPausa?.id ?? null
    // Nell'avviso le ore si dicono come si dicono ovunque — «1h 12m» — e non
    // col cronometro: lì il tempo non sta più correndo, e i secondi di un
    // lavoro finito non interessano a nessuno.
    const quanto = durata(
      Math.floor(
        (inCorso === null ? (inPausa?.secondi ?? 0) : scorsi(inCorso.avviataIl)) / 60,
      ),
    )

    if (inCorso !== null) {
      await agisci(pausa)
    }
    setInPausa(null)
    setEspansa(false)
    setScelta('')
    setSceltaLavoro('')

    if (daAnnullare === null) {
      return
    }
    notifiche.successo(`Registrate ${quanto} nel calendario di oggi`, {
      azione: {
        etichetta: 'Annulla',
        onPremi: () => {
          void annullaSessione(daAnnullare)
            .then(onTempo)
            .catch((motivo: unknown) => notifiche.errore(testo(motivo)))
        },
      },
    })
  }

  const stato = scorre ? 'in-corso' : 'in-pausa'

  if (!espansa) {
    return (
      <div className={`isola isola-compatta isola-${stato}`} role="status">
        {/* Tutta la riga apre la scheda, tranne il tondo che ferma: un timer
            che si espande solo da un bersaglio piccolo è un timer che non si
            espande. */}
        <button
          type="button"
          className="isola-apri"
          onClick={() => setEspansa(true)}
          aria-label="Apri il timer"
        >
          <span className="isola-pallino" aria-hidden="true" />
          <Conteggio
            key={scorre ? inCorso.avviataIl : `fermo-${inPausa?.secondi ?? 0}`}
            avviataIl={scorre ? inCorso.avviataIl : null}
            fermo={inPausa?.secondi ?? 0}
            classe="isola-conteggio"
          />
          <span className="isola-su-cosa">{suCosa(inCorso, task, scelta)}</span>
        </button>

        <button
          type="button"
          className="isola-stop"
          disabled={inAttesa}
          onClick={() => void fermaERegistra()}
          aria-label="Ferma e registra"
          title="Ferma e registra"
        >
          <span className="isola-quadrato" aria-hidden="true" />
        </button>
      </div>
    )
  }

  return (
    <div className={`isola isola-espansa isola-${stato}`} role="status">
      <div className="isola-testata">
        <span className="isola-etichetta">
          <span className="isola-pallino" aria-hidden="true" />
          {scorre ? 'Timer attivo' : 'Timer in pausa'}
        </span>
        <button
          type="button"
          className="isola-riduci"
          onClick={() => setEspansa(false)}
          aria-label="Riduci il timer"
        >
          <Icona nome="chiudi" />
        </button>
      </div>

      <div className="isola-riga-conteggio">
        <Conteggio
          key={scorre ? inCorso.avviataIl : `fermo-${inPausa?.secondi ?? 0}`}
          avviataIl={scorre ? inCorso.avviataIl : null}
          fermo={inPausa?.secondi ?? 0}
          classe="isola-conteggio-grande"
        />
        <span className="isola-iniziato">Iniziato alle {dalle}</span>
      </div>

      {/* I due campi. Il primo chiede che cosa si sta facendo, e accetta due
          generi di risposta nella stessa tendina: una delle proprie task,
          oppure il genere di attività. Il secondo è il lavoro a cui l'attività
          si riferisce, e serve solo quando una task non c'è.

          In pausa sono spenti: non c'è una sessione aperta a cui attribuire
          niente, e quella appena chiusa si attribuisce dal calendario. */}
      <div className="isola-campi">
        {attribuita ? (
          <>
            <span className="isola-campo-fermo">
              {inCorso.task ?? ETICHETTA_ATTIVITA[inCorso.tipoAttivita]}
            </span>
            <span className="isola-campo-fermo">
              {inCorso.codiceLavoro ?? 'Nessun lavoro'}
            </span>
          </>
        ) : (
          <>
            <select
              className="isola-campo"
              value={scelta}
              disabled={inAttesa || !scorre}
              aria-label="Su cosa stai lavorando"
              onChange={(evento) => {
                const valore = evento.target.value
                setScelta(valore)
                // Scegliendo una task il lavoro citato si azzera: è quello
                // della task, e tenerne un altro selezionato mostrerebbe un
                // riferimento che non verrà mandato.
                const lavoro = valore.startsWith('task:') ? '' : sceltaLavoro
                setSceltaLavoro(lavoro)
                seCompleta(valore, lavoro)
              }}
            >
              <option value="">Su cosa stai lavorando?</option>

              {/* Le proprie task prima: è la risposta di nove volte su dieci,
                  e in una tendina che si apre sul posto quello che viene
                  prima è quello che si legge per primo. */}
              {task.length > 0 && (
                <optgroup label="Le mie task">
                  {task.map((una) => (
                    <option key={una.id} value={`task:${una.id}`}>
                      {una.titolo} · {una.codice}
                    </option>
                  ))}
                </optgroup>
              )}

              {/* Tutto il resto del lavoro di una giornata, con i nomi con cui
                  l'azienda legge le proprie ore. «Lavoro su task» non c'è:
                  senza una task non vorrebbe dire niente, e con una task la si
                  sceglie dal gruppo qui sopra. */}
              <optgroup label="Altre attività">
                {ATTIVITA.filter((uno) => !RICHIEDE_TASK.includes(uno)).map((uno) => (
                  <option key={uno} value={`tipo:${uno}`}>
                    {ETICHETTA_ATTIVITA[uno]}
                  </option>
                ))}
              </optgroup>
            </select>

            {/* Il lavoro a cui l'attività si riferisce. Spento quando si è
                scelta una task, perché allora il lavoro è il suo. */}
            <select
              className="isola-campo"
              value={sceltaLavoro}
              disabled={inAttesa || !scorre || scelta.startsWith('task:')}
              aria-label="A quale lavoro si riferisce"
              onChange={(evento) => {
                const valore = evento.target.value
                setSceltaLavoro(valore)
                seCompleta(scelta, valore)
              }}
            >
              <option value="">Nessun lavoro</option>
              {lavori.map((uno) => (
                <option key={uno.id} value={uno.id}>
                  {uno.codice} · {uno.nome}
                </option>
              ))}
            </select>
          </>
        )}
      </div>

      {/* L'unica combinazione che resta appesa: «Manutenzione cliente» senza
          dire su quale lavoro. Si dice qui invece di lasciar premere e
          ricevere un errore rosso, che per una cosa visibile nei campi sarebbe
          il modo di far sembrare rotta una regola giusta. */}
      {!attribuita && scelta.startsWith('tipo:') &&
        RICHIEDE_LAVORO.includes(scelta.slice(5) as TipoAttivita) &&
        sceltaLavoro === '' && (
          <p className="isola-nota">Scegli il lavoro a cui si riferisce.</p>
        )}

      <div className="isola-azioni">
        <button
          type="button"
          className="isola-pausa"
          disabled={inAttesa}
          onClick={() => void (scorre ? metti() : riprendi())}
        >
          {scorre ? 'Pausa' : 'Riprendi'}
        </button>
        <button
          type="button"
          className="isola-ferma"
          disabled={inAttesa}
          onClick={() => void fermaERegistra()}
        >
          Ferma e registra
        </button>
      </div>
    </div>
  )
}

/** Quanti secondi sono passati da un istante, adesso. */
function scorsi(avviataIl: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(avviataIl).getTime()) / 1000))
}

/**
 * Il cronometro che corre, e **soltanto lui**.
 *
 * È un componente a sé per una ragione di sostanza e non di ordine: il tick è
 * di un secondo, e finché stava nell'isola ridisegnava ogni secondo tutto
 * quello che l'isola contiene — le due tendine comprese. Ridisegnare un
 * `<select>` sotto il dito di chi lo sta usando è il modo di far sembrare
 * lenta un'applicazione che non lo è, e su qualche browser chiude la tendina
 * aperta. Qui dentro il tick muove una stringa e nient'altro.
 *
 * `avviataIl` null vuol dire fermo: il numero resta quello a cui la pausa l'ha
 * lasciato, e nessun intervallo parte.
 *
 * Chi lo disegna gli dà una `key` che cambia con l'istante di avvio, quindi di
 * una sessione nuova nasce un cronometro nuovo con il suo valore di partenza
 * già giusto. È il modo di non avere un effetto che corregge lo stato appena
 * dopo averlo disegnato sbagliato: un giro di disegno in meno, e una regola in
 * meno da ricordare.
 */
function Conteggio({
  avviataIl,
  fermo,
  classe,
}: {
  avviataIl: string | null
  fermo: number
  classe: string
}) {
  const [secondi, setSecondi] = useState(() =>
    avviataIl === null ? fermo : scorsi(avviataIl),
  )

  useEffect(() => {
    if (avviataIl === null) {
      return
    }
    const tick = setInterval(() => setSecondi(scorsi(avviataIl)), 1000)
    return () => clearInterval(tick)
  }, [avviataIl])

  return <span className={classe}>{cronometro(secondi)}</span>
}

/**
 * Che cosa si legge accanto al conteggio, da compatta.
 *
 * Il titolo della task se queste ore ce l'hanno, il codice del lavoro se
 * citano un lavoro, altrimenti la domanda: uno spazio vuoto accanto a un
 * cronometro che corre sembrerebbe un dato che non è arrivato, mentre qui
 * manca perché nessuno l'ha ancora detto.
 */
function suCosa(
  inCorso: NonNullable<SituazioneTempo['inCorso']> | null,
  task: { id: number; titolo: string }[],
  scelta: string,
): string {
  if (inCorso === null) {
    return 'In pausa'
  }
  if (inCorso.task !== null) {
    return inCorso.task
  }
  if (inCorso.tipoAttivita !== 'DA_ATTRIBUIRE') {
    // Attribuita senza task: il genere di attività, più il lavoro se ne cita
    // uno. «Riunione · LAV-004» in sei parole dice tutto quello che la riga
    // compatta può dire.
    const genere = ETICHETTA_ATTIVITA[inCorso.tipoAttivita]
    return inCorso.codiceLavoro === null ? genere : `${genere} · ${inCorso.codiceLavoro}`
  }
  const appena = task.find((una) => `task:${una.id}` === scelta)
  return appena?.titolo ?? 'Su cosa stai lavorando?'
}
