// VST3: the VST3 plug-ins of the user's own in ModMelo's chain of effects. The plug-ins are native
// code, so the player's hidden host runs them (host.output, API 8); all the rest is here: which
// to load and when, their windows, their parameters, finding and adding them.
(() => {
const S = {
  title: { en: "Your own VST3 plug-ins", cs: "Vlastní pluginy VST3", de: "Eigene VST3-Plugins", fr: "Vos propres plugins VST3", it: "I tuoi plugin VST3", es: "Tus plugins VST3", pt: "Os seus plugins VST3", pl: "Własne wtyczki VST3", hu: "Saját VST3 bővítmények", el: "Δικά σας πρόσθετα VST3", sv: "Egna VST3-plugins", nb: "Egne VST3-plugins", da: "Egne VST3-plugins" },
  hint: { en: "VST3 effects from this computer, in the same chain. They run in a process of their own, and sound through them is about {ms} ms late.", cs: "Efekty VST3 z tohoto počítače ve stejném řetězci. Běží v samostatném procesu a zvuk přes ně má zpoždění asi {ms} ms.", de: "VST3-Effekte von diesem Computer in derselben Kette. Sie laufen in einem eigenen Prozess, der Klang durch sie ist etwa {ms} ms verzögert.", fr: "Des effets VST3 de cet ordinateur, dans la même chaîne. Ils tournent dans un processus à part et le son qui les traverse a environ {ms} ms de retard.", it: "Effetti VST3 di questo computer, nella stessa catena. Girano in un processo a parte e il suono che li attraversa ha circa {ms} ms di ritardo.", es: "Efectos VST3 de este ordenador, en la misma cadena. Funcionan en un proceso aparte y el sonido que pasa por ellos llega con unos {ms} ms de retraso.", pt: "Efeitos VST3 deste computador, na mesma cadeia. Correm num processo à parte e o som que passa por eles tem cerca de {ms} ms de atraso.", pl: "Efekty VST3 z tego komputera w tym samym łańcuchu. Działają w osobnym procesie, a dźwięk przez nie przechodzący jest opóźniony o ok. {ms} ms.", hu: "VST3 effektek erről a számítógépről, ugyanabban a láncban. Külön folyamatban futnak, a rajtuk átmenő hang kb. {ms} ms-mal késik.", el: "Εφέ VST3 από αυτόν τον υπολογιστή, στην ίδια αλυσίδα. Τρέχουν σε ξεχωριστή διεργασία και ο ήχος μέσα από αυτά καθυστερεί περίπου {ms} ms.", sv: "VST3-effekter från den här datorn, i samma kedja. De körs i en egen process och ljudet genom dem är ungefär {ms} ms fördröjt.", nb: "VST3-effekter fra denne datamaskinen, i samme kjede. De kjører i en egen prosess, og lyden gjennom dem er omtrent {ms} ms forsinket.", da: "VST3-effekter fra denne computer i samme kæde. De kører i en separat proces, og lyden gennem dem er ca. {ms} ms forsinket." },
  scan: { en: "Find installed", cs: "Najít nainstalované", de: "Installierte suchen", fr: "Trouver les plugins installés", it: "Trova installati", es: "Buscar instalados", pt: "Procurar instalados", pl: "Znajdź zainstalowane", hu: "Telepítettek keresése", el: "Εύρεση εγκατεστημένων", sv: "Hitta installerade", nb: "Finn installerte", da: "Find installerede" },
  import: { en: "Import VST3…", cs: "Importovat VST3…", de: "VST3 importieren…", fr: "Importer un VST3…", it: "Importa VST3…", es: "Importar VST3…", pt: "Importar VST3…", pl: "Importuj VST3…", hu: "VST3 importálása…", el: "Εισαγωγή VST3…", sv: "Importera VST3…", nb: "Importer VST3…", da: "Importér VST3…" },
  scanning: { en: "Looking in the system’s plug-in folders…", cs: "Hledám v systémových složkách pluginů…", de: "Suche in den Plugin-Ordnern des Systems…", fr: "Recherche dans les dossiers de plugins du système…", it: "Ricerca nelle cartelle dei plugin di sistema…", es: "Buscando en las carpetas de plugins del sistema…", pt: "A procurar nas pastas de plugins do sistema…", pl: "Szukam w systemowych folderach wtyczek…", hu: "Keresés a rendszer bővítménymappáiban…", el: "Αναζήτηση στους φακέλους πρόσθετων του συστήματος…", sv: "Söker i systemets plugin-mappar…", nb: "Leter i systemets plugin-mapper…", da: "Søger i systemets plugin-mapper…" },
  found: { en: "Plug-ins found", cs: "Nalezené pluginy", de: "Gefundene Plugins", fr: "Plugins trouvés", it: "Plugin trovati", es: "Plugins encontrados", pt: "Plugins encontrados", pl: "Znalezione wtyczki", hu: "Talált bővítmények", el: "Πρόσθετα που βρέθηκαν", sv: "Hittade plugins", nb: "Plugins funnet", da: "Fundne plugins" },
  none: { en: "No VST3 plug-in in the system’s plug-in folders", cs: "V systémových složkách není žádný plugin VST3", de: "Kein VST3-Plugin in den Plugin-Ordnern des Systems", fr: "Aucun plugin VST3 dans les dossiers de plugins du système", it: "Nessun plugin VST3 nelle cartelle dei plugin di sistema", es: "No hay ningún plugin VST3 en las carpetas de plugins del sistema", pt: "Nenhum plugin VST3 nas pastas de plugins do sistema", pl: "W systemowych folderach nie ma żadnej wtyczki VST3", hu: "A rendszer bővítménymappáiban nincs VST3 bővítmény", el: "Κανένα πρόσθετο VST3 στους φακέλους πρόσθετων του συστήματος", sv: "Inga VST3-plugins i systemets plugin-mappar", nb: "Ingen VST3-plugins i systemets plugin-mapper", da: "Ingen VST3-plugins i systemets plugin-mapper" },
  add: { en: "Add", cs: "Přidat", de: "Hinzufügen", fr: "Ajouter", it: "Aggiungi", es: "Añadir", pt: "Adicionar", pl: "Dodaj", hu: "Hozzáadás", el: "Προσθήκη", sv: "Lägg till", nb: "Legg til", da: "Tilføj" },
  close: { en: "Close", cs: "Zavřít", de: "Schließen", fr: "Fermer", it: "Chiudi", es: "Cerrar", pt: "Fechar", pl: "Zamknij", hu: "Bezárás", el: "Κλείσιμο", sv: "Stäng", nb: "Lukk", da: "Luk" },
  editor: { en: "Open editor", cs: "Otevřít editor", de: "Editor öffnen", fr: "Ouvrir l’éditeur", it: "Apri editor", es: "Abrir editor", pt: "Abrir editor", pl: "Otwórz edytor", hu: "Szerkesztő megnyitása", el: "Άνοιγμα επεξεργαστή", sv: "Öppna editor", nb: "Åpne editor", da: "Åbn editor" },
  editorClose: { en: "Close editor", cs: "Zavřít editor", de: "Editor schließen", fr: "Fermer l’éditeur", it: "Chiudi editor", es: "Cerrar editor", pt: "Fechar editor", pl: "Zamknij edytor", hu: "Szerkesztő bezárása", el: "Κλείσιμο επεξεργαστή", sv: "Stäng editor", nb: "Lukk editor", da: "Luk editor" },
  remove: { en: "Remove", cs: "Odebrat", de: "Entfernen", fr: "Retirer", it: "Rimuovi", es: "Quitar", pt: "Remover", pl: "Usuń", hu: "Eltávolítás", el: "Αφαίρεση", sv: "Ta bort", nb: "Fjern", da: "Fjern" },
  reload: { en: "Load again", cs: "Načíst znovu", de: "Erneut laden", fr: "Recharger", it: "Ricarica", es: "Volver a cargar", pt: "Carregar de novo", pl: "Wczytaj ponownie", hu: "Újratöltés", el: "Επαναφόρτωση", sv: "Läs in igen", nb: "Last inn på nytt", da: "Indlæs igen" },
  loading: { en: "Loading…", cs: "Načítá se…", de: "Wird geladen…", fr: "Chargement…", it: "Caricamento…", es: "Cargando…", pt: "A carregar…", pl: "Wczytywanie…", hu: "Betöltés…", el: "Φόρτωση…", sv: "Läser in…", nb: "Laster inn…", da: "Indlæser…" },
  err: { en: "The plug-in cannot be loaded: {msg}", cs: "Plugin nejde načíst: {msg}", de: "Das Plugin kann nicht geladen werden: {msg}", fr: "Impossible de charger le plugin : {msg}", it: "Impossibile caricare il plugin: {msg}", es: "No se puede cargar el plugin: {msg}", pt: "Não é possível carregar o plugin: {msg}", pl: "Nie można wczytać wtyczki: {msg}", hu: "A bővítmény nem tölthető be: {msg}", el: "Το πρόσθετο δεν φορτώνεται: {msg}", sv: "Pluginet kan inte läsas in: {msg}", nb: "Pluginen kan ikke lastes inn: {msg}", da: "Pluginet kan ikke indlæses: {msg}" },
  crashed: { en: "The plug-in stopped working. The music plays on without it.", cs: "Plugin přestal fungovat. Hudba hraje dál bez něj.", de: "Das Plugin funktioniert nicht mehr. Die Musik läuft ohne es weiter.", fr: "Le plugin a cessé de fonctionner. La musique continue sans lui.", it: "Il plugin ha smesso di funzionare. La musica continua senza.", es: "El plugin dejó de funcionar. La música sigue sin él.", pt: "O plugin deixou de funcionar. A música continua sem ele.", pl: "Wtyczka przestała działać. Muzyka gra dalej bez niej.", hu: "A bővítmény leállt. A zene nélküle szól tovább.", el: "Το πρόσθετο σταμάτησε να λειτουργεί. Η μουσική συνεχίζει χωρίς αυτό.", sv: "Pluginet slutade fungera. Musiken spelar vidare utan det.", nb: "Pluginen sluttet å virke. Musikken spiller videre uten den.", da: "Pluginet holdt op med at virke. Musikken spiller videre uden det." },
  na: { en: "VST3 plug-ins work only in the desktop app (not in the Mac App Store version).", cs: "Pluginy VST3 fungují jen v desktopové aplikaci (ne ve verzi z Mac App Store).", de: "VST3-Plugins funktionieren nur in der Desktop-App (nicht in der Version aus dem Mac App Store).", fr: "Les plugins VST3 ne fonctionnent que dans l’application de bureau (pas dans la version du Mac App Store).", it: "I plugin VST3 funzionano solo nell’app desktop (non nella versione del Mac App Store).", es: "Los plugins VST3 solo funcionan en la aplicación de escritorio (no en la versión de la Mac App Store).", pt: "Os plugins VST3 só funcionam na aplicação de computador (não na versão da Mac App Store).", pl: "Wtyczki VST3 działają tylko w aplikacji desktopowej (nie w wersji z Mac App Store).", hu: "A VST3 bővítmények csak az asztali alkalmazásban működnek (a Mac App Store-os változatban nem).", el: "Τα πρόσθετα VST3 λειτουργούν μόνο στην εφαρμογή υπολογιστή (όχι στην έκδοση του Mac App Store).", sv: "VST3-plugins fungerar bara i skrivbordsappen (inte i versionen från Mac App Store).", nb: "VST3-plugins virker bare i skrivebordsappen (ikke i versjonen fra Mac App Store).", da: "VST3-plugins virker kun i skrivebordsappen (ikke i versionen fra Mac App Store)." },
  allParams: { en: "All parameters ({n})", cs: "Všechny parametry ({n})", de: "Alle Parameter ({n})", fr: "Tous les paramètres ({n})", it: "Tutti i parametri ({n})", es: "Todos los parámetros ({n})", pt: "Todos os parâmetros ({n})", pl: "Wszystkie parametry ({n})", hu: "Minden paraméter ({n})", el: "Όλες οι παράμετροι ({n})", sv: "Alla parametrar ({n})", nb: "Alle parametre ({n})", da: "Alle parametre ({n})" },
  fewerParams: { en: "Fewer parameters", cs: "Méně parametrů", de: "Weniger Parameter", fr: "Moins de paramètres", it: "Meno parametri", es: "Menos parámetros", pt: "Menos parâmetros", pl: "Mniej parametrów", hu: "Kevesebb paraméter", el: "Λιγότερες παράμετροι", sv: "Färre parametrar", nb: "Færre parametre", da: "Færre parametre" },
  noParams: { en: "The plug-in has no parameters to show here; set it up in its editor.", cs: "Plugin tu nemá žádné parametry k zobrazení; nastavte ho v jeho editoru.", de: "Das Plugin hat hier keine Parameter zum Anzeigen; stellen Sie es in seinem Editor ein.", fr: "Le plugin n’a pas de paramètres à afficher ici ; réglez-le dans son éditeur.", it: "Il plugin non ha parametri da mostrare qui; regolalo nel suo editor.", es: "El plugin no tiene parámetros que mostrar aquí; ajústalo en su editor.", pt: "O plugin não tem parâmetros para mostrar aqui; ajuste-o no seu editor.", pl: "Wtyczka nie ma tu parametrów do pokazania; ustaw ją w jej edytorze.", hu: "A bővítménynek itt nincs megjeleníthető paramétere; állítsa be a szerkesztőjében.", el: "Το πρόσθετο δεν έχει παραμέτρους για προβολή εδώ· ρυθμίστε το στον επεξεργαστή του.", sv: "Pluginet har inga parametrar att visa här; ställ in det i dess editor.", nb: "Pluginen har ingen parametre å vise her; still den inn i editoren dens.", da: "Pluginet har ingen parametre at vise her; indstil det i dets editor." },
  noEditor: { en: "This plug-in has no window of its own here; set it up with the knobs.", cs: "Tento plugin tu nemá vlastní okno; nastavte ho knoby.", de: "Dieses Plugin hat hier kein eigenes Fenster; stellen Sie es mit den Reglern ein.", fr: "Ce plugin n’a pas de fenêtre ici ; réglez-le avec les boutons.", it: "Questo plugin qui non ha una finestra propria; regolalo con le manopole.", es: "Este plugin no tiene ventana propia aquí; ajústalo con los mandos.", pt: "Este plugin não tem janela própria aqui; ajuste-o com os botões.", pl: "Ta wtyczka nie ma tu własnego okna; ustaw ją pokrętłami.", hu: "Ennek a bővítménynek itt nincs saját ablaka; állítsa be a gombokkal.", el: "Αυτό το πρόσθετο δεν έχει δικό του παράθυρο εδώ· ρυθμίστε το με τα κουμπιά.", sv: "Det här pluginet har inget eget fönster här; ställ in det med rattarna.", nb: "Denne pluginen har ikke eget vindu her; still den inn med knappene.", da: "Dette plugin har intet eget vindue her; indstil det med knapperne." },
  editorHint: { en: "The plug-in’s original window. It stays above other windows and opens where you left it.", cs: "Originální okno pluginu. Zůstává nad ostatními okny a otevře se tam, kde jste ho nechali.", de: "Das Originalfenster des Plugins. Es bleibt über anderen Fenstern und öffnet sich dort, wo Sie es gelassen haben.", fr: "La fenêtre d’origine du plugin. Elle reste au-dessus des autres fenêtres et s’ouvre là où vous l’avez laissée.", it: "La finestra originale del plugin. Resta sopra le altre finestre e si apre dove l’hai lasciata.", es: "La ventana original del plugin. Se queda encima de las demás ventanas y se abre donde la dejaste.", pt: "A janela original do plugin. Fica por cima das outras janelas e abre onde a deixou.", pl: "Oryginalne okno wtyczki. Pozostaje nad innymi oknami i otwiera się tam, gdzie je zostawiono.", hu: "A bővítmény eredeti ablaka. A többi ablak fölött marad, és ott nyílik meg, ahol hagyta.", el: "Το αρχικό παράθυρο του πρόσθετου. Μένει πάνω από τα άλλα παράθυρα και ανοίγει εκεί που το αφήσατε.", sv: "Pluginets originalfönster. Det ligger över andra fönster och öppnas där du lämnade det.", nb: "Pluginens originalvindu. Det ligger over andre vinduer og åpnes der du forlot det.", da: "Pluginets originale vindue. Det ligger over andre vinduer og åbnes, hvor du efterlod det." },
  params: { en: "Parameters as knobs ({n})", cs: "Parametry jako knoby ({n})", de: "Parameter als Regler ({n})", fr: "Paramètres en boutons ({n})", it: "Parametri come manopole ({n})", es: "Parámetros como mandos ({n})", pt: "Parâmetros como botões ({n})", pl: "Parametry jako pokrętła ({n})", hu: "Paraméterek gombokként ({n})", el: "Παράμετροι ως κουμπιά ({n})", sv: "Parametrar som rattar ({n})", nb: "Parametre som knapper ({n})", da: "Parametre som knapper ({n})" },
  hideParams: { en: "Hide the knobs", cs: "Skrýt knoby", de: "Regler ausblenden", fr: "Masquer les boutons", it: "Nascondi le manopole", es: "Ocultar los mandos", pt: "Ocultar os botões", pl: "Ukryj pokrętła", hu: "Gombok elrejtése", el: "Απόκρυψη κουμπιών", sv: "Dölj rattarna", nb: "Skjul knappene", da: "Skjul knapperne" },
  choose: { en: "Choose a VST3 plug-in", cs: "Vyberte plugin VST3", de: "VST3-Plugin auswählen", fr: "Choisir un plugin VST3", it: "Scegli un plugin VST3", es: "Elige un plugin VST3", pt: "Escolha um plugin VST3", pl: "Wybierz wtyczkę VST3", hu: "Válasszon VST3 bővítményt", el: "Επιλέξτε πρόσθετο VST3", sv: "Välj ett VST3-plugin", nb: "Velg en VST3-plugin", da: "Vælg et VST3-plugin" },
  order: { en: "Their order among the built-in effects is set in Plugins, Built-in.", cs: "Pořadí mezi vestavěnými efekty nastavíte v části Pluginy, Vestavěné." },
  off: { en: "The plugin is off. Turn it on in Plugins, External plugins.", cs: "Plugin je vypnutý. Zapněte ho v části Pluginy, Externí pluginy." }
};

// Parameters a user can turn (VST3 flags: read-only 2, hidden 16, program change 0x8000, bypass 0x10000)
const canTurn = (p) => !(p.flags & (2 | 16 | 0x8000 | 0x10000));
const FEW = 24;

// ---- in the background, as long as the plugin is on
function run(host) {
  const out = host.output;
  if (!out.available) return;
  const last = new Map(); // key -> { on, status } as last seen
  const load = async (u) => {
    await out.load(u.key);
    // its window was open when the player last closed: open it again
    const now = out.units.find((x) => x.key === u.key);
    if (u.wasOpen && now && now.status === 'ready' && now.hasEditor && !now.editor) await out.editor(u.key, true);
  };
  const quiet = (p) => p.catch((e) => console.warn(String((e && e.message) || e)));
  out.onUnits(({ active, units }) => {
    if (!active) return last.clear();
    for (const u of units) {
      const was = last.get(u.key);
      last.set(u.key, { on: u.on });
      if (!u.on) continue;
      // one that failed or crashed is loaded again only when it is switched on again
      const again = was && !was.on && (u.status === 'error' || u.status === 'crashed');
      if (u.status === 'idle' || again) quiet(load(u));
    }
  });
  // a click on its card in the player: its own window, or the settings when it has none
  out.onOpen(({ key }) => {
    const u = out.units.find((x) => x.key === key);
    if (u && u.status === 'ready' && u.hasEditor) quiet(out.editor(key, true));
    else host.openSettings();
  });
}

// ---- the settings window
const CSS = `
  .v-top, .v-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .v-hint { color: var(--text-2); font-size: 12px; margin: 0 0 12px; }
  .v-note { color: var(--text-2); font-size: 12px; margin: 8px 0 0; }
  .v-warn { color: var(--danger); }
  button { font: 600 12.5px var(--font); color: var(--text); background: var(--panel-2); border: 1px solid var(--line-2); border-radius: 8px; padding: 7px 12px; cursor: pointer; }
  button:hover { border-color: var(--text-3); }
  button:focus-visible, .v-knob input:focus-visible + svg { outline: 2px solid var(--accent); outline-offset: 2px; }
  button.main { background: var(--accent); border-color: var(--accent); color: #fff; }
  button.link { background: none; border: 0; padding: 4px 0; color: var(--accent); }
  button.bad { color: var(--danger); }
  .v-card { border: 1px solid var(--line); border-radius: 11px; background: var(--panel); padding: 11px 13px; margin-top: 10px; }
  .v-card.err { border-color: var(--danger); }
  .v-head { display: flex; align-items: center; gap: 10px; }
  .v-name { flex: 1; min-width: 0; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .v-name small { display: block; font-weight: 400; color: var(--text-3); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
  .v-bar { margin-top: 9px; gap: 14px; }
  .v-found { border: 1px solid var(--line-2); border-radius: 10px; background: var(--panel-2); padding: 9px 12px; margin-top: 10px; max-height: 260px; overflow: auto; }
  .v-found li { display: flex; align-items: center; gap: 10px; padding: 5px 0; border-top: 1px solid var(--line); }
  .v-found ul { list-style: none; margin: 4px 0 0; padding: 0; }
  .v-found .v-head b { flex: 1; font-size: 12px; }
  .v-knobs { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 10px 6px; margin-top: 10px; }
  .v-knob { display: flex; flex-direction: column; align-items: center; min-width: 0; font-size: 11px; position: relative; cursor: ns-resize; touch-action: none; user-select: none; -webkit-user-select: none; }
  .v-knob span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); }
  .v-knob output { min-width: 0; max-width: 100%; text-align: center; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-height: 15px; }
  .v-knob input { position: absolute; opacity: 0; pointer-events: none; width: 1px; height: 1px; }
  .v-knob svg { width: 46px; height: 46px; border-radius: 50%; margin: 3px 0; }
  .v-knob path { fill: none; stroke-width: 5; stroke-linecap: round; stroke: var(--line-2); }
  .v-knob .arc { stroke: var(--accent); }
  .v-knob circle { fill: var(--panel-2); stroke: var(--line-2); }
  .v-knob line { stroke: var(--text); stroke-width: 3; stroke-linecap: round; }
`;

function settings(host) {
  const out = host.output;
  const T = (k, vars) => host.t(S[k]).replace(/\{(\w+)\}/g, (m, n) => (vars && vars[n] != null ? vars[n] : m));
  // an element: el('div.class', { attributes, on… }, children)
  const el = (tag, o, ...kids) => {
    const [name, ...cls] = tag.split('.');
    const e = document.createElement(name);
    if (cls.length) e.className = cls.join(' ');
    for (const [k, v] of Object.entries(o || {})) {
      if (k.startsWith('on')) e[k] = v;
      else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.filter((x) => x != null && x !== false));
    return e;
  };
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  if (!out.available) {
    host.root.append(el('p.v-note', null, T('na')));
    return;
  }

  const msg = el('p.v-note.v-warn', { hidden: true, role: 'alert' });
  const say = (err) => {
    msg.textContent = err ? T('err', { msg: String((err && err.message) || err) }) : '';
    msg.hidden = !err;
  };
  const go = (p) => { say(''); return p.catch(say); };
  const found = el('div.v-found', { hidden: true });
  const list = el('div');
  const top = el('div.v-top', null,
    el('button.main', { type: 'button', onclick: () => go(out.pick(T('choose')).then((f) => f && add(f.ref))) }, T('import')),
    el('button', { type: 'button', onclick: scan }, T('scan')));
  const off = el('p.v-note.v-warn', { hidden: true }, T('off'));
  host.root.append(el('p.v-hint', null, T('hint', { ms: out.latency })), top, off, msg, found, list, el('p.v-note', null, T('order')));

  const add = (ref) => out.add(ref).then((key) => { fresh = key; });
  let fresh = ''; // just added: scrolled to once it is there

  async function scan() {
    say('');
    found.hidden = false;
    found.replaceChildren(T('scanning'));
    try {
      const files = await out.scan();
      found.replaceChildren(
        el('div.v-head', null, el('b', null, T(files.length ? 'found' : 'none')), el('button.link', { type: 'button', onclick: () => { found.hidden = true; } }, T('close'))),
        el('ul', null, ...files.map((f) => el('li', null,
          el('div.v-name', { title: f.path }, f.name, el('small', null, f.path)),
          el('button', { type: 'button', onclick: () => { found.hidden = true; go(add(f.ref)); } }, T('add'))))));
    } catch (e) {
      found.hidden = true;
      say(e);
    }
  }

  // ---- the plug-ins
  const cards = new Map(); // key -> { box, params, knobs, open, all }
  const paramCache = new Map();

  function draw(u) {
    let c = cards.get(u.key);
    if (!c) cards.set(u.key, (c = { box: el('div.v-card', { 'data-key': u.key }), knobs: new Map(), open: false, all: false }));
    const { box } = c;
    c.knobs.clear();
    const err = u.status === 'error' || u.status === 'crashed';
    box.classList.toggle('err', err);
    const sw = el('input', { type: 'checkbox', 'aria-label': u.name, onchange: () => go(out.set(u.key, sw.checked)) });
    sw.checked = u.on;
    const kids = [el('div.v-head', null, el('div.v-name', { title: u.path }, u.name, el('small', null, u.vendor || u.path)), el('span.mm-switch', null, sw, el('i')))];
    const bar = el('div.v-bar');
    const removeBtn = el('button.link.bad', { type: 'button', onclick: () => go(out.remove(u.key)) }, T('remove'));
    if (u.status === 'ready') {
      const ps = (paramCache.get(u.key) || []).filter(canTurn);
      // with a window of its own, that window sets the plug-in up and the knobs are folded away
      const open = !u.hasEditor || c.open;
      if (u.hasEditor) {
        bar.append(el(u.editor ? 'button' : 'button.main', { type: 'button', title: T('editorHint'), onclick: () => go(out.editor(u.key, !u.editor)) }, T(u.editor ? 'editorClose' : 'editor')));
        if (ps.length) bar.append(el('button.link', { type: 'button', 'aria-expanded': String(open), onclick: () => { c.open = !c.open; draw(u); } }, open ? T('hideParams') : T('params', { n: ps.length })));
      }
      bar.append(removeBtn);
      kids.push(bar);
      if (open) {
        if (!ps.length) kids.push(el('p.v-note', null, T('noParams')));
        kids.push(el('div.v-knobs', null, ...(c.all ? ps : ps.slice(0, FEW)).map((p) => knob(u.key, p, c))));
        if (ps.length > FEW) kids.push(el('button.link', { type: 'button', onclick: () => { c.all = !c.all; draw(u); } }, c.all ? T('fewerParams') : T('allParams', { n: ps.length })));
      }
      if (!u.hasEditor) kids.push(el('p.v-note', null, T('noEditor')));
    } else {
      if (u.on || err) kids.push(el(err ? 'p.v-note.v-warn' : 'p.v-note', null, u.status === 'error' ? T('err', { msg: u.error }) : err ? T('crashed') : T('loading')));
      if (err) bar.append(el('button', { type: 'button', onclick: () => go(out.load(u.key)) }, T('reload')));
      bar.append(removeBtn);
      kids.push(bar);
    }
    box.replaceChildren(...kids);
    return box;
  }

  const ask = (key) => out.params(key).then((ps) => {
    paramCache.set(key, ps);
    const u = out.units.find((x) => x.key === key);
    if (u) draw(u);
  }).catch(() => {});

  let shown = '';
  out.onUnits(({ active, units, keys }) => {
    off.hidden = active;
    top.hidden = !active;
    for (const key of [...cards.keys()]) if (!units.some((u) => u.key === key)) { cards.delete(key); paramCache.delete(key); }
    for (const u of units) {
      if (u.status !== 'ready') paramCache.delete(u.key);
      else if (!paramCache.has(u.key) || (keys || []).includes(u.key)) ask(u.key);
    }
    // drawn again only when something shown changed: a knob that is being turned stays
    const now = JSON.stringify(units);
    if (now === shown) return;
    shown = now;
    list.replaceChildren(...units.map(draw));
    const c = fresh && cards.get(fresh);
    if (c) { c.box.scrollIntoView({ block: 'nearest' }); fresh = ''; }
  });
  out.onParam(({ key, id, v, text }) => {
    const p = (paramCache.get(key) || []).find((x) => x.id === id);
    if (p) { p.v = v; p.text = text; }
    const k = cards.get(key) && cards.get(key).knobs.get(id);
    if (k) k(v, text);
  });

  // A knob: drag up or down (Shift: fine), the wheel, the arrow keys; a double click: the default
  function knob(key, p, card) {
    const step = p.steps > 0 ? 1 / p.steps : 0.001;
    const inp = el('input', { type: 'range', min: 0, max: 1, step, 'aria-label': p.name });
    const val = el('output');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 60 60');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<path pathLength="100"/><path class="arc" pathLength="100"/><circle cx="30" cy="30" r="17"/><line x1="30" y1="16" x2="30" y2="23"/>';
    const [track, arc] = svg.querySelectorAll('path');
    const needle = svg.querySelector('line');
    for (const x of [track, arc]) x.setAttribute('d', 'M 12.32 47.68 A 25 25 0 1 1 47.68 47.68');
    let exact = p.v;
    let turning = false;
    const paint = (v, text) => {
      arc.style.strokeDasharray = `${v * 100} 200`;
      arc.style.visibility = v > 0.002 ? '' : 'hidden';
      needle.setAttribute('transform', `rotate(${-135 + v * 270} 30 30)`);
      if (text != null) { val.textContent = text; val.title = text; }
    };
    const set = (v) => {
      exact = Math.min(1, Math.max(0, v));
      const snapped = Math.min(1, Math.round(exact / step) * step);
      if (Math.abs(snapped - p.v) < 1e-9) return;
      p.v = snapped;
      inp.value = snapped;
      paint(snapped);
      out.param(key, p.id, snapped).catch(say);
    };
    inp.value = p.v;
    paint(p.v, p.text);
    inp.oninput = () => set(Number(inp.value));
    const box = el('div.v-knob', { title: p.name }, el('span', null, p.name), inp, svg, val);
    let drag = null;
    svg.onpointerdown = (e) => {
      if (e.button) return;
      e.preventDefault();
      inp.focus({ preventScroll: true });
      exact = p.v;
      turning = true;
      drag = e.clientY;
      svg.setPointerCapture(e.pointerId);
    };
    svg.onpointermove = (e) => {
      if (drag == null) return;
      set(exact + ((drag - e.clientY) / 180) * (e.shiftKey ? 0.1 : 1));
      drag = e.clientY;
    };
    svg.onpointerup = svg.onpointercancel = () => { drag = null; turning = false; };
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      set(p.v + (e.deltaY < 0 ? 1 : -1) * Math.max(step, 0.01) * (e.shiftKey && !p.steps ? 0.2 : 1));
    }, { passive: false });
    svg.ondblclick = () => set(p.def);
    card.knobs.set(p.id, (v, text) => {
      if (turning) return paint(p.v, text);
      inp.value = v;
      paint(v, text);
    });
    return box;
  }
}

ModMelo.register({ run, settings });
})();
