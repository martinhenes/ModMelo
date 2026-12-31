'use strict';

/*
  The simple view (settings.uiMode 'simple'), for people new to the player: a Home screen with one
  search over all archives, random songs, the radios and the user's own music, and a menu of five
  screens. Everything technical (patterns, the visualizer, statistics, plugins, the archives one by
  one, the signal path, the player's settings) waits in the advanced view, one switch away at the
  bottom of the menu.

  What only the advanced view has carries the class "adv" in index.html; simple.css hides it.
  New users start in the simple view, those who had ModMelo before stay in the advanced one
  (loadState in renderer.js).
*/

const SIMPLE_VIEWS = ['home', 'now', 'radio', 'playlist', 'settings'];
// Searches to start with: well-known names every larger archive has something of
const SIMPLE_TRY = ['Turrican', 'Commando', 'Monkey Island'];
const SIMPLE_RADIOS = 6;

const simpleMode = {
  get on() {
    return state.settings.uiMode === 'simple';
  },

  // fingers: the phone apps, and the web player on a touch screen
  get touch() {
    return !!api.mobile || matchMedia('(pointer: coarse)').matches;
  },

  // the screen a view is shown as: one the other mode does not have becomes the nearest it has
  view(view) {
    if (!this.on) return view === 'home' ? 'now' : view;
    return SIMPLE_VIEWS.includes(view) || view === 'archives' ? view : 'home';
  },

  // the item of the menu that is lit: a search belongs to Home
  navOf(view) {
    return this.on && view === 'archives' ? 'home' : view;
  },

  title(view) {
    return this.on && view === 'archives' ? 'home.results' : VIEW_TITLES[view];
  },

  set(on) {
    if (on === this.on) return;
    state.settings.uiMode = on ? 'simple' : 'advanced';
    state.settings.simpleOffer = false; // found it without being asked
    // a tab of Settings the simple view does not have
    if (on && $('#settingsTabs .tab.active.adv')) $('#settingsTabs .tab[data-tab="general"]').click();
    applySettings();
    archivesView.toggleScopeMenu(false);
    if (archivesView.list) archivesView.renderList();
    if (archivesView.cur.multi) archivesView.load(); // its results are listed differently
    if (enginePop.open) enginePop.close();
    // the same screen where both have it (of the archives only a search)
    showView(on && state.view === 'archives' && !archivesView.cur.query ? 'home' : state.view);
    this.save();
  },

  // at once: remembered even when the player is closed right away
  save() {
    scheduleSave();
    if (!saveBlocked) api.saveState(stateSnapshot());
  },

  // once, for who had ModMelo before the simple view came; closing it in any way is an answer
  offer() {
    if (!state.settings.simpleOffer || this.on || !this.touch) return;
    $('#simpleDialog').showModal();
  },

  // from applySettings
  apply() {
    const on = this.on;
    document.body.classList.toggle('simple', on);
    // larger text and buttons for fingers (the end of simple.css)
    document.body.classList.toggle('touch', on && this.touch);
    $('#btnUiMode').setAttribute('aria-checked', String(!on));
    $$('#uiModeSeg button').forEach((b) => {
      const mine = (b.dataset.mode === 'simple') === on;
      b.classList.toggle('active', mine);
      b.setAttribute('aria-pressed', String(mine));
    });
  },

  bind() {
    $('#btnUiMode').addEventListener('click', () => this.set(!this.on));
    $$('#uiModeSeg button').forEach((b) => b.addEventListener('click', () => this.set(b.dataset.mode === 'simple')));

    const dlg = $('#simpleDialog');
    $('#simpleNo').addEventListener('click', () => dlg.close());
    $('#simpleYes').addEventListener('click', () => {
      this.set(true);
      showView('home');
      dlg.close();
    });
    dlg.addEventListener('close', () => {
      state.settings.simpleOffer = false;
      this.save();
    });

    $('#homeSearch').addEventListener('submit', (e) => {
      e.preventDefault();
      this.search($('#homeQuery').value);
    });
    $('#homeTry').innerHTML = SIMPLE_TRY.map((q) => `<button type="button" class="chip">${esc(q)}</button>`).join('');
    $('#homeTry').addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (b) this.search(b.textContent);
    });
    $('#homeRandom').addEventListener('click', () => this.random());
    $('#homeMine').addEventListener('click', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      songMenu.render([
        { label: T('btn.files'), run: () => this.add(() => api.openFiles()) },
        { label: T('btn.folder'), run: () => this.add(() => api.openFolder()) }
      ], r.left, r.bottom + 4);
    });
    $('#homeRadios').addEventListener('click', (e) => {
      const b = e.target.closest('[data-radio]');
      if (b) toggleRadioFromList(b.dataset.radio);
    });
  },

  search(q) {
    const text = String(q || '').trim();
    if (!text) {
      $('#homeQuery').focus();
      return;
    }
    $('#homeQuery').value = '';
    archivesView.remember(text);
    archivesView.searchAll(text);
  },

  async random() {
    if (!archivesView.list) await archivesView.show();
    const before = state.currentId;
    await randomMix.make('all');
    if (state.view === 'home' && state.currentId !== before) showView('now');
  },

  // music of the user's own: it plays at once, unless something plays already
  async add(open) {
    const tracks = await open();
    if (!tracks || !tracks.length) return;
    addTracks(tracks, { playFirst: media.paused });
    showView('playlist');
  },

  // the radios on Home: a click plays, another one stops (drawn along with the Radio screen's list)
  renderRadios() {
    const box = $('#homeRadios');
    const pr = playingRadio();
    box.innerHTML = radios.slice(0, SIMPLE_RADIOS).map((r) => {
      const playing = pr && pr.radioId === r.id && !media.paused;
      const inf = radioInfo.get(rkey(r.id, r.channels[0].id));
      const line = inf && inf.ok && inf.now ? songLine(inf.now) : radioTagline(r);
      const logo = r.logo
        ? `<span class="rl-logo" style="background-image:url('${esc(r.logo)}')"></span>`
        : `<span class="rl-logo txt" style="--h:${hashHue(r.id)}">${esc(initials(r.short))}</span>`;
      const tip = `${T(playing ? 'radio.stop' : 'radio.listen')}: ${r.name}`;
      return `<button type="button" class="home-radio${playing ? ' on' : ''}" data-radio="${esc(r.id)}" title="${esc(tip)}" aria-label="${esc(tip)}">
        ${logo}
        <span class="rl-text"><span class="rl-name">${esc(r.short)}</span><span class="rl-line">${esc(line || '')}</span></span>
        <span class="rl-play${playing ? ' on' : ''}"><svg class="f"><use href="#${playing ? 'i-pause' : 'i-play'}"/></svg></span>
      </button>`;
    }).join('');
  }
};
