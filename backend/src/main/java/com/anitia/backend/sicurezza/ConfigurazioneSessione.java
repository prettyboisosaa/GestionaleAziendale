package com.anitia.backend.sicurezza;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.web.server.Cookie;
import org.springframework.boot.web.server.autoconfigure.ServerProperties;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.convert.ConversionService;
import org.springframework.core.convert.converter.Converter;
import org.springframework.core.convert.support.GenericConversionService;
import org.springframework.core.serializer.DefaultDeserializer;
import org.springframework.core.serializer.support.DeserializingConverter;
import org.springframework.core.serializer.support.SerializationFailedException;
import org.springframework.core.serializer.support.SerializingConverter;
import org.springframework.session.web.http.CookieSerializer;
import org.springframework.session.web.http.DefaultCookieSerializer;

/**
 * Come viene scritto il cookie di sessione, adesso che la sessione sta nel
 * database e non nella memoria di Tomcat.
 *
 * <p>Questo bean non aggiunge una funzione: ne <strong>garantisce</strong> una
 * che prima era del contenitore. Con Spring Session l'intestazione
 * {@code Set-Cookie} non la scrive piu' Tomcat ma
 * {@code DefaultCookieSerializer}, e i suoi valori predefiniti sono nome
 * {@code SESSION} e {@code SameSite=Lax}. Che Spring Boot travasi da se' le
 * righe {@code server.servlet.session.cookie.*} sul serializer e' probabile, ma
 * non e' stato possibile verificarlo.
 *
 * <p>E se non lo facesse, il cookie nascerebbe {@code Lax} <em>in
 * silenzio</em>: nessun errore, nessuna riga di log, nessun test rosso, e il
 * gestionale continuerebbe a funzionare perfettamente. Solo che i token CSRF
 * sono disattivati di proposito (vedi {@link ConfigurazioneSicurezza}) e il
 * {@code SameSite=Strict} e' l'UNICA difesa dal CSRF che c'e': perderla cosi'
 * e' il modo peggiore di perderla. Dichiarato qui, non dipende piu' da quella
 * domanda. Lo si verifica guardando l'intestazione vera, con
 * {@code curl -i} sul login, e il controllo e' in {@code ci.yml} perche' un
 * controllo che si puo' dimenticare non vale.
 *
 * <p>I valori non sono scritti a mano: si leggono da dove stanno gia', cioe'
 * da {@code application.properties} e dal profilo di produzione. Il
 * contrario - valori fissi nel codice - renderebbe quelle righe configurazione
 * morta, che qualcuno un giorno cambierebbe senza ottenere niente. Il bean non
 * <em>decide</em>: applica a mano cio' che e' gia' dichiarato, invece di
 * sperare che lo applichi qualcun altro.
 *
 * <p>{@code secure} passa per la property e non per la variabile d'ambiente
 * {@code COOKIE_SECURE} di proposito, ed e' una trappola che vale la pena
 * raccontare: quella variabile ha il valore predefinito sicuro e vive solo nel
 * profilo di produzione. Letta qui, metterebbe il cookie {@code Secure} anche
 * in sviluppo, su {@code http://localhost} - dove il browser lo accetta e poi
 * non lo rimanda mai, e il gestionale si rompe in un modo che non somiglia a
 * un errore: il login risponde 200 e ogni pagina successiva richiede di nuovo
 * l'accesso. La property, invece, in produzione vale
 * {@code ${COOKIE_SECURE:true}} e in sviluppo e' assente, cioe' falsa.
 *
 * <p>⚠️ Il profilo di produzione al momento **non esiste**: e' uscito insieme
 * al deploy vecchio, e il deploy nuovo dovra' rimetterlo. Questa classe
 * continua a funzionare perche' legge la property, che in sua assenza e'
 * semplicemente assente.
 *
 * <p>Sta in una classe sua e non in {@link ConfigurazioneSicurezza} perche'
 * dieci {@code @WebMvcTest} importano quella: un bean di Spring Session li'
 * trascinerebbe la sessione persistente in altrettanti contesti di test che
 * non hanno un {@code DataSource} e costruiscono la sessione a mano con
 * {@code MockHttpSession}.
 */
@Configuration
class ConfigurazioneSessione {

    private static final Logger log = LoggerFactory.getLogger(ConfigurazioneSessione.class);

