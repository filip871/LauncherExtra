use anyhow::{Context, Result};
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};

use extra_world::crafting::Recipe;
use extra_world::inventory::{ItemKind, ItemStack};
use extra_world::Block;

#[derive(Debug, Clone, Deserialize)]
pub struct ModManifest {
    pub id: String,
    pub name: String,
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub recipes: Vec<ModRecipe>,
}

fn default_version() -> String { "0.1.0".to_string() }

#[derive(Debug, Clone, Deserialize)]
pub struct ModRecipe {
    pub pattern: [Option<String>; 4], // item ids, 2x2
    pub output: String,
    #[serde(default = "default_count")]
    pub count: u8,
}
fn default_count() -> u8 { 1 }

#[derive(Debug, Clone)]
pub struct LoadedMod {
    pub manifest: ModManifest,
    pub path: PathBuf,
}

#[derive(Debug, Default)]
pub struct ModLoader {
    pub mods: Vec<LoadedMod>,
    pub recipes: Vec<Recipe>,
    pub errors: Vec<String>,
}

impl ModLoader {
    pub fn load_from_dir(dir: impl AsRef<Path>) -> Self {
        let mut loader = ModLoader::default();
        let dir = dir.as_ref();
        if !dir.exists() {
            let _ = fs::create_dir_all(dir);
            return loader;
        }
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) => { loader.errors.push(format!("mods dir: {e}")); return loader; }
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() { continue; }
            let manifest_path = path.join("mod.json");
            if !manifest_path.exists() { continue; }
            match load_mod(&manifest_path) {
                Ok(m) => {
                    let mut recipes = Vec::new();
                    for r in &m.recipes {
                        match convert_recipe(r) {
                            Ok(cr) => recipes.push(cr),
                            Err(e) => loader.errors.push(format!("{}: {e}", m.id)),
                        }
                    }
                    loader.recipes.extend(recipes);
                    loader.mods.push(LoadedMod { manifest: m, path });
                }
                Err(e) => loader.errors.push(format!("{}: {e}", path.display())),
            }
        }
        loader
    }

    pub fn mod_count(&self) -> usize { self.mods.len() }
}

fn load_mod(path: &Path) -> Result<ModManifest> {
    let txt = fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    let m: ModManifest = serde_json::from_str(&txt).with_context(|| format!("parse {}", path.display()))?;
    Ok(m)
}

fn parse_item(id: &str) -> Option<ItemKind> {
    let id = id.trim().to_lowercase();
    Some(match id.as_str() {
        "grass" => ItemKind::Block(Block::Grass),
        "dirt" => ItemKind::Block(Block::Dirt),
        "stone" => ItemKind::Block(Block::Stone),
        "sand" => ItemKind::Block(Block::Sand),
        "log" => ItemKind::Block(Block::Log),
        "leaves" => ItemKind::Block(Block::Leaves),
        "planks" => ItemKind::Block(Block::Planks),
        "cobblestone" => ItemKind::Block(Block::Cobblestone),
        "bedrock" => ItemKind::Block(Block::Bedrock),
        "water" => ItemKind::Block(Block::Water),
        "glass" => ItemKind::Block(Block::Glass),
        "brick" => ItemKind::Block(Block::Brick),
        "coal_ore" => ItemKind::Block(Block::CoalOre),
        "iron_ore" => ItemKind::Block(Block::IronOre),
        "snow" => ItemKind::Block(Block::Snow),
        "stick" => ItemKind::Stick,
        "wood_pickaxe" => ItemKind::WoodPickaxe,
        "stone_pickaxe" => ItemKind::StonePickaxe,
        "wood_sword" => ItemKind::WoodSword,
        _ => return None,
    })
}

fn convert_recipe(r: &ModRecipe) -> Result<Recipe> {
    let mut pattern = [None; 4];
    for (i, p) in r.pattern.iter().enumerate() {
        pattern[i] = match p {
            Some(id) => Some(parse_item(id).with_context(|| format!("unknown item {id}"))?),
            None => None,
        };
    }
    let out_kind = parse_item(&r.output).with_context(|| format!("unknown output {}", r.output))?;
    Ok(Recipe { pattern, output: ItemStack::new(out_kind, r.count) })
}
