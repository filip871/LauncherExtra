//! Renderer: chunk meshing, camera, lighting, sky, day/night and HUD (wgpu).

use anyhow::Result;
use glam::{Mat4, Vec3};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use wgpu::util::DeviceExt;
use winit::dpi::PhysicalSize;
use winit::window::Window;

use extra_world::{
    hash2, Block, Chunk, ChunkPos, Face, World, CHUNK_SIZE_X, CHUNK_SIZE_Y, CHUNK_SIZE_Z,
};

const ATLAS_TILE: u32 = 16;
const ATLAS_COLS: u32 = 8;
const ATLAS_ROWS: u32 = 4;
const ATLAS_W: u32 = ATLAS_TILE * ATLAS_COLS;
const ATLAS_H: u32 = ATLAS_TILE * ATLAS_ROWS;

#[derive(Debug, Clone)]
pub struct Camera {
    pub position: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub fov_deg: f32,
}

impl Default for Camera {
    fn default() -> Self {
        Self {
            position: Vec3::new(8.5, 70.0, 8.5),
            yaw: 0.0,
            pitch: -0.15,
            fov_deg: 72.0,
        }
    }
}

impl Camera {
    pub fn view_proj(&self, aspect: f32) -> Mat4 {
        let forward = Vec3::new(
            self.yaw.cos() * self.pitch.cos(),
            self.pitch.sin(),
            self.yaw.sin() * self.pitch.cos(),
        )
        .normalize();
        let view = Mat4::look_to_rh(self.position, forward, Vec3::Y);
        let proj = Mat4::perspective_rh(self.fov_deg.to_radians(), aspect.max(0.1), 0.1, 500.0);
        proj * view
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug, bytemuck::Pod, bytemuck::Zeroable)]
struct CameraUniform {
    view_proj: [[f32; 4]; 4],
    position: [f32; 4],
    screen: [f32; 4], // w,h,time_of_day,sun_height
}

#[repr(C)]
#[derive(Copy, Clone, Debug, bytemuck::Pod, bytemuck::Zeroable)]
struct Vertex {
    position: [f32; 3],
    normal: [f32; 3],
    uv: [f32; 2],
}

impl Vertex {
    const ATTRIBS: [wgpu::VertexAttribute; 3] =
        wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2];

    fn layout() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Self>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &Self::ATTRIBS,
        }
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub struct UiVertex {
    pos: [f32; 2],
    uv: [f32; 2],
    color: [f32; 4],
}

impl UiVertex {
    const ATTRIBS: [wgpu::VertexAttribute; 3] =
        wgpu::vertex_attr_array![0 => Float32x2, 1 => Float32x2, 2 => Float32x4];
    fn layout() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Self>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &Self::ATTRIBS,
        }
    }
}

struct ChunkMesh {
    vertex_buffer: wgpu::Buffer,
    index_buffer: wgpu::Buffer,
    index_count: u32,
}

pub struct Renderer {
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    size: PhysicalSize<u32>,
    depth_view: wgpu::TextureView,
    world_pipeline: wgpu::RenderPipeline,
    sky_pipeline: wgpu::RenderPipeline,
    crosshair_pipeline: wgpu::RenderPipeline,
    ui_pipeline: wgpu::RenderPipeline,
    camera_buffer: wgpu::Buffer,
    bind_group: wgpu::BindGroup,
    chunk_meshes: HashMap<ChunkPos, ChunkMesh>,
    dirty: HashSet<ChunkPos>,
}