    @Bean
    CookieSerializer serializzatoreCookie(ServerProperties proprietaServer) {
        Cookie cookie = proprietaServer.getServlet().getSession().getCookie();

        DefaultCookieSerializer serializzatore = new DefaultCookieSerializer();
        // Il nome e' dichiarato nelle properties, perche' il valore predefinito
        // di Spring Session (SESSION) e quello di Tomcat (JSESSIONID) sono due
        // cose diverse: lasciar decidere alla libreria vorrebbe dire avere un
        // nome di cookie che cambia quando si cambia una dipendenza.
        serializzatore.setCookieName(cookie.getName());
        serializzatore.setCookiePath(cookie.getPath());
        // Boolean e non boolean: con la property assente sarebbe null, e
        // chiamarci booleanValue() sopra darebbe un NullPointerException
        // all'avvio. Property assente deve voler dire «no», non «errore».
        serializzatore.setUseHttpOnlyCookie(Boolean.TRUE.equals(cookie.getHttpOnly()));
        serializzatore.setUseSecureCookie(Boolean.TRUE.equals(cookie.getSecure()));
        // Qui invece il null NON si copre, ed e' voluto: se qualcuno togliesse
        // server.servlet.session.cookie.same-site, questa riga fallirebbe
        // l'avvio. E' il modo giusto di fallire per la property da cui dipende
        // l'unica difesa dal CSRF: meglio un backend che non parte e lo dice,
        // di uno che parte con SameSite=Lax e non lo dice a nessuno.
        serializzatore.setSameSite(cookie.getSameSite().attributeValue());
        return serializzatore;
    }

    /**
     * Come il contenuto della sessione viene scritto e riletto dal database.
     *
     * <p>E' la coppia di convertitori che Spring Session userebbe da se' -
     * serializzazione nativa di Java - con una sola differenza: se i byte in
     * {@code ATTRIBUTE_BYTES} non si riescono a rileggere, il risultato e'
     * {@code null} invece di un'eccezione.
     *
     * <p>Serve per un caso che prima o poi arriva. Quei byte li scrive una
     * compilazione e li rilegge quella dopo, quindi un deploy che cambi la
     * forma di {@link UtenteCollegato} in modo incompatibile rende illeggibili
     * tutte le sessioni aperte. Senza questo bean, quello che si ottiene e'
     * HTTP 500: l'eccezione non esce nemmeno leggendo l'attributo - la
     * deserializzazione e' pigra - ma al momento di salvare la sessione, dove
     * Spring Session tocca il contesto per ricavare PRINCIPAL_NAME, cioe'
     * <strong>dopo</strong> che la richiesta e' stata servita. Il frontend
     * mostrerebbe un errore generico e la persona resterebbe bloccata: il suo
     * cookie continuerebbe a puntare a una sessione che fa esplodere ogni
     * richiesta.
     *
     * <p>Con {@code null} la catena fa invece la cosa giusta da se': contesto
     * di sicurezza vuoto, {@code AuthorizationFilter} che non trova nessuno
     * autenticato, 401, e il frontend che riporta al modulo di accesso
     * dicendo che la sessione e' scaduta. Un login da rifare una volta, che e'
     * la risposta corretta a «la tua sessione non e' piu' leggibile».
     *
     * <p>Il classloader e' quello del contesto e non quello di sistema, perche'
     * altrimenti in sviluppo il riavvio di devtools - che ricarica le classi in
     * un classloader nuovo - non ritroverebbe {@code UtenteCollegato}.
     */
    @Bean
    ConversionService springSessionConversionService(ApplicationContext contesto) {
        GenericConversionService conversioni = new GenericConversionService();
        conversioni.addConverter(Object.class, byte[].class, new SerializingConverter());
        conversioni.addConverter(byte[].class, Object.class,
                new DeserializzatoreIndulgente(contesto.getClassLoader()));
        return conversioni;
    }

    /**
     * Il deserializzatore di Spring, con l'eccezione addomesticata a
     * {@code null}. Vedi {@link #springSessionConversionService}.
     */
    private static final class DeserializzatoreIndulgente implements Converter<byte[], Object> {

        private final DeserializingConverter delegato;

        DeserializzatoreIndulgente(ClassLoader classloader) {
            this.delegato = new DeserializingConverter(new DefaultDeserializer(classloader));
        }

        @Override
        public Object convert(byte[] byteSalvati) {
            try {
                return delegato.convert(byteSalvati);
            } catch (SerializationFailedException eccezione) {
                // Non si rilancia e non si fa fallire la richiesta: una
                // sessione illeggibile e' una sessione che non c'e'. Il log
                // resta a WARN perche' la causa e' quasi sempre un deploy che
                // ha cambiato una classe messa in sessione, e saperlo accorcia
                // di molto la ricerca: il sintomo da solo - tutti rimandati al
                // login dopo un aggiornamento - non lo dice.
                log.warn("Contesto di sicurezza illeggibile in SPRING_SESSION_ATTRIBUTES: "
                        + "la sessione viene trattata come scaduta e si rifa' l'accesso. "
                        + "Succede quando un deploy cambia una classe che finisce in "
                        + "sessione, UtenteCollegato sopra tutte.", eccezione);
                return null;
            }
        }
    }
}
