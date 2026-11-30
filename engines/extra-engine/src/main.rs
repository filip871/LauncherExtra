#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! ExtraEngine — Minecraft-like sandbox with menus, SP/MP UI, inventory & crafting.

use anyhow::Result;
use glam::Vec3;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use tracing_subscriber::EnvFilter;
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{DeviceEvent, DeviceId, ElementState, MouseButton, MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{CursorGrabMode, Fullscreen, Window, WindowId};

mod modloader;

use extra_physics::{block_intersects_player, raycast, MoveInput, Player};
use extra_render::{ui_button, ui_panel, ui_solid, ui_text, Camera, Rect, Renderer, UiVertex};
use extra_world::crafting::{match_recipe, Recipe};
use extra_world::inventory::{Inventory, ItemKind, ItemStack};
use extra_world::{Block, BlockPos, ChunkPos, World, CHUNK_SIZE_X, CHUNK_SIZE_Z};
use modloader::ModLoader;
use std::sync::mpsc;

const RENDER_DISTANCE: i32 = 6;
const UNLOAD_DISTANCE: i32 = 9;
const MOUSE_SENSITIVITY: f32 = 0.0022;
const DAY_LENGTH_SECONDS: f32 = 20.0 * 60.0;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Screen {
    MainMenu,
    Singleplayer,
    Multiplayer,
    Playing,
    Paused,
    Inventory,
}

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env().add_directive("info".parse()?))
        .init();
    tracing::info!("ExtraEngine v0.3 starting");
    let event_loop = EventLoop::new()?;
    event_loop.set_control_flow(ControlFlow::Poll);
    let mut app = App::default();
    event_loop.run_app(&mut app)?;
    Ok(())
}

#[derive(Default)]
struct Keys {
    forward: bool, back: bool, left: bool, right: bool, jump: bool, sneak: bool, sprint: bool,
}
impl Keys {
    fn input(&self) -> MoveInput {
        MoveInput {
            forward: (self.forward as i32 - self.back as i32) as f32,
            right: (self.right as i32 - self.left as i32) as f32,
            jump: self.jump, sneak: self.sneak, sprint: self.sprint,
        }
    }
}

#[derive(Default)]
struct App { state: Option<AppState> }

struct AppState {
    window: Arc<Window>,
    renderer: Renderer,
    world: Option<World>,
    player: Option<Player>,
    keys: Keys,
    screen: Screen,
    mouse_pos: (f32, f32),
    mouse_down: bool,
    inventory: Inventory,
    hotbar: Vec<Block>,
    selected_slot: usize,
    last_chunk: ChunkPos,
    last_frame: Instant,
    fps_time: f32,
    fps_frames: u32,
    fps_display: f32,
    tick_accum: f32,
    tps_time: f32,
    tps_count: u32,
    tps_display: f32,
    save_timer: f32,
    mp_address: String,
    mp_status: String,
    craft_grid: [Option<ItemKind>; 4],
    craft_cursor: Option<ItemStack>,
    debug_lines: Vec<String>,
    mod_loader: ModLoader,
    mp_rx: Option<mpsc::Receiver<String>>,
    mp_connecting: bool,
}

impl AppState {
    fn new(window: Arc<Window>) -> Result<Self> {
        let renderer = Renderer::new(window.clone())?;
        let hotbar = Block::hotbar_blocks().to_vec();
        let mods_dir = default_mods_dir();
        let mod_loader = ModLoader::load_from_dir(&mods_dir);
        let mut state = Self {
            window, renderer,
            world: None, player: None,
            keys: Keys::default(),
            screen: Screen::MainMenu,
            mouse_pos: (0.0, 0.0),
            mouse_down: false,
            inventory: Inventory::new(),
            hotbar,
            selected_slot: 0,
            last_chunk: ChunkPos::new(0, 0),
            last_frame: Instant::now(),
            fps_time: 0.0, fps_frames: 0, fps_display: 0.0,
            tick_accum: 0.0, tps_time: 0.0, tps_count: 0, tps_display: 20.0,
            save_timer: 0.0,
            mp_address: "localhost:25565".to_string(),
            mp_status: "Multiplayer: w przygotowaniu (UI gotowe, protokol MC w kolejnym etapie)".to_string(),
            craft_grid: [None; 4],
            craft_cursor: None,
            debug_lines: Vec::new(),
            mod_loader,
            mp_rx: None,
            mp_connecting: false,
        };
        if state.mod_loader.mod_count() > 0 {
            state.push_debug(format!("MODS: {}", state.mod_loader.mod_count()));
        }
        for e in state.mod_loader.errors.clone() { state.push_debug(format!("MOD ERR: {e}")); }
        state.capture_mouse(false);
        state.update_title(0.0);
        Ok(state)
    }

    fn in_game(&self) -> bool { matches!(self.screen, Screen::Playing) }
    fn in_menu(&self) -> bool { !self.in_game() }

    fn capture_mouse(&mut self, capture: bool) {
        if capture {
            let _ = self.window.set_cursor_grab(CursorGrabMode::Locked).or_else(|_| self.window.set_cursor_grab(CursorGrabMode::Confined));
            self.window.set_cursor_visible(false);
        } else {
            let _ = self.window.set_cursor_grab(CursorGrabMode::None);
            self.window.set_cursor_visible(true);
        }
    }

