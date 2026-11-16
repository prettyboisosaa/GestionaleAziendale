import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { Suspense, lazy } from 'react'
import PaginaLogin from './autenticazione/PaginaLogin'
import { io, logout } from './autenticazione/api'
import { quandoLaSessioneScade } from './api/http'
import { mioTempo } from './tempo/api'
import type { SituazioneTempo } from './tempo/api'
import type { UtenteCorrente } from './autenticazione/api'
import Intestazione from './componenti/Intestazione'
import Protetta from './componenti/Protetta'

import ConfermaUscita from './componenti/ConfermaUscita'
import Sidebar from './componenti/Sidebar'
import ContenitoreNotifiche from './componenti/Notifiche'
import IsolaTimer from './tempo/IsolaTimer'
import { useSchermoStretto } from './componenti/schermo'
/**
 * Le schermate si caricano **quando si aprono**, non all'avvio.
 *
 * Erano tutte importate qui, quindi finivano in un pacchetto solo: chi apriva
 * la pagina di accesso scaricava anche le due griglie di FullCalendar, la
 * schermata dei permessi e i consuntivi — roba che non avrebbe guardato quel
 * giorno e forse mai, perché metà di quelle pagine stanno dietro un permesso
 * che non ha. Il pacchetto cresceva con l'applicazione e nessuno se ne
 * accorgeva, perché il tempo che costa è quello del primo caricamento.
 *
 * `PaginaLogin` resta importata normalmente, ed è l'eccezione che conferma la
 * regola: è la prima cosa che si vede, e farla arrivare in un secondo giro di
 * rete vorrebbe dire mostrare un riquadro d'attesa al posto del modulo di
 * accesso. Tutto il resto si vede solo dopo essere entrati, quando il
 * browser ha già avuto tempo di prendersi il pezzo che serve.
 */
const PaginaUtenti = lazy(() => import('./utente/PaginaUtenti'))
const PaginaProfilo = lazy(() => import('./utente/PaginaProfilo'))
const PaginaNuovoUtente = lazy(() => import('./utente/PaginaNuovoUtente'))
const PaginaPermessiUtente = lazy(() => import('./utente/PaginaPermessiUtente'))
const PaginaLavori = lazy(() => import('./lavoro/PaginaLavori'))
const PaginaNuovoLavoro = lazy(() => import('./lavoro/PaginaNuovoLavoro'))
const PaginaLavoro = lazy(() => import('./lavoro/PaginaLavoro'))
const PaginaRichiesteOre = lazy(() => import('./ore/PaginaRichiesteOre'))
const PaginaDashboard = lazy(() => import('./dashboard/PaginaDashboard'))
const PaginaMieAssenze = lazy(() => import('./assenza/PaginaMieAssenze'))
const PaginaAssenze = lazy(() => import('./assenza/PaginaAssenze'))
const PaginaReport = lazy(() => import('./report/PaginaReport'))
import './App.css'

/**
 * Chi apre le richieste e chi le decide arrivano alla stessa pagina, che si
 * comporta in due modi: il primo vede le proprie con l'esito, il secondo la
 * coda da decidere. Fonderle evita due schermate che mostrerebbero le stesse
 * righe.
 */
const RICHIESTE_ORE = ['ORE_RICHIESTE_GESTISCI', 'ORE_RICHIEDI']

type Stato =
  | { fase: 'caricamento' }
  | { fase: 'anonimo'; avviso?: string }
  | { fase: 'collegato'; utente: UtenteCorrente }

const SESSIONE_SCADUTA = 'La sessione è scaduta per inattività. Accedi di nuovo.'

