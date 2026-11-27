# SIEGE – Herní design dokument (gameplay)

> Tento dokument popisuje **co hra je a jak se v ní hraje**. Záměrně neřeší technickou realizaci (engine, síť, architektura). Technický plán a implementaci dělá navazující AI na základě tohoto dokumentu. Tam, kde dokument říká „výchozí hodnota“, jde o doporučený start pro ladění balancu, ne o pevný údaj.

---

## 1. Shrnutí

**SIEGE** je realtime online hra pro 2 hráče (nebo hráče a bota) o obléhání hradu. Jeden hráč **útočí** a snaží se zničit jádro hradu, druhý **brání** a snaží se vydržet. Zápas se hraje na kola, role se po každém kole střídají.

- Žánr: asymetrická taktická akce s RTS prvky
- Platforma: **pouze PC** (myš + klávesnice)
- Režimy: online 1v1 (matchmaking, privátní místnost) a hra proti botovi (3 obtížnosti)
- Pohled: **top-down velitelský pohled** (RTS styl), z něhož lze kdykoli **přepnout do hrdiny v pohledu z první osoby**
- Styl: vážný středověk s prvky fantasy
- Inspirace ovládáním a pocitem z bitvy: **Totally Accurate Battle Simulator (TABS)** – jednotky se fyzikálně potácejí, padají, narážejí do sebe, hráč rozmisťuje armádu a sleduje chaos bitvy. SIEGE si z TABS bere pocit „živé, trochu chaotické bitvy“ a jednoduché zadávání rozkazů, ale na rozdíl od TABS má hráč během boje stále vliv (zlato, velení, hrdina).

---

## 2. Pilíře designu

1. **Asymetrie, která je zábavná na obou stranách.** Útok a obrana se hrají odlišně, ale žádná strana nesmí být „ta horší“. Cíl: přibližně 50 % výher na každé straně.
2. **Dvě vrstvy hraní.** Velitel (strategie, rozmisťování, ekonomika) a hrdina (přímá akce z první osoby). Hráč neustále volí, kde je jeho pozornost nejužitečnější.
3. **Krátká, intenzivní kola.** Kolo 3–5 minut, žádné prázdné čekání. Každá minuta musí přinášet rozhodnutí nebo akci.
4. **Čitelný chaos.** Bitva je velká a divoká, ale hráč vždy rozumí, proč vyhrává nebo prohrává.
5. **Hrad je hlavní hrdina.** Hradby, brány a věže mají reálnou váhu: dají se bourat, opravovat, obcházet a prolézat.

---

## 3. Struktura zápasu

### 3.1 Role a střídání
- Každý zápas se hraje na kola. V každém kole je jeden hráč **útočník** a druhý **obránce**.
- Role se střídají: **kolo 1:** hráč A útočí, B brání. **kolo 2:** B útočí, A brání. **kolo 3:** jako v kole 1 (A útočí). **kolo 4:** jako v kole 2 (B útočí). **kolo 5:** jako v kole 1 (A útočí).
- Kdo je v prvním kole útočník, určí los (v privátní místnosti může tvůrce místnosti zvolit).

### 3.2 Body a konec zápasu
- Za vyhrané kolo dostane hráč **1 bod**.
- **Zápas vyhrává hráč, který vede o 2 body.** Zápas končí ihned, jakmile je tento rozdíl dosažen (např. 2:0 po druhém kole).
- **Maximum je 5 kol.** Pokud po pátém kole nikdo nevede o 2 body (výsledek 3:2), vyhrává hráč s více body.
- Pokud jsou po kole 5 body stejné (nemůže nastat při 5 kolech), platí rozhodnutí podle celkově způsobené škody na jádru.
- Délka zápasu: nejkratší zápas (2:0) trvá cca 6–10 minut, nejdelší (5 kol) cca 20–25 minut.

### 3.3 Výhra kola
- **Útočník vyhrává kolo**, pokud zničí **jádro hradu** (viz sekce 12).
- **Obránce vyhrává kolo**, pokud jádro přežije do konce času (nebo prodloužení).

### 3.4 Časování jednoho kola (výchozí hodnoty)
| Fáze | Trvání | Poznámka |
|---|---|---|
| Výběr hrdiny a příprava | 40–50 s | probíhá souběžně pro oba hráče |
| Boj | 3 minuty | realtime |
| Prodloužení | +30 s | nastává, pokud má jádro v čase 0:00 méně než 25 % životů |
| Závěr kola | 5–8 s | zobrazení výsledku, statistika kola, příprava dalšího |

