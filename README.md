# Trade Info

Trade Info pokazuje, co ludzie mówią o aktywach w internecie. Łączy linki z YouTube, TikToka i Instagrama, posty z Bluesky i wiadomości RSS w jedną kartę każdego aktywa. Wklejasz link albo tekst — aplikacja znajduje spółki, ocenia wydźwięk, pokazuje konkretne powody zmiany ceny, inne materiały o aktywie oraz skuteczność twórcy.

## Szybki start

Wymagania: Node.js 20+ (testowane na Node 24) i npm.

```bash
./run.sh
```

Skrypt instaluje zależności (gdy brak `node_modules`), buduje aplikację i startuje produkcję na porcie **3000** (`http://localhost:3000`) — jeden proces obsługuje stronę i API.

Ręcznie:

```bash
npm install
npm run build
npm run start        # port 3000, host 0.0.0.0
npm run typecheck    # tsc --noEmit
```

## Baza danych

Domyślnie (gdy `DATABASE_URL` jest puste) aplikacja używa lokalnego PostgreSQL w WebAssembly (**PGlite**) i zapisuje dane w `.data/pglite`. Dzięki temu projekt startuje bez instalowania bazy i bez Dockera.

W produkcji ustaw `DATABASE_URL` (np. Neon, Supabase, Railway, własny PostgreSQL) — wtedy używany jest `postgres.js` z Drizzle ORM. Schemat (`src/db/schema.ts`): tabele `assets`, `materials` (unikalny indeks `url + asset_symbol`) i `settings`. Tabele tworzone są automatycznie przy pierwszym połączeniu, a katalog aktywów jest seedowany bez nadpisywania istniejących danych.

Katalog: 20 spółek US, 12 GPW, 6 krypto, 5 surowców, 5 indeksów — łącznie **48 pozycji** (specyfikacja podaje „47 pozycji”, ale jej lista sumuje się do 48; wszystkie wymienione aktywa są w katalogu). Dodatkowo ok. 160 spółek i krypto spoza katalogu jest w słowniku rozszerzonym — wykryte aktywa powstają dynamicznie w tabeli `assets` z `kind = 'other'`.

## Zmienne środowiskowe

Skopiuj `.env.example` do `.env` i uzupełnij tylko to, czego potrzebujesz.

| Zmienna | Opis |
| --- | --- |
| `DATABASE_URL` | połączenie PostgreSQL; puste = lokalne PGlite |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | Claude (domyślnie `claude-haiku-4-5`) |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | OpenAI-compatible: OpenAI, OpenRouter, Groq, Together, Ollama (domyślnie `gpt-4o-mini`, `https://api.openai.com/v1`) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Google Gemini (domyślnie `gemini-2.0-flash`) |
| `AI_DAILY_LIMIT` | dzienny limit wywołań AI (domyślnie 500) |
| `ADMIN_TOKEN` | token do `POST`/`DELETE /api/settings` (nagłówek `x-admin-token`) |
| `SCAN_TOKEN` | token do `GET /api/scan` (opcjonalny; brak = endpoint otwarty) |
| `BACKFILL_TOKEN` | token do `POST /api/backfill` (opcjonalny) |
| `JINA_API_KEY` | opcjonalnie wyższy limit Jina Reader |
| `SCHEDULER_DISABLED` | `1` wyłącza harmonogram (przydatne przy testach) |
| `PGLITE_DIR` | inna lokalizacja danych PGlite |

## Warstwa AI i kontrola kosztów

Jeden klucz serwerowy dla wszystkich użytkowników. Kolejność dostawców: **Anthropic → OpenAI-compatible → Gemini**; pierwszy działający wygrywa. Klucz nigdy nie wraca do przeglądarki — `GET /api/settings` zwraca tylko zamaskowany podgląd (`sk-ant-…AAAA`).

Administrator może ustawić wspólny klucz Anthropic w bazie (np. gdy nie chce go trzymać w env):

```bash
curl -X POST http://localhost:3000/api/settings \
  -H 'content-type: application/json' \
  -H "x-admin-token: $ADMIN_TOKEN" \
  -d '{"shared_anthropic_key":"sk-ant-..."}'

curl -X DELETE http://localhost:3000/api/settings -H "x-admin-token: $ADMIN_TOKEN"
```

(pole `anthropic_key`, `sharedAnthropicKey` i `key` są też akceptowane).

