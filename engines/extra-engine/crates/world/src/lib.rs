//! Chunks, block states, biomes, light, entities.
//!
//! Deterministic world layer: seeded terrain generation, chunk streaming,
//! and simple save/load (per-chunk files) for ExtraEngine.

pub mod crafting;
pub mod inventory;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub const CHUNK_SIZE_X: usize = 16;
pub const CHUNK_SIZE_Y: usize = 128;
pub const CHUNK_SIZE_Z: usize = 16;
pub const WORLD_MAGIC: &[u8; 4] = b"EXW1";
pub const WORLD_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
pub struct BlockPos {
    pub x: i32,
    pub y: i32,
    pub z: i32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Default)]
pub struct ChunkPos {
    pub x: i32,
    pub z: i32,
}

impl ChunkPos {
    pub fn new(x: i32, z: i32) -> Self {
        Self { x, z }
    }

    pub fn from_world(x: i32, z: i32) -> Self {
        Self {
            x: x.div_euclid(CHUNK_SIZE_X as i32),
            z: z.div_euclid(CHUNK_SIZE_Z as i32),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[repr(u8)]
pub enum Block {
    #[default]
    Air = 0,
    Grass,
    Dirt,
    Stone,
    Sand,
    Log,
    Leaves,
    Planks,
    Cobblestone,
    Bedrock,
    Water,
    Glass,
    Brick,
    CoalOre,
    IronOre,
    Snow,
}

impl Block {
    pub fn from_u8(value: u8) -> Self {
        match value {
            1 => Block::Grass,
            2 => Block::Dirt,
            3 => Block::Stone,
            4 => Block::Sand,
            5 => Block::Log,
            6 => Block::Leaves,
            7 => Block::Planks,
            8 => Block::Cobblestone,
            9 => Block::Bedrock,
            10 => Block::Water,
            11 => Block::Glass,
            12 => Block::Brick,
            13 => Block::CoalOre,
            14 => Block::IronOre,
            15 => Block::Snow,
            _ => Block::Air,
        }
    }

    pub fn is_air(self) -> bool {
        matches!(self, Block::Air)
    }

    pub fn is_solid(self) -> bool {
        !matches!(self, Block::Air | Block::Water)
    }

    /// Blocks that hide the face of a neighbouring block.
    pub fn is_opaque(self) -> bool {
        !matches!(self, Block::Air | Block::Water | Block::Glass | Block::Leaves)
    }

    pub fn is_translucent(self) -> bool {
        matches!(self, Block::Water | Block::Glass | Block::Leaves)
    }

    pub fn name(self) -> &'static str {
        match self {
            Block::Air => "Powietrze",
            Block::Grass => "Trawa",
            Block::Dirt => "Ziemia",
            Block::Stone => "Kamień",
            Block::Sand => "Piasek",
            Block::Log => "Drewno",
            Block::Leaves => "Liście",
            Block::Planks => "Deski",
            Block::Cobblestone => "Bruk",
            Block::Bedrock => "Bedrock",
            Block::Water => "Woda",
            Block::Glass => "Szkło",
            Block::Brick => "Cegły",
            Block::CoalOre => "Ruda węgla",
            Block::IronOre => "Ruda żelaza",
            Block::Snow => "Śnieg",
        }
    }

    /// 4x4 atlas tile index.
    pub fn atlas_tile(self, face: Face) -> u32 {
        match self {
            Block::Air => 0,
            Block::Grass => match face {
                Face::PosY => 0,
                Face::NegY => 2,
                _ => 1,
            },
            Block::Dirt => 2,
            Block::Stone => 3,
            Block::Sand => 4,
            Block::Log => match face {
                Face::PosY | Face::NegY => 6,
                _ => 5,
            },
            Block::Leaves => 7,
            Block::Planks => 8,
            Block::Cobblestone => 9,
            Block::Bedrock => 10,
            Block::Water => 11,
            Block::Glass => 12,
            Block::Brick => 13,
            Block::CoalOre => 14,
            Block::IronOre => 15,
            Block::Snow => match face {
                Face::PosY => 16,
                Face::NegY => 2,
                _ => 17,
            },
        }
    }

    pub fn hotbar_blocks() -> &'static [Block] {
        &[
            Block::Grass,
            Block::Dirt,
            Block::Stone,
            Block::Sand,
            Block::Log,
            Block::Leaves,
            Block::Planks,
            Block::Cobblestone,
            Block::Brick,
        ]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Face {
    PosX,
    NegX,
    PosY,
    NegY,
    PosZ,
    NegZ,
}

impl Face {
    pub const ALL: [Face; 6] = [
        Face::PosX,
        Face::NegX,
        Face::PosY,
        Face::NegY,
        Face::PosZ,
        Face::NegZ,
    ];

    pub fn normal(self) -> (i32, i32, i32) {
        match self {
            Face::PosX => (1, 0, 0),
            Face::NegX => (-1, 0, 0),
            Face::PosY => (0, 1, 0),
            Face::NegY => (0, -1, 0),
            Face::PosZ => (0, 0, 1),
            Face::NegZ => (0, 0, -1),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chunk {
    pub pos: ChunkPos,
    pub blocks: Vec<Block>,
    #[serde(default)]
    pub dirty: bool,
}

impl Chunk {
    pub fn new(pos: ChunkPos) -> Self {
        Self {
            pos,
            blocks: vec![Block::Air; CHUNK_SIZE_X * CHUNK_SIZE_Y * CHUNK_SIZE_Z],
            dirty: false,
        }
    }

    #[inline]
    fn index(x: usize, y: usize, z: usize) -> usize {
        (y * CHUNK_SIZE_Z + z) * CHUNK_SIZE_X + x
    }

    #[inline]
    pub fn get(&self, x: i32, y: i32, z: i32) -> Block {
        if x < 0
            || y < 0
            || z < 0
            || x >= CHUNK_SIZE_X as i32
            || y >= CHUNK_SIZE_Y as i32
            || z >= CHUNK_SIZE_Z as i32
        {
            return Block::Air;
        }
        self.blocks[Self::index(x as usize, y as usize, z as usize)]
    }

    #[inline]
    pub fn set(&mut self, x: i32, y: i32, z: i32, block: Block) {
        if x < 0
            || y < 0
            || z < 0
            || x >= CHUNK_SIZE_X as i32
            || y >= CHUNK_SIZE_Y as i32
            || z >= CHUNK_SIZE_Z as i32
        {
            return;
        }
        let index = Self::index(x as usize, y as usize, z as usize);
        if self.blocks[index] != block {
            self.blocks[index] = block;
            self.dirty = true;
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorldMeta {
    pub version: u32,
    pub seed: u32,
    pub spawn_x: i32,
    pub spawn_y: i32,
    pub spawn_z: i32,
    pub time_of_day: f32,
}

impl Default for WorldMeta {
    fn default() -> Self {
        Self {
            version: WORLD_VERSION,
            seed: 1337,
            spawn_x: 8,
            spawn_y: 70,
            spawn_z: 8,
            time_of_day: 0.25, // morning
        }
    }
}

#[derive(Debug)]
pub struct World {
    chunks: HashMap<ChunkPos, Chunk>,
    pub meta: WorldMeta,
    save_dir: Option<PathBuf>,
}

impl Default for World {
    fn default() -> Self {
        Self::new(1337)
    }
}

impl World {
    pub fn new(seed: u32) -> Self {
        let mut meta = WorldMeta::default();
        meta.seed = seed;
        Self {
            chunks: HashMap::new(),
            meta,
            save_dir: None,
        }
    }

    pub fn seed(&self) -> u32 {
        self.meta.seed
    }

    pub fn set_save_dir(&mut self, dir: impl AsRef<Path>) {
        self.save_dir = Some(dir.as_ref().to_path_buf());
    }

    pub fn save_dir(&self) -> Option<&Path> {
        self.save_dir.as_deref()
    }

    pub fn chunk_count(&self) -> usize {
        self.chunks.len()
    }

    pub fn chunks(&self) -> impl Iterator<Item = &Chunk> {
        self.chunks.values()
    }

    pub fn chunks_mut(&mut self) -> impl Iterator<Item = &mut Chunk> {
        self.chunks.values_mut()
    }

    pub fn get_chunk(&self, pos: ChunkPos) -> Option<&Chunk> {
        self.chunks.get(&pos)
    }

    pub fn ensure_chunk(&mut self, pos: ChunkPos) -> &mut Chunk {
        if !self.chunks.contains_key(&pos) {
            let chunk = if let Some(dir) = &self.save_dir {
                load_chunk(dir, pos).unwrap_or_else(|| generate_chunk(pos, self.meta.seed))
            } else {
                generate_chunk(pos, self.meta.seed)
            };
            self.chunks.insert(pos, chunk);
        }
        self.chunks.get_mut(&pos).expect("chunk inserted")
    }

    /// Generate/load every chunk in a square around `center`. Returns positions that became available.
    pub fn generate_around(&mut self, center: ChunkPos, radius: i32) -> Vec<ChunkPos> {
        let mut touched = Vec::new();
        for dz in -radius..=radius {
            for dx in -radius..=radius {
                let pos = ChunkPos::new(center.x + dx, center.z + dz);
                let existed = self.chunks.contains_key(&pos);
                self.ensure_chunk(pos);
                if !existed {
                    touched.push(pos);
                }
            }
        }
        touched
    }

    /// Unload chunks far from center, saving dirty ones. Returns removed positions.
    pub fn unload_far(&mut self, center: ChunkPos, keep_radius: i32) -> Vec<ChunkPos> {
        let mut remove = Vec::new();
        for pos in self.chunks.keys().copied() {
            let dx = (pos.x - center.x).abs();
            let dz = (pos.z - center.z).abs();
            if dx > keep_radius || dz > keep_radius {
                remove.push(pos);
            }
        }
        for pos in &remove {
            if let Some(chunk) = self.chunks.get(pos) {
                if chunk.dirty {
                    if let Some(dir) = &self.save_dir {
                        let _ = save_chunk(dir, chunk);
                    }
                }
            }
            self.chunks.remove(pos);
        }
        remove
    }

    #[inline]
    pub fn get_block(&self, x: i32, y: i32, z: i32) -> Block {
        if y < 0 {
            return Block::Bedrock;
        }
        if y >= CHUNK_SIZE_Y as i32 {
            return Block::Air;
        }
        let cp = ChunkPos::from_world(x, z);
        let Some(chunk) = self.chunks.get(&cp) else {
            return Block::Air;
        };
        chunk.get(
            x.rem_euclid(CHUNK_SIZE_X as i32),
            y,
            z.rem_euclid(CHUNK_SIZE_Z as i32),
        )
    }

    pub fn set_block(&mut self, x: i32, y: i32, z: i32, block: Block) -> bool {
        if !(0..CHUNK_SIZE_Y as i32).contains(&y) {
            return false;
        }
        let cp = ChunkPos::from_world(x, z);
        let Some(chunk) = self.chunks.get_mut(&cp) else {
            return false;
        };
        chunk.set(
            x.rem_euclid(CHUNK_SIZE_X as i32),
            y,
            z.rem_euclid(CHUNK_SIZE_Z as i32),
            block,
        );
        true
    }

    #[inline]
    pub fn is_solid(&self, x: i32, y: i32, z: i32) -> bool {
        self.get_block(x, y, z).is_solid()
    }

    /// Y coordinate of the first air block above the terrain column.
    pub fn surface_y(&self, x: i32, z: i32) -> i32 {
        for y in (0..CHUNK_SIZE_Y as i32).rev() {
            if self.get_block(x, y, z).is_solid() {
                return y + 1;
            }
        }
        1
    }

    pub fn save_all(&mut self) -> std::io::Result<()> {
        let Some(dir) = self.save_dir.clone() else {
            return Ok(());
        };
        fs::create_dir_all(&dir)?;
        save_meta(&dir, &self.meta)?;
        for chunk in self.chunks.values_mut() {
            if chunk.dirty {
                save_chunk(&dir, chunk)?;
                chunk.dirty = false;
            }
        }
        Ok(())
    }

    pub fn load_or_create(save_dir: impl AsRef<Path>, seed: u32) -> std::io::Result<Self> {
        let save_dir = save_dir.as_ref().to_path_buf();
        fs::create_dir_all(&save_dir)?;
        let meta = load_meta(&save_dir).unwrap_or_else(|_| {
            let mut m = WorldMeta::default();
            m.seed = seed;
            m
        });
        let mut world = Self::new(meta.seed);
        world.meta = meta;
        world.save_dir = Some(save_dir);
        Ok(world)
    }

    pub fn dirty_chunk_positions(&self) -> Vec<ChunkPos> {
        self.chunks
            .values()
            .filter(|c| c.dirty)
            .map(|c| c.pos)
            .collect()
    }
}

fn meta_path(dir: &Path) -> PathBuf {
    dir.join("world.meta")
}

fn chunk_path(dir: &Path, pos: ChunkPos) -> PathBuf {
    dir.join(format!("chunk_{}_{}.bin", pos.x, pos.z))
}

fn save_meta(dir: &Path, meta: &WorldMeta) -> std::io::Result<()> {
    let path = meta_path(dir);
    let mut f = fs::File::create(path)?;
    f.write_all(WORLD_MAGIC)?;
    f.write_all(&meta.version.to_le_bytes())?;
    f.write_all(&meta.seed.to_le_bytes())?;
    f.write_all(&meta.spawn_x.to_le_bytes())?;
    f.write_all(&meta.spawn_y.to_le_bytes())?;
    f.write_all(&meta.spawn_z.to_le_bytes())?;
    f.write_all(&meta.time_of_day.to_le_bytes())?;
    Ok(())
}

fn load_meta(dir: &Path) -> std::io::Result<WorldMeta> {
    let mut f = fs::File::open(meta_path(dir))?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf)?;
    if buf.len() < 28 || &buf[0..4] != WORLD_MAGIC {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "bad world meta",
        ));
    }
    let version = u32::from_le_bytes(buf[4..8].try_into().unwrap());
    let seed = u32::from_le_bytes(buf[8..12].try_into().unwrap());
    let spawn_x = i32::from_le_bytes(buf[12..16].try_into().unwrap());
    let spawn_y = i32::from_le_bytes(buf[16..20].try_into().unwrap());
    let spawn_z = i32::from_le_bytes(buf[20..24].try_into().unwrap());
    let time_of_day = f32::from_le_bytes(buf[24..28].try_into().unwrap());
    Ok(WorldMeta {
        version,
        seed,
        spawn_x,
        spawn_y,
        spawn_z,
        time_of_day,
    })
}

fn save_chunk(dir: &Path, chunk: &Chunk) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let path = chunk_path(dir, chunk.pos);
    let mut f = fs::File::create(path)?;
    f.write_all(b"EXC1")?;
    f.write_all(&chunk.pos.x.to_le_bytes())?;
    f.write_all(&chunk.pos.z.to_le_bytes())?;
    for block in &chunk.blocks {
        f.write_all(&[*block as u8])?;
    }
    Ok(())
}

fn load_chunk(dir: &Path, pos: ChunkPos) -> Option<Chunk> {
    let path = chunk_path(dir, pos);
    let mut f = fs::File::open(path).ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    let expected = 4 + 4 + 4 + CHUNK_SIZE_X * CHUNK_SIZE_Y * CHUNK_SIZE_Z;
    if buf.len() < expected || &buf[0..4] != b"EXC1" {
        return None;
    }
    let x = i32::from_le_bytes(buf[4..8].try_into().ok()?);
    let z = i32::from_le_bytes(buf[8..12].try_into().ok()?);
    if x != pos.x || z != pos.z {
        return None;
    }
    let mut chunk = Chunk::new(pos);
    for (i, byte) in buf[12..expected].iter().enumerate() {
        chunk.blocks[i] = Block::from_u8(*byte);
    }
    chunk.dirty = false;
    Some(chunk)
}

/// Cheap deterministic hash used by terrain and the texture atlas.
pub fn hash2(x: i32, z: i32, seed: u32) -> u32 {
    let mut h = (x as u32)
        .wrapping_mul(374_761_393)
        .wrapping_add((z as u32).wrapping_mul(668_265_263))
        .wrapping_add(seed);
    h = (h ^ (h >> 13)).wrapping_mul(1_274_126_177);
    h ^ (h >> 16)
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

fn smoothstep(t: f32) -> f32 {
    t * t * (3.0 - 2.0 * t)
}

fn value_noise(x: f32, z: f32, seed: u32) -> f32 {
    let x0 = x.floor() as i32;
    let z0 = z.floor() as i32;
    let xf = smoothstep(x - x0 as f32);
    let zf = smoothstep(z - z0 as f32);
    let v00 = (hash2(x0, z0, seed) & 0xffff) as f32 / 65535.0;
    let v10 = (hash2(x0 + 1, z0, seed) & 0xffff) as f32 / 65535.0;
    let v01 = (hash2(x0, z0 + 1, seed) & 0xffff) as f32 / 65535.0;
    let v11 = (hash2(x0 + 1, z0 + 1, seed) & 0xffff) as f32 / 65535.0;
    let a = lerp(v00, v10, xf);
    let b = lerp(v01, v11, xf);
    lerp(a, b, zf)
}

fn fbm(x: f32, z: f32, seed: u32, octaves: u32) -> f32 {
    let mut sum = 0.0;
    let mut amp = 0.5;
    let mut freq = 1.0;
    let mut norm = 0.0;
    for i in 0..octaves {
        sum += amp * value_noise(x * freq, z * freq, seed.wrapping_add(i * 1013));
        norm += amp;
        amp *= 0.5;
        freq *= 2.0;
    }
    if norm > 0.0 { sum / norm } else { 0.0 }
}

fn terrain_height(wx: i32, wz: i32, seed: u32) -> i32 {
    let x = wx as f32;
    let z = wz as f32;
    let continental = fbm(x * 0.008, z * 0.008, seed ^ 0x11aa, 4);
    let hills = fbm(x * 0.03, z * 0.03, seed ^ 0x22bb, 4);
    let detail = fbm(x * 0.09, z * 0.09, seed ^ 0x33cc, 3);
    let h = 34.0 + continental * 28.0 + hills * 14.0 + detail * 4.0;
    h.round().clamp(4.0, (CHUNK_SIZE_Y - 20) as f32) as i32
}

fn biome_is_snowy(height: i32, wx: i32, wz: i32, seed: u32) -> bool {
    height > 74 || (height > 66 && hash2(wx / 8, wz / 8, seed ^ 0x55dd) % 5 == 0)
}

fn generate_chunk(pos: ChunkPos, seed: u32) -> Chunk {
    let mut chunk = Chunk::new(pos);
    let base_x = pos.x * CHUNK_SIZE_X as i32;
    let base_z = pos.z * CHUNK_SIZE_Z as i32;

    for x in 0..CHUNK_SIZE_X {
        for z in 0..CHUNK_SIZE_Z {
            let wx = base_x + x as i32;
            let wz = base_z + z as i32;
            let height = terrain_height(wx, wz, seed);
            let snowy = biome_is_snowy(height, wx, wz, seed);
            let sandy = height <= 45;
            for y in 0..=height {
                let block = if y == 0 {
                    Block::Bedrock
                } else if y == height {
                    if sandy {
                        Block::Sand
                    } else if snowy {
                        Block::Snow
                    } else {
                        Block::Grass
                    }
                } else if y >= height - 3 {
                    if sandy {
                        Block::Sand
                    } else {
                        Block::Dirt
                    }
                } else {
                    let ore_roll = hash2(wx, y, seed ^ ((wz as u32).wrapping_mul(131)));
                    if ore_roll % 170 == 0 && y < 50 {
                        Block::IronOre
                    } else if ore_roll % 95 == 0 && y < 70 {
                        Block::CoalOre
                    } else {
                        Block::Stone
                    }
                };
                chunk.set(x as i32, y, z as i32, block);
            }

            // Simple water level
            let water_level = 44;
            if height < water_level {
                for y in (height + 1)..=water_level {
                    if chunk.get(x as i32, y, z as i32).is_air() {
                        chunk.set(x as i32, y, z as i32, Block::Water);
                    }
                }
            }
        }
    }

    // Sparse trees, kept inside the chunk so no neighbour writes are needed.
    for x in 2..CHUNK_SIZE_X as i32 - 2 {
        for z in 2..CHUNK_SIZE_Z as i32 - 2 {
            let wx = base_x + x;
            let wz = base_z + z;
            let height = terrain_height(wx, wz, seed);
            if height <= 46 || biome_is_snowy(height, wx, wz, seed) {
                continue;
            }
            let r = hash2(wx, wz, seed ^ 0x9e37_79b9);
            if r % 113 != 0 {
                continue;
            }
            let top_block = chunk.get(x, height, z);
            if top_block != Block::Grass {
                continue;
            }

            let trunk_height = 4 + ((r >> 8) % 2) as i32;
            for dy in 1..=trunk_height {
                chunk.set(x, height + dy, z, Block::Log);
            }

            let top = height + trunk_height;
            for dy in -2i32..=2 {
                for dx in -2i32..=2 {
                    for dz in -2i32..=2 {
                        if dx.abs() + dz.abs() + dy.abs() > 4 {
                            continue;
                        }
                        let lx = x + dx;
                        let ly = top + dy;
                        let lz = z + dz;
                        if chunk.get(lx, ly, lz).is_air() {
                            chunk.set(lx, ly, lz, Block::Leaves);
                        }
                    }
                }
            }
        }
    }

    chunk.dirty = false; // freshly generated, can be regenerated; save only edited chunks
    chunk
}
