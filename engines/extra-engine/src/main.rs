#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! ExtraEngine — playable Minecraft-like sandbox (v0.2).
//!
//! Controls:
//! - WASD move, Space jump, Shift sneak, Ctrl sprint
//! - Mouse look, LMB break, RMB place
//! - 1..9 / mouse wheel select hotbar
//! - F5 toggle perspective hint (title), F11 fullscreen, Esc cursor
//! - World is saved to ./saves/default next to the executable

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

use extra_physics::{block_intersects_player, raycast, MoveInput, Player};
use extra_render::{Camera, Renderer};
use extra_world::{Block, BlockPos, ChunkPos, World, CHUNK_SIZE_X, CHUNK_SIZE_Z};

const RENDER_DISTANCE: i32 = 6;
const UNLOAD_DISTANCE: i32 = 9;
const MOUSE_SENSITIVITY: f32 = 0.0022;
const DAY_LENGTH_SECONDS: f32 = 20.0 * 60.0; // 20 min full day/night

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env().add_directive("info".parse()?))
        .init();

    tracing::info!("ExtraEngine v0.2 starting");
    let event_loop = EventLoop::new()?;
    event_loop.set_control_flow(ControlFlow::Poll);
    let mut app = App::default();
    event_loop.run_app(&mut app)?;
    Ok(())
}

#[derive(Default)]
struct Keys {
    forward: bool,
    back: bool,
    left: bool,
    right: bool,
    jump: bool,
    sneak: bool,
    sprint: bool,
}

impl Keys {
    fn input(&self) -> MoveInput {
        MoveInput {
            forward: (self.forward as i32 - self.back as i32) as f32,
            right: (self.right as i32 - self.left as i32) as f32,
            jump: self.jump,
            sneak: self.sneak,
            sprint: self.sprint,
        }
    }
}

#[derive(Default)]
struct App {
    state: Option<AppState>,
}

struct AppState {
    window: Arc<Window>,
    renderer: Renderer,
    world: World,
    player: Player,
    keys: Keys,
    mouse_captured: bool,
    hotbar: Vec<Block>,
    selected_slot: usize,
    last_chunk: ChunkPos,
    last_frame: Instant,
    fps_time: f32,
    fps_frames: u32,
    save_timer: f32,
}

impl AppState {
    fn new(window: Arc<Window>) -> Result<Self> {
        let renderer = Renderer::new(window.clone())?;

        let save_dir = default_save_dir();
        let seed = pick_seed();
        let mut world = World::load_or_create(&save_dir, seed)?;
        world.set_save_dir(&save_dir);
        tracing::info!("world save: {} seed={}", save_dir.display(), world.seed());

        let center = ChunkPos::new(world.meta.spawn_x >> 4, world.meta.spawn_z >> 4);
        world.generate_around(center, RENDER_DISTANCE);

        let spawn_x = world.meta.spawn_x;
        let spawn_z = world.meta.spawn_z;
        let surface = world.surface_y(spawn_x, spawn_z) as f32;
        let spawn_y = if world.meta.spawn_y > 0 {
            world.meta.spawn_y as f32
        } else {
            surface + 0.1
        };
        let player = Player::new(Vec3::new(spawn_x as f32 + 0.5, spawn_y.max(surface + 0.1), spawn_z as f32 + 0.5));
        let last_chunk = ChunkPos::from_world(spawn_x, spawn_z);
        let hotbar = Block::hotbar_blocks().to_vec();

        let mut state = Self {
            window,
            renderer,
            world,
            player,
            keys: Keys::default(),
            mouse_captured: false,
            hotbar,
            selected_slot: 0,
            last_chunk,
            last_frame: Instant::now(),
            fps_time: 0.0,
            fps_frames: 0,
            save_timer: 0.0,
        };
        state.capture_mouse(true);
        state.update_title(0.0);
        Ok(state)
    }

    fn capture_mouse(&mut self, capture: bool) {
        self.mouse_captured = capture;
        if capture {
            let _ = self
                .window
                .set_cursor_grab(CursorGrabMode::Locked)
                .or_else(|_| self.window.set_cursor_grab(CursorGrabMode::Confined));
            self.window.set_cursor_visible(false);
        } else {
            let _ = self.window.set_cursor_grab(CursorGrabMode::None);
            self.window.set_cursor_visible(true);
        }
    }

    fn selected_block(&self) -> Block {
        self.hotbar.get(self.selected_slot).copied().unwrap_or(Block::Grass)
    }

