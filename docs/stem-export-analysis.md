# Export po nástrojích (stems): analýza

Stav (2026-12-12): hotové kroky 1–4 z „Pořadí prací“: adaptéry enginů, handlery MOD, XM, IT a
S3M, plánovač, testy, UI s ukládáním do složky / ZIPu a zrušením. Další formáty zatím ne. Viz „Stav
implementace“ na konci.

## Co se chce

Pro každý nástroj (u MOD sampl) modulu:

- `<song>_<II>_chan-<C>.<ext>`: nástroj II jen v kanálu C, jeden soubor za každý kanál, kde se nástroj použije,
- `<song>_<II>_all.<ext>`: nástroj II ve všech kanálech dohromady (když hraje jen v jednom kanálu, je to jediný soubor),
- `<song>_full.<ext>`: celý mix.

Na nástroj tedy vyjde 1 až kanály+1 souborů. Musí to umět **každý engine** (libopenmpt, pt2-clone, libxmp,
libmikmod), protože každý zní jinak, a stejně tak **enginy přidané později**.

## Jak to dělají jiní

### MODgor the STEMifinator (AmigaRemix.com): příklad `4-mats.madness`

Rozebral jsem přiložený výstup:

- `4-mats.madness_inst-XX.mod` má **stejnou velikost i bajty** jako originál, liší se jen PCM data samplů:
  všechny samply kromě XX jsou vynulované. Hlavičky samplů (délka, smyčka, hlasitost, finetune), pořadí
  a patterny zůstávají beze změny.
- Rendery dělá **XMP** a kanály izoluje ztlumením kanálu v enginu.
- Které kanály nástroj používá, se zjišťuje z patternů: číslo samplu v buňce, jen v pozicích, které píseň
  opravdu hraje (pořadí do délky písně). Můj průchod patternů dal přesně ty soubory, které v archivu jsou:
  sampl 01 hraje v kanálech 0, 1, 2 (3 soubory + `_all`), sampl 04 jen v kanálu 3 (jen `_all`),
  sampl 07 nikde (nic).
- 16 samplů → 37 souborů po kanálech + 15 `_all` + `_full` = **53 renderů** na 4kanálový modul.

### emoon/stemgen

Upravený soubor modulu nedělá. Izoluje **za běhu přes API přehrávače**: libopenmpt
`set_instrument_mute_status` + `set_channel_mute_status`, pro Amiga formáty nuade
`nuade_mute_instrument` + `nuade_mute_voice`. Kanály nezjišťuje, renderuje všechny dvojice nástroj × kanál
a tiché výsledky zahodí. Funguje tedy jen s enginy, které umí ztlumit nástroj.

### Co z toho plyne pro ModMelo

Tvůj předpoklad sedí: **nejdřív upravený modul, pak export**. Je to jediná cesta nezávislá na enginu.
Z našich čtyř enginů umí ztlumit nástroj jen libopenmpt. pt2-clone, libxmp ani libmikmod to neumí, ale
**ztlumit kanál umí všechny** (`muted` v `tracker-render.worker.js`: libopenmpt interactive, `pt2_mute`,
`trk_mute`). Takže:

- **izolace nástroje = úprava souboru** (dělá ji formát, ne engine),
- **izolace kanálu = ztlumení kanálu v enginu** (to už umí všechny enginy a má to umět každý další).

Engine pak dostane obyčejný modul, jen s tichými samply. Nepotřebuje o stems nic vědět.

## Návrh architektury

Tři nezávislé vrstvy. Nový engine se dotkne jen třetí, nový formát jen druhé.

```
1. Plánovač (formátově i enginově nezávislý)
     → seznam renderů: { file name, bytes (modul), muted channels }
2. Formátový handler (MOD, XM, S3M, IT …)
     → nástroje, mapa použití nástroj → kanály, isolate(bytes, nástroj) → nové bajty
3. Engine adaptér v tracker-render.worker.js (openmpt, pt2, xmp, mikmod, budoucí)
     → open(bytes) / mute(ch) / render / duration / close
```