impl Renderer {
    pub fn new(window: Arc<Window>) -> Result<Self> {
        let size = window.inner_size();
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::all(),
            dx12_shader_compiler: Default::default(),
            flags: Default::default(),
            gles_minor_version: Default::default(),
        });
        let surface = instance.create_surface(window.clone())?;
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: Some(&surface),
            force_fallback_adapter: false,
        }))
        .ok_or_else(|| anyhow::anyhow!("nie znaleziono adaptera GPU (DirectX 12/Vulkan)"))?;

        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                label: Some("ExtraEngine device"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default(),
            },
            None,
        ))?;

        let caps = surface.get_capabilities(&adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.is_srgb())
            .unwrap_or(caps.formats[0]);
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            width: size.width.max(1),
            height: size.height.max(1),
            present_mode: wgpu::PresentMode::AutoVsync,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &config);

        let depth_view = create_depth_view(&device, &config);

        let camera_uniform = CameraUniform {
            view_proj: Mat4::IDENTITY.to_cols_array_2d(),
            position: [0.0, 0.0, 0.0, 1.0],
            screen: [config.width as f32, config.height as f32, 0.25, 1.0],
        };
        let camera_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("camera uniform"),
            contents: bytemuck::bytes_of(&camera_uniform),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });

        let atlas_pixels = build_atlas();
        let atlas_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("block atlas"),
            size: wgpu::Extent3d {
                width: ATLAS_W,
                height: ATLAS_H,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            wgpu::ImageCopyTexture {
                texture: &atlas_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &atlas_pixels,
            wgpu::ImageDataLayout {
                offset: 0,
                bytes_per_row: Some(4 * ATLAS_W),
                rows_per_image: Some(ATLAS_H),
            },
            wgpu::Extent3d {
                width: ATLAS_W,
                height: ATLAS_H,
                depth_or_array_layers: 1,
            },
        );
        let atlas_view = atlas_texture.create_view(&wgpu::TextureViewDescriptor::default());
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("block sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Nearest,
            min_filter: wgpu::FilterMode::Nearest,
            mipmap_filter: wgpu::FilterMode::Nearest,
            ..Default::default()
        });

        let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("main bind group layout"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("main bind group"),
            layout: &bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: camera_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&atlas_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&sampler),
                },
            ],
        });

        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("extra engine shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader.wgsl").into()),
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("main pipeline layout"),
            bind_group_layouts: &[&bind_group_layout],
            push_constant_ranges: &[],
        });
        let _empty_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("sky pipeline layout"),
            bind_group_layouts: &[],
            push_constant_ranges: &[],
        });

        let world_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("world pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: "vs",
                compilation_options: Default::default(),
                buffers: &[Vertex::layout()],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: "fs",
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                strip_index_format: None,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: None, // keep simple for translucent blocks
                unclipped_depth: false,
                polygon_mode: wgpu::PolygonMode::Fill,
                conservative: false,
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth32Float,
                depth_write_enabled: true,
                depth_compare: wgpu::CompareFunction::Less,
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
        });

        let sky_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("sky pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: "sky_vs",
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: "sky_fs",
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::REPLACE),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth32Float,
                depth_write_enabled: false,
                depth_compare: wgpu::CompareFunction::Always,
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
        });

        let crosshair_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("crosshair pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: "cross_vs",
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: "cross_fs",
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth32Float,
                depth_write_enabled: false,
                depth_compare: wgpu::CompareFunction::Always,
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
        });

        let ui_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("ui pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: "ui_vs",
                compilation_options: Default::default(),
                buffers: &[UiVertex::layout()],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: "ui_fs",
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth32Float,
                depth_write_enabled: false,
                depth_compare: wgpu::CompareFunction::Always,
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
        });

        Ok(Self {
            surface,
            device,
            queue,
            config,
            size,
            depth_view,
            world_pipeline,
            sky_pipeline,
            crosshair_pipeline,
            ui_pipeline,
            camera_buffer,
            bind_group,
            chunk_meshes: HashMap::new(),
            dirty: HashSet::new(),
        })
    }

    pub fn size(&self) -> PhysicalSize<u32> {
        self.size
    }

    pub fn resize(&mut self, size: PhysicalSize<u32>) {
        self.size = size;
        if size.width == 0 || size.height == 0 {
            return;
        }
        self.config.width = size.width;
        self.config.height = size.height;
        self.surface.configure(&self.device, &self.config);
        self.depth_view = create_depth_view(&self.device, &self.config);
    }

    pub fn mark_dirty(&mut self, pos: ChunkPos) {
        self.dirty.insert(pos);
    }

    pub fn unmark_dirty(&mut self, pos: ChunkPos) {
        self.dirty.remove(&pos);
    }

    pub fn remove_chunk(&mut self, pos: ChunkPos) {
        self.chunk_meshes.remove(&pos);
        self.dirty.remove(&pos);
    }

    pub fn mark_all_dirty(&mut self) {
        self.chunk_meshes.clear();
    }

    pub fn mesh_count(&self) -> usize {
        self.chunk_meshes.len()
    }

    pub fn render(
        &mut self,
        world: &World,
        camera: &Camera,
        time_of_day: f32,
        hotbar: &[Block],
        selected: usize,
        extra_ui: &[UiVertex],
    ) -> Result<()> {
        self.sync_meshes(world);

        let aspect = self.config.width as f32 / self.config.height.max(1) as f32;
        let sun_h = (time_of_day * std::f32::consts::TAU).sin();
        let uniform = CameraUniform {
            view_proj: camera.view_proj(aspect).to_cols_array_2d(),
            position: [camera.position.x, camera.position.y, camera.position.z, 1.0],
            screen: [
                self.config.width as f32,
                self.config.height as f32,
                time_of_day.rem_euclid(1.0),
                sun_h,
            ],
        };
        self.queue
            .write_buffer(&self.camera_buffer, 0, bytemuck::bytes_of(&uniform));

        let output = match self.surface.get_current_texture() {
            Ok(output) => output,
            Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                self.surface.configure(&self.device, &self.config);
                return Ok(());
            }
            Err(err) => return Err(anyhow::anyhow!("surface error: {err}")),
        };
        let view = output
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());

        let mut ui_vertices = build_hotbar_ui(self.config.width as f32, self.config.height as f32, hotbar, selected);
        ui_vertices.extend_from_slice(extra_ui);
        let ui_buffer = self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ui vertices"),
            contents: bytemuck::cast_slice(&ui_vertices),
            usage: wgpu::BufferUsages::VERTEX,
        });

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("main encoder"),
            });
        {
            let color_attachment = Some(wgpu::RenderPassColorAttachment {
                view: &view,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color {
                        r: 0.55,
                        g: 0.74,
                        b: 0.98,
                        a: 1.0,
                    }),
                    store: wgpu::StoreOp::Store,
                },
            });
            let depth_attachment = Some(wgpu::RenderPassDepthStencilAttachment {
                view: &self.depth_view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.0),
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            });
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("main pass"),
                color_attachments: &[color_attachment],
                depth_stencil_attachment: depth_attachment,
                timestamp_writes: None,
                occlusion_query_set: None,
            });

            pass.set_pipeline(&self.sky_pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            pass.draw(0..3, 0..1);

            pass.set_pipeline(&self.world_pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            for mesh in self.chunk_meshes.values() {
                pass.set_vertex_buffer(0, mesh.vertex_buffer.slice(..));
                pass.set_index_buffer(mesh.index_buffer.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(0..mesh.index_count, 0, 0..1);
            }

            pass.set_pipeline(&self.crosshair_pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            pass.draw(0..12, 0..1);

            pass.set_pipeline(&self.ui_pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            pass.set_vertex_buffer(0, ui_buffer.slice(..));
            pass.draw(0..ui_vertices.len() as u32, 0..1);
        }

        self.queue.submit(Some(encoder.finish()));
        output.present();
        Ok(())
    }

    fn sync_meshes(&mut self, world: &World) {
        let mut rebuilt = Vec::new();
        for chunk in world.chunks() {
            let pos = chunk.pos;
            let needs_rebuild = !self.chunk_meshes.contains_key(&pos) || self.dirty.contains(&pos);
            if !needs_rebuild {
                continue;
            }
            rebuilt.push(pos);
            if let Some(mesh) = build_chunk_mesh(world, chunk) {
                let vertex_buffer = self
                    .device
                    .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("chunk vertices"),
                        contents: bytemuck::cast_slice(&mesh.vertices),
                        usage: wgpu::BufferUsages::VERTEX,
                    });
                let index_buffer = self
                    .device
                    .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("chunk indices"),
                        contents: bytemuck::cast_slice(&mesh.indices),
                        usage: wgpu::BufferUsages::INDEX,
                    });
                self.chunk_meshes.insert(
                    pos,
                    ChunkMesh {
                        vertex_buffer,
                        index_buffer,
                        index_count: mesh.indices.len() as u32,
                    },
                );
            } else {
                self.chunk_meshes.remove(&pos);
            }
        }
        for pos in rebuilt {
            self.dirty.remove(&pos);
        }

        // remove meshes for chunks no longer in world
        let live: HashSet<ChunkPos> = world.chunks().map(|c| c.pos).collect();
        self.chunk_meshes.retain(|p, _| live.contains(p));
    }
}