    fn selected_block(&self) -> Block {
        self.inventory.selected_block().unwrap_or_else(|| self.hotbar.get(self.selected_slot).copied().unwrap_or(Block::Grass))
    }

    fn ensure_world(&mut self) -> Result<()> {
        if self.world.is_some() { return Ok(()); }
        let save_dir = default_save_dir();
        let seed = pick_seed();
        let mut world = World::load_or_create(&save_dir, seed)?;
        world.set_save_dir(&save_dir);
        let center = ChunkPos::new(world.meta.spawn_x >> 4, world.meta.spawn_z >> 4);
        world.generate_around(center, RENDER_DISTANCE);
        let sx = world.meta.spawn_x; let sz = world.meta.spawn_z;
        let surface = world.surface_y(sx, sz) as f32;
        let sy = if world.meta.spawn_y > 0 { world.meta.spawn_y as f32 } else { surface + 0.1 }.max(surface + 0.1);
        let player = Player::new(Vec3::new(sx as f32 + 0.5, sy, sz as f32 + 0.5));
        self.last_chunk = ChunkPos::from_world(sx, sz);
        self.world = Some(world);
        self.player = Some(player);
        Ok(())
    }

    fn start_singleplayer(&mut self) {
        if let Err(e) = self.ensure_world() {
            tracing::error!("world load failed: {e:#}");
            return;
        }
        self.screen = Screen::Playing;
        self.capture_mouse(true);
    }

    fn save_world(&mut self) {
        let (Some(world), Some(player)) = (self.world.as_mut(), self.player.as_ref()) else { return; };
        world.meta.spawn_x = player.position.x.floor() as i32;
        world.meta.spawn_y = player.position.y.floor() as i32;
        world.meta.spawn_z = player.position.z.floor() as i32;
        if let Err(err) = world.save_all() { tracing::warn!("save failed: {err}"); }
    }

    fn back_to_menu(&mut self) {
        self.save_world();
        self.screen = Screen::MainMenu;
        self.capture_mouse(false);
        self.keys = Keys::default();
    }

    fn update(&mut self) {
        let now = Instant::now();
        let dt = now.duration_since(self.last_frame).as_secs_f32().min(0.1);
        self.last_frame = now;

        if let Some(rx) = &self.mp_rx {
            if let Ok(msg) = rx.try_recv() {
                self.mp_status = msg.clone();
                self.push_debug(msg);
                self.mp_connecting = false;
                self.mp_rx = None;
            }
        }

        self.fps_time += dt;
        self.fps_frames += 1;
        if self.fps_time >= 0.5 {
            self.fps_display = self.fps_frames as f32 / self.fps_time.max(0.001);
            self.update_title(self.fps_display);
            self.fps_time = 0.0;
            self.fps_frames = 0;
        }

        let tick_dt = 1.0 / 20.0;
        self.tick_accum += dt;
        let mut ticks = 0u32;
        while self.tick_accum >= tick_dt && ticks < 5 {
            self.tick(tick_dt);
            self.tick_accum -= tick_dt;
            ticks += 1;
            self.tps_count += 1;
        }
        if ticks == 5 { self.tick_accum = 0.0; }
        self.tps_time += dt;
        if self.tps_time >= 1.0 {
            self.tps_display = self.tps_count as f32 / self.tps_time.max(0.001);
            self.tps_count = 0;
            self.tps_time = 0.0;
        }
    }

    fn tick(&mut self, dt: f32) {
        if self.screen != Screen::Playing { return; }
        let Some(world) = self.world.as_mut() else { return; };
        let Some(player) = self.player.as_mut() else { return; };

        world.meta.time_of_day = (world.meta.time_of_day + dt / DAY_LENGTH_SECONDS).rem_euclid(1.0);
        player.update(world, self.keys.input(), dt);

        let chunk = ChunkPos::from_world(player.position.x.floor() as i32, player.position.z.floor() as i32);
        if chunk != self.last_chunk {
            self.last_chunk = chunk;
            let new_chunks = world.generate_around(chunk, RENDER_DISTANCE);
            for pos in new_chunks { self.renderer.mark_dirty(pos); }
            let removed = world.unload_far(chunk, UNLOAD_DISTANCE);
            for pos in removed { self.renderer.remove_chunk(pos); }
        }
        if player.position.y < -24.0 {
            let x = player.position.x.floor() as i32;
            let z = player.position.z.floor() as i32;
            let y = world.surface_y(x, z) as f32 + 1.0;
            player.position = Vec3::new(x as f32 + 0.5, y, z as f32 + 0.5);
            player.velocity = Vec3::ZERO;
        }
        self.save_timer += dt;
        if self.save_timer > 30.0 {
            self.save_timer = 0.0;
            if let Err(e) = world.save_all() {
                self.push_debug(format!("SAVE ERR: {e}"));
            }
        }
    }

    fn push_debug(&mut self, msg: String) {
        self.debug_lines.push(msg);
        if self.debug_lines.len() > 8 { self.debug_lines.remove(0); }
    }

