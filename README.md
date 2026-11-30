# ExtraLauncher

> Od twórcy **ExtraLandia** • Producent kanału YouTube: **SBM ZIEMNIUG**  
> IP serwera Minecraft: **mc.extralandia.pl**  
> Wersja: **1.3.0** | Windows | Electron + React + TypeScript + Rust (ExtraEngine)

Własny launcher Minecraft na Windows (Electron + React + TypeScript).
Obsługuje **konta offline (non-premium)** oraz **konta Microsoft (premium)**, a listę wersji pobiera
z oficjalnego manifestu Mojang — od **1.21 do 26.3** (i nowszych, gdy się pojawią).

## Funkcje

- Lista wszystkich wersji z manifestu Mojang (release / snapshoty / stare), filtr „1.21+”.
- Pobieranie `client.jar`, bibliotek, natives i assetów z oficjalnych serwerów Mojang.
- **Automatyczny dobór Javy** do wersji gry:
  - 1.21–1.21.11 → Java 21 (użyje systemowej, jeśli jest),
  - 26.x → Java 25 (w razie braku pobierze oficjalne `java-runtime-epsilon` od Mojang).
- Konta offline: nick + UUID zgodny z vanilla (`OfflinePlayer:<nick>`).
- Konta premium: logowanie Microsoft **device code flow** (bez podawania hasła w launcherze),
  Xbox Live → XSTS → Minecraft Services, tokeny zapisywane szyfrowane przez DPAPI.
- Osobna instancja gry na wersję: `data/instances/<wersja>` (światy, mody, opcje).
- **Status serwera `mc.extralandia.pl`** — MOTD, liczba graczy, wersja, ping i ikona, odświeżane automatycznie; przycisk **Dołącz** uruchamia grę i wchodzi na serwer.
- **Skiny** — 8 gotowych skinów ExtraLauncher, 18 oficjalnych skinów Mojang (Steve, Alex, Ari, Efe, Kai, Makena, Noor, Sunny, Zuri — wide/slim), własny plik PNG 64×64, podgląd postaci i wybór per konto. Na Fabric/Quilt launcher sam instaluje CustomSkinLoader i aplikuje skin przy starcie.
- **Optymalizacja FPS** — przycisk „Mody FPS” w zakładce Modyfikacje (Fabric/Quilt) instaluje popularne mody wydajnościowe (Sodium, Lithium, FerriteCore, ImmediatelyFast, Entity Culling, ModernFix, jeśli dostępne). W Ustawieniach można włączyć optymalizację JVM (G1GC).
- **ExtraEngine** — własny, eksperymentalny silnik 3D w Rust (wgpu) z proceduralnym światem, fizyką gracza, niszczeniem i stawianiem bloków. Uruchamiany z zakładki **ExtraEngine** jednym przyciskiem, bez Javy. Na razie tryb jednosobowy.
- Konsola logów, pasek postępu, anulowanie pobierania, wybór RAM.
- Portable `.exe` i instalator NSIS (electron-builder).

## Wymagania

- Windows 10/11 x64
- Node.js 20+ (do uruchomienia ze źródeł)
- Rust stable + cargo (tylko do zbudowania ExtraEngine; `https://rustup.rs`)
- ~2 GB miejsca na dysku D: (gra + assety + Java)

## Uruchomienie (tryb dev)

```powershell
cd D:\MinecraftLauncher
npm install
npm run dev
```

## Wersja „produkcyjna” bez terminala

```powershell
npm run build
npm run start
```

albo zbuduj portable exe:

```powershell
npm run build:engine
npm run dist
# wynik: dist\ExtraLauncher-1.3.0.exe + dist\ExtraLauncher-1.3.0-setup.exe
```

`npm run build:engine` buduje `engines\extra-engine\target\release\extra-engine.exe`,
który electron-builder dołącza do instalatora jako `resources\engine\extra-engine.exe`.

## Uruchamianie na pulpicie

- `Uruchom-ExtraLauncher.bat` — szybki start ze źródeł (wymaga Node.js).
- `app\ExtraLauncher.exe` — zainstalowana kopia launchera; **skrót ExtraLauncher na pulpicie** prowadzi tutaj.
- `dist\ExtraLauncher-1.3.0.exe` — portable exe (jeden plik, nie wymaga Node.js).
- `dist\ExtraLauncher-1.3.0-setup.exe` — instalator NSIS.

## Konta

### Offline (non-premium)

W oknie **Konta** wpisz nick (3–16 znaków: litery, cyfry, `_`) i kliknij **Dodaj**.
Działa w singleplayer i na serwerach z `online-mode=false`.

### Microsoft (premium)

Potrzebny jednorazowo własny **Application (client) ID** z Azure (darmowy):

