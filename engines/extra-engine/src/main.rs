#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! ExtraEngine v0 — a small, playable Minecraft-like client.
//!
//! Controls:
//! - WASD move, Space jump, Shift sneak, Ctrl sprint
//! - Mouse look, LMB break, RMB place
//! - 1..9 select block, Esc release/capture cursor

use anyhow::Result;
use glam::Vec3;
use std::sync::Arc;
use std::time::Instant;
use tracing_subscriber::EnvFilter;
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{DeviceEvent, DeviceId, ElementState, MouseButton, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{CursorGrabMode, Fullscreen, Window, WindowId};

use extra_physics::{block_intersects_player, raycast, MoveInput, Player};
use extra_render::{Camera, Renderer};
use extra_world::{Block, BlockPos, ChunkPos, World, CHUNK_SIZE_X, CHUNK_SIZE_Z};

const RENDER_DISTANCE: i32 = 3;
const MOUSE_SENSITIVITY: f32 = 0.0022;

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env().add_directive("info".parse()?))
        .init();

    tracing::info!("ExtraEngine v0 starting");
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
    selected_block: Block,
    last_chunk: ChunkPos,
    last_frame: Instant,
    fps_time: f32,
    fps_frames: u32,
    title_time: f32,
}

impl AppState {
    fn new(window: Arc<Window>) -> Result<Self> {
        let renderer = Renderer::new(window.clone())?;
        let mut world = World::new();
        world.generate_around(ChunkPos::new(0, 0), RENDER_DISTANCE);

        let surface = world.surface_y(8, 8) as f32;
        let player = Player::new(Vec3::new(8.5, surface + 0.1, 8.5));
        let last_chunk = ChunkPos::from_world(8, 8);
        let selected_block = Block::Grass;

        let mut state = Self {
            window,
            renderer,
            world,
            player,
            keys: Keys::default(),
            mouse_captured: false,
            selected_block,
            last_chunk,
            last_frame: Instant::now(),
            fps_time: 0.0,
            fps_frames: 0,
            title_time: 0.0,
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

    fn update(&mut self) {
        let now = Instant::now();
        let dt = now.duration_since(self.last_frame).as_secs_f32().min(0.05);
        self.last_frame = now;

        self.player.update(&self.world, self.keys.input(), dt);

        let chunk = ChunkPos::from_world(
            self.player.position.x.floor() as i32,
            self.player.position.z.floor() as i32,
        );
        if chunk != self.last_chunk {
            self.last_chunk = chunk;
            self.world.generate_around(chunk, RENDER_DISTANCE);
        }

        if self.player.position.y < -24.0 {
            let x = self.player.position.x.floor() as i32;
            let z = self.player.position.z.floor() as i32;
            let y = self.world.surface_y(x, z) as f32 + 1.0;
            self.player.position = Vec3::new(x as f32 + 0.5, y, z as f32 + 0.5);
            self.player.velocity = Vec3::ZERO;
        }

        self.fps_time += dt;
        self.fps_frames += 1;
        self.title_time += dt;
        if self.fps_time >= 0.5 {
            let fps = self.fps_frames as f32 / self.fps_time.max(0.001);
            self.update_title(fps);
            self.fps_time = 0.0;
            self.fps_frames = 0;
        }
    }

    fn update_title(&mut self, fps: f32) {
        let p = self.player.position;
        self.window.set_title(&format!(
            "ExtraEngine — {fps:.0} FPS | XYZ {:.1} {:.1} {:.1} | {} ({}) | {} chunków",
            p.x,
            p.y,
            p.z,
            self.selected_block.name(),
            self.world.chunk_count(),
            self.renderer.mesh_count()
        ));
    }

    fn render(&mut self) {
        let camera = Camera {
            position: self.player.eye(),
            yaw: self.player.yaw,
            pitch: self.player.pitch,
            fov_deg: 72.0,
        };
        if let Err(err) = self.renderer.render(&self.world, &camera) {
            tracing::error!("render error: {err:#}");
        }
    }

    fn break_block(&mut self) {
        let origin = self.player.eye();
        let direction = self.player.look_dir();
        if let Some(hit) = raycast(&self.world, origin, direction, 6.0) {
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
        if self
            .world
            .set_block(target.x, target.y, target.z, self.selected_block)
        {
            self.mark_dirty_around(target);
        }
    }

    fn mark_dirty_around(&mut self, pos: BlockPos) {
        let chunk = ChunkPos::from_world(pos.x, pos.z);
        self.renderer.mark_dirty(chunk);

        let local_x = pos.x.rem_euclid(CHUNK_SIZE_X as i32);
        let local_z = pos.z.rem_euclid(CHUNK_SIZE_Z as i32);
        if local_x == 0 {
            self.renderer.mark_dirty(ChunkPos::new(chunk.x - 1, chunk.z));
        }
        if local_x == CHUNK_SIZE_X as i32 - 1 {
            self.renderer.mark_dirty(ChunkPos::new(chunk.x + 1, chunk.z));
        }
        if local_z == 0 {
            self.renderer.mark_dirty(ChunkPos::new(chunk.x, chunk.z - 1));
        }
        if local_z == CHUNK_SIZE_Z as i32 - 1 {
            self.renderer.mark_dirty(ChunkPos::new(chunk.x, chunk.z + 1));
        }
    }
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
                tracing::error!("nie można uruchomić renderera: {err:#}");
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
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(size) => state.renderer.resize(size),
            WindowEvent::KeyboardInput { event, .. } => {
                let pressed = event.state == ElementState::Pressed;
                if let PhysicalKey::Code(code) = event.physical_key {
                    if pressed && !event.repeat {
                        match code {
                            KeyCode::Escape => {
                                let capture = !state.mouse_captured;
                                state.capture_mouse(capture);
                            }
                            KeyCode::Digit1 => state.selected_block = Block::Grass,
                            KeyCode::Digit2 => state.selected_block = Block::Dirt,
                            KeyCode::Digit3 => state.selected_block = Block::Stone,
                            KeyCode::Digit4 => state.selected_block = Block::Sand,
                            KeyCode::Digit5 => state.selected_block = Block::Log,
                            KeyCode::Digit6 => state.selected_block = Block::Leaves,
                            KeyCode::Digit7 => state.selected_block = Block::Planks,
                            KeyCode::Digit8 => state.selected_block = Block::Cobblestone,
                            KeyCode::Digit9 => state.selected_block = Block::Bedrock,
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
                        KeyCode::ControlLeft | KeyCode::ControlRight => {
                            state.keys.sprint = pressed
                        }
                        _ => {}
                    }
                }
            }
            WindowEvent::MouseInput {
                state: element_state,
                button,
                ..
            } => {
                if element_state == ElementState::Pressed && state.mouse_captured {
                    match button {
                        MouseButton::Left => state.break_block(),
                        MouseButton::Right => state.place_block(),
                        _ => {}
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

    fn device_event(
        &mut self,
        _event_loop: &ActiveEventLoop,
        _device_id: DeviceId,
        event: DeviceEvent,
    ) {
        if let Some(state) = self.state.as_mut() {
            if let DeviceEvent::MouseMotion { delta } = event {
                if state.mouse_captured {
                    state.player.yaw += delta.0 as f32 * MOUSE_SENSITIVITY;
                    state.player.pitch = (state.player.pitch
                        - delta.1 as f32 * MOUSE_SENSITIVITY)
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
