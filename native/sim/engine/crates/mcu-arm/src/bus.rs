use crate::{FLASH_BASE, GPIO_WORDS, RAM_BASE, Stm32};

pub(crate) const SYSTICK: u32 = 0xE000_E010;
const ICSR: u32 = 0xE000_ED04;
const VTOR: u32 = 0xE000_ED08;
const AIRCR: u32 = 0xE000_ED0C;
const SHPR: u32 = 0xE000_ED18;
pub(crate) const CPACR: u32 = 0xE000_ED88;
const DWT_CTRL: u32 = 0xE000_1000;
const DWT_CYCCNT: u32 = 0xE000_1004;

impl Stm32 {
  fn gpio_slot(&self, address: u32) -> Option<usize> {
    let offset = address.wrapping_sub(if self.chip.f4() { 0x4002_0000 } else { 0x4001_0800 });
    (offset < 0x2000 && offset & 0x3FF < 0x2C).then(|| (offset >> 10) as usize * GPIO_WORDS + (offset & 0x3FF) as usize / 4)
  }

  pub(crate) fn reg(&self, address: u32) -> u32 {
    match self.gpio_slot(address) {
      Some(slot) => self.gpio[slot],
      None => self.regs.get(&address).copied().unwrap_or(0),
    }
  }

  pub(crate) fn set_reg(&mut self, address: u32, value: u32) {
    match self.gpio_slot(address) {
      Some(slot) => self.gpio[slot] = value,
      None => {
        self.regs.insert(address, value);
      }
    }
  }

  pub(crate) fn fetch(&mut self, address: u32) -> u16 {
    let flash = &self.program.flash;
    let offset = if address >= FLASH_BASE { address.wrapping_sub(FLASH_BASE) } else { address } as usize;
    if offset + 1 < flash.len() && !(FLASH_BASE / 2..FLASH_BASE).contains(&address) {
      return u16::from_le_bytes([flash[offset], flash[offset + 1]]);
    }
    self.read16(address)
  }

  fn flash_offset(&self, address: u32) -> Option<usize> {
    let size = self.program.flash.len() as u32;
    if address >= FLASH_BASE && address - FLASH_BASE < size {
      Some((address - FLASH_BASE) as usize)
    } else if address < size {
      Some(address as usize)
    } else {
      None
    }
  }

  fn ram_offset(&self, address: u32, width: usize) -> Option<usize> {
    let offset = address.wrapping_sub(RAM_BASE) as usize;
    if offset + width <= self.ram.len() { Some(offset) } else { None }
  }

  fn system_memory(&self, address: u32) -> Option<u32> {
    let (size_at, unique_at, size) = if self.chip.f4() { (0x1FFF_7A20, 0x1FFF_7A10, self.chip.flash_kb()) } else { (0x1FFF_F7E0, 0x1FFF_F7E8, self.chip.flash_kb()) };
    if address == size_at {
      Some(size << if self.chip.f4() { 16 } else { 0 })
    } else if (unique_at..unique_at + 12).contains(&address) {
      Some(0x4B49_5400 | (address - unique_at))
    } else if (0x1FFF_0000..0x2000_0000).contains(&address) {
      Some(0)
    } else {
      None
    }
  }

  pub(crate) fn load32(&mut self, address: u32) -> u32 {
    self.read32(address)
  }

  fn read_word(&mut self, address: u32) -> u32 {
    let aligned = address & !3;
    if let Some(offset) = self.flash_offset(aligned) {
      let flash = &self.program.flash;
      return u32::from_le_bytes([flash[offset], flash[offset + 1], flash[offset + 2], flash[offset + 3]]);
    }
    match aligned >> 24 {
      0x1F => self.system_memory(aligned).unwrap_or_else(|| self.bus_fault()),
      0x22 | 0x23 => {
        let (byte, bit) = bitband(aligned, 0x2200_0000);
        match self.ram_offset(RAM_BASE + byte, 1) {
          Some(offset) => (self.ram[offset] >> bit & 1) as u32,
          None => self.bus_fault(),
        }
      }
      0x40 | 0x41 | 0x50 => self.periph_read(aligned),
      0x42 | 0x43 => {
        let (byte, bit) = bitband(aligned, 0x4200_0000);
        let word = self.periph_read(0x4000_0000 + (byte & !3));
        word >> ((byte & 3) * 8 + bit) & 1
      }
      0xE0 => self.ppb_read(aligned),
      _ => self.bus_fault(),
    }
  }