fn create_depth_view(device: &wgpu::Device, config: &wgpu::SurfaceConfiguration) -> wgpu::TextureView {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("depth texture"),
        size: wgpu::Extent3d {
            width: config.width.max(1),
            height: config.height.max(1),
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Depth32Float,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    });
    texture.create_view(&wgpu::TextureViewDescriptor::default())
}

struct MeshData {
    vertices: Vec<Vertex>,
    indices: Vec<u32>,
}

fn build_chunk_mesh(world: &World, chunk: &Chunk) -> Option<MeshData> {
    let mut vertices = Vec::new();
    let mut indices = Vec::new();
    let base_x = chunk.pos.x * CHUNK_SIZE_X as i32;
    let base_z = chunk.pos.z * CHUNK_SIZE_Z as i32;

    for y in 0..CHUNK_SIZE_Y as i32 {
        for z in 0..CHUNK_SIZE_Z as i32 {
            for x in 0..CHUNK_SIZE_X as i32 {
                let block = chunk.get(x, y, z);
                if block.is_air() {
                    continue;
                }
                let wx = base_x + x;
                let wy = y;
                let wz = base_z + z;
                for face in Face::ALL {
                    let (nx, ny, nz) = face.normal();
                    let neighbor = world.get_block(wx + nx, wy + ny, wz + nz);
                    let should_draw = if block.is_translucent() {
                        neighbor.is_air() || (neighbor.is_translucent() && neighbor != block)
                    } else {
                        !neighbor.is_opaque()
                    };
                    if !should_draw {
                        continue;
                    }
                    push_face(&mut vertices, &mut indices, wx, wy, wz, block, face);
                }
            }
        }
    }

    if indices.is_empty() {
        None
    } else {
        Some(MeshData { vertices, indices })
    }
}