    fn update(&mut self) {
        let now = Instant::now();
        let dt = now.duration_since(self.last_frame).as_secs_f32().min(0.05);
        self.last_frame = now;

        self.world.meta.time_of_day = (self.world.meta.time_of_day + dt / DAY_LENGTH_SECONDS).rem_euclid(1.0);

        self.player.update(&self.world, self.keys.input(), dt);

        let chunk = ChunkPos::from_world(
            self.player.position.x.floor() as i32,
            self.player.position.z.floor() as i32,
        );
        if chunk != self.last_chunk {
            self.last_chunk = chunk;
            let new_chunks = self.world.generate_around(chunk, RENDER_DISTANCE);
            for pos in new_chunks {
                self.renderer.mark_dirty(pos);
            }
            let removed = self.world.unload_far(chunk, UNLOAD_DISTANCE);
            for pos in removed {
                self.renderer.remove_chunk(pos);
            }
        }

        if self.player.position.y < -24.0 {
            let x = self.player.position.x.floor() as i32;
            let z = self.player.position.z.floor() as i32;
            let y = self.world.surface_y(x, z) as f32 + 1.0;
            self.player.position = Vec3::new(x as f32 + 0.5, y, z as f32 + 0.5);
            self.player.velocity = Vec3::ZERO;
        }

        self.save_timer += dt;
        if self.save_timer > 30.0 {
            self.save_timer = 0.0;
            if let Err(err) = self.world.save_all() {
                tracing::warn!("save failed: {err}");
            }
        }

        self.fps_time += dt;
        self.fps_frames += 1;
        if self.fps_time >= 0.5 {
            let fps = self.fps_frames as f32 / self.fps_time.max(0.001);
            self.update_title(fps);
            self.fps_time = 0.0;
            self.fps_frames = 0;
        }
    }

    fn update_title(&mut self, fps: f32) {
        let p = self.player.position;
        let tod = self.world.meta.time_of_day;
        let time_label = if tod < 0.25 { "rano" } else if tod < 0.5 { "dzień" } else if tod < 0.75 { "wieczór" } else { "noc" };
        self.window.set_title(&format!(
            "ExtraEngine v0.2 — {fps:.0} FPS | XYZ {:.1} {:.1} {:.1} | {} | {} | seed {} | {} chunków",
            p.x, p.y, p.z, self.selected_block().name(), time_label, self.world.seed(), self.world.chunk_count()
        ));
    }

    fn render(&mut self) {
        let camera = Camera {
            position: self.player.eye(),
            yaw: self.player.yaw,
            pitch: self.player.pitch,
            fov_deg: 72.0,
        };
        if let Err(err) = self.renderer.render(
            &self.world,
            &camera,
            self.world.meta.time_of_day,
            &self.hotbar,
            self.selected_slot,
        ) {
            tracing::error!("render error: {err:#}");
        }
    }

    fn break_block(&mut self) {
        let origin = self.player.eye();
        let direction = self.player.look_dir();
        if let Some(hit) = raycast(&self.world, origin, direction, 6.0) {
            if self.world.get_block(hit.block.x, hit.block.y, hit.block.z) == Block::Bedrock {
                return;
            }
            if self
                .world
                .set_block(hit.block.x, hit.block.y, hit.block.z, Block::Air)
            {
                self.mark_dirty_around(hit.block);
            }
        }
    }

    fn place_block(&mut self) {
        let origin = self.player.eye();
        let direction = self.player.look_dir();
        let Some(hit) = raycast(&self.world, origin, direction, 6.0) else {
            return;
        };
        let target = BlockPos {
            x: hit.block.x + hit.normal.0,
            y: hit.block.y + hit.normal.1,
            z: hit.block.z + hit.normal.2,
        };
        if !self.world.get_block(target.x, target.y, target.z).is_air() {
            return;
        }
        if block_intersects_player(target, &self.player) {
            return;
        }
        let block = self.selected_block();
        if self.world.set_block(target.x, target.y, target.z, block) {
            self.mark_dirty_around(target);
        }
    }

    fn mark_dirty_around(&mut self, pos: BlockPos) {
        let chunk = ChunkPos::from_world(pos.x, pos.z);
        self.renderer.mark_dirty(chunk);

        let local_x = pos.x.rem_euclid(CHUNK_SIZE_X as i32);
        let local_z = pos.z.rem_euclid(CHUNK_SIZE_Z as i32);
        if local_x == 0 { self.renderer.mark_dirty(ChunkPos::new(chunk.x - 1, chunk.z)); }
        if local_x == CHUNK_SIZE_X as i32 - 1 { self.renderer.mark_dirty(ChunkPos::new(chunk.x + 1, chunk.z)); }
        if local_z == 0 { self.renderer.mark_dirty(ChunkPos::new(chunk.x, chunk.z - 1)); }
        if local_z == CHUNK_SIZE_Z as i32 - 1 { self.renderer.mark_dirty(ChunkPos::new(chunk.x, chunk.z + 1)); }
    }

    fn save_now(&mut self) {
        self.world.meta.spawn_x = self.player.position.x.floor() as i32;
        self.world.meta.spawn_y = self.player.position.y.floor() as i32;
        self.world.meta.spawn_z = self.player.position.z.floor() as i32;
        if let Err(err) = self.world.save_all() {
            tracing::warn!("save failed: {err}");
        } else {
            tracing::info!("world saved");
        }
    }
}