Celé kolo: cca 3,5–5 minut.

---

## 4. Průběh kola

### 4.1 Výběr hrdiny
Oba hráči tajně vyberou jednu ze 4 hrdinských tříd. Výběr se odhalí až na začátku boje. Hrdinu lze měnit mezi koly.

### 4.2 Příprava (velitelský pohled)
- **Obránce:** rozmisťuje stavby (věže, zdi, brány, pasti) a stráže v povolených stavebních zónách hradu za svůj počáteční rozpočet.
- **Útočník:** skládá **vlny** (kolik jakých jednotek a které trasy použijí), vybírá obléhací stroje a fantasy schopnosti ze svého rozpočtu. Rozmístění startovních sil probíhá na jeho okraji mapy.
- Přípravu lze předčasně potvrdit tlačítkem „Připraven“. Pokud jsou připraveni oba hráči, boj začne dříve.

### 4.3 Boj (realtime)
- Útočník během boje **odesílá další vlny** z přísunu zlata (viz ekonomika).
- Obránce **opravuje**, **dokupuje stráže**, staví nové pasti a podobně.
- Oba hráči mohou kdykoli **vstoupit do hrdiny** a bojovat z první osoby.
- Boj končí zničením jádra, nebo uplynutím času.

### 4.4 Prodloužení
Pokud má jádro po uplynutí času méně než 25 % životů, prodlouží se boj o 30 sekund. Během prodloužení **nelze stavět nové věže a zdi** (aby obránce nemohl v panice vše přestavět), ale lze opravovat a přivolávat stráže.

---

## 5. Pohledy a ovládání

### 5.1 Velitelský režim (top-down, RTS styl)
Hlavní režim hráče. Kamera se pohybuje nad bojištěm a dá se přibližovat a oddalovat.

- **Výběr jednotek:** klik, výběr rámečkem, skupiny na číslech (Ctrl+číslo přiřadí, číslo vybere).
- **Rozkazy:** pravé tlačítko myši = pohyb/útok na cíl; značky tras (viz útočník).
- **Stavba (obránce):** výběr stavby z panelu, náhled, kliknutím postavit. Stavby lze přesouvat jen v přípravě.
- **Zadání vln (útočník):** z panelu jednotek sestavit vlnu, vybrat trasu, odeslat.
- **Zlato a stav:** horní lišta (zlato, příjem, životy jádra, čas).
- **Rychlý přístup:** klávesy pro přepnutí na hrdinu, na jádro, na poslední útočenou oblast.

### 5.2 Režim hrdiny (první osoba)
Hráč se klávesou přepne do těla svého hrdiny a vidí svět jeho očima.

- **Pohyb:** WASD, skok, sprint, úhyb.
- **Útok:** levé tlačítko myši (základní útok), pravé tlačítko (blok / zaměření – podle třídy).
- **Schopnosti:** klávesy Q, E, R (R = ultimátní schopnost) a Shift (úhyb/sprint).
- **Rychlé rozkazy ve hrdinském režimu:** kolečko příkazů (např. „všichni útok na bránu“, „ústup“, „stráže do jádra“) a rychlý nákup/výzva posil kolečkem. Plné velení vyžaduje návrat do velitelského pohledu.
- **Zpět do velitelského režimu:** stejná klávesa jako pro vstup (po krátkém zpoždění 1,5 s).

### 5.3 Pravidla přepínání
- Přepnutí do hrdiny a zpět nemá žádné náklady, ale má **krátký cooldown 3 s**, aby hráč nemohl okamžitě přeskakovat.
- Když hráč **není** v těle hrdiny, hrdinu ovládá **AI**: drží pozici nebo následuje poslední rozkaz. AI hrdina je slabší (nižší poškození, bez použití ultimátní schopnosti).
- Když je hráč v těle hrdiny, **armáda pokračuje podle posledního rozkazu**. Nové rozkazy lze zadat jen kolečkem rozkazů.
- Je-li hrdina mrtev, hráč je nucen zůstat ve velitelském režimu do respawnu.
- **Motivace:** hrdina je výrazně silnější, když ho hráč ovládá sám (plné schopnosti, přesné míření, bonus k poškození). Pohled z první osoby ale **omezuje výhled** (užší dohled, nevidíš celé bojiště). Hráč tedy musí volit, kdy riskovat ztrátu přehledu kvůli síle hrdiny.