    fn update_title(&mut self, fps: f32) {
        let label = match self.screen {
            Screen::MainMenu => "Menu główne".to_string(),
            Screen::Singleplayer => "Singleplayer".to_string(),
            Screen::Multiplayer => "Multiplayer".to_string(),
            Screen::Playing | Screen::Paused | Screen::Inventory => {
                if let (Some(world), Some(player)) = (self.world.as_ref(), self.player.as_ref()) {
                    let p = player.position;
                    let tod = world.meta.time_of_day;
                    let t = if tod < 0.25 { "rano" } else if tod < 0.5 { "dzień" } else if tod < 0.75 { "wieczór" } else { "noc" };
                    format!("XYZ {:.1} {:.1} {:.1} | {} | {}", p.x, p.y, p.z, self.selected_block().name(), t)
                } else { "Gra".to_string() }
            }
        };
        self.window.set_title(&format!("ExtraEngine v0.3 — {fps:.0} FPS | {label}"));
    }

    fn render(&mut self) {
        let (sw, sh) = {
            let s = self.renderer.size();
            (s.width as f32, s.height as f32)
        };
        let mouse = self.mouse_pos;
        let click = self.mouse_down;
        self.mouse_down = false; // consume click

        let mut extra_ui: Vec<UiVertex> = Vec::new();
        let mut next_screen: Option<Screen> = None;
        let mut do_start_sp = false;
        let mut do_save = false;
        let mut do_menu = false;
        let mut do_quit = false;

        match self.screen.clone() {
            Screen::MainMenu => {
                ui_solid(&mut extra_ui, Rect { x:0.0,y:0.0,w:sw,h:sh,color:[0.12,0.16,0.12,1.0] });
                ui_text(&mut extra_ui, "EXTRAENGINE", sw*0.5 - 180.0, sh*0.18, 6.0, [1.0,1.0,1.0,1.0]);
                ui_text(&mut extra_ui, "NASZ SILNIK - NASZA GRAFIKA - MAX FPS", sw*0.5 - 210.0, sh*0.18+60.0, 2.0, [0.8,0.9,0.8,1.0]);
                let bw=320.0; let bh=44.0; let bx=sw*0.5-bw*0.5; let mut by=sh*0.38;
                if button_clicked(&mut extra_ui, "SINGLEPLAYER", bx,by,bw,bh, mouse, click) { do_start_sp = true; }
                by+=56.0;
                if button_clicked(&mut extra_ui, "MULTIPLAYER", bx,by,bw,bh, mouse, click) { next_screen = Some(Screen::Multiplayer); }
                by+=56.0;
                if button_clicked(&mut extra_ui, "USTAWIENIA", bx,by,bw,bh, mouse, click) { /* placeholder */ }
                by+=56.0;
                if button_clicked(&mut extra_ui, "WYJDZ Z GRY", bx,by,bw,bh, mouse, click) { do_quit = true; }
                ui_text(&mut extra_ui, "EXTRALANDIA / SBM ZIEMNIUG", 16.0, sh-28.0, 2.0, [0.7,0.7,0.7,1.0]);
            }
            Screen::Singleplayer => {
                ui_solid(&mut extra_ui, Rect { x:0.0,y:0.0,w:sw,h:sh,color:[0.10,0.12,0.14,1.0] });
                ui_panel(&mut extra_ui, sw*0.5-260.0, sh*0.2, 520.0, 320.0);
                ui_text(&mut extra_ui, "SINGLEPLAYER", sw*0.5-120.0, sh*0.2+24.0, 4.0, [1.0,1.0,1.0,1.0]);
                ui_text(&mut extra_ui, "SWIAT: EXTRAWORLD (LOCAL SAVE)", sw*0.5-210.0, sh*0.2+90.0, 2.0, [0.85,0.95,0.85,1.0]);
                ui_text(&mut extra_ui, "ZAPIS: ./saves/default", sw*0.5-150.0, sh*0.2+120.0, 2.0, [0.75,0.75,0.75,1.0]);
                let bw=220.0; let bh=42.0;
                if button_clicked(&mut extra_ui, "GRAJ", sw*0.5-bw-10.0, sh*0.2+220.0, bw,bh, mouse, click) { do_start_sp = true; }
                if button_clicked(&mut extra_ui, "WROC", sw*0.5+10.0, sh*0.2+220.0, bw,bh, mouse, click) { next_screen = Some(Screen::MainMenu); }
            }
            Screen::Multiplayer => {
                ui_solid(&mut extra_ui, Rect { x:0.0,y:0.0,w:sw,h:sh,color:[0.10,0.11,0.14,1.0] });
                ui_panel(&mut extra_ui, sw*0.5-320.0, sh*0.18, 640.0, 360.0);
                ui_text(&mut extra_ui, "MULTIPLAYER", sw*0.5-120.0, sh*0.18+24.0, 4.0, [1.0,1.0,1.0,1.0]);
                ui_text(&mut extra_ui, "ADRES SERWERA:", sw*0.5-280.0, sh*0.18+95.0, 2.0, [0.9,0.9,0.9,1.0]);
                ui_solid(&mut extra_ui, Rect { x:sw*0.5-280.0, y:sh*0.18+120.0, w:560.0, h:40.0, color:[0.05,0.05,0.05,0.9] });
                ui_text(&mut extra_ui, &self.mp_address.to_uppercase(), sw*0.5-270.0, sh*0.18+132.0, 2.0, [1.0,1.0,1.0,1.0]);
                ui_text(&mut extra_ui, &self.mp_status.to_uppercase(), sw*0.5-280.0, sh*0.18+180.0, 1.6, [1.0,0.85,0.4,1.0]);
                ui_text(&mut extra_ui, "PROTOKOL 1.20.4: HANDSHAKE/LOGIN/CONFIG - W TRAKCIE", sw*0.5-300.0, sh*0.18+210.0, 1.6, [0.75,0.75,0.75,1.0]);
                let bw=220.0; let bh=42.0;
                if button_clicked(&mut extra_ui, "POLACZ", sw*0.5-bw-10.0, sh*0.18+270.0, bw,bh, mouse, click) && !self.mp_connecting {
                    let addr = self.mp_address.clone();
                    let (tx, rx) = mpsc::channel::<String>();
                    self.mp_rx = Some(rx);
                    self.mp_connecting = true;
                    self.mp_status = format!("Laczenie z {addr} ...");
                    std::thread::spawn(move || {
                        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build();
                        let msg = match rt {
                            Ok(rt) => rt.block_on(async move {
                                let (host, port) = parse_host_port(&addr, 25565);
                                let ver = extra_protocol::ProtocolVersion::v1_20_4();
                                match extra_protocol::connect_offline(&host, port, "ExtraPlayer", &ver).await {
                                    Ok((_conn, login)) => format!("OK: Zalogowano jako {} ({})", login.username, login.uuid),
                                    Err(e) => format!("BLAD: {e:#}"),
                                }
                            }),
                            Err(e) => format!("BLAD runtime: {e}"),
                        };
                        let _ = tx.send(msg);
                    });
                }
                if button_clicked(&mut extra_ui, "WROC", sw*0.5+10.0, sh*0.18+270.0, bw,bh, mouse, click) { next_screen = Some(Screen::MainMenu); }
            }
            Screen::Paused => {
                ui_solid(&mut extra_ui, Rect { x:0.0,y:0.0,w:sw,h:sh,color:[0.0,0.0,0.0,0.45] });
                ui_text(&mut extra_ui, "PAUZA", sw*0.5-60.0, sh*0.25, 5.0, [1.0,1.0,1.0,1.0]);
                let bw=300.0; let bh=44.0; let bx=sw*0.5-bw*0.5; let mut by=sh*0.38;
                if button_clicked(&mut extra_ui, "WRACAJ DO GRY", bx,by,bw,bh, mouse, click) { next_screen = Some(Screen::Playing); self.capture_mouse(true); }
                by+=56.0;
                if button_clicked(&mut extra_ui, "ZAPISZ SWIAT", bx,by,bw,bh, mouse, click) { do_save = true; }
                by+=56.0;
                if button_clicked(&mut extra_ui, "MENU GLOWNE", bx,by,bw,bh, mouse, click) { do_menu = true; }
            }
            Screen::Inventory => {
                ui_solid(&mut extra_ui, Rect { x:0.0,y:0.0,w:sw,h:sh,color:[0.0,0.0,0.0,0.50] });
                let mod_recipes = self.mod_loader.recipes.clone();
                draw_inventory_ui(&mut extra_ui, sw, sh, mouse, click, &mut self.inventory, &mut self.craft_grid, &mod_recipes);
                ui_text(&mut extra_ui, "E - ZAMKNIJ  |  KLIKNIJ SLOTY", sw*0.5-170.0, sh*0.82, 1.8, [0.9,0.9,0.9,1.0]);
            }
            Screen::Playing => {}
        }

        // debug overlay (left)
        draw_debug_overlay(&mut extra_ui, sw, sh, self.fps_display, self.tps_display, &self.screen, &self.world, &self.player, &self.debug_lines, self.renderer.mesh_count(), self.mod_loader.mod_count());

        // apply deferred actions
        if do_quit { self.window.set_visible(false); std::process::exit(0); }
        if do_save { self.save_world(); }
        if do_menu { self.back_to_menu(); }
        if do_start_sp { self.start_singleplayer(); }
        if let Some(s) = next_screen {
            if s == Screen::Playing { self.capture_mouse(true); }
            self.screen = s;
        }

        // world render
        let camera = if let Some(player) = self.player.as_ref() {
            Camera { position: player.eye(), yaw: player.yaw, pitch: player.pitch, fov_deg: 72.0 }
        } else {
            Camera { position: Vec3::new(0.0, 80.0, 0.0), yaw: 0.0, pitch: -0.4, fov_deg: 72.0 }
        };

        if let Some(world) = self.world.as_mut() {
            // ensure chunks around spawn for menu background
            if self.screen != Screen::Playing {
                let center = ChunkPos::new(world.meta.spawn_x >> 4, world.meta.spawn_z >> 4);
                world.generate_around(center, 3);
            }
            let hotbar_blocks: Vec<Block> = self.inventory.slots.iter().take(9).map(|s| s.and_then(|x| x.kind.as_block()).unwrap_or(Block::Air)).collect();
            let selected = self.inventory.selected.min(8);
            if let Err(err) = self.renderer.render(world, &camera, world.meta.time_of_day, &hotbar_blocks, selected, &extra_ui) {
                tracing::error!("render error: {err:#}");
            }
        } else {
            // No world yet - render empty sky by creating a tiny temp world? Easier: just clear by rendering a dummy world.
            let mut tmp = World::new(0);
            tmp.generate_around(ChunkPos::new(0,0), 1);
            let hotbar_blocks: Vec<Block> = self.hotbar.clone();
            let _ = self.renderer.render(&tmp, &camera, 0.25, &hotbar_blocks, self.selected_slot, &extra_ui);
        }
    }