1. Wejdź na <https://portal.azure.com> → **App registrations** → **New registration**.
2. Typ kont: **Personal Microsoft accounts only**.
3. **Authentication** → dodaj platformę **Mobile and desktop applications**.
4. Włącz **Allow public client flows**.
5. Skopiuj **Application (client) ID** z Overview i wklej w launcherze (Ustawienia lub Konta).
6. Kliknij **Zaloguj przez Microsoft** — launcher pokaże kod; wpisz go na stronie logowania.

Token odświeżania jest zapisywany w `config.json` w postaci zaszyfrowanej (DPAPI).
Nie jest wysyłany nigdzie poza serwery Microsoft/Mojang.

## Serwer i skiny

- Karta **Serwer ExtraLandia** w zakładce „Gra” pokazuje status `mc.extralandia.pl`
  (MOTD, graczy, wersję, ping, ikonę). **Dołącz** uruchamia wybraną wersję z argumentami
  `--server` i `--port`, więc gra od razu wchodzi na serwer.
- Zakładka **Skiny** zawiera 8 gotowych skinów ExtraLauncher, 18 oficjalnych skinów Mojang oraz import własnego PNG 64×64.
  Wybór jest przypisany do konta.
- Skiny w grze wymagają **Fabric** lub **Quilt** — launcher automatycznie instaluje
  CustomSkinLoader i kopiuje wybrany skin do `CustomSkinLoader/LocalSkin/skins/<nick>.png`
  w folderze instancji.
- Na Vanilli skin działa tylko w podglądzie — Minecraft pobiera skórę z konta Mojang.

## ExtraEngine (własny silnik Rust)

ExtraEngine to eksperymentalny klient Minecrafta pisany w Rust z rendererem **wgpu**
(DirectX 12 / Vulkan). Nie wymaga Javy ani przeglądarki.

- Zakładka **ExtraEngine** w launcherze pokazuje status i uruchamia silnik jednym przyciskiem.
- Silnik generuje proceduralny teren z drzewami, teksturami bloków, oświetleniem i mgłą.
- Fizyka: grawitacja, kolizje AABB, skok, sprint, skradanie.
- Rozgrywka: niszczenie (LPM) i stawianie (PPM) bloków, wybór bloku klawiszami 1–9.
- Sterowanie: WASD, Spacja, Shift/Ctrl, mysz, F11 (pełny ekran), Esc (kursor).
- Budowa: `npm run build:engine` albo `cd engines\extra-engine && cargo build --release`.
- Zakres v0.1: świat jednosobowy, bez zapisu i bez multiplayera. Protokół MC Java
  i integracja sieciowa są w planach (`crates/protocol`).

## Aktualizacje

- Launcher może automatycznie sprawdzać aktualizacje przy starcie.
- W **Ustawieniach** wpisz URL do pliku `latest.json` (np. plik hostowany obok strony launchera).
- Format `latest.json`:

```json
{
  "version": "1.3.0",
  "url": "ExtraLauncher-1.3.0-win64-portable.zip",
  "notes": "Opis zmian"
}
```

- Gdy pojawi się nowsza wersja, launcher pokaże banner z przyciskiem pobierania.

## Struktura danych

```
D:\MinecraftLauncher\
  app\                 zainstalowany ExtraLauncher (skrót z pulpitu)
  engines\extra-engine\  silnik Rust (ExtraEngine)
  config.json          ustawienia + konta
  data\
    versions\          client.jar + JSON wersji + natives
    libraries\         biblioteki Maven
    assets\            obiekty assetów + indeksy
    instances\         osobny folder gry dla każdej wersji
    runtime\           Javy pobrane od Mojang
    logs\              pełne logi uruchomień
    skins\             biblioteka skinów + wybór per konto
```

## Skrypty

| Komenda            | Opis                                  |
| ------------------ | ------------------------------------- |
| `npm run dev`      | tryb developerski (hot reload)        |
| `npm run build`    | build do `out/`                       |
| `npm run start`    | uruchomienie zbudowanej aplikacji     |
| `npm run build:engine` | build ExtraEngine (Rust, release) |
| `npm run dist`     | portable exe + instalator w `dist/`   |
| `npm run typecheck`| sprawdzenie typów                     |
| `npm run test:core`| test rdzenia (manifest, instalacja)   |

## Uwagi

- Launcher nie obchodzi zabezpieczeń serwerów premium — konta offline działają tylko tam,
  gdzie serwer na to pozwala.
- Jeśli gra nie startuje, zajrzyj do `data/logs/` oraz do konsoli w launcherze.
- Zmiana folderu gry w `config.json` (`settings.gameRoot`) przenosi całą instalację.
