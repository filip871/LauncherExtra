# ExtraEngine (Rust) — v0.1

Eksperymentalny silnik/klient Minecraft-compatible pisany w Rust, zintegrowany z ExtraLauncher.

> Status: **grywalny sandbox v0.1**. Świat jednosobowy, bez zapisu i bez multiplayera.
> To nie jest jeszcze pełny klient Minecrafta.

## Co działa

- Okno 1280×720 (F11 pełny ekran) i renderer **wgpu** (DirectX 12 / Vulkan).
- Proceduralny świat: 7×7 chunków wokół gracza, teren, drzewa, tekstury bloków.
- Render: atlas tekstur 4×4, oświetlenie kierunkowe, mgła, gradientowe niebo, celownik.
- Fizyka gracza: grawitacja, kolizje AABB, skok, sprint, skradanie, pływanie w powietrzu.
- Rozgrywka: niszczenie bloków (LPM), stawianie (PPM), wybór bloku 1–9.
- 60 FPS z V-Sync na zintegrowanej grafice (Intel UHD).

## Sterowanie

| Klawisz | Akcja |
| --- | --- |
| WASD | ruch |
| Spacja | skok |
| Shift | skradanie |
| Ctrl | sprint |
| Mysz | rozglądanie |
| LPM | zniszcz blok |
| PPM | postaw blok |
| 1–9 | wybór bloku |
| F11 | pełny ekran |
| Esc | przechwyć/zwolnij kursor |

## Wymagania

- Rust stable + cargo (<https://rustup.rs>)
- Windows 10/11 x64 z DirectX 12 lub Vulkan

## Budowa i uruchomienie

```powershell
cd D:\MinecraftLauncher
npm run build:engine
# albo:
cd engines\extra-engine
cargo run --release
```

Gotowy plik: `target\release\extra-engine.exe`. Launcher szuka go w
`resources\engine\extra-engine.exe` (build) lub `engines\extra-engine\target\release`
(tryb dev). Zakładka **ExtraEngine** w ExtraLauncher uruchamia go jednym przyciskiem.

## Struktura

- `crates/protocol` — protokół MC Java (szkielet: stany, pakiety, handshake).
- `crates/auth` — auth Microsoft/Mojang, sesje offline (szkielet).
- `crates/world` — bloki, chunki, generator terenu, drzewa.
- `crates/physics` — AABB, kolizje, ruch gracza, raycast bloków.
- `crates/render` — wgpu, kamera, meshing chunków, atlas, shadery WGSL.
- `crates/audio` — audio (szkielet).
- `crates/launcher_bridge` — integracja z ExtraLauncher (szkielet).
- `src/main.rs` — pętla winit, input, HUD w tytule okna.

## Roadmap

1. ~~v0 Fundament: okno, renderer, kamera, testowy chunk.~~ ✅
2. ~~v1 Świat lokalny: bloki, niszczenie/stawianie, fizyka.~~ ✅
3. **v2 Protokół MC**: handshake/login/play, chunki, entity (jedna wersja).
4. **v3 Gameplay sieciowy**: ruch, chat, interakcje.
5. **v4 Grafika**: PBR, cienie, woda, postprocess.
6. **v5 Integracja**: wybór silnika w launcherze, profile, logi.