fn push_face(
    vertices: &mut Vec<Vertex>,
    indices: &mut Vec<u32>,
    x: i32,
    y: i32,
    z: i32,
    block: Block,
    face: Face,
) {
    let (nx, ny, nz) = face.normal();
    let (fx, fy, fz) = (x as f32, y as f32, z as f32);
    let (x1, y1, z1) = (fx + 1.0, fy + 1.0, fz + 1.0);
    let corners: [(f32, f32, f32); 4] = match face {
        Face::PosX => [(x1, fy, z1), (x1, fy, fz), (x1, y1, fz), (x1, y1, z1)],
        Face::NegX => [(fx, fy, fz), (fx, fy, z1), (fx, y1, z1), (fx, y1, fz)],
        Face::PosY => [(fx, y1, fz), (x1, y1, fz), (x1, y1, z1), (fx, y1, z1)],
        Face::NegY => [(fx, fy, z1), (x1, fy, z1), (x1, fy, fz), (fx, fy, fz)],
        Face::PosZ => [(fx, fy, z1), (x1, fy, z1), (x1, y1, z1), (fx, y1, z1)],
        Face::NegZ => [(x1, fy, fz), (fx, fy, fz), (fx, y1, fz), (x1, y1, fz)],
    };

    let tile = block.atlas_tile(face);
    let tx = tile % ATLAS_COLS;
    let ty = tile / ATLAS_COLS;
    let inset = 0.0008;
    let u0 = tx as f32 / ATLAS_COLS as f32 + inset;
    let u1 = (tx + 1) as f32 / ATLAS_COLS as f32 - inset;
    let v0 = ty as f32 / ATLAS_ROWS as f32 + inset;
    let v1 = (ty + 1) as f32 / ATLAS_ROWS as f32 - inset;
    let uvs = [(u0, v1), (u1, v1), (u1, v0), (u0, v0)];

    let start = vertices.len() as u32;
    for (index, (cx, cy, cz)) in corners.iter().enumerate() {
        vertices.push(Vertex {
            position: [*cx, *cy, *cz],
            normal: [nx as f32, ny as f32, nz as f32],
            uv: [uvs[index].0, uvs[index].1],
        });
    }
    indices.extend_from_slice(&[start, start + 1, start + 2, start, start + 2, start + 3]);
}