impl Drop for AppState {
    fn drop(&mut self) {
        self.save_now();
    }
}

fn default_save_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            return parent.join("saves").join("default");
        }
    }
    PathBuf::from("saves").join("default")
}

fn pick_seed() -> u32 {
    // stable default seed; can be overridden with EXTRA_ENGINE_SEED env var
    std::env::var("EXTRA_ENGINE_SEED")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(1337)
}

impl ApplicationHandler for App {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.state.is_some() {
            return;
        }
        let attributes = Window::default_attributes()
            .with_title("ExtraEngine — ExtraLauncher")
            .with_inner_size(LogicalSize::new(1280.0, 720.0))
            .with_min_inner_size(LogicalSize::new(640.0, 360.0));
        let window = match event_loop.create_window(attributes) {
            Ok(window) => Arc::new(window),
            Err(err) => {
                tracing::error!("nie można utworzyć okna: {err}");
                event_loop.exit();
                return;
            }
        };
        match AppState::new(window) {
            Ok(state) => self.state = Some(state),
            Err(err) => {
                tracing::error!("nie można uruchomić silnika: {err:#}");
                event_loop.exit();
            }
        }
    }

    fn window_event(
        &mut self,
        event_loop: &ActiveEventLoop,
        _window_id: WindowId,
        event: WindowEvent,
    ) {
        let Some(state) = self.state.as_mut() else {
            return;
        };

        match event {
            WindowEvent::CloseRequested => {
                state.save_now();
                event_loop.exit();
            }
            WindowEvent::Resized(size) => state.renderer.resize(size),
            WindowEvent::MouseWheel { delta, .. } => {
                let step = match delta {
                    MouseScrollDelta::LineDelta(_, y) => if y > 0.0 { -1i32 } else if y < 0.0 { 1i32 } else { 0 },
                    MouseScrollDelta::PixelDelta(p) => if p.y > 0.0 { -1i32 } else if p.y < 0.0 { 1i32 } else { 0 },
                };
                if step != 0 && !state.hotbar.is_empty() {
                    let len = state.hotbar.len() as i32;
                    state.selected_slot = ((state.selected_slot as i32 + step).rem_euclid(len)) as usize;
                }
            }
            WindowEvent::KeyboardInput { event, .. } => {
                let pressed = event.state == ElementState::Pressed;
                if let PhysicalKey::Code(code) = event.physical_key {
                    if pressed && !event.repeat {
                        match code {
                            KeyCode::Escape => {
                                let capture = !state.mouse_captured;
                                state.capture_mouse(capture);
                            }
                            KeyCode::Digit1 => state.selected_slot = 0,
                            KeyCode::Digit2 => state.selected_slot = 1,
                            KeyCode::Digit3 => state.selected_slot = 2,
                            KeyCode::Digit4 => state.selected_slot = 3,
                            KeyCode::Digit5 => state.selected_slot = 4,
                            KeyCode::Digit6 => state.selected_slot = 5,
                            KeyCode::Digit7 => state.selected_slot = 6,
                            KeyCode::Digit8 => state.selected_slot = 7,
                            KeyCode::Digit9 => state.selected_slot = 8,
                            KeyCode::F5 => {
                                state.save_now();
                            }
                            KeyCode::F11 => {
                                let fullscreen = state.window.fullscreen().is_none();
                                state.window.set_fullscreen(if fullscreen {
                                    Some(Fullscreen::Borderless(None))
                                } else {
                                    None
                                });
                            }
                            _ => {}
                        }
                    }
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
            WindowEvent::MouseInput { state: element_state, button, .. } => {
                if element_state == ElementState::Pressed && state.mouse_captured {
                    match button {
                        MouseButton::Left => state.break_block(),
                        MouseButton::Right => state.place_block(),
                        _ => {}
                    }
                } else if element_state == ElementState::Pressed && !state.mouse_captured {
                    // click to recapture
                    if matches!(button, MouseButton::Left) {
                        state.capture_mouse(true);
                    }
                }
            }
            WindowEvent::RedrawRequested => {
                state.update();
                state.render();
            }
            _ => {}
        }
    }

    fn device_event(&mut self, _event_loop: &ActiveEventLoop, _device_id: DeviceId, event: DeviceEvent) {
        if let Some(state) = self.state.as_mut() {
            if let DeviceEvent::MouseMotion { delta } = event {
                if state.mouse_captured {
                    state.player.yaw += delta.0 as f32 * MOUSE_SENSITIVITY;
                    state.player.pitch = (state.player.pitch - delta.1 as f32 * MOUSE_SENSITIVITY)
                        .clamp(-1.553, 1.553);
                }
            }
        }
    }

    fn about_to_wait(&mut self, _event_loop: &ActiveEventLoop) {
        if let Some(state) = self.state.as_ref() {
            state.window.request_redraw();
        }
    }
}