### 1. Formátové handlery (`src/renderer/stems/<format>.js`)

Jeden soubor na formát, stejné rozhraní:

```js
export default {
  id: 'mod',
  detect(bytes, ext) -> boolean,
  instruments(bytes) -> [{ index, name }],              // index jako v patternech (1…)
  usage(bytes) -> Map<index, Set<channel>>,             // jen hrané pozice písně
  isolate(bytes, index) -> Uint8Array                    // vše kromě nástroje index ztišené
};
```

Způsob ztišení podle formátu. Pravidlo: **neměnit délky, smyčky ani patterny**, jen to, co určuje hlasitost
dat. Pak se modul chová stejně (noty, efekty, ořezávání not) a jen nezní.

| Formát | Jednotka „nástroj“ | Jak ztišit ostatní | Pozor na |
|---|---|---|---|
| MOD (M.K., FLTn, xCHN, NST 15 samplů) | sampl | vynulovat PCM (signed 8bit, ticho = 0) | přesně jako MODgor, lze porovnat bajt po bajtu |
| XM | nástroj (víc samplů) | vynulovat delta data všech samplů ostatních nástrojů (nulové delty = ticho) | 8/16bit, nota bez čísla nástroje pokračuje s posledním v kanálu |
| S3M | sampl / AdLib nástroj | PCM: ticho podle znaménka souboru (`ffi` 1 = signed → 0, 2 = unsigned → 0x80 / 0x8000); AdLib: operátory na max. útlum (TL = 63) | hlasitost v hlavičce nestačí, patterny ji přepíšou |
| IT | nástroj (instrument mode) nebo sampl (sample mode) | instrument mode: globální hlasitost nástroje = 0; sample mode: globální hlasitost samplu = 0 (komprimované IT2.14/2.15 samply nejdou vynulovat bajtově) | sdílené samply mezi nástroji (proto globální hlasitost, ne data); ověřit, že ji respektují všechny enginy |
| ostatní (669, MTM, STM, ULT, FAR, MED, OKT, PTM, DBM, GDM, AMF, PSM, IMF, MDL, UMX…) | podle formátu | doplňovat postupně | UMX je obal (uvnitř IT/S3M/XM/MOD) |
| ProWizard formáty jen pro libxmp (`prorunner`) | — | nepodporováno (xmp je převádí interně) | — |

Formát bez handleru: export po nástrojích se nenabídne. Volitelný nouzový režim: s libopenmpt přes
`set_instrument_mute_status` (položka 12 rozhraní interactive, vedle dnešní 10 pro kanály). Zní pak jako
libopenmpt, ne jako vybraný engine, a UI to musí říct.

Mapa použití (`usage`) se počítá v handleru, ne v enginu: jde podle hraných pozic a sleduje „poslední
nástroj v kanálu“ (nota bez čísla nástroje). Jako pojistka se po renderu zahodí každý tichý výstup
(peak = 0, to už worker hlásí).

### 2. Plánovač (`src/renderer/stems/plan.js`)

```
plan(handler, bytes, channels) →
  full:                 { name: '_full',          bytes,                   muted: [] }
  pro každý použitý nástroj II:
    isolated = handler.isolate(bytes, II)
    když kanálů > 1:    { name: `_${II}_chan-${C}`, bytes: isolated, muted: všechny kromě C }
                        { name: `_${II}_all`,       bytes: isolated, muted: [] }
```

- Kanály ztlumené v pattern view se vynechají, stejně jako dnes.
- Pojmenování podle MODgoru: hex číslo nástroje, kanál od 0. Volitelně přidat jméno samplu.
- Volitelně uložit i upravené moduly `_inst-XX.<ext>` a `_original.<ext>`, jako MODgor.

### 3. Kontrakt enginu (pro dnešní i budoucí enginy)

`tracker-render.worker.js` má dnes tři ručně psané cesty (`render`, `renderPt2`, `renderTrk`). Návrh je
sjednotit je do tabulky adaptérů:

