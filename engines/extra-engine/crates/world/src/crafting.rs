use crate::inventory::{ItemKind, ItemStack};
use crate::Block;

#[derive(Debug, Clone)]
pub struct Recipe {
    pub pattern: [Option<ItemKind>; 4], // 2x2, row-major
    pub output: ItemStack,
}

pub fn recipes() -> Vec<Recipe> {
    vec![
        Recipe {
            pattern: [Some(ItemKind::Block(Block::Log)), None, None, None],
            output: ItemStack::new(ItemKind::Block(Block::Planks), 4),
        },
        Recipe {
            pattern: [
                Some(ItemKind::Block(Block::Planks)), Some(ItemKind::Block(Block::Planks)),
                Some(ItemKind::Block(Block::Planks)), Some(ItemKind::Block(Block::Planks)),
            ],
            output: ItemStack::new(ItemKind::Block(Block::Cobblestone), 1), // placeholder crafting table substitute; keep simple
        },
        Recipe {
            pattern: [Some(ItemKind::Block(Block::Planks)), None, Some(ItemKind::Block(Block::Planks)), None],
            output: ItemStack::new(ItemKind::Stick, 4),
        },
        Recipe {
            pattern: [
                Some(ItemKind::Block(Block::Planks)), Some(ItemKind::Block(Block::Planks)),
                None, Some(ItemKind::Stick),
            ],
            output: ItemStack::new(ItemKind::WoodPickaxe, 1),
        },
        Recipe {
            pattern: [
                Some(ItemKind::Block(Block::Cobblestone)), Some(ItemKind::Block(Block::Cobblestone)),
                None, Some(ItemKind::Stick),
            ],
            output: ItemStack::new(ItemKind::StonePickaxe, 1),
        },
        Recipe {
            pattern: [
                Some(ItemKind::Block(Block::Planks)), None,
                Some(ItemKind::Block(Block::Planks)), None,
            ], // simplified sword pattern in 2x2 (not perfect MC but playable)
            output: ItemStack::new(ItemKind::WoodSword, 1),
        },
    ]
}

pub fn match_recipe(grid: &[Option<ItemKind>; 4], extra: &[Recipe]) -> Option<ItemStack> {
    for r in recipes().iter().chain(extra.iter()) {
        if &r.pattern == grid {
            return Some(r.output);
        }
    }
    let count = grid.iter().filter(|c| c.is_some()).count();
    if count == 1 {
        if grid.iter().any(|c| matches!(c, Some(ItemKind::Block(Block::Log)))) {
            return Some(ItemStack::new(ItemKind::Block(Block::Planks), 4));
        }
    }
    None
}
