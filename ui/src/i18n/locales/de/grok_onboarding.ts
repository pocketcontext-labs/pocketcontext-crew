const grokOnboarding: Record<string, string> = {
  "Grok bot · Finish webhook": "Grok-Bot · Webhook abschließen",
  "Mapped to your Grok Bot. Finish the webhook wizard in Connect an agent to turn on automatic wake-ups.":
    "Mit deinem Grok-Bot verknüpft. Schließe die Webhook-Einrichtung unter Agent verbinden ab, um automatisches Wecken zu aktivieren.",
  'Webhook rejected ({code} — Unauthorized). Double-check Build\'s webhook URL and secret below (paste only the secret, without "Bearer ") and save again.':
    'Webhook abgelehnt ({code} — Nicht autorisiert). Prüfe unten Builds Webhook-URL und Secret (füge nur das Secret ohne „Bearer “ ein) und speichere erneut.',
  "Webhook URL not found (HTTP 404). Copy the current webhook URL from Build's routine in Grok and save again.":
    "Webhook-URL nicht gefunden (HTTP 404). Kopiere die aktuelle Webhook-URL aus Builds Routine in Grok und speichere erneut.",
  "Webhook delivery failed ({code}). Check Build's webhook URL and secret below and try again.":
    "Webhook-Zustellung fehlgeschlagen ({code}). Prüfe unten Builds Webhook-URL und Secret und versuche es erneut.",
  "unknown error": "unbekannter Fehler",
  "The saved routine's managed block does not match Crew. Re-run the Step 3 prompt in Grok.":
    "Der verwaltete Block der gespeicherten Routine stimmt nicht mit Crew überein. Führe den Prompt aus Schritt 3 erneut in Grok aus.",
  "Apply the current dispatcher instructions in Grok (Step 3) before enabling.":
    "Wende vor dem Aktivieren die aktuellen Dispatcher-Anweisungen in Grok (Schritt 3) an.",
  "Run the Step 3 prompt in Grok so Build is selected as the dispatcher.":
    "Führe den Prompt aus Schritt 3 in Grok aus, damit Build als Dispatcher ausgewählt ist.",
  "Run the Step 3 prompt in Grok so your bots are mapped first.":
    "Führe zuerst den Prompt aus Schritt 3 in Grok aus, damit deine Bots zugeordnet sind.",
  "This configuration changed elsewhere. Refreshing latest settings…":
    "Diese Konfiguration wurde anderswo geändert. Aktuelle Einstellungen werden geladen…",
  "Could not save this change. Check the values and try again. Credentials are never included in this message.":
    "Diese Änderung konnte nicht gespeichert werden. Prüfe die Eingaben und versuche es erneut. Zugangsdaten erscheinen niemals in dieser Meldung.",
  "Say hello from Crew ({name})": "Sag Hallo aus Crew ({name})",
  "Reply with one short hello comment on this task and mark it Done so I can confirm automatic wake-ups are working.":
    "Antworte mit einem kurzen Hallo-Kommentar auf diese Aufgabe und markiere sie als Erledigt, damit ich bestätigen kann, dass automatisches Wecken funktioniert.",
  "Loading webhook settings…": "Webhook-Einstellungen werden geladen…",
  "Paste your dispatcher's webhook URL and secret from Grok right here to turn on automatic wake-ups.":
    "Füge hier Webhook-URL und Secret deines Dispatchers aus Grok ein, um automatisches Wecken zu aktivieren.",
  "Automatic wake-ups are ON!": "Automatisches Wecken ist AN!",
  "Replace credentials": "Zugangsdaten ersetzen",
  "Whenever you create or mark a task Ready, Crew wakes Build and hands it off to the assigned Grok Bot automatically. Try it now with a real task:":
    "Immer wenn du eine Aufgabe erstellst oder als Bereit markierst, weckt Crew Build und übergibt sie automatisch an den zugewiesenen Grok-Bot. Probiere es jetzt mit einer echten Aufgabe aus:",
  "Assign hello task to": "Hallo-Aufgabe zuweisen an",
  "Send a hello task to {name}": "Hallo-Aufgabe an {name} senden",
  "Send a hello task": "Hallo-Aufgabe senden",
  "Open Tasks board": "Aufgaben-Board öffnen",
  "{name} completed the hello task!": "{name} hat die Hallo-Aufgabe erledigt!",
  "{name} is working on the task now…": "{name} arbeitet gerade an der Aufgabe…",
  "Wake-up accepted by Build — waiting for {name} to pick up the task…":
    "Wecksignal von Build angenommen – warte darauf, dass {name} die Aufgabe übernimmt…",
  "Sending wake-up to Build…": "Wecksignal wird an Build gesendet…",
  "Open the Tasks board to watch the card move automatically from To do → In progress → Done. Check Grok to see Build wake up and notify {name}.":
    "Öffne das Aufgaben-Board, um zu sehen, wie die Karte automatisch von Zu erledigen → In Arbeit → Erledigt wandert. Schau in Grok nach, wie Build aufwacht und {name} benachrichtigt.",
  "Webhook credentials saved ({host})": "Webhook-Zugangsdaten gespeichert ({host})",
  "Webhook URL & secret": "Webhook-URL & Secret",
  "Replace": "Ersetzen",
  "Copy directly from Build's webhook routine in Grok. Never paste secrets into chat.":
    "Direkt aus Builds Webhook-Routine in Grok kopieren. Füge niemals Secrets in den Chat ein.",
  "Save & turn on automatic wake-ups": "Speichern & automatisches Wecken aktivieren",
  "Turn on automatic wake-ups": "Automatisches Wecken aktivieren",
  "Open full Grok settings": "Alle Grok-Einstellungen öffnen",
  "Done, hide this guide": "Fertig, Anleitung ausblenden",
  "Could not check right now. Try again in a moment.":
    "Prüfung gerade nicht möglich. Versuche es gleich noch einmal.",
  "Not connected yet — paste the prompt in Grok, approve the link, then check again.":
    "Noch nicht verbunden – füge den Prompt in Grok ein, bestätige den Link und prüfe erneut.",
  "Not connected yet — approve the connection in your AI app, then check again.":
    "Noch nicht verbunden – bestätige die Verbindung in deiner KI-App und prüfe erneut.",
  "Checked — status updated.": "Geprüft – Status aktualisiert.",
  "Grok Bot mirror & wake-up prompt": "Grok-Bot-Spiegelungs- & Weck-Prompt",
  "Copy Grok prompt": "Grok-Prompt kopieren",
  "Connect Crew to Grok in chat": "Crew im Chat mit Grok verbinden",
  "Paste this prompt directly into your Grok Bot chat instead of hunting through settings menus, then approve the connection when Grok asks. Crew detects it automatically.":
    "Füge diesen Prompt direkt in deinen Grok-Bot-Chat ein, statt dich durch Einstellungsmenüs zu klicken, und bestätige die Verbindung, wenn Grok fragt. Crew erkennt sie automatisch.",
  "Connect prompt for Grok Bot": "Verbindungs-Prompt für Grok-Bot",
  "Copy connect prompt": "Verbindungs-Prompt kopieren",
  "Or copy the MCP address if you prefer the UI:":
    "Oder kopiere die MCP-Adresse, wenn du die Oberfläche bevorzugst:",
  "Open Grok setup": "Grok-Einrichtung öffnen",
  "Create your starter crew": "Starter-Crew erstellen",
  "Create the 5 default Crew roles (Build, Deploy, Design, Learn, Network) with their shared buckets and intro notes in one click. You can rename or customize them anytime later.":
    "Erstelle die 5 Standard-Crew-Rollen (Build, Deploy, Design, Learn, Network) samt geteilten Buckets und Einführungsnotizen mit einem Klick. Du kannst sie später jederzeit umbenennen oder anpassen.",
  "Mirror your crew & prepare wake-ups in Grok Bot":
    "Crew spiegeln & Wecken im Grok-Bot vorbereiten",
  "Paste this single prompt into the Grok Bot chat you just connected. Grok will rename that bot to Build, create the other 4 bots, put all 5 in Grok Bot wake-up mode, and prepare the webhook routine for you.":
    "Füge diesen einen Prompt in den gerade verbundenen Grok-Bot-Chat ein. Grok benennt diesen Bot in Build um, erstellt die anderen 4 Bots, schaltet alle 5 in den Grok-Bot-Weckmodus und bereitet die Webhook-Routine für dich vor.",
  "Mapped {mapped}/{total}": "Zugeordnet {mapped}/{total}",
  "Dispatcher: pending": "Dispatcher: ausstehend",
  "Routine: synced": "Routine: synchronisiert",
  "Routine: pending": "Routine: ausstehend",
  "Check progress": "Fortschritt prüfen",
  "Paste webhook credentials & turn on wake-ups":
    "Webhook-Zugangsdaten einfügen & Wecken aktivieren",
  "Onboarding path": "Einrichtungsweg",
  "General": "Allgemein",
  "Why Grok Bot is different:": "Warum Grok-Bot anders ist:",
  "With Grok Bot, you don't need to click through settings menus. Everything you would normally configure in the UI—connecting Crew, creating bots, pairing roles, and setting up routines—can be done directly in chat by asking your Grok Bot. You can still use the UI anytime, especially to review drafts and approve work.":
    "Mit Grok-Bot musst du dich nicht durch Einstellungsmenüs klicken. Alles, was du sonst in der Oberfläche einrichten würdest – Crew verbinden, Bots erstellen, Rollen verknüpfen und Routinen anlegen – erledigst du direkt im Chat über deinen Grok-Bot. Die Oberfläche kannst du natürlich jederzeit nutzen, besonders zum Prüfen und Freigeben von Entwürfen.",
  "Using recommended defaults": "Empfohlene Standards aktiv",
  "Only open Ready tasks that aren't waiting for your approval can wake an agent.":
    "Nur offene, bereite Aufgaben, die nicht auf deine Freigabe warten, können einen Agenten wecken.",
  "Reset to defaults": "Auf Standard zurücksetzen",
  "Standard triggers (on by default)": "Standard-Auslöser (standardmäßig an)",
  "Optional": "Optional",
  "Triage agent": "Triage-Agent",
  "Pick an agent so unassigned Ready tasks have somewhere to go.":
    "Wähle einen Agenten, damit unzugewiesene bereite Aufgaben ein Ziel haben.",
  "Receives unassigned Ready tasks and assigns them to the right teammate.":
    "Erhält unzugewiesene bereite Aufgaben und weist sie dem passenden Teammitglied zu.",
  "Max consecutive bot-to-bot handoffs (1–20, default 4) before Crew pauses the task for you.":
    "Maximale aufeinanderfolgende Bot-zu-Bot-Übergaben (1–20, Standard 4), bevor Crew die Aufgabe für dich pausiert.",
  "Changing triggers pauses Grok delivery briefly — re-enable it right after saving.":
    "Das Ändern von Auslösern pausiert die Grok-Zustellung kurz – aktiviere sie direkt nach dem Speichern wieder.",
  "{name} is already selected as your dispatcher. Paste its webhook URL and secret from Grok below.":
    "{name} ist bereits als Dispatcher ausgewählt. Füge unten seine Webhook-URL und sein Secret aus Grok ein.",
  "Paste once into {name}'s Grok chat":
    "Einmal in {name}s Grok-Chat einfügen",
  "Routine protocol": "Routinen-Protokoll",
  "Routine: {ref} · {status} (rev {n})": "Routine: {ref} · {status} (Rev. {n})",
  "{status} (rev {n})": "{status} (Rev. {n})",
  "View managed protocol block": "Verwalteten Protokollblock anzeigen",
  "Guided steps that take you from an empty Crew to working with your AI team, with a dedicated chat-first flow for Grok Bot and a general flow for other AI apps.":
    "Geführte Schritte von einem leeren Crew bis zur Arbeit mit deinem KI-Team – mit einem eigenen Chat-First-Ablauf für Grok-Bot und einem allgemeinen Ablauf für andere KI-Apps.",
  "Use Grok Bot to mirror your starter crew and prepare automatic wake-ups through chat, or switch to General for Claude, ChatGPT, Gemini, and other AI apps. Don't show this again hides this list.":
    "Nutze Grok-Bot, um deine Starter-Crew zu spiegeln und automatisches Wecken im Chat vorzubereiten, oder wechsle zu Allgemein für Claude, ChatGPT, Gemini und andere KI-Apps. „Nicht mehr anzeigen“ blendet diese Liste aus.",
  "When do agents wake up automatically?":
    "Wann wachen Agenten automatisch auf?",
  "These rules decide which changes on a Ready task wake your Grok Bot or Local Watcher. Tasks on hold or waiting for your approval never wake anyone.":
    "Diese Regeln bestimmen, welche Änderungen an einer bereiten Aufgabe deinen Grok-Bot oder lokalen Watcher wecken. Pausierte oder auf Freigabe wartende Aufgaben wecken niemals jemanden.",
  "The standard defaults work well for most teams. Turn on Unassigned tasks only if you want one triage agent to route unassigned Ready tasks.":
    "Die Standard-Einstellungen passen für die meisten Teams. Aktiviere „Unzugewiesene Aufgaben“ nur, wenn ein Triage-Agent unzugewiesene bereite Aufgaben verteilen soll.",
  "How does Owner comment wake an agent?":
    "Wie weckt ein Eigentümer-Kommentar einen Agenten?",
  "Wakes the assigned agent when you comment on a Ready task in the browser, so you can steer work right from the task. Comments posted by agents never wake anyone.":
    "Weckt den zugewiesenen Agenten, wenn du im Browser eine bereite Aufgabe kommentierst, sodass du die Arbeit direkt in der Aufgabe steuern kannst. Kommentare von Agenten wecken niemals jemanden.",
  "Leave on to guide agents through task comments, or turn off if you prefer to write personal notes on Ready tasks without waking the bot.":
    "Aktiv lassen, um Agenten per Aufgabenkommentar zu steuern, oder deaktivieren, wenn du persönliche Notizen an bereiten Aufgaben schreiben möchtest, ohne den Bot zu wecken.",
  "Manual catch-up": "Manuelles Nachholen",
  "What is Manual catch-up?": "Was ist manuelles Nachholen?",
  "Lets you or an assistant explicitly request a catch-up wake for specific Ready tasks—for example after a pause or outage. It never fires automatically on its own.":
    "Ermöglicht es dir oder einem Assistenten, gezielt ein Nachhol-Wecksignal für bestimmte bereite Aufgaben anzufordern – etwa nach einer Pause oder Störung. Es löst niemals von selbst aus.",
  "Leave on so you can manually nudge stalled Ready tasks when needed.":
    "Aktiv lassen, damit du stehengebliebene bereite Aufgaben bei Bedarf manuell anstoßen kannst.",
  "Unassigned tasks (triage)": "Unzugewiesene Aufgaben (Triage)",
  "What is a triage agent?": "Was ist ein Triage-Agent?",
  "When turned on, Ready tasks that have no assigned agent wake a single triage agent (such as Build) so it can inspect the task and assign it to the right specialist.":
    "Wenn aktiviert, wecken bereite Aufgaben ohne zugewiesenen Agenten einen einzelnen Triage-Agenten (z. B. Build), der sie prüft und dem passenden Spezialisten zuweist.",
  "Turn this on and pick a triage agent if you like adding rough Ready tasks without assigning them first. Leave off if unassigned tasks should wait for you.":
    "Aktiviere dies und wähle einen Triage-Agenten, wenn du gern schnell bereite Aufgaben anlegst, ohne sie sofort zuzuweisen. Aus lassen, wenn unzugewiesene Aufgaben auf dich warten sollen.",
};

export default grokOnboarding;