```js
const ENGINES = {
  openmpt: { open(bytes, rate, opts, stereo) -> session },
  pt2:     { open(...) -> session },
  xmp:     trkAdapter(createXmp),
  mikmod:  trkAdapter(createMikmod),
};
// session: { channels, duration, mute(ch, on), render(L, R, frames) -> frames (0 = konec), close() }
```

**Co musí nový engine umět, aby měl stems:**

1. otevřít modul z bajtů (ne ze souboru) na zadané frekvenci,
2. renderovat float stereo **bez opakování** až do konce písně,
3. **ztlumit kanál** před renderem (bez toho jen `_full` a `_all`, ne `_chan-C`),
4. použít stejné volby jako při přehrávání (stereo, interpolace, model Amigy…), aby stems zněly jako přehrávač.

Instrument mute engine umět nemusí. Když WebAssembly engine vystaví stejné `trk_*` rozhraní jako libxmp a
libmikmod (`native/engines/trk/trk_common.h`), stačí ho přidat do `TRK_FACTORIES` a do `MOD_ENGINES` a stems
fungují bez dalšího kódu. Schopnosti se dají odvodit automaticky: `mute` existuje → stems po kanálech.

## Výstup a UI

- Export ▾ → Výstup: **Mix / Po kanálech** (hotové) **/ Po nástrojích** (nové). U nástrojů zaškrtávátka
  „i po kanálech“ a „přiložit upravené moduly“.
- Před uložením ukázat počet souborů a odhad doby („53 souborů, asi 40 s“).
- Když formát nemá handler nebo engine neumí ztlumit kanál, volba je zašedlá s vysvětlením.
- **Ukládat do složky** `<song>/…`, ne vedle sebe:
  - desktop: výběr složky (`plugin-dialog` `open({ directory: true })`), uvnitř podsložka podle písně,
  - web: jeden ZIP (jednoduchý zapisovač bez komprese, ~60 řádků; 50 samostatných stahování je nepoužitelných),
  - Android: export dnes nemá, zatím ne.
- Průběh: „nástroj 05/15 · kanál 2 · 38 %“ a tlačítko **Zrušit**. Dnešní export zrušit nejde, u 50 renderů
  je to potřeba.
- Všechny soubory musí mít **stejnou délku od nuly** (žádné ořezávání ticha), aby v DAW seděly na sebe.
  Hlasitosti se nenormalizují, aby se stems sečetly na mix.

## Náklady

- Renderů = 1 + Σ přes použité nástroje (kanálů nástroje, je-li > 1, + 1). U 4-mats.madness 53.
- Render 5minutového 4kanálového MODu trvá řádově 1,5–3 s na worker (při testu exportu po kanálech jelo
  5 renderů Space Debris na 22 kHz za 6 s, na 48 kHz bude víc) a paralelně jedou až 4 workery: ~30–60 s. 32kanálový IT s 60 nástroji dá stovky renderů, tedy minuty.
- Paměť: modul se kopíruje na každý render (stovky kB), zakódované soubory se zapisují hned, jak jsou hotové.

## Ověření

1. **Shoda s MODgorem:** náš `isolate` pro `4-mats.madness_original.mod` musí dát bajtově stejné soubory
   jako jejich `_inst-XX.mod` a mapa `usage` stejný seznam souborů. Testovací data jsou v Downloads.
2. **Součet:** pro každý engine Σ `_chan-C` daného nástroje ≈ `_all` a Σ všech `_all` ≈ `_full`.
   U libopenmpt už naměřeno pro kanály: odchylka 2.6e-6. U pt2 ověřit, že výstup neořezává (float, filtry
   Amigy jsou lineární). stemgen hlásí ořezávání u nuade v int16.
3. **Handlery:** po `isolate` znovu načíst. Patterny, pořadí a hlavičky beze změny, ztichlá jsou jen data a
   hlasitosti ostatních nástrojů.