    fn break_block(&mut self) {
        let (Some(world), Some(player)) = (self.world.as_mut(), self.player.as_ref()) else { return; };
        let origin = player.eye();
        let direction = player.look_dir();
        if let Some(hit) = raycast(world, origin, direction, 6.0) {
            let b = world.get_block(hit.block.x, hit.block.y, hit.block.z);
            if b == Block::Bedrock { return; }
            if world.set_block(hit.block.x, hit.block.y, hit.block.z, Block::Air) {
                self.inventory.add(ItemStack::new(ItemKind::Block(b), 1));
                let pos = hit.block;
                let chunk = ChunkPos::from_world(pos.x, pos.z);
                self.renderer.mark_dirty(chunk);
                let lx = pos.x.rem_euclid(CHUNK_SIZE_X as i32);
                let lz = pos.z.rem_euclid(CHUNK_SIZE_Z as i32);
                if lx == 0 { self.renderer.mark_dirty(ChunkPos::new(chunk.x-1,chunk.z)); }
                if lx == CHUNK_SIZE_X as i32 - 1 { self.renderer.mark_dirty(ChunkPos::new(chunk.x+1,chunk.z)); }
                if lz == 0 { self.renderer.mark_dirty(ChunkPos::new(chunk.x,chunk.z-1)); }
                if lz == CHUNK_SIZE_Z as i32 - 1 { self.renderer.mark_dirty(ChunkPos::new(chunk.x,chunk.z+1)); }
            }
        }
    }