Limit dzienny AI (`AI_DAILY_LIMIT`) liczy się w `settings` jako `ai_usage_YYYY-MM-DD`; po przekroczeniu aplikacja przełącza się na słownik PL/EN. Limit użytkownika: **10 analiz/min i 100/dzień na IP** (HTTP 429). Ten sam URL jest analizowany raz — kolejne wywołanie zwraca wynik z cache (`cached: true`).

Bez klucza AI działa słownik PL/EN z wagami (mocne sygnały ×2, 1 trafienie ≈ 33% siły, ≥6 trafień = pełna skala). Brak sygnałów → `sentiment: null` (brak danych, nie zero). Powody zmiany ceny to max 6 konkretnych zdań z liczbami, celami i katalizatorami.

Darmowy start bez kosztów: **Gemini** (darmowy limit), **Groq** przez OpenAI-compatible albo lokalna **Ollama** (`OPENAI_BASE_URL=http://localhost:11434/v1`, `OPENAI_API_KEY=ollama`).

## API

| Endpoint | Metoda | Opis |
| --- | --- | --- |
| `/api/health` | GET | status zdrowia i typ bazy |
| `/api/assets` | GET | lista aktywów z cenami i liczbą materiałów |
| `/api/assets/[symbol]` | GET | karta aktywa; `period` (`24h`/`7d`/`30d`/`all`/`since`), `platform`, `addedAt`, `addedPrice` |
| `/api/analyze` | POST `{input}` | analiza linku lub tekstu → aktywa, sentyment, powody, autor, diagnoza |
| `/api/context` | GET `symbol,url,author,platform` | inne materiały o aktywie + ocena autora filmu |
| `/api/creators` | GET `?lang=` | twórcy w języku aplikacji ze skutecznością globalną |
| `/api/backfill` | POST `?symbols=NVDA,CDR` | głębokie pobieranie historyczne (opcjonalnie token) |
| `/api/scan` | GET | skan wszystkich aktywów (opcjonalnie token) |
| `/api/fill` | POST | uzupełnianie luk: sentyment, wyświetlenia, daty, autorzy |
| `/api/status` | GET | ostatnie przebiegi, liczby, zużycie AI |
| `/api/settings` | GET / POST / DELETE | status AI; zapis/usunięcie wspólnego klucza tylko z `ADMIN_TOKEN` |

Przykłady:

```bash
curl -s -X POST http://localhost:3000/api/analyze \
  -H 'content-type: application/json' \
  -d '{"input":"$GME rośnie, a $TSLA spada."}'

curl -s -X POST http://localhost:3000/api/analyze \
  -H 'content-type: application/json' \
  -d '{"input":"https://www.youtube.com/watch?v=EPhxaz7oSHI"}'

curl -s 'http://localhost:3000/api/assets/NVDA?period=30d'
curl -s 'http://localhost:3000/api/creators?lang=pl'
```

## Harmonogram

`src/instrumentation.ts` → `src/lib/scheduler.ts` działa w procesie serwera (bez zewnętrznego crona):

- co 30 min: skan wszystkich aktywów (Bluesky, RSS Google News, wyszukiwanie YouTube, TikTok przez tikwm, fallback wyszukiwania web dla Instagrama/X) + wolne uzupełnianie dat,
- co 2 h: odświeżenie kanałów 40 najbardziej aktywnych twórców YouTube,
- pierwszy skan startuje 12 s po starcie serwera.

Backfill (ręczny lub automatyczny po wykryciu nowego aktywa) pobiera: wyszukiwanie YouTube z filtrem „ten rok”, 30 ostatnich filmów kanałów znanych twórców, TikTok (tikwm), Bluesky i RSS. Wszystko jest deduplikowane po `url + asset_symbol`.

## Pobieranie treści i ceny

- YouTube: oEmbed → strona `watch?v=` (`shortDescription`, `captionTracks` PL→EN) → InnerTube WEB → timedtext → **Jina Reader** (gdy strona zablokowana lub brak opisu).
- TikTok: oEmbed → tikwm (opis, autor, data, wyświetlenia) → strona (JSON `desc`) → Jina Reader.
- Instagram / X: strona HTML (og:title, og:description, autor) → Jina Reader; bez otwartego API.
- Bluesky: publiczne API `api.bsky.app` (tekst, autor, data, zaangażowanie).
- Wiadomości: Google News RSS (`pubDate`).

