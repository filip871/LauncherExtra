use serde::{Deserialize, Serialize};

use crate::Block;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ItemKind {
    Block(Block),
    Stick,
    WoodPickaxe,
    StonePickaxe,
    WoodSword,
}

impl ItemKind {
    pub fn name(self) -> &'static str {
        match self {
            ItemKind::Block(b) => b.name(),
            ItemKind::Stick => "Patyk",
            ItemKind::WoodPickaxe => "Drewniany kilof",
            ItemKind::StonePickaxe => "Kamienny kilof",
            ItemKind::WoodSword => "Drewniany miecz",
        }
    }

    pub fn max_stack(self) -> u8 {
        match self {
            ItemKind::WoodPickaxe | ItemKind::StonePickaxe | ItemKind::WoodSword => 1,
            _ => 64,
        }
    }

    pub fn as_block(self) -> Option<Block> {
        match self {
            ItemKind::Block(b) => Some(b),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemStack {
    pub kind: ItemKind,
    pub count: u8,
}

impl ItemStack {
    pub fn new(kind: ItemKind, count: u8) -> Self {
        let count = count.min(kind.max_stack()).max(1);
        Self { kind, count }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Inventory {
    // 0-8 hotbar, 9-35 main inventory
    pub slots: Vec<Option<ItemStack>>,
    pub selected: usize,
}

impl Inventory {
    pub fn new() -> Self {
        let mut inv = Self {
            slots: vec![None; 36],
            selected: 0,
        };
        // Starter hotbar
        let starter = [
            Block::Grass,
            Block::Dirt,
            Block::Stone,
            Block::Sand,
            Block::Log,
            Block::Planks,
            Block::Cobblestone,
            Block::Brick,
            Block::Glass,
        ];
        for (i, b) in starter.into_iter().enumerate() {
            inv.slots[i] = Some(ItemStack::new(ItemKind::Block(b), 1));
        }
        inv
    }

    pub fn selected_stack(&self) -> Option<ItemStack> {
        self.slots.get(self.selected).copied().flatten()
    }

    pub fn selected_block(&self) -> Option<Block> {
        self.selected_stack().and_then(|s| s.kind.as_block())
    }

    pub fn set_selected(&mut self, idx: usize) {
        if idx < 9 {
            self.selected = idx;
        }
    }

    pub fn scroll(&mut self, delta: i32) {
        let len = 9i32;
        self.selected = ((self.selected as i32 + delta).rem_euclid(len)) as usize;
    }

    pub fn add(&mut self, stack: ItemStack) {
        // try merge
        for slot in &mut self.slots {
            if let Some(s) = slot {
                if s.kind == stack.kind && s.count < s.kind.max_stack() {
                    let can = s.kind.max_stack() - s.count;
                    let add = can.min(stack.count);
                    s.count += add;
                    if add == stack.count {
                        return;
                    }
                }
            }
        }
        // try empty
        for slot in &mut self.slots {
            if slot.is_none() {
                *slot = Some(stack);
                return;
            }
        }
    }

    pub fn take_selected(&mut self) -> Option<ItemKind> {
        let slot = self.slots.get_mut(self.selected)?;
        let s = slot.as_mut()?;
        let kind = s.kind;
        if s.count > 1 {
            s.count -= 1;
        } else {
            *slot = None;
        }
        Some(kind)
    }
}