    fn place_block(&mut self) {
        let (Some(world), Some(player)) = (self.world.as_mut(), self.player.as_mut()) else { return; };
        let origin = player.eye();
        let direction = player.look_dir();
        let Some(hit) = raycast(world, origin, direction, 6.0) else { return; };
        let target = BlockPos { x: hit.block.x + hit.normal.0, y: hit.block.y + hit.normal.1, z: hit.block.z + hit.normal.2 };
        if !world.get_block(target.x, target.y, target.z).is_air() { return; }
        let pclone = *player;
        if block_intersects_player(target, &pclone) { return; }
        let Some(kind) = self.inventory.take_selected() else { return; };
        let Some(block) = kind.as_block() else {
            // put back non-placeable
            self.inventory.add(ItemStack::new(kind, 1));
            return;
        };
        if world.set_block(target.x, target.y, target.z, block) {
            let pos = target;
            let chunk = ChunkPos::from_world(pos.x, pos.z);
            self.renderer.mark_dirty(chunk);
            let lx = pos.x.rem_euclid(CHUNK_SIZE_X as i32);
            let lz = pos.z.rem_euclid(CHUNK_SIZE_Z as i32);
            if lx == 0 { self.renderer.mark_dirty(ChunkPos::new(chunk.x-1,chunk.z)); }
            if lx == CHUNK_SIZE_X as i32 - 1 { self.renderer.mark_dirty(ChunkPos::new(chunk.x+1,chunk.z)); }
            if lz == 0 { self.renderer.mark_dirty(ChunkPos::new(chunk.x,chunk.z-1)); }
            if lz == CHUNK_SIZE_Z as i32 - 1 { self.renderer.mark_dirty(ChunkPos::new(chunk.x,chunk.z+1)); }
        } else {
            self.inventory.add(ItemStack::new(kind, 1));
        }
    }
}

impl Drop for AppState {
    fn drop(&mut self) { self.save_world(); }
}

fn button_clicked(ui: &mut Vec<UiVertex>, text: &str, x:f32,y:f32,w:f32,h:f32, mouse:(f32,f32), click: bool) -> bool {
    let hovered = mouse.0 >= x && mouse.0 <= x+w && mouse.1 >= y && mouse.1 <= y+h;
    ui_button(ui, text, x,y,w,h, hovered);
    hovered && click
}