4. **Enginy:** stejný modul přes všechny čtyři enginy. Každý musí projít bodem 2 (mezi sebou se lišit smí).

## Pořadí prací (návrh)

1. Sjednotit enginy v `tracker-render.worker.js` do adaptérů (bez změny chování, test: dnešní export).
2. Handler MOD + plánovač + test shody s MODgorem.
3. UI „Po nástrojích“, ukládání do složky (desktop) a ZIP (web), zrušení exportu.
4. Handlery XM, S3M, IT (v tomto pořadí podle četnosti), každý s testy ztišení a součtu.
5. Další formáty podle potřeby. Nouzový režim přes libopenmpt jen pokud bude chtít.

## Stav implementace

Hotovo:

- `tracker-render.worker.js`: enginy jako adaptéry (`ENGINES`, `trkSession`). Session má
  `{ duration, mute(ch), read(frames), close() }`. Nová zpráva `{ cmd: 'analyze' }` vrací nástroje a jejich
  kanály a render bere `isolate: <číslo nástroje>`.
  Ověřeno: 2 moduly × 4 enginy × (bez ztlumení, ztlumené kanály 1 a 2) dávají **bajtově stejné** soubory
  jako před úpravou (SHA-256).
- `src/renderer/stems/index.js` (registr handlerů, `planStems`) a `src/renderer/stems/mod.js`.
- `scripts/test-stems.mjs <složka z MODgoru>`: pro `4-mats.madness` je všech 16 `_inst-XX.mod`
  **bajtově shodných** s MODgorem a plán dává přesně jejich **53 renderů**.

Naměřeno na `4-mats.madness` (22 kHz, float WAV, `_full` + všechny `_all` + kanály nástrojů 01 a 0B,
23 renderů na engine, 4 workery):

| Engine | Doba | Σ `_all` vs `_full` | Σ `_chan` vs `_all` | Špička `_full` |
|---|---|---|---|---|
| libopenmpt | 6,8 s | 1,2e-5 | 1,1e-6 | 0,96 |
| libmikmod | 2,1 s | 1,9e-7 | 1,5e-8 | 0,83 |
| pt2-clone | 3,5 s | **0,065** | 6,1e-5 | **1,00** |
| libxmp | 1,8 s | **0,0016** | 3,1e-5 | **1,00** |

Všechny výstupy jednoho enginu mají stejnou délku a žádný nebyl tichý.

**Zjištění:** wrappery pt2-clone a libxmp (`pt2_render`, `trk_render` v xmp_engine.c) renderují do
`int16_t` a převádějí na float až potom. Hlasitý mix se proto ořízne na ±1 (u 4-mats se to stává) a
všechno je kvantované na 16 bitů (odchylka 3,1e-5 = 1/32768). Přehrávání ořezává stejně, takže `_full`
odpovídá tomu, co je slyšet. Stopy samotné ořezané nejsou a jejich součet je mix bez ořezu.
Možné zlepšení (zvlášť): u pt2-clone vystavit mix před převodem na int16. libxmp float výstup nemá,
tam by pomohl jen menší zesilovač (`XMP_PLAYER_AMP` / mix) při exportu stems, což ale změní hlasitost.

UI (krok 3): Export ▾ → Výstup **Mix / Po kanálech / Po nástrojích**, u nástrojů „I po kanálech“ a
„Přiložit moduly“, počet souborů předem, tlačítko Export během exportu ruší. Desktop: výběr složky a
v ní nová složka podle písně (`api.exportFolder`, `api.joinPath` v tauri-api.js). Web: jeden ZIP bez
komprese (`stems/zip.js`), s varováním nad 1 GB a pojistkou na 4 GB.
Ověřeno na webu s „4-mat's madness.mod“ z Modlandu (FLAC, libopenmpt): 53 renderů za 21 s, ZIP se
69 soubory, všechny FLACy stejně dlouhé, originál i `_inst-XX.mod` bajtově shodné s MODgorem;
zrušení během renderu nic neuloží. Výběr složky v nativní aplikaci zatím nevyzkoušený.

