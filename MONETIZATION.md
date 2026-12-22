# Trade Info — propozycja modelu zarobkowego

> **Status: propozycja. Płatności nie są wdrożone w aplikacji.** Ten dokument opisuje możliwe kierunki monetyzacji i koszty, które trzeba kontrolować, żeby aplikacja pozostała tania w utrzymaniu.

## 1. Koszty, które trzeba pokryć

| Koszt | Charakter | Jak ograniczamy |
| --- | --- | --- |
| AI (Claude / OpenAI / Gemini) | zmienny, per analiza | jeden klucz serwerowy, `AI_DAILY_LIMIT`, fallback na słownik PL/EN, cache URL, ocena na fragmencie |
| Hosting (Next.js + PostgreSQL) | stały | PGlite / jeden mały PostgreSQL, jeden proces |
| Pobieranie treści (Jina, YouTube, tikwm, wyszukiwanie) | zmienny / limitowany | TTL cen, deduplikacja `url + asset_symbol`, backfill tylko dla nowych aktywów |
| Utrzymanie źródeł | czas | fallbacki (Jina, Bing), harmonogram zamiast pełnego scrapingu |

Kluczowa dźwignia: **wyniki analizy i backtestu są wspólne dla wszystkich użytkowników**. Jeden przeanalizowany film zasila kartę aktywa, twórców i backtest — koszt AI nie rośnie liniowo z liczbą odwiedzin.

## 2. Warianty monetyzacji

### A. Freemium (rekomendowane jako pierwszy krok)

- **Free** — briefing, karty aktywów, obserwowane, twórcy, analiza linku/tekstu w limicie (np. 10/min i 100/dzień na IP, jak teraz), wyniki z cache.
- **Pro** (np. 19–29 zł/mies. lub 5–9 USD/mies.):
  - większy limit analiz i priorytetowe przetwarzanie,
  - powiadomienia o nowych materiałach dla obserwowanych aktywów (e-mail / push PWA),
  - pełna historia backtestu i eksport CSV,
  - brak reklam.
- Płatności: Stripe Checkout + portal klienta (subskrypcja miesięczna/roczna), prosty przełącznik planu w `settings` użytkownika.

### B. Plan dla twórców i analityków

- Publiczny „profil wiarygodności” twórcy (jak obecny ranking) + osadzalny widget z oceną trafności.
- Alerty o materiałach dotyczących obserwowanych spółek, digest tygodniowy.
- Cena: 39–99 zł/mies. za konto zespołowe / wielokrotne obserwowane.

### C. API / B2B

- Sprzedaż dostępu do endpointów (`/api/analyze`, `/api/context`, `/api/creators`, `/api/assets/[symbol]`) z kluczem API, limitem zapytań i rozliczeniem za pakiet.
- Odbiorcy: portale finansowe, newslettery, narzędzia do monitoringu spółek, zespoły IR.
- Cena: abonament od 199–499 zł/mies. za limit np. 10 tys. analiz lub rozliczenie za 1 tys. analiz.

### D. Afiliacja i partnerstwa (bez zmian w kodzie poza linkami)

- Linki afiliacyjne do brokerów (np. przy przycisku „Broker” — obecnie prowadzi do wyszukiwania Google) z wyraźnym oznaczeniem „współpraca”.
- Sponsorowany briefing / sekcja „źródła” — tylko z etykietą i bez wpływu na sentyment.
- WAŻNE: sentyment i ranking twórców nie mogą być sprzedawane ani modyfikowane komercyjnie; trzeba to zapisać w regulaminie.

## 3. Bardzo groźny scenariusz kosztowy

- Brak limitów AI → jeden skrypt może wyczerpać dzienny budżet w kilka minut. Obecne limity (10/min i 100/dzień na IP + `AI_DAILY_LIMIT` + cache) są minimum.
- Dla płatnych planów limity trzeba wiązać z kontem, a nie tylko z IP (NAT, współdzielone sieci).
- Przed włączeniem płatności warto dodać: konta użytkowników, sesje, tabelę subskrypcji, webhooki Stripe i idempotencję.

## 4. Szacunek kosztów (orientacyjny)

Koszt AI na jedną analizę zależy od dostawcy i długości materiału. Przy domyślnym Claude Haiku i materiałach do ~3 tys. znaków zwykle jest to ułamek centa–kilka centów. Model można kontrolować:

- `AI_DAILY_LIMIT` — twardy limit dzienny (domyślnie 500 wywołań),
- wybór tańszego modelu przez `ANTHROPIC_MODEL` / `OPENAI_MODEL` / `GEMINI_MODEL`,
- darmowe limity Gemini/Groq na start,
- cache URL (ponowna analiza tego samego linku nie woła AI).

Dokładny koszt trzeba zmierzyć po podłączeniu klucza i realnym ruchu — bez pomiaru to tylko założenie.

## 5. Kolejność wdrożenia

1. Utrzymać darmowy start (limit IP, brak logowania, PWA) i zbierać dane o użyciu: `/api/status` (zużycie AI, liczba analiz) + prosty log.
2. Dodać konta i limity przypisane do konta.
3. Wdrożyć Stripe Checkout / Billing Portal dla planu Pro.
4. Dopiero potem API dla B2B i afiliacja (wymagają regulaminu i jasnych oznaczeń).

## 6. Czego świadomie nie robimy

- Nie sprzedajemy „sygnałów inwestycyjnych” ani nie gwarantujemy zysków — aplikacja pokazuje, co mówią inni, i mierzy trafność twórców.
- Nie ukrywamy sentymentu za paywallem w taki sposób, żeby darmowy użytkownik widział zmyślone dane — brak danych pozostaje „—”.
- Nie płacimy za pozycję w rankingu twórców.