fn push_ui_quad(out: &mut Vec<UiVertex>, x: f32, y: f32, w: f32, h: f32, uv: [[f32; 2]; 4], color: [f32; 4]) {
    let verts = [
        UiVertex { pos: [x, y + h], uv: uv[0], color },
        UiVertex { pos: [x + w, y + h], uv: uv[1], color },
        UiVertex { pos: [x + w, y], uv: uv[2], color },
        UiVertex { pos: [x, y + h], uv: uv[0], color },
        UiVertex { pos: [x + w, y], uv: uv[2], color },
        UiVertex { pos: [x, y], uv: uv[3], color },
    ];
    out.extend_from_slice(&verts);
}

fn build_hotbar_ui(screen_w: f32, screen_h: f32, hotbar: &[Block], selected: usize) -> Vec<UiVertex> {
    let mut out = Vec::new();
    if hotbar.is_empty() { return out; }
    let slot = 44.0f32;
    let pad = 4.0f32;
    let count = hotbar.len() as f32;
    let total_w = count * slot + (count - 1.0) * pad;
    let start_x = (screen_w - total_w) * 0.5;
    let y = screen_h - slot - 18.0;

    // background bar
    push_ui_quad(&mut out, start_x - 8.0, y - 8.0, total_w + 16.0, slot + 16.0,
        [[-1.0,-1.0],[-1.0,-1.0],[-1.0,-1.0],[-1.0,-1.0]],
        [0.0, 0.0, 0.0, 0.35]);

    for (i, block) in hotbar.iter().enumerate() {
        let x = start_x + i as f32 * (slot + pad);
        let sel = i == selected;
        let bg = if sel { [1.0, 1.0, 1.0, 0.28] } else { [0.1, 0.1, 0.1, 0.35] };
        push_ui_quad(&mut out, x, y, slot, slot,
            [[-1.0,-1.0],[-1.0,-1.0],[-1.0,-1.0],[-1.0,-1.0]], bg);

        let border = if sel { [1.0, 1.0, 1.0, 0.95] } else { [0.6, 0.6, 0.6, 0.45] };
        let t = 2.0;
        // border as 4 thin quads
        push_ui_quad(&mut out, x, y, slot, t, [[-1.0,-1.0];4], border);
        push_ui_quad(&mut out, x, y + slot - t, slot, t, [[-1.0,-1.0];4], border);
        push_ui_quad(&mut out, x, y, t, slot, [[-1.0,-1.0];4], border);
        push_ui_quad(&mut out, x + slot - t, y, t, slot, [[-1.0,-1.0];4], border);

        // block icon from atlas (use top face tile)
        let tile = block.atlas_tile(Face::PosY);
        let tx = tile % ATLAS_COLS;
        let ty = tile / ATLAS_COLS;
        let inset = 0.002;
        let u0 = tx as f32 / ATLAS_COLS as f32 + inset;
        let u1 = (tx + 1) as f32 / ATLAS_COLS as f32 - inset;
        let v0 = ty as f32 / ATLAS_ROWS as f32 + inset;
        let v1 = (ty + 1) as f32 / ATLAS_ROWS as f32 - inset;
        let icon_pad = 7.0;
        push_ui_quad(&mut out, x + icon_pad, y + icon_pad, slot - icon_pad * 2.0, slot - icon_pad * 2.0,
            [[u0, v1], [u1, v1], [u1, v0], [u0, v0]],
            [1.0, 1.0, 1.0, 1.0]);
    }
    out
}

fn build_atlas() -> Vec<u8> {
    let mut pixels = vec![0u8; (ATLAS_W * ATLAS_H * 4) as usize];
    let tile_count = ATLAS_COLS * ATLAS_ROWS;
    for tile in 0..tile_count {
        let tile_x = tile % ATLAS_COLS;
        let tile_y = tile / ATLAS_COLS;
        for y in 0..ATLAS_TILE {
            for x in 0..ATLAS_TILE {
                let color = tile_pixel(tile, x, y);
                let px = tile_x * ATLAS_TILE + x;
                let py = tile_y * ATLAS_TILE + y;
                let index = ((py * ATLAS_W + px) * 4) as usize;
                pixels[index..index + 4].copy_from_slice(&color);
            }
        }
    }
    pixels
}

fn noise(tile: u32, x: u32, y: u32) -> f32 {
    let h = hash2(x as i32, y as i32, tile.wrapping_mul(2_654_435_761) ^ 0x9e37_79b9);
    ((h & 0xff) as f32) / 127.5 - 1.0
}