### 5.4 Pocit bitvy (inspirace TABS)
- Jednotky mají **fyzikální reakce**: při zásahu se zapotácejí, padnou, jsou odhozeny výbuchem nebo ranou beranidla.
- Bitva má vizuální srozumitelnost (barevné rozlišení stran, jasné ukazatele životů u důležitých jednotek).
- Střet armád působí organicky, ne jako řady stojících panáků. Hradby se rozpadají na kusy podle poškození.
- Poznámka k tónu: styl TABS je komediální. SIEGE zůstává vážný středověk s fantasy, takže si bere **pohyb a fyziku**, ne parodii.

---

## 6. Ekonomika

Zlato je jediný zdroj. Každá strana má jinak vyvážené příjmy.

### 6.1 Počáteční rozpočet (výchozí hodnoty)
- **Obránce:** vyšší startovní rozpočet na stavbu (např. 1200).
- **Útočník:** nižší startovní rozpočet (např. 800), ale s rychlejším příjmem v boji.

### 6.2 Příjem v boji
- **Pasivní příjem:** obránce stálý a nízký; útočník vyšší (kompenzace za nevýhodu)
- **Za zabité jednotky:** malý bonus za každého zabitého nepřítele (větší za hrdinu).
- **Útočník navíc:** bonus za zničené části hradu (zeď, věž, brána).
- **Obránce navíc:** bonus za každou odrazenou vlnu.

### 6.3 Výdaje
- **Útočník:** nákup jednotek do vln, obléhacích strojů, aktivace fantasy schopností.
- **Obránce:** stavby, stráže, opravy (oprava stojí zlomek ceny staveb), nové pasti.

### 6.4 Pravidla
- Zlato se **nepřenáší** mezi koly; každé kolo začíná nový rozpočet.
- Hráč vždy vidí zlato soupeře jen orientačně (útočník vidí, že obránce utratil většinu rozpočtu, nikoli přesné číslo).

---

## 7. Obránce

### 7.1 Stavební zóny
Obránce smí stavět jen v předem určených zónách hradu: vnější hradba, předbraní prostor, nádvoří, okolí jádra. Zóny jsou dány mapou.

### 7.2 Stavby
| Typ | Příklady | Poznámka |
|---|---|---|
| **Věže** | Střelecká věž, Balista, Magická věž (fantasy) | automaticky střílejí; balista silná na stroje, magická věž zpomaluje/oslabuje |
| **Pasti** | Bodáky, hořící olej, ledová runa, padací dveře | levné, skryté, aktivují se při přechodu |
| **Zdi a brány** | Dřevěná zeď, kamenná zeď, brána, vylepšení | mají životy, dají se **zbořit**, obránce je opravuje |
| **Stráže** | Pěšák (meč+štít), Střelec (kuše), Kněz (léčí) | pohyblivé jednotky, drží pozice nebo bojují |
| **Kasárna / posily** | Brána posil | v boji přivolává posily s cooldownem |

### 7.3 Role hrdiny v obraně
Hrdina obránce brání klíčové body, vybírá slabá místa a loví vetřelce. Různé třídy mají různé role (viz sekce 9).

### 7.4 Rychlé opravy a reakce
V boji může obránce:
- opravit poškozenou zeď nebo věž (za zlato, trvá krátkou dobu),
- postavit novou past nebo dokoupit stráž, když vidí, kam útočník míří,
- přesunout stráže (ne stavby) během boje.

---

## 8. Útočník

### 8.1 Typy jednotek a prostředků
| Kategorie | Jednotky | Role |
|---|---|---|
| **Pěchota** | Šermíř, Štítonoš, Lučištník, Nosič žebříku | základní masa; štítonoš kryje, žebřík umožní lézt přes hradby |
| **Obléhání** | Beranidlo, Katapult, Obléhací věž | ničí brány a zdi; drahé a pomalé |
| **Tajný průnik** | Sapér (tunel), Ostřelovač (z lesa) | tunel vede pod hradbami do hradu; obránce ho může odhalit |
| **Fantasy schopnosti** | Ohnivý déšť, Zmrazení hradby, Povolání trolla | silné, drahé, s dlouhým cooldownem |

### 8.2 Zadávání vln a tras
Každá vlna dostane **trasu** (cestu k hradu) a **cíl** (co má ničit nebo obsadit), a pak jde sama bez dalšího micromanagementu.