### XM a IT (krok 4)

- `stems/xm.js`: nástroj vlastní své samply, ztišení = vynulovaná (delta) data samplů ostatních nástrojů
  (i 4bitové ADPCM). Kanály z hlavičky (až 32, z OpenMPT víc). Použití podle not; nota bez čísla nástroje
  hraje poslední nástroj kanálu.
- `stems/it.js`: instrument mode i sample mode, až 64 kanálů (počet podle patternů). Ztišení přednostně
  **tichými daty** (signed 0, unsigned 0x80 / 0x8000), hlasitost 0 (GbV nástroje, u starých nástrojů GvL
  samplu) jen tam, kde data ztišit nejde: komprimované samply IT 2.14/2.15 a samply sdílené s ponechaným
  nástrojem. Důvod: libmikmod volí hlasy pro nové noty podle hlasitosti, takže hlasitost 0 mění, jak zní
  ostatní (zbytek 0,17 proti 0,023 s tichými daty). libopenmpt a libxmp berou obojí.

Součty (8 kHz, float, všechny rendery plánu):

| Modul | Engine | Σ `_all` vs `_full` | Σ `_chan` vs `_all` |
|---|---|---|---|
| radix-unreal_superhero.xm (8 k.) | openmpt / xmp / mikmod | 4e-6 / 2e-4 / 1e-7 | 1e-6 / 3e-5 / 3e-8 |
| thwy-after_test.xm (12 k., OpenMPT) | openmpt / xmp / mikmod | 4e-8 / 2e-4 / 1e-7 | 2e-8 / 6e-5 / 2e-8 |
| trim_-_space_harrier_theme.it (12 k.) | openmpt / xmp / mikmod | 2e-6 / 2e-4 / **0,023** | 2e-8 / 9e-5 / 3e-8 |
| badapple.it (21 k., sample mode) | openmpt / xmp / mikmod | 3e-8 / **0,12** / **0,2** | 2e-8 / 3e-5 / 3e-8 |
| 1_channel_moog.it (komprimované, filtry) | openmpt / xmp / mikmod | **0,03** / 9e-5 / **0,023** | — |

Kde součet nesedí:
- xmp a mikmod u badapple: mix je ořezaný (špička 1,00), stopy ne.
- 1_channel_moog.it v libopenmpt (0,03): opraveno s S3M (viz níž), chyběl nástroj jmenovaný jen
  číslem bez noty. Teď 1,5e-8.
- mikmod u trim a moog: zbytek kolem 2 %, nejspíš odstraňování lupnutí v mixéru, které na začátku noty
  přimíchá konec předchozí noty hlasu. Kanálové stopy sedí přesně.

Opravy enginů při testu:
- **libmikmod** (`native/engines/trk/mikmod_engine.c`): `restart()` jen přetočil na začátek
  (`Player_SetPosition(0)`) a skladba začínala se stavem kanálů z konce dry runu, který měří délku. Teď se
  modul načte znovu z uložené kopie. Tím přestaly nesedět kanálové stopy (0,37 → 3e-8) a platí to i pro
  přehrávání a přetáčení. `src/renderer/engines/mikmod.js` je znovu sestavený.
- **render worker**: render skončí nejpozději 2 s po délce podle enginu a podle libopenmpt (který vidí
  přes smyčky). libmikmod u badapple.it hrál donekonečna (vlastní délka 3600 s) a export spadl na paměť.
  Přirozený konec je u všech enginů a testovaných modulů do 2 s od délky, nic jiného se neořízne.

### S3M (krok 4, pokračování)

- `stems/s3m.js`: PCM samply ztišené tichými daty podle souboru (Ffi 1 signed → 0, Ffi 2 unsigned →
  0x80 / 0x8000), zabalený (DP30 ADPCM) sampl délkou 0. AdLib nástroje: nosná na plný útlum (TL 63),
  modulátor jen u aditivní syntézy. Ve FM se modulátor neslyší, ale jeho zpětná vazba si nese stav do
  další noty kanálu: útlum obou dal 0,16, jen nosné 0,04. Výchozí hlasitost nástroje nepomůže,
  hlasitostní sloupec patternů nastavuje hlasitost kanálu přímo.