fn shade(base: [u8; 3], delta: f32) -> [u8; 4] {
    let r = (base[0] as f32 + delta).clamp(0.0, 255.0) as u8;
    let g = (base[1] as f32 + delta).clamp(0.0, 255.0) as u8;
    let b = (base[2] as f32 + delta).clamp(0.0, 255.0) as u8;
    [r, g, b, 255]
}

fn shade_a(base: [u8; 4], delta: f32) -> [u8; 4] {
    let r = (base[0] as f32 + delta).clamp(0.0, 255.0) as u8;
    let g = (base[1] as f32 + delta).clamp(0.0, 255.0) as u8;
    let b = (base[2] as f32 + delta).clamp(0.0, 255.0) as u8;
    [r, g, b, base[3]]
}

fn tile_pixel(tile: u32, x: u32, y: u32) -> [u8; 4] {
    let n = noise(tile, x, y);
    let h = hash2(x as i32, y as i32, tile.wrapping_mul(7919) ^ 0x45d9_f3b);
    match tile {
        // 0 Grass top
        0 => { let mut d = n * 12.0; if h % 11 == 0 { d -= 14.0; } shade([92,152,62], d) }
        // 1 Grass side
        1 => {
            let grass_depth = 3 + (x.wrapping_mul(7) % 3);
            if y < grass_depth { shade([88,146,60], n*10.0) }
            else { shade([120,85,56], n*9.0 - if h%13==0 {12.0} else {0.0}) }
        }
        // 2 Dirt
        2 => shade([120,85,56], n*10.0 - if h%13==0 {14.0} else {0.0}),
        // 3 Stone
        3 => shade([130,130,133], n*13.0 - if h%17==0 {18.0} else {0.0}),
        // 4 Sand
        4 => shade([222,205,152], n*8.0 - if h%19==0 {10.0} else {0.0}),
        // 5 Log side
        5 => { let streak = ((x.wrapping_mul(31)+y.wrapping_mul(3))%7) as f32 - 3.0; shade([104,74,44], n*7.0 + streak*1.6) }
        // 6 Log top
        6 => {
            let dx = x as f32 - 7.5; let dy = y as f32 - 7.5;
            let dist = (dx*dx+dy*dy).sqrt();
            let ring = (dist*1.35) as i32 % 3;
            let base = if ring==0 {[128,94,54]} else {[158,118,70]};
            shade(base, n*5.0)
        }
        // 7 Leaves
        7 => { let mut d = n*16.0; if h%7==0 { d -= 24.0; } shade([56,112,44], d) }
        // 8 Planks
        8 => {
            let seam = x == 0 || x == 7; let line = y % 5 == 0;
            let base = if seam || line {[132,96,56]} else {[172,132,82]};
            shade(base, n*6.0)
        }
        // 9 Cobblestone
        9 => {
            let patch = (x/4 + y/4) % 3 + (h%3) as u32;
            let base = match patch % 3 { 0=>[104,104,106], 1=>[132,132,134], _=>[118,118,120] };
            shade(base, n*9.0)
        }
        // 10 Bedrock
        10 => { let blocky = ((x/4+y/4)%2) as f32 * 16.0; shade([62,62,66], n*10.0 - blocky) }
        // 11 Water
        11 => shade_a([55, 110, 210, 150], n*6.0),
        // 12 Glass
        12 => {
            let edge = x==0 || x==15 || y==0 || y==15;
            if edge { [200,230,255,210] } else { shade_a([190,225,245,70], n*4.0) }
        }
        // 13 Brick
        13 => {
            let row = y / 4;
            let offset = if row % 2 == 0 { 0 } else { 4 };
            let bx = (x + offset) % 8;
            let mortar = y % 4 == 3 || bx == 7;
            if mortar { shade([190,185,175], n*4.0) } else { shade([160,78,58], n*8.0) }
        }
        // 14 Coal ore
        14 => {
            let base = shade([130,130,133], n*13.0);
            if h % 9 == 0 { shade([35,35,38], n*4.0) } else { base }
        }
        // 15 Iron ore
        15 => {
            let base = shade([130,130,133], n*13.0);
            if h % 10 == 0 { shade([200,170,140], n*4.0) } else { base }
        }
        // 16 Snow top
        16 => shade([235,242,248], n*5.0),
        // 17 Snow side (grass side with snow)
        17 => {
            let snow_depth = 4 + (x.wrapping_mul(5) % 2);
            if y < snow_depth { shade([235,242,248], n*5.0) }
            else { shade([120,85,56], n*8.0) }
        }
        _ => [255, 0, 255, 255],
    }
}