Diagnostyka analizy zawiera `readChars`, `source` (`oembed`/`html`/`innertube`/`reader`/`text`/`none`), `transcript` i powód (`ok`/`no_content`/`no_match`/`cached`).

Ceny: Yahoo Finance (`v8/finance/chart`) dla akcji, indeksów i surowców; CoinGecko dla krypto. TTL 5 minut. Brak danych → „—” (bez wymyślania liczb). `SPL` (Santander Bank Polska) celowo nie ma symbolu Yahoo — cena zawsze „—”.

Backtest: dla każdego materiału z oceną porównuje kierunek sentymentu ze zmianą ceny 3 sesje później (Yahoo — 1 rok historii; CoinGecko — 365 dni). Ruch poniżej 0,4% to szum i nie jest liczony. Skuteczność twórcy jest globalna (wszystkie jego materiały i aktywa), a przy braku ocenionych przewidywań pokazuje „—”.

## Interfejs i PWA

- Ciemny motyw „briefing rynkowy”: tło `#111715`, panele `#19221F`, tekst `#F3EDE1`, akcent `#D9A86A`, zieleń `#7CC49B`, koral `#E48774`; czcionki Newsreader + DM Sans.
- 8 języków: `en` (domyślny), `pl`, `de`, `es`, `fr`, `it`, `pt`, `nl`. Wybór w localStorage; lista twórców filtruje się po języku.
- Ekrany: Briefing (`/`), karta aktywa (`/assets/[symbol]`), Obserwowane (`/watched`, localStorage, bez pushy), Twórcy (`/creators`).
- PWA: `public/manifest.webmanifest` z `share_target` (udostępnianie linku z Androida → `/?title=&text=&url=` uruchamia automatyczną analizę), ikona `public/icon.svg`, motyw `#111715`, service worker `public/sw.js` z trybem offline (cache kart w localStorage).
- Logo aktywów: biały okrąg ze znakiem marki w jej kolorze (Simple Icons, CC0 — 23 marki z katalogu mają ikonę w wersji Simple Icons 16), pozostałe — kolorowe inicjały z deterministycznym kolorem z tickera.

## Ograniczenia (uczciwe)

- YouTube blokuje pobieranie z części adresów IP (429 / captcha „unusual traffic”); wtedy opis pochodzi z Jina Reader, transkrypcje bywają niedostępne, a daty uzupełniają się stopniowo przez harmonogram (część materiałów ma `publishedAt = null`).
- TikTok zwraca mało wyników przez blokady; Instagram i X nie mają otwartego API — skaner liczy tylko znalezione materiały (próbka, nie pełny wolumen platform).
- Wyszukiwanie DuckDuckGo z tego VM zwraca captcha, dlatego jako fallback używane jest Bing.
- Część materiałów (np. krótkie posty Bluesky bez słów oceniających) ma `sentiment: null` — to celowe „brak danych”.
- Bez własnego HTTPS instalacja PWA na telefonie z innej sieci nie zadziała.
- Model zarobkowy w [`MONETIZATION.md`](MONETIZATION.md) jest tylko propozycją — płatności nie są wdrożone.

## Struktura projektu

```
src/
  app/                 # strony App Router + trasy API
  components/          # BriefingPage, AssetPage, WatchedPage, CreatorsPage, wykresy, UI
  db/                  # schema.ts, index.ts (PGlite / postgres.js, seed)
  lib/
    catalog.ts         # katalog + słownik rozszerzony
    detect.ts          # wykrywanie aktywów (cashtagi, tickery, odmiana, aliasy, kontekst)
    sentiment.ts       # słownik PL/EN, fragmenty, powody
    ai.ts              # Anthropic / OpenAI-compatible / Gemini, limity, klucz
    content.ts         # pobieranie treści (oEmbed, YouTube, TikTok, Bluesky, Jina)
    discovery.ts       # RSS, Bluesky, wyszukiwanie, YouTube
    analyze.ts         # analiza linku/tekstu i zapis materiałów
    backfill.ts / scan.ts / fill.ts / scheduler.ts
    prices.ts / backtest.ts / queries.ts
    i18n.ts            # 8 języków interfejsu
  instrumentation.ts   # start harmonogramu
public/                # manifest, ikona, service worker
```
