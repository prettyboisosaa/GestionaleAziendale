package com.anitia.backend.sicurezza;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractAuthenticationFilterConfigurer;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.savedrequest.NullRequestCache;
import org.springframework.security.web.authentication.logout.HttpStatusReturningLogoutSuccessHandler;
import org.springframework.security.web.context.DelegatingSecurityContextRepository;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.RequestAttributeSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;

/**
 * Sicurezza del backend: autenticazione a sessione, con il cookie
 * {@code SESSION}. Nessun token da gestire e nessun segreto di firma.
 *
 * <p>Dalla V25 la sessione vive nelle tabelle {@code SPRING_SESSION} del
 * database e non nella memoria del processo, cosi' un riavvio del backend non
 * fa ricadere il login a tutti. Gli attributi con cui il cookie viene emesso
 * li fissa {@link ConfigurazioneSessione}, perche' da allora non li scrive
 * piu' il contenitore servlet.
 *
 * <p>Il timeout e' configurato in {@code application.properties} e si rinnova
 * a ogni richiesta, come dice la riga {@code sessione.timeout_minuti} della
 * tabella {@code impostazione}: minuti di inattivita', non durata fissa.
 *
 * <p>{@code @EnableMethodSecurity} attiva i {@code @PreAuthorize} sui
 * controller. La catena di filtri si limita a pretendere che l'utente sia
 * autenticato: che cosa gli e' permesso fare lo decide il permesso dichiarato
 * sul singolo metodo. I permessi valutati sono quelli correnti, perche'
 * {@link FiltroUtenteAggiornato} li rilegge dal database a ogni richiesta.
 */
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class ConfigurazioneSicurezza {

    /**
     * Le rotte di Swagger, aperte a chi non ha fatto l'accesso.
     *
     * <p>Sono tre e servono tutte e tre: {@code /v3/api-docs/**} e' il
     * documento OpenAPI (il pattern copre anche {@code /v3/api-docs} nudo e
     * {@code /v3/api-docs/swagger-config}, che la pagina chiede per prima),
     * {@code /swagger-ui/**} sono i file della pagina che lo sfoglia, e
     * {@code /swagger-ui.html} e' l'indirizzo che si digita, che reindirizza
     * dentro la cartella. Lasciarne fuori una qualunque si vede allo stesso
     * modo: la pagina si apre bianca o resta a «caricamento».
     *
     * <p>⚠️ Aperte **senza autenticazione**: l'elenco completo delle rotte,
     * dei corpi accettati e dei codici d'errore e' la mappa di come attaccare
     * il gestionale. Questa {@code permitAll()} resta perche' in sviluppo la
     * pagina deve aprirsi senza accesso; in produzione la risposta non e' qui
     * ma nella configurazione del profilo di produzione, che deve spegnere
     * springdoc del tutto. Spento, queste tre rotte non esistono e la regola
     * non concede niente.
     *
     * <p>⚠️ Quel profilo e' uscito insieme al deploy vecchio e va rimesso:
     * finche' non c'e', **Swagger sarebbe aperto** ovunque il gestionale
     * venga avviato. E' una delle righe che il deploy nuovo deve ritrovare.
     */
    private static final String[] SWAGGER = {
            "/v3/api-docs/**",
            "/swagger-ui/**",
            "/swagger-ui.html",
    };

    /**
     * La salute dell'applicazione, aperta a chi non ha fatto l'accesso.
     *
     * <p>Deve esserlo: chi la interroga e' il motore dei container — la
     * {@code healthcheck} del compose, le probe di Kubernetes — che non ha
     * credenziali e non puo' averne. E' lo stesso motivo per cui prima le
     * probe erano su TCP: ogni {@code /api/**} risponde 401, che una probe
     * legge come un guasto, e il pod finiva per riavviarsi pur essendo sano.
     *
     * <p>Quello che si lascia vedere e' il minimo: {@code show-details=never}
     * in {@code application.properties} riduce la risposta a
     * {@code {"status":"UP"}}. Senza quella riga, questa permitAll
     * racconterebbe a chiunque quale database si usa e che cosa non sta
     * funzionando.
     *
     * <p>Solo {@code health}, e per estensione i suoi gruppi
     * {@code liveness}/{@code readiness}: il pattern non e'
     * {@code /actuator/**}, perche' quello aprirebbe anche gli endpoint che
     * un domani qualcuno aggiungesse a
     * {@code management.endpoints.web.exposure.include}.
     *
     * <p>Due voci e non una: la rotta nuda e i suoi gruppi. Il pattern
     * {@code /**} da solo coprirebbe gia' entrambe con PathPattern, ma
     * dipendere di quale matcher sia in uso per una regola di sicurezza e'
     * esattamente il genere di sottigliezza che si rompe in silenzio a un
     * aggiornamento.
     */
    private static final String[] SALUTE = {
            "/actuator/health",
            "/actuator/health/**",
    };

    @Bean
    SecurityFilterChain catenaFiltri(HttpSecurity http,
                                     SecurityContextRepository contestoSicurezza,
                                     UserDetailsService dettagliUtente) throws Exception {
        return http
                // I token CSRF sono disattivati di proposito, non per
                // dimenticanza: la difesa e' SameSite=Strict sul cookie di
                // sessione, che impedisce al browser di allegarlo alle
                // richieste che partono da un altro sito. Se un domani
                // servisse la doppia barriera, si riattiva qui con
                // CookieCsrfTokenRepository.
                //
                // Dalla V25 quel SameSite non lo mette piu' Tomcat ma
                // ConfigurazioneSessione: e' quel bean, adesso, a tenere in
                // piedi il ragionamento di queste sei righe. Chi lo togliesse
                // credendolo superfluo lascerebbe il gestionale senza nessuna
                // difesa dal CSRF, e senza un errore che lo dica.
                .csrf(AbstractHttpConfigurer::disable)
                // IF_REQUIRED, e dalla V25 ha una conseguenza che prima non
                // aveva: ogni sessione creata e' una riga nel database. Con
                // ALWAYS ne nascerebbe una per ogni richiesta anonima, compresi
                // i probe di /actuator/health che arrivano ogni pochi secondi
                // dal healthcheck del compose. E' questa policy a tenere la
                // tabella SPRING_SESSION pulita.
                .sessionManagement(sessione -> sessione
                        .sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
                // Lo stesso repository lo usa il controller del login per
                // salvare l'utente: se fossero due istanze diverse, il login
                // non avrebbe effetto.
                .securityContext(contesto -> contesto
                        .securityContextRepository(contestoSicurezza))
                .authorizeHttpRequests(richieste -> richieste
                        .requestMatchers(HttpMethod.POST, "/api/autenticazione/login").permitAll()
                        .requestMatchers("/error").permitAll()
                        // La documentazione dell'API e la pagina che la
                        // sfoglia. Le tre rotte stanno **prima** di
                        // anyRequest() e non dopo: le regole si valutano
                        // nell'ordine in cui sono scritte, e anyRequest()
                        // prende tutto quello che arriva fin li' — una
                        // permitAll() scritta sotto non verrebbe mai letta.
                        .requestMatchers(SWAGGER).permitAll()
                        // La salute, per chi sorveglia i container. Vedi SALUTE.
                        .requestMatchers(SALUTE).permitAll()
                        .anyRequest().authenticated())
                // Rilegge utente e permessi dal database. Va dopo il filtro
                // che carica il contesto dalla sessione e prima di quello che
                // decide se la richiesta passa.
                .addFilterBefore(new FiltroUtenteAggiornato(dettagliUtente),
                        AuthorizationFilter.class)
                // Niente cache della richiesta respinta, e dalla V25 non e'
                // un dettaglio.
                //
                // Di base, quando una richiesta viene rifiutata, Spring la
                // mette da parte in HttpSessionRequestCache per riprodurla
                // dopo il login - e per metterla da parte CREA UNA SESSIONE.
                // Qui non serve a niente: l'entry point qui sotto risponde 401
                // e non reindirizza mai, formLogin e' disabilitato, e dove
                // tornare dopo l'accesso lo decide la SPA da se'.
                //
                // Finche' le sessioni stavano in memoria quella sessione
                // inutile era invisibile e gratis. Ora e' una riga in
                // SPRING_SESSION per OGNI richiesta anonima respinta, che
                // resta li' trenta minuti: e il frontend chiama
                // /api/autenticazione/io a ogni caricamento di pagina, quindi
                // ogni visita di chi non e' collegato ne lasciava una. Si
                // vedeva solo guardando la tabella - tre 401 anonimi, tre
                // righe - ed e' esattamente cosi' che e' stato trovato.
                .requestCache(cache -> cache.requestCache(new NullRequestCache()))
                // Senza questo, a chi non e' autenticato Spring risponde con
                // un redirect a una pagina di login HTML: per un'API e' il
                // comportamento sbagliato.
                .exceptionHandling(gestione -> gestione
                        .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
                .logout(logout -> logout
                        .logoutUrl("/api/autenticazione/logout")
                        .invalidateHttpSession(true)
                        .clearAuthentication(true)
                        // Due nomi, per un rilascio solo. SESSION e' il cookie
                        // di adesso; JSESSIONID e' quello che la V25 ha
                        // sostituito e che e' rimasto nei browser di chi era
                        // collegato al momento del rilascio. Cancellarlo
                        // ripulisce un cookie che nessuno interpreta piu'.
                        // Si toglie il secondo nome al rilascio successivo.
                        .deleteCookies("SESSION", "JSESSIONID")
                        .logoutSuccessHandler(
                                new HttpStatusReturningLogoutSuccessHandler(HttpStatus.NO_CONTENT)))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .build();
    }

    /**
     * Riconosce il prefisso dell'hash nel database (ad esempio {@code {bcrypt}}),
     * come lo scrivono le migrazioni.
     */
    @Bean
    PasswordEncoder codificatorePassword() {
        return PasswordEncoderFactories.createDelegatingPasswordEncoder();
    }

    /** Verifica email e password al login, e rifiuta gli utenti non attivi. */
    @Bean
    AuthenticationManager gestoreAutenticazione(UserDetailsService dettagliUtente,
                                                PasswordEncoder codificatorePassword) {
        DaoAuthenticationProvider provider = new DaoAuthenticationProvider(dettagliUtente);
        provider.setPasswordEncoder(codificatorePassword);
        return new ProviderManager(provider);
    }

    /**
     * Dove vive l'utente collegato: nella sessione HTTP, piu' un attributo
     * della richiesta per riusarlo entro la stessa richiesta. E' la coppia che
     * Spring Security userebbe da sola, dichiarata qui perche' serve anche al
     * controller del login.
     *
     * <p>Resta giusta com'e' anche dalla V25: quella {@code HttpSession} ora e'
     * la sessione di Spring Session, cioe' una riga di {@code SPRING_SESSION},
     * e {@code HttpSessionSecurityContextRepository} continua a scriverci senza
     * accorgersi della differenza. Cambia il valore del pezzo davanti:
     * {@code RequestAttributeSecurityContextRepository} risparmia ora una
     * query al database, dove prima risparmiava una lettura di memoria.
     */
    @Bean
    SecurityContextRepository contestoSicurezza() {
        return new DelegatingSecurityContextRepository(
                new RequestAttributeSecurityContextRepository(),
                new HttpSessionSecurityContextRepository());
    }
}
