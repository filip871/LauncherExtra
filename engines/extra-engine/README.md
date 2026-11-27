# ExtraEngine (Rust) — v0 scaffold

Eksperymentalny silnik/klient Minecraft-compatible pisany w Rust, docelowo integrowany z ExtraLauncher.

> Status: **szkielet projektu (v0)**. To nie jest jeszcze działający klient Minecraft.

## Cel
- Kompatybilność z serwerami Minecraft Java (docelowo wybrane wersje protokołu).
- Własny rendering z bardziej realistyczną grafiką.
- Integracja z ExtraLauncher jako alternatywny silnik.

## Zakres docelowy
- **Protokół MC Java**: handshake/login/play, pakiety, kompresja, szyfrowanie, wersje.
- **Auth/session**: Microsoft/Mojang profile, online-mode.
- **Świat**: chunki, block states, biome, light, entity.
- **Fizyka/gracz**: kolizje, movement, inventory, interakcje.
- **Rendering**: chunk mesh, atlas tekstur, światło, cienie, woda, entity, postprocess.
- **Audio/UI/chat/zasoby**.
- **Integracja z ExtraLauncher**: profil silnika, launch, logi.

## Struktura
- `crates/protocol` — protokół MC Java, pakiety, serializacja, stany połączenia.
- `crates/auth` — auth Microsoft/Mojang, sesje, profile.
- `crates/world` — chunki, block states, biome, światło, entity.
- `crates/physics` — AABB, kolizje, movement, fizyka gracza.
- `crates/render` — renderer (docelowo wgpu), chunk meshing, kamera, światło/cienie.
- `crates/audio` — audio/zasoby dźwiękowe.
- `crates/launcher_bridge` — integracja z ExtraLauncher (IPC/CLI/logi/argumenty).
- `src/main.rs` — punkt wejścia aplikacji.

## Wymagania
- Rust stable + cargo (https://rustup.rs)

## Uruchomienie (gdy Rust zainstalowany)
```bash
cargo run
```

## Roadmap
1. **v0 Fundament**: okno, renderer, kamera, testowy chunk.
2. **v1 Świat lokalny**: bloki, stawianie/niszczenie, podstawowe światło.
3. **v2 Protokół MC**: handshake/login/play, chunki, entity (jedna wersja).
4. **v3 Gameplay sieciowy**: ruch, chat, interakcje.
5. **v4 Grafika realistyczna**: PBR, cienie, woda, postprocess.
6. **v5 Integracja ExtraLauncher**: wybór silnika, launch, logi.