- **Použití nástroje v kanálu** (všechny handlery): počítá se i číslo nástroje bez noty. S tónovým
  portamentem mění sampl pod hrající notou (PMCHIP.S3M: nástroj 03 hrál v kanálu 3 jen takhle). Kanál
  navíc stojí jen render, tichý výsledek se neuloží.
- **Čísla kanálů enginu**: libmikmod u S3M a IT čísluje jen kanály, které se v patternech objeví (u S3M
  zapnuté), za sebou (`remap` v jeho loaderech). Handler proto může mít `engineChannels(bytes, engine)` a
  `channelMapper()` v `stems/index.js` převádí: worker ztlumí kanály ze souboru pod čísly enginu, který
  opravdu renderuje (`fileChannels: true`), a export převádí kanály ztlumené v pattern view (ta má čísla
  enginu) na čísla souboru. libopenmpt, libxmp a pt2 drží čísla souboru.
- **libopenmpt a ztlumený kanál S3M**: hraje ho jako Scream Tracker 3, bez efektů kanálu (tempo, skoky),
  takže se změní časování (stopy měly jinou délku, ZAK.S3M 0,35). Adaptér proto u S3M kanál ztlumí
  hlasitostí kanálu 0 (`set_channel_volume`, položka 8 rozhraní interactive), efekty běží dál. Teď 1e-6.
  Pozor: přehrávač (tracker.worklet.js) při ztlumení kanálu v pattern view u S3M pořád používá mute, tam
  se časování mění dál (stávající chování, mimo tuto práci).

Regresní test všech formátů (8 kHz, pt2 22 kHz, float, všechny rendery plánu):

| Modul | openmpt Σall / Σchan | xmp | mikmod |
|---|---|---|---|
| 4-mats.madness.mod | 1e-5 / 2e-6 | 2e-3 / 3e-5 (pt2: 0,065 / 0,043, ořez) | 2e-7 / 6e-8 |
| radix-unreal_superhero.xm | 4e-6 / 1e-6 | 2e-4 / 3e-5 | 1e-7 / 3e-8 |
| thwy-after_test.xm | 4e-8 / 2e-8 | 2e-4 / 6e-5 | 1e-7 / 2e-8 |
| trim_-_space_harrier_theme.it | 2e-6 / 2e-8 | 2e-4 / 9e-5 | 0,023 / 3e-8 |
| badapple.it | 3e-8 / 2e-8 | 0,12 / 3e-5 (ořez) | 0,2 / 3e-8 (ořez) |
| 1_channel_moog.it | 2e-8 / 0 | 9e-5 / 0 | 0,023 / 0 |
| PMCHIP.S3M (mezery v kanálech) | 2e-6 / 2e-8 | 2e-4 / 6e-5 | 1e-7 / 2e-8 |
| ZAK.S3M | 4e-6 / 1e-6 | 9e-5 / 3e-5 | 1e-7 / 3e-8 |
| SATELL.S3M | 5e-8 / 3e-8 | 0,24 / 9e-5 (ořez) | 0,14 / 6e-8 (ořez) |
| aryx.s3m | 2e-6 / 2e-6 | 0,67 / 0,23 (ořez) | 0,25 / 6e-8 (ořez) |
| adlib.s3m (AdLib, 30 nástrojů) | 0,063 / 0,015 | — | — |
| adlibsp.s3m (AdLib) | 0,033 / 0,008 | — | — |

„Ořez“: mix nebo stopa samotná přesáhne ±1 a engine s 16bitovým / ořezaným výstupem ji ořízne
(pt2: nástroj 0E sám má špičku 1,00). AdLib hraje jen libopenmpt; zbytek je stav operátorů OPL, který
si kanál nese mezi notami různých nástrojů. libmikmod: zbytek kolem 2 % u IT.