// ---- Simple UI helpers / bitmap font ----

#[derive(Clone, Copy)]
pub struct Rect { pub x: f32, pub y: f32, pub w: f32, pub h: f32, pub color: [f32;4] }

pub fn ui_solid(out: &mut Vec<UiVertex>, r: Rect) {
    push_ui_quad(out, r.x, r.y, r.w, r.h, [[-1.0,-1.0];4], r.color);
}

fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch {
        'A' => [0b01110,0b10001,0b10001,0b11111,0b10001,0b10001,0b10001],
        'B' => [0b11110,0b10001,0b11110,0b10001,0b10001,0b10001,0b11110],
        'C' => [0b01110,0b10001,0b10000,0b10000,0b10000,0b10001,0b01110],
        'D' => [0b11110,0b10001,0b10001,0b10001,0b10001,0b10001,0b11110],
        'E' => [0b11111,0b10000,0b11110,0b10000,0b10000,0b10000,0b11111],
        'F' => [0b11111,0b10000,0b11110,0b10000,0b10000,0b10000,0b10000],
        'G' => [0b01110,0b10001,0b10000,0b10111,0b10001,0b10001,0b01110],
        'H' => [0b10001,0b10001,0b11111,0b10001,0b10001,0b10001,0b10001],
        'I' => [0b01110,0b00100,0b00100,0b00100,0b00100,0b00100,0b01110],
        'J' => [0b00111,0b00010,0b00010,0b00010,0b00010,0b10010,0b01100],
        'K' => [0b10001,0b10010,0b11100,0b10010,0b10001,0b10001,0b10001],
        'L' => [0b10000,0b10000,0b10000,0b10000,0b10000,0b10000,0b11111],
        'M' => [0b10001,0b11011,0b10101,0b10101,0b10001,0b10001,0b10001],
        'N' => [0b10001,0b11001,0b10101,0b10011,0b10001,0b10001,0b10001],
        'O' => [0b01110,0b10001,0b10001,0b10001,0b10001,0b10001,0b01110],
        'P' => [0b11110,0b10001,0b10001,0b11110,0b10000,0b10000,0b10000],
        'Q' => [0b01110,0b10001,0b10001,0b10001,0b10101,0b10010,0b01101],
        'R' => [0b11110,0b10001,0b10001,0b11110,0b10100,0b10010,0b10001],
        'S' => [0b01111,0b10000,0b10000,0b01110,0b00001,0b00001,0b11110],
        'T' => [0b11111,0b00100,0b00100,0b00100,0b00100,0b00100,0b00100],
        'U' => [0b10001,0b10001,0b10001,0b10001,0b10001,0b10001,0b01110],
        'V' => [0b10001,0b10001,0b10001,0b10001,0b10001,0b01010,0b00100],
        'W' => [0b10001,0b10001,0b10001,0b10101,0b10101,0b10101,0b01010],
        'X' => [0b10001,0b10001,0b01010,0b00100,0b01010,0b10001,0b10001],
        'Y' => [0b10001,0b10001,0b01010,0b00100,0b00100,0b00100,0b00100],
        'Z' => [0b11111,0b00001,0b00010,0b00100,0b01000,0b10000,0b11111],
        '0' => [0b01110,0b10001,0b10011,0b10101,0b11001,0b10001,0b01110],
        '1' => [0b00100,0b01100,0b00100,0b00100,0b00100,0b00100,0b01110],
        '2' => [0b01110,0b10001,0b00001,0b00010,0b00100,0b01000,0b11111],
        '3' => [0b11110,0b00001,0b00001,0b01110,0b00001,0b00001,0b11110],
        '4' => [0b00010,0b00110,0b01010,0b10010,0b11111,0b00010,0b00010],
        '5' => [0b11111,0b10000,0b11110,0b00001,0b00001,0b10001,0b01110],
        '6' => [0b01110,0b10000,0b11110,0b10001,0b10001,0b10001,0b01110],
        '7' => [0b11111,0b00001,0b00010,0b00100,0b01000,0b01000,0b01000],
        '8' => [0b01110,0b10001,0b10001,0b01110,0b10001,0b10001,0b01110],
        '9' => [0b01110,0b10001,0b10001,0b01111,0b00001,0b00001,0b01110],
        ':' => [0b00000,0b00100,0b00000,0b00000,0b00000,0b00100,0b00000],
        '.' => [0b00000,0b00000,0b00000,0b00000,0b00000,0b00110,0b00110],
        '-' => [0b00000,0b00000,0b00000,0b11111,0b00000,0b00000,0b00000],
        '+' => [0b00000,0b00100,0b00100,0b11111,0b00100,0b00100,0b00000],
        '/' => [0b00001,0b00010,0b00100,0b01000,0b10000,0b00000,0b00000],
        '>' => [0b10000,0b01000,0b00100,0b00010,0b00100,0b01000,0b10000],
        '<' => [0b00001,0b00010,0b00100,0b01000,0b00100,0b00010,0b00001],
        ' ' => [0,0,0,0,0,0,0],
        _ => [0b11111,0b10001,0b00010,0b00100,0b00100,0b00000,0b00100],
    }
}