Trasy na mapě verze 1:
1. **Hlavní brána** – frontální útok, silně hlídaný.
2. **Západní hradba (žebříky)** – slabší hradba, vyžaduje žebříky.
3. **Tajný tunel** – pomalý, ale skrytý průnik pod hradbami do sklepení u jádra.

### 8.3 Průběh útoku
- Vlny odesílá útočník průběžně podle zlata.
- Každá vlna má cooldown odeslání, aby nešlo spamovat.
- Útočník může zrušit nebo přesměrovat vlnu, ale s malým zpožděním a ztrátou času.

### 8.4 Taktické možnosti
- Odlákat obránce falešným útokem na jedné trase, zatímco hlavní síla jde jinudy.
- Zbořit bránu beranidlem a vtrhnout masou.
- Poslat sapéra tunelem k jádru a doufat, že ho obránce neodhalí.
- Použít hrdinu ke zneškodnění klíčové věže a otevřít cestu.

---

## 9. Hrdinové (4 třídy)

Každá třída má **základní útok**, **3 schopnosti** (Q, E, R-ultimátní) a **jinou roli v útoku a v obraně**. Hráč třídu vybírá před každým kolem.

### 9.1 Rytíř (tank)
- **Charakter:** hodně životů, těžká zbroj, blízký boj, pomalý.
- **Základní útok:** sekání mečem; pravé tlačítko = zvednutý štít (blok).
- **Q – Úder štítem:** odhodí a omráčí nepřátele před sebou.
- **E – Bojový pokřik:** posílí okolní spojence (rychlost a poškození).
- **R – Výpad:** rozběhne se vpřed, zraní vše v cestě a výrazně poškodí bránu/zeď.
- **V útoku:** láme brány, drží linii a vede vlnu.
- **V obraně:** brání bránu a chokepointy.

### 9.2 Lučištník
- **Charakter:** rychlý, dálkový, málo životů, vysoké poškození.
- **Základní útok:** střelba z luku (nabíjecí výstřel).
- **Q – Salva šípů:** rychlá série šípů do cíle.
- **E – Ohnivý šíp:** zapálí cíl; silný proti dřevěným stavbám a strojům.
- **R – Déšť šípů:** velká oblast ostřelování po krátké době.
- **V útoku:** střílí obránce z dálky, vyřazuje střelce a věže.
- **V obraně:** střílí z hradeb na vlny.

### 9.3 Mág
- **Charakter:** plošné kouzlo, podpora, křehký.
- **Základní útok:** magický projektil.
- **Q – Ohnivá koule:** výbuch s poškozením v ploše.
- **E – Ledový ráz:** zpomalí a zmrazí nepřátele v oblasti.
- **R – Meteor:** velký zpožděný zásah, ničí stavby i jednotky.
- **V útoku:** ničí skupiny obránců a pomáhá vlnám prorazit.
- **V obraně:** zpomaluje nepřátele, podporuje věže a drží úzká místa.

### 9.4 Zloděj (špión)
- **Charakter:** nenápadný, rychlý, mobilní, křehký.
- **Základní útok:** dýka; silný útok zezadu.
- **Q – Zneškodnění pasti:** odhalí a vypne pasti v dosahu.
- **E – Sabotáž:** dočasně vyřadí věž nebo bránu.
- **R – Kouřová bomba / nálož:** zneviditelní se; u jádra lze položit výbušnou nálož, která způsobí vysoké poškození.
- **V útoku:** tiché proniknutí, vypínání pastí, sabotáž věží, nálož u jádra.
- **V obraně:** skrytě pokládá další pasti a loví vetřelce v týlu.

### 9.5 Smrt a respawn
- Hrdina padne při vyčerpání životů.
- **Respawn za 10–20 s** (výchozí hodnota); čas se v průběhu kola prodlužuje (např. +2 s za každou smrt).
- Během respawnu je hráč ve velitelském režimu.
- Útočník se obnovuje u svého okraje mapy; obránce v hradu (u jádra).

---

## 10. Viditelnost (fog of war)