fn draw_inventory_ui(ui: &mut Vec<UiVertex>, sw:f32, sh:f32, mouse:(f32,f32), click: bool, inv: &mut Inventory, craft: &mut [Option<ItemKind>;4], extra_recipes: &[Recipe]) {
    let pw = 560.0; let ph = 360.0; let px = (sw-pw)*0.5; let py = (sh-ph)*0.5;
    ui_panel(ui, px,py,pw,ph);
    ui_text(ui, "EKWIPUNEK / CRAFTING 2X2", px+20.0, py+18.0, 2.6, [1.0,1.0,1.0,1.0]);

    // crafting 2x2
    let cs = 44.0; let cx0 = px+40.0; let cy0 = py+60.0;
    for i in 0..4 {
        let r = i/2; let c = i%2;
        let x = cx0 + c as f32*(cs+6.0); let y = cy0 + r as f32*(cs+6.0);
        let hovered = mouse.0>=x && mouse.0<=x+cs && mouse.1>=y && mouse.1<=y+cs;
        ui_solid(ui, Rect{x,y,w:cs,h:cs,color: if hovered {[0.35,0.35,0.35,0.9]} else {[0.15,0.15,0.15,0.9]} });
        if let Some(k) = craft[i] {
            draw_item_icon(ui, k, x+6.0, y+6.0, cs-12.0);
        }
        if hovered && click {
            // toggle: place plank/log if empty else clear (simple MVP)
            craft[i] = if craft[i].is_some() { None } else { Some(ItemKind::Block(Block::Planks)) };
        }
    }
    ui_text(ui, "=>", cx0 + 2.0*(cs+6.0) + 8.0, cy0+cs*0.5, 2.5, [1.0,1.0,1.0,1.0]);
    let ox = cx0 + 2.0*(cs+6.0) + 50.0; let oy = cy0 + cs*0.5 - 10.0;
    let out = match_recipe(craft, extra_recipes);
    ui_solid(ui, Rect{x:ox,y:oy,w:cs,h:cs,color:[0.2,0.18,0.1,0.95]});
    if let Some(stack) = out {
        draw_item_icon(ui, stack.kind, ox+6.0, oy+6.0, cs-12.0);
        let hovered = mouse.0>=ox && mouse.0<=ox+cs && mouse.1>=oy && mouse.1<=oy+cs;
        if hovered && click {
            inv.add(stack);
            *craft = [None;4];
        }
    }
    ui_text(ui, "KLIK: PLANK/PUSTO, WYNIK: WEZ", px+40.0, cy0+2.0*(cs+8.0)+8.0, 1.5, [0.8,0.8,0.8,1.0]);

    // inventory 3 rows + hotbar
    let inv_y = py+190.0;
    ui_text(ui, "INWENTARZ", px+40.0, inv_y-20.0, 2.0, [1.0,1.0,1.0,1.0]);
    for row in 0..3 {
        for col in 0..9 {
            let idx = 9 + row*9 + col;
            let x = px+40.0 + col as f32*(cs+4.0);
            let y = inv_y + row as f32*(cs+4.0);
            draw_inv_slot(ui, inv, idx, x,y,cs, mouse, click);
        }
    }
    let hy = inv_y + 3.0*(cs+4.0) + 12.0;
    ui_text(ui, "HOTBAR", px+40.0, hy-20.0, 2.0, [1.0,1.0,1.0,1.0]);
    for col in 0..9 {
        let x = px+40.0 + col as f32*(cs+4.0);
        draw_inv_slot(ui, inv, col, x, hy, cs, mouse, click);
    }
}

fn draw_inv_slot(ui: &mut Vec<UiVertex>, inv: &mut Inventory, idx: usize, x:f32,y:f32,s:f32, mouse:(f32,f32), click: bool) {
    let hovered = mouse.0>=x && mouse.0<=x+s && mouse.1>=y && mouse.1<=y+s;
    let sel = idx == inv.selected;
    let bg = if sel {[0.45,0.45,0.25,0.95]} else if hovered {[0.32,0.32,0.32,0.95]} else {[0.14,0.14,0.14,0.95]};
    ui_solid(ui, Rect{x,y,w:s,h:s,color:bg});
    if let Some(stack) = inv.slots.get(idx).copied().flatten() {
        draw_item_icon(ui, stack.kind, x+6.0, y+6.0, s-12.0);
        if stack.count > 1 {
            ui_text(ui, &stack.count.to_string(), x+s-18.0, y+s-16.0, 1.5, [1.0,1.0,1.0,1.0]);
        }
    }
    if hovered && click {
        if idx < 9 { inv.selected = idx; }
        else if let Some(stack) = inv.slots[idx].take() { inv.add(stack); }
    }
}

fn draw_item_icon(ui: &mut Vec<UiVertex>, kind: ItemKind, x:f32,y:f32,size:f32) {
    let color = match kind {
        ItemKind::Block(Block::Grass) => [0.35,0.62,0.24,1.0],
        ItemKind::Block(Block::Dirt) => [0.47,0.33,0.22,1.0],
        ItemKind::Block(Block::Stone) => [0.52,0.52,0.54,1.0],
        ItemKind::Block(Block::Sand) => [0.86,0.80,0.60,1.0],
        ItemKind::Block(Block::Log) => [0.42,0.29,0.17,1.0],
        ItemKind::Block(Block::Leaves) => [0.22,0.45,0.17,1.0],
        ItemKind::Block(Block::Planks) => [0.68,0.52,0.33,1.0],
        ItemKind::Block(Block::Cobblestone) => [0.45,0.45,0.47,1.0],
        ItemKind::Block(Block::Brick) => [0.62,0.30,0.23,1.0],
        ItemKind::Block(Block::Glass) => [0.75,0.88,0.95,0.7],
        ItemKind::Block(Block::Water) => [0.22,0.43,0.82,0.7],
        ItemKind::Block(Block::CoalOre) => [0.25,0.25,0.25,1.0],
        ItemKind::Block(Block::IronOre) => [0.72,0.62,0.56,1.0],
        ItemKind::Block(Block::Snow) => [0.92,0.95,0.97,1.0],
        ItemKind::Block(Block::Bedrock) => [0.2,0.2,0.2,1.0],
        ItemKind::Block(_) => [0.8,0.2,0.8,1.0],
        ItemKind::Stick => [0.55,0.40,0.22,1.0],
        ItemKind::WoodPickaxe => [0.70,0.52,0.30,1.0],
        ItemKind::StonePickaxe => [0.60,0.60,0.62,1.0],
        ItemKind::WoodSword => [0.75,0.55,0.32,1.0],
    };
    ui_solid(ui, Rect{x,y,w:size,h:size,color});
    ui_solid(ui, Rect{x,y,w:size,h:2.0,color:[1.0,1.0,1.0,0.25]});
    ui_solid(ui, Rect{x,y,w:2.0,h:size,color:[1.0,1.0,1.0,0.20]});
}