export default function App() {
  const [stato, setStato] = useState<Stato>({ fase: 'caricamento' })

  /**
   * Il tempo di chi è collegato, tenuto qui e non in ogni pagina.
   *
   * La barra in testata e le pagine con i pulsanti del timer devono dire la
   * stessa cosa: se la dashboard avvia una task, la barra lo deve mostrare
   * subito. Tenendolo in due stati separati divergerebbero al primo clic, e
   * non c'è un posto migliore dove metterlo — questo componente è già quello
   * che possiede l'utente collegato.
   */
  const [tempo, setTempo] = useState<SituazioneTempo | null>(null)

  /**
   * Vero mentre la conferma d'uscita è aperta.
   *
   * Sta qui e non in `Intestazione` perché l'uscita è di questo componente —
   * è lui che possiede la sessione — e perché così la conferma vale per ogni
   * punto da cui si esce, compresi quelli che non esistono ancora.
   */
  const [chiedoSeUscire, setChiedoSeUscire] = useState(false)

  /**
   * Da mobile la navigazione è un menù a scomparsa, e lo stato di «aperto»
   * vive qui: il pulsante che lo apre sta in testata e la barra che si apre è
   * un altro componente, quindi nessuno dei due può possederlo.
   */
  const [menuAperto, setMenuAperto] = useState(false)
  const stretto = useSchermoStretto()

  /**
   * La sessione scade per inattività dopo trenta minuti, e il server lo dice
   * rispondendo 401 alla prima richiesta successiva. Senza questo, ogni
   * azione dopo una pausa lunga falliva con «Richiesta non riuscita. Riprova.»
   * e riprovare non serviva: l'applicazione restava aperta su schermate che
   * sembravano a posto, dentro una sessione che non esisteva più.
   *
   * Si registra una volta sola: `quandoLaSessioneScade` tiene l'ultima
   * callback, e l'array di dipendenze vuoto fa sì che sia sempre questa.
   * `setStato` di React è stabile, quindi non c'è niente che possa invecchiare.
   */
  useEffect(() => {
    quandoLaSessioneScade(() => setStato({ fase: 'anonimo', avviso: SESSIONE_SCADUTA }))
  }, [])

  // Il cookie di sessione è HttpOnly, quindi invisibile a JavaScript: l'unico
  // modo di sapere se la sessione è ancora viva è chiederlo al server.
  useEffect(() => {
    let annullato = false

    io()
      .then((utente) => {
        if (annullato) {
          return
        }
        setStato(utente === null ? { fase: 'anonimo' } : { fase: 'collegato', utente })
      })
      .catch(() => {
        // Server irraggiungibile: si mostra il login, dove un tentativo darà
        // un messaggio d'errore leggibile.
        if (!annullato) {
          setStato({ fase: 'anonimo' })
        }
      })

    return () => {
      annullato = true
    }
  }, [])

  // Il tempo si carica appena si sa chi è collegato. Un errore qui non si
  // mostra: la barra del timer è un comodo, e non deve poter impedire di
  // usare il gestionale.
  const collegato = stato.fase === 'collegato'
  useEffect(() => {
    if (!collegato) {
      return
    }

    let annullato = false
    mioTempo()
      .then((situazione) => {
        if (!annullato) {
          setTempo(situazione)
        }
      })
      .catch(() => undefined)

    return () => {
      annullato = true
    }
  }, [collegato])

  async function esci() {
    // La modale si chiude prima della chiamata: lasciarla aperta mentre il
    // server risponde la farebbe sembrare bloccata, e non c'è niente da
    // annullare — a questo punto la decisione è presa.
    setChiedoSeUscire(false)
    await logout()
    setStato({ fase: 'anonimo' })
    // Il tempo si azzera qui e non nell'effetto che lo carica: e' l'uscita a
    // renderlo obsoleto, e azzerarlo dentro l'effetto farebbe partire un
    // secondo render per una cosa che sappiamo gia'.
    setTempo(null)
  }

  if (stato.fase === 'caricamento') {
    return (
      <main className="pagina">
        <div className="colonna">
          <p className="azienda">Anitia</p>
          <h1>Gestionale</h1>
          <p className="sommario" role="status">
            Verifico la sessione…
          </p>
        </div>
      </main>
    )
  }

  // Due mondi separati, anonimo e collegato: così nelle pagine interne
  // l'utente non è mai nullo e non serve controllarlo a ogni passo.
  if (stato.fase === 'anonimo') {
    return (
      <BrowserRouter>
        <Routes>
          <Route
            path="/login"
            element={
              <PaginaLogin
                avviso={stato.avviso}
                onAccesso={(utente) => setStato({ fase: 'collegato', utente })}
              />
            }
          />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    )
  }

  const utente = stato.utente
  // Dove si atterra: sempre la dashboard. Risponde alla domanda con cui si
  // apre la giornata — cosa devo fare oggi — e da quando TASK_VISUALIZZA_ASSEGNATE
  // è un permesso di base ce l'hanno tutti, quindi non c'è più nessuno da
  // dirottare altrove. Prima era una cascata a tre rami, e i due rami di
  // riserva sono diventati irraggiungibili.
  const iniziale = '/dashboard'

  return (
    <BrowserRouter>
      {/* Le notifiche rapide avvolgono tutto: l'esito di un'azione deve
          poterlo annunciare qualunque pagina, e il contenitore che le disegna
          sta fuori dalle rotte perché una pastiglia non deve sparire quando
          si cambia schermata. */}
      <ContenitoreNotifiche>
      {/* Il timer, sopra tutto e centrato in alto.
          Sta qui e non nella dashboard da cui si avvia: riguarda la giornata e
          non la pagina che si sta guardando, e chi lo avvia e poi va a leggere
          un lavoro deve continuare a vederlo. Dentro le notifiche perché
          fermarlo ne annuncia una, con dentro la via d'uscita. */}
      <IsolaTimer tempo={tempo} onTempo={setTempo} />
      {/* La navigazione è una barra laterale comune a tutta l'app, non più
          una riga di voci in testata: da chiusa è una colonna di icone, da
          aperta **spinge** il contenuto, che si stringe per farle posto. Da
          schermo stretto non spinge niente e torna a essere un menù
          sovrapposto, perché lì non c'è spazio da spartire. */}
      <Sidebar
        utente={utente}
        // «Esci» non esce: chiede. Chi lo preme per sbaglio con una task
        // avviata perde la pagina su cui stava lavorando, e un clic non è un
        // motivo sufficiente per chiudere una sessione.
        onEsci={() => setChiedoSeUscire(true)}
        mobile={stretto}
        aperta={menuAperto}
        onChiudi={() => setMenuAperto(false)}
      />

      <div className="corpo-app">
        <Intestazione
          mostraMenu={stretto}
          onMenu={() => setMenuAperto((prima) => !prima)}
        />

        {chiedoSeUscire && (
          <ConfermaUscita
            onAnnulla={() => setChiedoSeUscire(false)}
            onEsci={() => void esci()}
          />
        )}

        {/* Il riquadro d'attesa mentre il pezzo della schermata arriva.
            Una riga sola e tenue, non uno scheletro della pagina: su una rete
            normale dura un battito di ciglia, e un finto contenuto che compare
            e sparisce si nota più dell'attesa che nasconde. */}
        <Suspense fallback={<p className="nota attesa-schermata">Un momento…</p>}>
        <Routes>
          <Route
            path="/dashboard"
            element={<PaginaDashboard utente={utente} tempo={tempo} onTempo={setTempo} />}
          />
          <Route path="/lavori" element={<PaginaLavori utente={utente} />} />
          <Route
            path="/lavori/nuovo"
            element={
              <Protetta utente={utente} permesso="LAVORI_CREA">
                <PaginaNuovoLavoro utente={utente} />
              </Protetta>
            }
          />
          <Route
            path="/lavori/:id"
            element={<PaginaLavoro utente={utente} onTempo={setTempo} />}
          />
          <Route
            path="/richieste-ore"
            element={
              <Protetta utente={utente} permesso={RICHIESTE_ORE}>
                <PaginaRichiesteOre utente={utente} />
              </Protetta>
            }
          />
          {/* Nessuna `Protetta` attorno: il profilo è di chi è collegato, e
              cambiarsi la password è parte dell'avere un accesso — non un
              permesso da concedere. */}
          <Route path="/profilo" element={<PaginaProfilo utente={utente} />} />
          <Route path="/assenze" element={<PaginaMieAssenze />} />
          <Route
            path="/richieste-assenza"
            element={
              <Protetta utente={utente} permesso="ASSENZE_GESTISCI">
                <PaginaAssenze />
              </Protetta>
            }
          />
          <Route
            path="/report"
            element={
              <Protetta utente={utente} permesso="TEMPO_VISUALIZZA_TUTTI">
                <PaginaReport />
              </Protetta>
            }
          />
          <Route
            path="/utenti"
            element={
              <Protetta utente={utente} permesso="UTENTI_VISUALIZZA">
                <PaginaUtenti utente={utente} />
              </Protetta>
            }
          />
          <Route
            path="/utenti/nuovo"
            element={
              <Protetta utente={utente} modo="tutti" permesso={['UTENTI_CREA', 'RUOLI_ASSEGNA']}>
                <PaginaNuovoUtente />
              </Protetta>
            }
          />
          <Route
            path="/utenti/:id/permessi"
            element={
              <Protetta utente={utente} modo="tutti" permesso={['UTENTI_VISUALIZZA', 'RUOLI_ASSEGNA']}>
                <PaginaPermessiUtente />
              </Protetta>
            }
          />
          <Route path="*" element={<Navigate to={iniziale} replace />} />
        </Routes>
        </Suspense>
      </div>
      </ContenitoreNotifiche>
    </BrowserRouter>
  )
}
