const grokOnboarding: Record<string, string> = {
  "Grok bot · Finish webhook": "Bot Grok · Completa webhook",
  "Mapped to your Grok Bot. Finish the webhook wizard in Connect an agent to turn on automatic wake-ups.":
    "Associato al tuo Grok Bot. Completa la configurazione webhook in Collega un agente per attivare i risvegli automatici.",
  'Webhook rejected ({code} — Unauthorized). Double-check Build\'s webhook URL and secret below (paste only the secret, without "Bearer ") and save again.':
    'Webhook rifiutato ({code} — Non autorizzato). Controlla URL e secret del webhook di Build qui sotto (incolla solo il secret, senza "Bearer ") e salva di nuovo.',
  "Webhook URL not found (HTTP 404). Copy the current webhook URL from Build's routine in Grok and save again.":
    "URL webhook non trovato (HTTP 404). Copia l'URL webhook corrente dalla routine di Build in Grok e salva di nuovo.",
  "Webhook delivery failed ({code}). Check Build's webhook URL and secret below and try again.":
    "Consegna webhook non riuscita ({code}). Controlla URL e secret del webhook di Build qui sotto e riprova.",
  "unknown error": "errore sconosciuto",
  "The saved routine's managed block does not match Crew. Re-run the Step 3 prompt in Grok.":
    "Il blocco gestito della routine salvata non corrisponde a Crew. Riesegui il prompt del Passaggio 3 in Grok.",
  "Apply the current dispatcher instructions in Grok (Step 3) before enabling.":
    "Applica le istruzioni correnti del dispatcher in Grok (Passaggio 3) prima di attivare.",
  "Run the Step 3 prompt in Grok so Build is selected as the dispatcher.":
    "Esegui il prompt del Passaggio 3 in Grok per impostare Build come dispatcher.",
  "Run the Step 3 prompt in Grok so your bots are mapped first.":
    "Esegui prima il prompt del Passaggio 3 in Grok per mappare i tuoi bot.",
  "This configuration changed elsewhere. Refreshing latest settings…":
    "Questa configurazione è stata modificata altrove. Aggiornamento delle impostazioni…",
  "Could not save this change. Check the values and try again. Credentials are never included in this message.":
    "Impossibile salvare questa modifica. Controlla i valori e riprova. Le credenziali non vengono mai incluse in questo messaggio.",
  "Say hello from Crew ({name})": "Saluta da Crew ({name})",
  "Reply with one short hello comment on this task and mark it Done so I can confirm automatic wake-ups are working.":
    "Rispondi con un breve commento di saluto su questo task e segnalo come Fatto così posso confermare che i risvegli automatici funzionano.",
  "Loading webhook settings…": "Caricamento impostazioni webhook…",
  "Paste your dispatcher's webhook URL and secret from Grok right here to turn on automatic wake-ups.":
    "Incolla qui URL e secret del webhook del dispatcher presi da Grok per attivare i risvegli automatici.",
  "Automatic wake-ups are ON!": "I risvegli automatici sono ATTIVI!",
  "Replace credentials": "Sostituisci credenziali",
  "Whenever you create or mark a task Ready, Crew wakes Build and hands it off to the assigned Grok Bot automatically. Try it now with a real task:":
    "Ogni volta che crei o segni un task come Pronto, Crew sveglia Build e lo passa automaticamente al Grok Bot assegnato. Provalo subito con un task reale:",
  "Assign hello task to": "Assegna il task di saluto a",
  "Send a hello task to {name}": "Invia un task di saluto a {name}",
  "Send a hello task": "Invia un task di saluto",
  "Open Tasks board": "Apri la bacheca Task",
  "{name} completed the hello task!": "{name} ha completato il task di saluto!",
  "{name} is working on the task now…": "{name} sta lavorando al task ora…",
  "Wake-up accepted by Build — waiting for {name} to pick up the task…":
    "Risveglio accettato da Build — in attesa che {name} prenda in carico il task…",
  "Sending wake-up to Build…": "Invio risveglio a Build…",
  "Open the Tasks board to watch the card move automatically from To do → In progress → Done. Check Grok to see Build wake up and notify {name}.":
    "Apri la bacheca Task per vedere la scheda spostarsi automaticamente da Da fare → In corso → Fatto. Controlla Grok per vedere Build svegliarsi e avvisare {name}.",
  "Webhook credentials saved ({host})": "Credenziali webhook salvate ({host})",
  "Webhook URL & secret": "URL e secret webhook",
  "Replace": "Sostituisci",
  "Copy directly from Build's webhook routine in Grok. Never paste secrets into chat.":
    "Copia direttamente dalla routine webhook di Build in Grok. Non incollare mai i secret in chat.",
  "Save & turn on automatic wake-ups": "Salva e attiva i risvegli automatici",
  "Turn on automatic wake-ups": "Attiva i risvegli automatici",
  "Open full Grok settings": "Apri tutte le impostazioni Grok",
  "Done, hide this guide": "Fatto, nascondi questa guida",
  "Could not check right now. Try again in a moment.":
    "Impossibile verificare ora. Riprova tra un momento.",
  "Not connected yet — paste the prompt in Grok, approve the link, then check again.":
    "Non ancora collegato — incolla il prompt in Grok, approva il link e ricontrolla.",
  "Not connected yet — approve the connection in your AI app, then check again.":
    "Non ancora collegato — approva la connessione nella tua app AI e ricontrolla.",
  "Checked — status updated.": "Verificato — stato aggiornato.",
  "Grok Bot mirror & wake-up prompt": "Prompt mirror e risveglio Grok Bot",
  "Copy Grok prompt": "Copia prompt Grok",
  "Connect Crew to Grok in chat": "Collega Crew a Grok in chat",
  "Paste this prompt directly into your Grok Bot chat instead of hunting through settings menus, then approve the connection when Grok asks. Crew detects it automatically.":
    "Incolla questo prompt direttamente nella chat del tuo Grok Bot invece di cercare nei menu delle impostazioni, poi approva la connessione quando Grok lo chiede. Crew la rileva automaticamente.",
  "Connect prompt for Grok Bot": "Prompt di connessione per Grok Bot",
  "Copy connect prompt": "Copia prompt di connessione",
  "Or copy the MCP address if you prefer the UI:":
    "Oppure copia l'indirizzo MCP se preferisci usare l'interfaccia:",
  "Open Grok setup": "Apri configurazione Grok",
  "Create your starter crew": "Crea il tuo team iniziale",
  "Create the 5 default Crew roles (Build, Deploy, Design, Learn, Network) with their shared buckets and intro notes in one click. You can rename or customize them anytime later.":
    "Crea i 5 ruoli predefiniti di Crew (Build, Deploy, Design, Learn, Network) con i relativi bucket condivisi e note introduttive in un clic. Puoi rinominarli o personalizzarli in qualsiasi momento.",
  "Mirror your crew & prepare wake-ups in Grok Bot":
    "Replica il tuo team e prepara i risvegli in Grok Bot",
  "Paste this single prompt into the Grok Bot chat you just connected. Grok will rename that bot to Build, create the other 4 bots, put all 5 in Grok Bot wake-up mode, and prepare the webhook routine for you.":
    "Incolla questo unico prompt nella chat del Grok Bot che hai appena collegato. Grok rinominerà quel bot in Build, creerà gli altri 4 bot, metterà tutti e 5 in modalità risveglio Grok Bot e preparerà la routine webhook per te.",
  "Mapped {mapped}/{total}": "Mappati {mapped}/{total}",
  "Dispatcher: pending": "Dispatcher: in attesa",
  "Routine: synced": "Routine: sincronizzata",
  "Routine: pending": "Routine: in attesa",
  "Check progress": "Controlla avanzamento",
  "Paste webhook credentials & turn on wake-ups":
    "Incolla le credenziali webhook e attiva i risvegli",
  "Onboarding path": "Percorso di configurazione",
  "General": "Generale",
  "Why Grok Bot is different:": "Perché Grok Bot è diverso:",
  "With Grok Bot, you don't need to click through settings menus. Everything you would normally configure in the UI—connecting Crew, creating bots, pairing roles, and setting up routines—can be done directly in chat by asking your Grok Bot. You can still use the UI anytime, especially to review drafts and approve work.":
    "Con Grok Bot non devi navigare tra i menu delle impostazioni. Tutto ciò che normalmente configureresti nell'interfaccia — collegare Crew, creare bot, abbinare i ruoli e preparare le routine — si fa direttamente in chat chiedendolo al tuo Grok Bot. Puoi comunque usare l'interfaccia in qualsiasi momento, soprattutto per rivedere bozze e approvare il lavoro.",
  "Using recommended defaults": "Impostazioni predefinite consigliate attive",
  "Only open Ready tasks that aren't waiting for your approval can wake an agent.":
    "Solo i task aperti, Pronti e non in attesa di tua approvazione possono svegliare un agente.",
  "Reset to defaults": "Ripristina predefiniti",
  "Standard triggers (on by default)": "Trigger standard (attivi di default)",
  "Optional": "Opzionali",
  "Triage agent": "Agente di triage",
  "Pick an agent so unassigned Ready tasks have somewhere to go.":
    "Scegli un agente così i task Pronti non assegnati sanno a chi arrivare.",
  "Receives unassigned Ready tasks and assigns them to the right teammate.":
    "Riceve i task Pronti non assegnati e li assegna al compagno di squadra giusto.",
  "Max consecutive bot-to-bot handoffs (1–20, default 4) before Crew pauses the task for you.":
    "Numero massimo di passaggi consecutivi tra bot (1–20, predefinito 4) prima che Crew metta in pausa il task per te.",
  "Changing triggers pauses Grok delivery briefly — re-enable it right after saving.":
    "Modificare i trigger mette in pausa brevemente l'invio su Grok — riattivalo subito dopo aver salvato.",
  "{name} is already selected as your dispatcher. Paste its webhook URL and secret from Grok below.":
    "{name} è già selezionato come dispatcher. Incolla qui sotto URL e secret del suo webhook da Grok.",
  "Paste once into {name}'s Grok chat":
    "Incolla una volta nella chat Grok di {name}",
  "Routine protocol": "Protocollo routine",
  "Routine: {ref} · {status} (rev {n})": "Routine: {ref} · {status} (rev {n})",
  "{status} (rev {n})": "{status} (rev {n})",
  "View managed protocol block": "Mostra blocco protocollo gestito",
  "Guided steps that take you from an empty Crew to working with your AI team, with a dedicated chat-first flow for Grok Bot and a general flow for other AI apps.":
    "Passaggi guidati per passare da un Crew vuoto a lavorare con il tuo team AI, con un flusso chat-first dedicato a Grok Bot e uno generale per le altre app AI.",
  "Use Grok Bot to mirror your starter crew and prepare automatic wake-ups through chat, or switch to General for Claude, ChatGPT, Gemini, and other AI apps. Don't show this again hides this list.":
    "Usa Grok Bot per replicare il team iniziale e preparare i risvegli automatici in chat, oppure passa a Generale per Claude, ChatGPT, Gemini e altre app AI. Non mostrare più nasconde questo elenco.",
  "When do agents wake up automatically?":
    "Quando si svegliano automaticamente gli agenti?",
  "These rules decide which changes on a Ready task wake your Grok Bot or Local Watcher. Tasks on hold or waiting for your approval never wake anyone.":
    "Queste regole stabiliscono quali modifiche su un task Pronto svegliano il tuo Grok Bot o il Watcher locale. I task in pausa o in attesa di approvazione non svegliano mai nessuno.",
  "The standard defaults work well for most teams. Turn on Unassigned tasks only if you want one triage agent to route unassigned Ready tasks.":
    "Le impostazioni predefinite standard vanno bene per la maggior parte dei team. Attiva Task non assegnati solo se vuoi un agente di triage che smisti i task Pronti senza assegnatario.",
  "How does Owner comment wake an agent?":
    "Come fa un commento del proprietario a svegliare un agente?",
  "Wakes the assigned agent when you comment on a Ready task in the browser, so you can steer work right from the task. Comments posted by agents never wake anyone.":
    "Sveglia l'agente assegnato quando commenti un task Pronto dal browser, così puoi guidare il lavoro direttamente dal task. I commenti pubblicati dagli agenti non svegliano mai nessuno.",
  "Leave on to guide agents through task comments, or turn off if you prefer to write personal notes on Ready tasks without waking the bot.":
    "Lascialo attivo per guidare gli agenti tramite commenti, oppure disattivalo se preferisci scrivere note personali sui task Pronti senza svegliare il bot.",
  "Manual catch-up": "Recupero manuale",
  "What is Manual catch-up?": "Cos'è il recupero manuale?",
  "Lets you or an assistant explicitly request a catch-up wake for specific Ready tasks—for example after a pause or outage. It never fires automatically on its own.":
    "Permette a te o a un assistente di richiedere esplicitamente un risveglio di recupero per specifici task Pronti, ad esempio dopo una pausa o un'interruzione. Non si attiva mai automaticamente da solo.",
  "Leave on so you can manually nudge stalled Ready tasks when needed.":
    "Lascialo attivo per poter sollecitare manualmente eventuali task Pronti fermi quando serve.",
  "Unassigned tasks (triage)": "Task non assegnati (triage)",
  "What is a triage agent?": "Cos'è un agente di triage?",
  "When turned on, Ready tasks that have no assigned agent wake a single triage agent (such as Build) so it can inspect the task and assign it to the right specialist.":
    "Quando è attivo, i task Pronti senza agente assegnato svegliano un unico agente di triage (come Build) affinché lo esamini e lo assegni allo specialista giusto.",
  "Turn this on and pick a triage agent if you like adding rough Ready tasks without assigning them first. Leave off if unassigned tasks should wait for you.":
    "Attivalo e scegli un agente di triage se preferisci aggiungere task Pronti al volo senza assegnarli prima. Lascialo spento se i task non assegnati devono aspettare te.",
};

export default grokOnboarding;