  fn write_word(&mut self, address: u32, value: u32, mask: u32) {
    let aligned = address & !3;
    match aligned >> 24 {
      0x22 | 0x23 => {
        let (byte, bit) = bitband(aligned, 0x2200_0000);
        if let Some(offset) = self.ram_offset(RAM_BASE + byte, 1) {
          self.ram[offset] = (self.ram[offset] & !(1 << bit)) | ((value & 1) as u8) << bit;
        } else {
          self.bus_fault();
        }
      }
      0x40 | 0x41 | 0x50 => {
        let merged = if mask == u32::MAX { value } else { (self.reg(aligned) & !mask) | (value & mask) };
        self.periph_write(aligned, merged);
      }
      0x42 | 0x43 => {
        let (byte, bit) = bitband(aligned, 0x4200_0000);
        let target = 0x4000_0000 + (byte & !3);
        let shift = (byte & 3) * 8 + bit;
        let current = self.reg(target);
        self.periph_write(target, (current & !(1 << shift)) | (value & 1) << shift);
      }
      0xE0 => {
        let merged = if mask == u32::MAX { value } else { (self.ppb_peek(aligned) & !mask) | (value & mask) };
        self.ppb_write(aligned, merged, mask);
      }
      0x00 | 0x08 | 0x1F => {}
      _ => {
        self.bus_fault();
      }
    }
  }

  fn bus_fault(&mut self) -> u32 {
    self.fault = true;
    0
  }

  pub(crate) fn read32(&mut self, address: u32) -> u32 {
    if let Some(offset) = self.ram_offset(address, 4) {
      return u32::from_le_bytes([self.ram[offset], self.ram[offset + 1], self.ram[offset + 2], self.ram[offset + 3]]);
    }
    if address & 3 == 0 {
      return self.read_word(address);
    }
    (0..4).fold(0, |value, index| value | (self.read8(address.wrapping_add(index)) as u32) << (8 * index))
  }

  pub(crate) fn read16(&mut self, address: u32) -> u16 {
    if let Some(offset) = self.ram_offset(address, 2) {
      return u16::from_le_bytes([self.ram[offset], self.ram[offset + 1]]);
    }
    if address & 3 != 3 {
      return (self.read_word(address) >> ((address & 3) * 8)) as u16;
    }
    self.read8(address) as u16 | (self.read8(address.wrapping_add(1)) as u16) << 8
  }

  pub(crate) fn read8(&mut self, address: u32) -> u8 {
    if let Some(offset) = self.ram_offset(address, 1) {
      return self.ram[offset];
    }
    (self.read_word(address) >> ((address & 3) * 8)) as u8
  }

