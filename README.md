# Agenda: calendario personale con AI

Legge la posta Gmail, trova gli impegni (anche nei PDF e negli screenshot, allegati o scelti a mano) con Gemini e li mette
in un calendario tuo, installabile sul telefono come app.

## Come funziona
- **Posta**: ogni 30 minuti l'app legge la casella via IMAP (senza segnare le mail come lette).
  Le newsletter vengono ignorate, a meno che abbiano un PDF allegato.
- **AI**: Gemini riceve testo, PDF e immagini (anche scansioni e screenshot) e restituisce titolo, data, luogo e riassunto.
- **Revisione**: se l'AI è sicura (soglia `MIN_CONFIDENCE`) l'impegno entra subito in calendario.
  Altrimenti, e per i PDF scelti a mano, va in "Da confermare".
- **Periodi di più giorni**: un impegno che copre più giorni (per esempio “consigli di classe dal 1° gennaio al 1° febbraio”) va sempre in "Da confermare". Il pulsante “Scegli i giorni” permette di tenere solo quelli che servono, ognuno diventa un impegno.
- **Manuale**: il pulsante + permette di inserire un impegno o analizzare PDF e screenshot (su computer anche incollandoli con Ctrl+V).

## 1. Prepara Google
1. Account Google → Sicurezza → attiva la **verifica in due passaggi**.
2. Vai su https://myaccount.google.com/apppasswords e crea una **password per le app** (16 caratteri).
3. In Gmail → Impostazioni → Inoltro e POP/IMAP controlla che IMAP sia attivo
   (se l'opzione non compare, è già attivo).
4. Crea una chiave su https://aistudio.google.com/apikey

## 2. Installa
Serve Python 3.10 o più recente.

```
cd calendario-ai
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env             # Windows: copy .env.example .env
```

Apri `.env` e compila `EMAIL_PASSWORD`, `GEMINI_API_KEY`, `APP_PASSWORD` (quella con cui entri nell'app)
e `SECRET_KEY` (una frase lunga a caso). Il file `.env` non va mai condiviso né caricato su GitHub.

## 3. Avvia
```
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Apri http://localhost:8000, entra con `APP_PASSWORD`, poi prova in ordine:
1. un impegno inserito a mano;
2. un PDF o uno screenshot (pulsante + → Analizza file);
3. "Controlla posta".

Non usare `--workers` maggiore di 1: ci sarebbero più controlli della posta in parallelo.

## 4. Usalo sul telefono
Per installare un'app web servono **HTTPS** oppure `localhost`. Per provarla subito dal PC:

```
cloudflared tunnel --url http://localhost:8000
```
(installa prima cloudflared da developers.cloudflare.com). Ti dà un indirizzo `https://...trycloudflare.com`
da aprire dal telefono. L'indirizzo cambia a ogni avvio: va bene per una dimostrazione. Per un indirizzo
fisso servono un tunnel con nome (serve un dominio) oppure un hosting sempre acceso (VPS, Fly.io con volume)
con HTTPS. Su hosting imposta anche `COOKIE_SECURE=1` e tieni la cartella `data/` su un disco persistente.

- **Android (Chrome)**: menu ⋮ → Installa app.
- **iPhone (Safari)**: Condividi → Aggiungi alla schermata Home.

## Cosa è cambiato (efficienza e comodità)
**Posta, ogni 30 minuti** (fisso; il pulsante "Controlla posta" la controlla subito, in background).
- Guarda solo le mail **nuove** dall'ultimo controllo (prima rileggeva ogni volta 7 giorni).
- Con Gmail esclude in partenza Promozioni, Social e Forum (si cambia con `GMAIL_SKIP_CATEGORIES` nel `.env`, vuoto = nessun filtro).
- Scarta senza scaricarle newsletter e messaggi automatici (a meno che abbiano un allegato).
- Non chiama l'AI se nella mail non c'è nessuna data, orario o parola da impegno, né per promemoria identici a uno già letto.
- All'AI manda solo le righe con date e orari (non la mail intera), con "pensiero" spento e un tetto alla risposta.
- I PDF col testo si leggono in locale: all'AI va solo testo, non il file.
- Se la quota finisce, le mail non lette restano in coda e si riprovano al giro dopo (prima, dopo 3 errori, venivano saltate per sempre).

**Screenshot e PDF**
- Gli **screenshot si leggono nel browser** (OCR Tesseract.js, lingua italiana): non servono installazioni e l'immagine non viene nemmeno caricata. La prima volta scarica il lettore (circa 15 MB, serve internet), poi resta in cache.
- **Analizza con AI**: mette il testo letto all'AI (poche centinaia di token). Se Gemini ha finito la quota passa all'AI di riserva (se l'hai configurata) e poi alla lettura a regole.
- **Solo OCR (senza AI)**: legge e cerca date e orari senza mandare nulla a nessun servizio. Capisce molto meno: tutto passa da "Da confermare".
- Se il lettore nel browser non parte (niente internet, foto HEIC dell'iPhone), il file va al server: prima OCR locale se installato, altrimenti a Gemini come immagine.

**Modello Gemini automatico.** `GEMINI_MODEL` nel `.env` può restare vuoto: il programma cerca un modello disponibile con la tua chiave (per il solo testo preferisce i "flash-lite", più economici). Se ne scrivi uno e non esiste, ne trova un altro da solo.

**Sicurezza.** Una `SECRET_KEY` corta (come 1234) nel `.env` viene ignorata e sostituita da una chiave forte salvata in `data/secret.key`: con una chiave corta si poteva entrare senza password. Cambia anche `APP_PASSWORD` (almeno 12 caratteri) se il sito è online. Il server ascolta solo su questo computer (il tunnel lo raggiunge lo stesso).

**Se qualcosa non funziona**: Impostazioni → "Controlla che tutto funzioni" (oppure `diagnosi.bat`) prova chiave, modello, posta e lettura dei file e dice cosa sistemare.

### AI di riserva (facoltativa)
Qualsiasi servizio compatibile con le API di OpenAI: Groq, Mistral, OpenRouter, oppure **Ollama sul tuo PC** (nessun limite, nessun dato fuori casa). Si imposta da Impostazioni. Riceve il *testo* già letto, quindi basta un modello di solo testo. Gli impegni che trova passano sempre da "Da confermare".

### OCR sul computer (facoltativo)
Serve solo se vuoi leggere i file anche quando il browser non può. Fai doppio clic su `installa-opzionali.bat` (installa i pacchetti uno alla volta) e, per gli screenshot, installa Tesseract per Windows con la lingua **Italian** (se non lo trova: `TESSERACT_CMD` nel `.env`). `OCR_ENGINE=tesseract` o `rapidocr` sceglie il motore.

### Chiave Gemini e account di posta sono due cose separate
La chiave Gemini (Google AI Studio) e l'account Gmail letto via IMAP non devono coincidere: la chiave può essere di qualsiasi account Google. La quota è del *progetto* Google, non della singola chiave: più chiavi dello stesso progetto condividono gli stessi limiti.

## Se qualcosa non va
- `Controllo posta non riuscito: ... AUTHENTICATIONFAILED`: password per le app errata, oppure verifica in
  due passaggi non attiva.
- Errore 404 sul modello: copia il nome aggiornato da https://aistudio.google.com e mettilo in `GEMINI_MODEL`.
- Errore 429: hai finito la quota di Gemini. Per i file ora c'è il ripiego (vedi sopra).
- Nessun impegno trovato: guarda la riga sotto la data (ultimo esito) e il terminale.

## Novità: comodità in più
Tutto si aggiorna da solo: il database esistente viene aggiornato al primo avvio, **senza perdere nulla**.

**Calendario**
- **Oggi**: il pulsante torna al giorno corrente (si colora di giallo quando sei lontano). Tocca il nome del mese per **saltare a una data**; scorri il calendario a destra/sinistra per cambiare mese.
- **Festività**: giorni festivi in rosso (Pasqua e Pasquetta calcolate, compreso il **4 ottobre, festa nazionale dal 2026**), ricorrenze con un cerchietto (Festa della mamma, Halloween, cambio dell'ora, Black Friday…), **vacanze scolastiche dell'Emilia-Romagna 2026/27** in verde. Il pulsante **Festività** elenca tutto l'anno con "fra N giorni" e i **ponti** (es. l'8 dicembre 2026 è un martedì: un giorno di ferie il 7 e stai a casa 4 giorni). In Impostazioni scegli cosa mostrare e il **santo patrono** della tua città.
- **Cerca**: titolo, luogo, note, provenienza, senza badare agli accenti.
- Riga sotto la data: "Oggi 2 impegni, il prossimo alle 15:30…" oppure "Oggi sei libero. Prossimo impegno…".
- Spunta il cerchio su un impegno per segnarlo come **fatto**. Se un nuovo orario si **sovrappone** a un altro, ti avvisa.

**Inserire impegni**
- **Scrittura rapida** (senza AI, gratis): "dentista giovedì alle 15:30", "cena domani alle 20 in via Roma 3", "tra 2 settimane consegna progetto", "ogni lunedì palestra alle 18", "dal 12/01 al 14/01 gita". Premi Invio per aggiungere subito.
- **Ripetizioni**: ogni giorno, giorni feriali, settimana, 2 settimane, mese, anno. Eliminando uno si sceglie se togliere solo quello, i successivi o tutta la serie.
- **Duplica** un impegno e **Aggiungi al telefono (.ics)** dalla finestra di modifica.
- **Annulla** dopo ogni eliminazione (anche di gruppo).
- Da confermare: **Conferma i sicuri / Conferma tutti / Scarta tutti**.

**Posta (più robusta)**
- Una mail con **tutto nell'oggetto e il testo vuoto** ora viene letta (prima veniva scartata). Se l'AI non trova nulla in un tuo promemoria, l'oggetto viene letto in locale e l'impegno arriva in "Da confermare".
- **Promemoria veloce**: scrivi a te stesso una mail "Dentista giovedì alle 15:30". Con **"+ …"** o **"agenda: …"** all'inizio dell'oggetto la mail si legge sempre, da qualsiasi indirizzo.
- **Regole per mittente** (Impostazioni): *fidati* (letti sempre e confermati da soli anche con fiducia media) e *da ignorare* (nemmeno scaricati).
- **Rileggi la posta** degli ultimi 7/14/30/60/90 giorni, utile dopo aver cambiato le regole.
- Riconosce più parole da impegno (dentista, compleanno, cena, ripetizioni, treno…) e espressioni come "tra 3 giorni" o "il 15".

**Dati e sicurezza**
- **Pulizia e azzeramento** (Impostazioni): elimina solo i da confermare, i fatti, i passati, quelli arrivati da posta/PDF/immagini, oppure **tutto**; opzionalmente dimentica anche le mail già lette. Prima salva sempre una copia e puoi annullare.
- **Copie di sicurezza**: una ogni notte (le ultime 7) in `data/backups/`, più una prima di ogni eliminazione. Si ripristinano dalle Impostazioni; c'è anche **backup e import in .json**.
- **Calendario sul telefono**: in Impostazioni crei un indirizzo segreto `.ics` e iscrivi Google Calendar, iPhone o Outlook, con promemoria 30 minuti prima. Serve che l'agenda sia raggiungibile da internet (https); in locale usa "Scarica il file .ics". Se il link finisce in mani sbagliate, "Cambia indirizzo" lo invalida.

**Scorciatoie (computer)**: `T` oggi · `←` `→` mese · `N` nuovo · `/` cerca · `F` festività.

**Prove automatiche** (facoltative): `pip install pytest` e poi `python -m pytest tests`.

## Privacy
Con il piano gratuito di Gemini, Google può usare i contenuti inviati per migliorare i suoi prodotti
(controlla i termini aggiornati): se nelle mail ci sono dati personali di altre persone, valuta il piano a pagamento.
Tutti gli impegni restano nel file `data/calendario.db` sul tuo computer.

## Struttura
```
app/main.py     server, accesso e API
app/mailer.py   lettura Gmail (IMAP)
app/ai.py       estrazione impegni: Gemini, AI di riserva, catena di ripiego
app/fallback.py OCR sul computer, testo dei PDF, lettura a regole, riduzione del testo
app/diagnose.py controllo di chiave, modello, posta e lettura dei file
app/db.py       database SQLite, backup, azzeramento
app/holidays.py festività, ricorrenze, patroni, vacanze scolastiche
app/quick.py    scrittura rapida (frasi in italiano → impegno)
app/recur.py    ripetizioni
app/ics.py      esportazione .ics
tests/          prove automatiche
static/         interfaccia, manifest e service worker (PWA)
```

## Idee per andare oltre
Promemoria via Telegram, accesso a Gmail con OAuth al posto della password per le app,
vista settimanale, categorie colorate.