fn default_save_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() { if let Some(p)=exe.parent() { return p.join("saves").join("default"); } }
    PathBuf::from("saves").join("default")
}
fn default_mods_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() { if let Some(p)=exe.parent() { return p.join("mods"); } }
    PathBuf::from("mods")
}
fn pick_seed() -> u32 { std::env::var("EXTRA_ENGINE_SEED").ok().and_then(|v| v.parse().ok()).unwrap_or(1337) }

impl ApplicationHandler for App {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.state.is_some() { return; }
        let attributes = Window::default_attributes()
            .with_title("ExtraEngine — ExtraLauncher")
            .with_inner_size(LogicalSize::new(1280.0, 720.0));
        match event_loop.create_window(attributes) {
            Ok(window) => match AppState::new(Arc::new(window)) {
                Ok(s) => self.state = Some(s),
                Err(e) => { tracing::error!("{e:#}"); event_loop.exit(); }
            },
            Err(e) => { tracing::error!("{e}"); event_loop.exit(); }
        }
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        let Some(state) = self.state.as_mut() else { return; };
        match event {
            WindowEvent::CloseRequested => { state.save_world(); event_loop.exit(); }
            WindowEvent::Resized(size) => state.renderer.resize(size),
            WindowEvent::CursorMoved { position, .. } => { state.mouse_pos = (position.x as f32, position.y as f32); }
            WindowEvent::MouseWheel { delta, .. } => {
                if state.screen == Screen::Playing {
                    let step = match delta { MouseScrollDelta::LineDelta(_,y)=> if y>0.0{-1}else if y<0.0{1}else{0}, MouseScrollDelta::PixelDelta(p)=> if p.y>0.0{-1}else if p.y<0.0{1}else{0} };
                    if step!=0 { state.inventory.scroll(step); }
                }
            }
            WindowEvent::KeyboardInput { event, .. } => {
                let pressed = event.state == ElementState::Pressed;
                if let PhysicalKey::Code(code) = event.physical_key {
                    if pressed && !event.repeat {
                        match code {
                            KeyCode::Escape => {
                                match state.screen {
                                    Screen::Playing => { state.screen = Screen::Paused; state.capture_mouse(false); }
                                    Screen::Paused => { state.screen = Screen::Playing; state.capture_mouse(true); }
                                    Screen::Inventory => { state.screen = Screen::Playing; state.capture_mouse(true); }
                                    Screen::Singleplayer | Screen::Multiplayer => { state.screen = Screen::MainMenu; }
                                    Screen::MainMenu => {}
                                }
                            }
                            KeyCode::KeyE if state.screen == Screen::Playing => { state.screen = Screen::Inventory; state.capture_mouse(false); }
                            KeyCode::KeyE if state.screen == Screen::Inventory => { state.screen = Screen::Playing; state.capture_mouse(true); }
                            KeyCode::Digit1 if state.screen==Screen::Playing => state.inventory.set_selected(0),
                            KeyCode::Digit2 if state.screen==Screen::Playing => state.inventory.set_selected(1),
                            KeyCode::Digit3 if state.screen==Screen::Playing => state.inventory.set_selected(2),
                            KeyCode::Digit4 if state.screen==Screen::Playing => state.inventory.set_selected(3),
                            KeyCode::Digit5 if state.screen==Screen::Playing => state.inventory.set_selected(4),
                            KeyCode::Digit6 if state.screen==Screen::Playing => state.inventory.set_selected(5),
                            KeyCode::Digit7 if state.screen==Screen::Playing => state.inventory.set_selected(6),
                            KeyCode::Digit8 if state.screen==Screen::Playing => state.inventory.set_selected(7),
                            KeyCode::Digit9 if state.screen==Screen::Playing => state.inventory.set_selected(8),
                            KeyCode::F5 => { state.save_world(); }
                            KeyCode::F11 => {
                                let fs = state.window.fullscreen().is_none();
                                state.window.set_fullscreen(if fs { Some(Fullscreen::Borderless(None)) } else { None });
                            }
                            _ => {}
                        }
                    }
                    if state.screen == Screen::Playing {
                        match code {
                            KeyCode::KeyW => state.keys.forward = pressed,
                            KeyCode::KeyS => state.keys.back = pressed,
                            KeyCode::KeyA => state.keys.left = pressed,
                            KeyCode::KeyD => state.keys.right = pressed,
                            KeyCode::Space => state.keys.jump = pressed,
                            KeyCode::ShiftLeft | KeyCode::ShiftRight => state.keys.sneak = pressed,
                            KeyCode::ControlLeft | KeyCode::ControlRight => state.keys.sprint = pressed,
                            _ => {}
                        }
                    }
                }
            }
            WindowEvent::MouseInput { state: el, button, .. } => {
                if el == ElementState::Pressed {
                    if state.screen == Screen::Playing {
                        if button == MouseButton::Left { state.break_block(); }
                        if button == MouseButton::Right { state.place_block(); }
                    } else {
                        if button == MouseButton::Left { state.mouse_down = true; }
                    }
                }
            }
            WindowEvent::RedrawRequested => { state.update(); state.render(); }
            _ => {}
        }
    }

    fn device_event(&mut self, _el: &ActiveEventLoop, _id: DeviceId, event: DeviceEvent) {
        let Some(state) = self.state.as_mut() else { return; };
        if let DeviceEvent::MouseMotion { delta } = event {
            if state.screen == Screen::Playing {
                state.player.as_mut().map(|p| {
                    p.yaw += delta.0 as f32 * MOUSE_SENSITIVITY;
                    p.pitch = (p.pitch - delta.1 as f32 * MOUSE_SENSITIVITY).clamp(-1.553, 1.553);
                });
            }
        }
    }

    fn about_to_wait(&mut self, _el: &ActiveEventLoop) {
        if let Some(state) = self.state.as_ref() { state.window.request_redraw(); }
    }
}

