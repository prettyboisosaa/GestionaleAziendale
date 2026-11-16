import { chiedi } from '../api/http'
import type { StatoLavoro, StatoTask } from '../stato/stati'
import type { UrgenzaTask } from '../task/api'

/** Una task assegnata a chi guarda, come la restituisce il backend. */
export type MiaTask = {
  taskId: number
  titolo: string
  descrizione: string | null
  dataInizio: string
  scadenza: string
  stato: StatoTask
  oreAllocate: number
  oreConsumate: number
  /** Le ore registrate da me su questa task, non da tutti gli assegnatari. */
  mieOre: number
  sforamento: boolean
  /**
   * Vero se il timer sta scorrendo su questa task adesso. Al massimo una
   * riga della risposta lo ha: una persona ha una sola sessione aperta.
   */
  inCorso: boolean
  inRitardo: boolean
  /** Negativo se la scadenza è passata. */
  giorniAllaScadenza: number
  lavoroId: number
  codiceLavoro: string
  nomeLavoro: string
  statoLavoro: StatoLavoro
  responsabile: string | null
  /**
   * Quanto questa task viene prima delle altre. **Può essere nulla**: le task
   * create prima della `V19` non hanno un'urgenza, e il server risponde
   * `null` invece di inventarne una.
   */
  urgenzaTask: UrgenzaTask | null
}

export type ContatoriDashboard = {
  /**
   * Task aperte marcate «Urgente» dal PM.
   *
   * Ha preso il posto di `scadute`: una scadenza passata è un fatto che la
   * lista e il calendario già raccontano — «in ritardo di tre giorni», la
   * barra alle spalle di oggi — mentre l'urgenza, che è una decisione, non si
   * vedeva da nessuna parte.
   */
  critiche: number
  oggi: number
  settimana: number
  inCorso: number
}

export type RiepilogoDashboard = {
  contatori: ContatoriDashboard
  /**
   * Tutte le mie task, non solo le urgenti: i filtri della lista e il filtro
   * per giorno che nasce dal clic sul calendario lavorano su questo elenco
   * senza tornare al server.
   */
  task: MiaTask[]
  /** Gli id delle task che scadono in un giorno di assenza approvata. */
  taskInConflitto: number[]
}

export function miaDashboard(): Promise<RiepilogoDashboard> {
  return chiedi<RiepilogoDashboard>('/api/mia-dashboard')
}

/**
 * Le mie task, senza i contatori: la sola cosa che serve a una tendina.
 *
 * Esiste accanto a {@link miaDashboard}, che le porta insieme a tutto il
 * resto, perché chi deve solo riempire un elenco non deve farsi mandare anche
 * i conti di una schermata che non sta guardando.
 */
export function mieTask(): Promise<MiaTask[]> {
  return chiedi<MiaTask[]>('/api/mie-task')
}