- **Vnější hradby a věže** jsou vidět vždy (nelze je skrýt).
- **Pasti a stráže uvnitř hradu** jsou útočníkovi skryté, dokud nevstoupí do dosahu nebo je neodhalí hrdina (zejména Zloděj) či průzkum.
- **Obránce vidí** své okolí a dohled z věží. Přicházející vlnu vidí jako **prapor asi 5 s předem**, aby měl čas reagovat.
- **Útočník vidí** své jednotky a jejich okolí; průzkum na kopcích i v lese mu dává základní přehled.
- Ve **hrdinském režimu** je dohled užší než ve velitelském (viz 5.3).
- Tunely jsou skryté; obránce je odhalí věží s „odposlechem“ nebo hrdinou (Zloděj, Mág) v blízkosti.

---

## 11. Mapa (verze 1)

### 11.1 Hrad Černého lesa
Jedna mapa pro verzi 1.

- **Prostředí:** temný les kolem hradu, kopce, hradní příkop, kamenný hrad s vnějším a vnitřním opevněním.
- **Útočník startuje** na okraji lesa (východní strana mapy, daleko od hradu).
- **Hrad (obránce)** má:
  - **vnější hradbu** s hlavní bránou a se zdí na západě,
  - **nádvoří** (vnitřní prostor),
  - **vnitřní pevnost** s jádrem (Srdce hradu),
  - **sklepení** u pevnosti, kam ústí tunel.
- **Trasy útoku:** hlavní brána (východ), západní hradba (žebříky), tajný tunel (jih, z lesa do sklepení).
- **Stavební zóny obránce:** vnější hradba, předbraní prostor, nádvoří, okolí jádra.
- **Zvláštnosti:** les poskytuje krytí, kopec poskytuje přehled útočníkovi, příkop zpomaluje jednotky bez mostu/žebříku.

### 11.2 Jádro hradu (Srdce hradu)
- Magický krystal v pevnosti. Má vysoké životy, které se **samy neobnovují**, ale obránce je smí opravovat za zlato.
- Zničením jádra útočník vyhrává kolo.

### 11.3 Další mapy (po verzi 1)
Horská pevnost, ostrovní hrad na útesu, bažinový hrad. Každá mapa má vlastní trasy, stavební zóny a speciální prvky.

---

## 12. Bot

- Bot hraje **obě role** (útok i obranu).
- **3 obtížnosti:**
  - **Lehký:** pomalé reakce, předvídatelné vlny, jednoduchá obrana, hrdina využívá jen základní schopnosti.
  - **Střední:** používá více tras, reaguje na pasti, rozumně využívá hrdinu.
  - **Těžký:** kombinuje trasy, používá ultimátní schopnosti, opravuje a přestavuje, využívá tunel. Nevidí skryté věci (žádné podvádění s viditelností).
- Hra s botem se nabízí **automaticky po 30 s hledání soupeře**. Hráč může nabídku odmítnout a čekat dál.
- Bot lze zvolit i ručně v menu.
- Zápasy s botem se **nezapočítávají do ELO**, ale do statistik a do postupu odemykání (s nižším ziskem zkušeností).

---

## 13. Online režimy

### 13.1 Rychlý zápas (matchmaking)
- Hledání soupeře s podobným ELO.
- Po 30 s bez nalezení se nabídne hra proti botovi.

### 13.2 Privátní místnost
- Hráč vytvoří místnost a dostane **kód**, který pošle kamarádovi.
- Tvůrce nastaví, kdo začíná jako útočník (nebo los).
- Zápasy v privátní místnosti nejsou hodnocené.

### 13.3 Odpojení a vzdání se
- Při výpadku spojení má hráč **30 s na návrat**; hra mezitím pokračuje (jeho strana zůstává v AI režimu/autopilotu).
- Pokud se nevrátí, zápas prohrává.
- Hráč se může **vzdát kola** nebo celého zápasu (po jednom kole potvrzení).

---

## 14. Progrese a odemykání

### 14.1 ELO a žebříček
- Hodnocený matchmaking mění **ELO**.
- **Žebříček** (celkový a sezónní) zobrazuje nejlepší hráče.
- Ligy/hodnosti podle ELO (Železo, Bronz, Stříbro, Zlato, Diamant, Mistr – názvy jsou orientační).

### 14.2 Statistiky
Každý hráč má profil: výhry/prohry jako útočník a obránce, nejoblíbenější hrdina, průměrná škoda na jádru, nejrychlejší zničení jádra, nejdelší obrana atd.