pub fn ui_text(out: &mut Vec<UiVertex>, text: &str, x: f32, y: f32, scale: f32, color: [f32;4]) {
    let mut cx = x;
    for ch in text.chars() {
        let uc = ch.to_ascii_uppercase();
        let g = glyph_5x7(uc);
        for (row, bits) in g.iter().enumerate() {
            for col in 0..5 {
                if (bits >> (4 - col)) & 1 == 1 {
                    ui_solid(out, Rect { x: cx + col as f32 * scale, y: y + row as f32 * scale, w: scale, h: scale, color });
                }
            }
        }
        cx += 6.0 * scale;
    }
}

pub fn ui_button(out: &mut Vec<UiVertex>, text: &str, x: f32, y: f32, w: f32, h: f32, hovered: bool) -> Rect {
    let bg = if hovered { [0.35,0.35,0.35,0.92] } else { [0.18,0.18,0.18,0.88] };
    let border = if hovered { [1.0,1.0,1.0,0.95] } else { [0.7,0.7,0.7,0.8] };
    ui_solid(out, Rect { x, y, w, h, color: bg });
    ui_solid(out, Rect { x, y, w, h, color: [0.0,0.0,0.0,0.0] }); // no-op keep
    let t=2.0;
    ui_solid(out, Rect{x,y,w,h:t,color:border});
    ui_solid(out, Rect{x,y:y+h-t,w,h:t,color:border});
    ui_solid(out, Rect{x,y,w:t,h,color:border});
    ui_solid(out, Rect{x:x+w-t,y,w:t,h,color:border});
    let scale = (h * 0.35 / 7.0).clamp(1.0, 3.0);
    let text_w = text.chars().count() as f32 * 6.0 * scale;
    ui_text(out, text, x + (w - text_w)*0.5, y + (h - 7.0*scale)*0.5, scale, [1.0,1.0,1.0,1.0]);
    Rect { x, y, w, h, color: bg }
}

pub fn ui_panel(out: &mut Vec<UiVertex>, x: f32, y: f32, w: f32, h: f32) {
    ui_solid(out, Rect { x, y, w, h, color: [0.0,0.0,0.0,0.62] });
    let border = [0.75,0.75,0.75,0.9];
    let t=2.0;
    ui_solid(out, Rect{x,y,w,h:t,color:border});
    ui_solid(out, Rect{x,y:y+h-t,w,h:t,color:border});
    ui_solid(out, Rect{x,y,w:t,h,color:border});
    ui_solid(out, Rect{x:x+w-t,y,w:t,h,color:border});
}

pub fn build_ui_vertices(screen_w: f32, screen_h: f32, hotbar: &[Block], selected: usize, extra: impl FnOnce(&mut Vec<UiVertex>, f32, f32)) -> Vec<UiVertex> {
    let mut out = build_hotbar_ui(screen_w, screen_h, hotbar, selected);
    extra(&mut out, screen_w, screen_h);
    out
}