  pub(crate) fn write32(&mut self, address: u32, value: u32) {
    if let Some(offset) = self.ram_offset(address, 4) {
      self.ram[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    } else if address & 3 == 0 {
      self.write_word(address, value, u32::MAX);
    } else {
      for index in 0..4 {
        self.write8(address.wrapping_add(index), (value >> (8 * index)) as u8);
      }
    }
  }

  pub(crate) fn write16(&mut self, address: u32, value: u16) {
    if let Some(offset) = self.ram_offset(address, 2) {
      self.ram[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
    } else if address & 3 != 3 {
      let shift = (address & 3) * 8;
      self.write_word(address, (value as u32) << shift, 0xFFFF << shift);
    } else {
      self.write8(address, value as u8);
      self.write8(address.wrapping_add(1), (value >> 8) as u8);
    }
  }

  pub(crate) fn write8(&mut self, address: u32, value: u8) {
    if let Some(offset) = self.ram_offset(address, 1) {
      self.ram[offset] = value;
    } else {
      let shift = (address & 3) * 8;
      self.write_word(address, (value as u32) << shift, 0xFF << shift);
    }
  }

  fn ppb_peek(&self, address: u32) -> u32 {
    match address {
      0xE000_E400..=0xE000_E4EF => {
        let first = 16 + (address - 0xE000_E400) as usize;
        (0..4).fold(0, |value, index| value | (*self.priority.get(first + index).unwrap_or(&0) as u32) << (8 * index))
      }
      0xE000_ED18..=0xE000_ED23 => {
        let first = 4 + (address - SHPR) as usize;
        (0..4).fold(0, |value, index| value | (self.priority[first + index] as u32) << (8 * index))
      }
      _ => self.reg(address),
    }
  }

  fn ppb_read(&mut self, address: u32) -> u32 {
    let bank = |bits: u128, address: u32, base: u32| (bits >> (16 + 32 * ((address - base) / 4))) as u32;
    match address {
      SYSTICK => {
        let value = self.reg(SYSTICK);
        self.set_reg(SYSTICK, value & !0x1_0000);
        value
      }
      0xE000_E018 => self.systick_current(),
      0xE000_E01C => 0x4000_0000 | (self.core_clock() / 8e3) as u32,
      0xE000_E100..=0xE000_E10C => bank(self.enabled, address, 0xE000_E100),
      0xE000_E180..=0xE000_E18C => bank(self.enabled, address, 0xE000_E180),
      0xE000_E200..=0xE000_E20C => bank(self.pending, address, 0xE000_E200),
      0xE000_E280..=0xE000_E28C => bank(self.pending, address, 0xE000_E280),
      0xE000_E300..=0xE000_E30C => bank(self.active, address, 0xE000_E300),
      0xE000_ED00 => if self.chip.f4() { 0x410F_C241 } else { 0x412F_C231 },
      ICSR => {
        let pending = self.highest_pending().map_or(0, |exception| exception << 12);
        let flags = ((self.pending >> 14 & 1) as u32) << 28 | ((self.pending >> 15 & 1) as u32) << 26;
        self.ipsr | pending | flags | if self.pending >> 16 != 0 { 1 << 22 } else { 0 }
      }
      AIRCR => 0xFA05_0000 | (self.reg(AIRCR) & 0x700),
      DWT_CYCCNT => self.cycles.wrapping_sub(self.cycle_base) as u32,
      0xE004_2000 => if self.chip.f4() { 0x1000_6423 } else { 0x2003_6410 },
      _ => self.ppb_peek(address),
    }
  }

  fn ppb_write(&mut self, address: u32, value: u32, mask: u32) {
    match address {
      SYSTICK => {
        let before = self.reg(SYSTICK);
        self.set_reg(SYSTICK, (value & 7) | (before & 0x1_0000));
        if (before ^ value) & 5 != 0 {
          self.systick_restart();
        }
      }
      0xE000_E014 => self.set_reg(address, value & 0xFF_FFFF),
      0xE000_E018 => {
        let control = self.reg(SYSTICK) & !0x1_0000;
        self.set_reg(SYSTICK, control);
        self.systick.current = 0;
        self.systick.next_zero = None;
        self.systick_restart();
      }
      0xE000_E100..=0xE000_E10C => self.enabled |= (value as u128) << (16 + 32 * ((address - 0xE000_E100) / 4)),
      0xE000_E180..=0xE000_E18C => self.enabled &= !((value as u128) << (16 + 32 * ((address - 0xE000_E180) / 4))),
      0xE000_E200..=0xE000_E20C => self.pending |= (value as u128) << (16 + 32 * ((address - 0xE000_E200) / 4)),
      0xE000_E280..=0xE000_E28C => self.pending &= !((value as u128) << (16 + 32 * ((address - 0xE000_E280) / 4))),
      0xE000_E400..=0xE000_E4EF => {
        let first = 16 + (address - 0xE000_E400) as usize;
        for index in 0..4 {
          if mask >> (8 * index) & 0xFF != 0 && first + index < self.priority.len() {
            self.priority[first + index] = (value >> (8 * index)) as u8 & 0xF0;
          }
        }
      }
      0xE000_ED18..=0xE000_ED23 => {
        let first = 4 + (address - SHPR) as usize;
        for index in 0..4 {
          if mask >> (8 * index) & 0xFF != 0 {
            self.priority[first + index] = (value >> (8 * index)) as u8 & 0xF0;
          }
        }
      }
      ICSR => {
        if value & 1 << 28 != 0 {
          self.pending |= 1 << 14;
        }
        if value & 1 << 27 != 0 {
          self.pending &= !(1 << 14);
        }
        if value & 1 << 26 != 0 {
          self.pending |= 1 << 15;
        }
        if value & 1 << 25 != 0 {
          self.pending &= !(1 << 15);
        }
      }
      VTOR => self.set_reg(address, value & !0x7F),
      AIRCR => {
        if value >> 16 == 0x05FA {
          if value & 4 != 0 {
            self.reset();
            return;
          }
          self.set_reg(address, value & 0x700);
          self.priority_split = (value >> 8) & 7;
        }
      }
      DWT_CYCCNT => self.cycle_base = self.cycles.wrapping_sub(value as u64),
      DWT_CTRL | CPACR => self.set_reg(address, value),
      _ => self.set_reg(address, value),
    }
  }

  fn group(&self, priority: u8) -> i32 {
    let split = self.priority_split;
    (priority as i32) & !((2 << split) - 1)
  }

  fn exception_priority(&self, exception: u32) -> i32 {
    match exception {
      1 => -3,
      2 => -2,
      3 => -1,
      _ => self.priority[exception as usize] as i32,
    }
  }

  fn execution_priority(&self) -> i32 {
    let mut level = 256;
    let mut active = self.active;
    while active != 0 {
      let exception = active.trailing_zeros();
      active &= active - 1;
      let priority = self.exception_priority(exception);
      level = level.min(if priority < 0 { priority } else { self.group(priority as u8) });
    }
    if self.basepri != 0 {
      level = level.min(self.group(self.basepri));
    }
    if self.primask {
      level = level.min(0);
    }
    if self.faultmask {
      level = level.min(-1);
    }
    level
  }

  fn highest_pending(&self) -> Option<u32> {
    let mut candidates = self.pending & (self.enabled | 0xFFFF);
    let mut best: Option<(i32, u32)> = None;
    while candidates != 0 {
      let exception = candidates.trailing_zeros();
      candidates &= candidates - 1;
      let priority = self.exception_priority(exception);
      if best.is_none_or(|(level, _)| priority < level) {
        best = Some((priority, exception));
      }
    }
    best.map(|(_, exception)| exception)
  }

  pub(crate) fn ready_exception(&self) -> Option<u32> {
    if self.pending & (self.enabled | 0xFFFF) == 0 {
      return None;
    }
    let exception = self.highest_pending()?;
    let priority = self.exception_priority(exception);
    let group = if priority < 0 { priority } else { self.group(priority as u8) };
    (group < self.execution_priority()).then_some(exception)
  }

  pub(crate) fn wakeup(&self) -> bool {
    self.pending & (self.enabled | 0xFFFF) != 0
  }

  pub(crate) fn pend(&mut self, exception: u32) {
    self.pending |= 1 << exception;
  }

  pub(crate) fn select_stack(&mut self, process: bool) {
    if process != (self.control & 2 != 0) {
      std::mem::swap(&mut self.r[13], &mut self.other_sp);
      self.control ^= 2;
    }
  }

  fn xpsr(&self) -> u32 {
    let it = self.it as u32;
    self.flags() | (it & 3) << 25 | (it >> 2) << 10 | 1 << 24 | self.ipsr
  }

  pub(crate) fn enter(&mut self, exception: u32, return_address: u32) {
    let extended = self.control & 4 != 0;
    let size = if extended { 0x68 } else { 0x20 };
    let start = self.r[13].wrapping_sub(size);
    let frame = start & !7;
    let aligned = (start & 4 != 0) as u32;
    let saved = [self.r[0], self.r[1], self.r[2], self.r[3], self.r[12], self.r[14], return_address, self.xpsr() | aligned << 9];
    for (index, value) in saved.into_iter().enumerate() {
      self.write32(frame + 4 * index as u32, value);
    }
    if extended {
      for index in 0..16 {
        self.write32(frame + 0x20 + 4 * index, self.s[index as usize]);
      }
      self.write32(frame + 0x60, self.fpscr);
    }
    self.r[13] = frame;
    let thread = self.ipsr == 0;
    let process = self.control & 2 != 0;
    self.r[14] = 0xFFFF_FFE1 | if extended { 0 } else { 0x10 } | if thread { 8 } else { 0 } | if thread && process { 4 } else { 0 };
    self.select_stack(false);
    self.control &= !4;
    self.ipsr = exception;
    self.active |= 1 << exception;
    self.pending &= !(1 << exception);
    self.it = 0;
    self.exclusive = false;
    let vector = self.reg(VTOR).wrapping_add(4 * exception);
    let handler = self.read32(vector);
    self.r[15] = handler & !1;
  }

  pub(crate) fn exception_return(&mut self, value: u32) {
    self.active &= !(1 << self.ipsr);
    let thread = value & 8 != 0;
    let process = value & 4 != 0;
    let extended = value & 0x10 == 0;
    self.select_stack(thread && process);
    let frame = self.r[13];
    let mut saved = [0u32; 8];
    for (index, slot) in saved.iter_mut().enumerate() {
      *slot = self.read32(frame + 4 * index as u32);
    }
    if extended {
      for index in 0..16 {
        self.s[index as usize] = self.read32(frame + 0x20 + 4 * index);
      }
      self.fpscr = self.read32(frame + 0x60);
    }
    let xpsr = saved[7];
    self.r[13] = frame.wrapping_add(if extended { 0x68 } else { 0x20 }) | (xpsr >> 9 & 1) << 2;
    self.r[0..4].copy_from_slice(&saved[0..4]);
    self.r[12] = saved[4];
    self.r[14] = saved[5];
    self.next = saved[6] & !1;
    self.n = xpsr >> 31 & 1 != 0;
    self.z = xpsr >> 30 & 1 != 0;
    self.c = xpsr >> 29 & 1 != 0;
    self.v = xpsr >> 28 & 1 != 0;
    self.q = xpsr >> 27 & 1 != 0;
    self.it = ((xpsr >> 25 & 3) | (xpsr >> 10 & 0x3F) << 2) as u8;
    self.ipsr = if thread { 0 } else { xpsr & 0x1FF };
    self.control = (self.control & !4) | if extended { 4 } else { 0 };
    self.exclusive = false;
    self.update_irqs();
  }

  pub(crate) fn hard_fault(&mut self, address: u32) {
    if self.execution_priority() <= -1 {
      self.locked = true;
      return;
    }
    self.enter(3, address);
  }
}

fn bitband(address: u32, base: u32) -> (u32, u32) {
  let offset = address - base;
  (offset >> 5, (offset >> 2) & 7)
}