### 14.3 Odemykatelný obsah (pouze kosmetika, žádné výhody ve hře)
- **Skiny hrdinů** (4 třídy × více vzhledů)
- **Prapory a barvy armády**
- **Vzhled hradeb a věží** (textury)
- **Vítězné animace a efekty** (při zničení jádra, při obraně)
- **Titulky a emblémy** v profilu
- Odemyká se **zkušenostmi (XP)** za zápasy, výzvami a odměnami za ligy.

---

## 15. Rovnováha (balance)

- Cíl: **~50 % výher** pro útočníka i pro obránce.
- Útok kompenzuje nevýhodu vyšším příjmem zlata, silnějším hrdinou a tunelem.
- Obrana kompenzuje nevýhodu vyšším rozpočtem, skrytými pastmi a znalostí hradu.
- Prodloužení pomáhá zabránit „časovému“ vítězství obránce, když je jádro téměř zničené.
- Každá hrdinská třída musí mít použití v útoku i obraně a žádná nesmí být vždy nejlepší volbou.
- Po zveřejnění sbírat data (míra výher podle role, třídy hrdiny, trasy) a ladit hodnoty.

---

## 16. Vizuální a zvukový styl

- **Vizuál:** vážný středověk (kámen, dřevo, ocel) s fantasy prvky (magické krystaly, runy, troll, ohnivé kouzlo). Tmavší, atmosférická paleta (les, mlha, pochodně).
- **Čitelnost:** strany jasně barevně odlišeny (např. modrá a červená), důležité objekty (jádro, brány, věže) zvýrazněny.
- **Fyzika:** rozpadající se zdi, padající jednotky, výbuchy (viz inspirace TABS).
- **Zvuk:** hudba graduje podle fáze kola (klidná příprava, dramatický boj, napjaté prodloužení). Zřetelné zvuky úderů, bourání, kouzel; hlasové zvolání jednotek.
- **Zpětná vazba:** jasné upozornění „vlna přichází“, „hradba padá“, „jádro pod 25 %“.

---

## 17. Rozhraní a obrazovky

1. **Hlavní menu:** Rychlý zápas, Privátní místnost, Proti botovi, Profil/Žebříček, Obchod odměn/Odemykání, Nastavení.
2. **Hledání soupeře:** časovač hledání, po 30 s tlačítko „Hrát proti botovi“.
3. **Výběr hrdiny:** 4 třídy, popis schopností, pohled na vzhled (skin).
4. **Příprava:** velitelský pohled, panel staveb/jednotek, rozpočet, časovač, tlačítko „Připraven“.
5. **Boj:** velitelský pohled nebo hrdinský pohled; HUD (zlato, životy jádra, čas, cooldowny).
6. **Konec kola:** výsledek, bod, statistika kola, další kolo (informace o roli).
7. **Konec zápasu:** výsledek, změna ELO, XP, odemčené odměny, „Odveta“.
8. **Profil a žebříček.**
9. **Nastavení:** ovládání (přemapování kláves), grafika, zvuk.

---

## 18. Tutoriál a nové hráče

- Krátký **tutoriál** (2 kola proti jednoduchému botovi): jedno kolo v útoku, jedno v obraně.
- Vysvětluje velitelský režim, vstup do hrdiny, vlny a trasy, stavění obrany a ekonomiku.
- Dostupný z menu kdykoli znovu.

---

## 19. Rozhodnutí a předpoklady (pro navazující AI)

Tyto body vznikly z rozhovoru a z mých vlastních rozhodnutí; navazující AI je smí upřesnit, ale ne změnit jejich smysl.

1. **Bodování:** jedno kolo = 1 bod, vyhrává ten, kdo vede o 2 body, maximum 5 kol; po 5. kole rozhoduje vyšší skóre.
2. **Role:** kolo 1, 3, 5 útočí hráč A; kola 2, 4 útočí hráč B (3. kolo má stejné role jako 1.).
3. **Pohled:** top-down velitelský + první osoba za hrdinu (tato kombinace nahrazuje původně zvažovaný izometrický 3D pohled).
4. **Tón:** vážný středověk s fantasy. Z TABS se přebírá fyzikální pocit bitvy a styl rozmisťování, nikoli komediální tón.
5. **Viditelnost:** hradby viditelné, pasti a stráže skryté, prapory vln 5 s předem.
6. **Čísla (rozpočty, časy, cooldowny):** výchozí hodnoty, určené k ladění po testech.
7. **Rozsah:** vše výše popsané je určeno pro verzi 1; implementační pořadí a technickou proveditelnost určí navazující AI.