fn draw_debug_overlay(ui: &mut Vec<UiVertex>, sw: f32, _sh: f32, fps: f32, tps: f32, screen: &Screen, world: &Option<World>, player: &Option<Player>, debug_lines: &[String], mesh_count: usize, mod_count: usize) {
    let x = 8.0; let mut y = 8.0;
    let line_h = 18.0;
    let pad = 6.0;
    let lines_count = 8 + debug_lines.len().min(5);
    let panel_h = pad*2.0 + lines_count as f32 * line_h;
    ui_solid(ui, Rect { x: 4.0, y: 4.0, w: 360.0, h: panel_h, color: [0.0,0.0,0.0,0.35] });
    ui_text(ui, &format!("FPS: {:.0}", fps), x, y, 2.0, [1.0,1.0,0.3,1.0]); y += line_h;
    ui_text(ui, &format!("TPS: {:.1} / 20", tps), x, y, 2.0, [0.4,1.0,0.4,1.0]); y += line_h;
    ui_text(ui, &format!("MODS: {}", mod_count), x, y, 1.8, [0.8,0.7,1.0,1.0]); y += line_h;
    let scr = match screen { Screen::MainMenu=>"MENU", Screen::Singleplayer=>"SINGLEPLAYER", Screen::Multiplayer=>"MULTIPLAYER", Screen::Playing=>"PLAYING", Screen::Paused=>"PAUSED", Screen::Inventory=>"INVENTORY" };
    ui_text(ui, &format!("SCREEN: {}", scr), x, y, 1.8, [0.9,0.9,0.9,1.0]); y += line_h;
    if let (Some(w), Some(p)) = (world.as_ref(), player.as_ref()) {
        let pos = p.position;
        ui_text(ui, &format!("XYZ: {:.1} {:.1} {:.1}", pos.x, pos.y, pos.z), x, y, 1.8, [0.9,0.9,0.9,1.0]); y += line_h;
        let chunk = ChunkPos::from_world(pos.x.floor() as i32, pos.z.floor() as i32);
        ui_text(ui, &format!("CHUNK: {} {}  LOADED: {}", chunk.x, chunk.z, w.chunk_count()), x, y, 1.8, [0.8,0.9,1.0,1.0]); y += line_h;
        ui_text(ui, &format!("MESHES: {}  SEED: {}", mesh_count, w.seed()), x, y, 1.8, [0.8,0.9,1.0,1.0]); y += line_h;
        ui_text(ui, &format!("TIME: {:.2}", w.meta.time_of_day), x, y, 1.8, [0.8,0.9,1.0,1.0]); y += line_h;
    } else {
        ui_text(ui, "WORLD: NOT LOADED", x, y, 1.8, [1.0,0.6,0.6,1.0]); y += line_h;
        ui_text(ui, &format!("MESHES: {}", mesh_count), x, y, 1.8, [0.8,0.9,1.0,1.0]); y += line_h;
        y += line_h*2.0;
    }
    for msg in debug_lines.iter().rev().take(5).rev() {
        ui_text(ui, msg, x, y, 1.5, [1.0,0.45,0.45,1.0]); y += line_h;
    }
}

fn parse_host_port(addr: &str, default_port: u16) -> (String, u16) {
    let addr = addr.trim();
    if let Some((h, p)) = addr.rsplit_once(':') {
        if let Ok(port) = p.parse::<u16>() {
            return (h.trim_matches(|c| c == '[' || c == ']').to_string(), port);
        }
    }
    (addr.to_string(), default_port)
}
